/**
 * compactionService — the one way a thread is compacted for an agent: the fold.
 *
 * A fold summarizes the oldest whole replay units of the agent's view of a thread and saves the
 * summary as a compaction record (a thread_summaries row with `compaction` set). Replay applies the
 * newest record from then on, so the agent's next turn starts from the summary and the units after
 * it. Every fold is embedded for search and mined for memories, from the folded units only.
 *
 * Callers:
 *  - `auto`: a turn about to overflow (promptBuilder → historyCompactor). It passes its live replay
 *    (`run`) and applies the returned fold to the run's own message list.
 *  - `manual`: the Compact button (POST /threads/:id/compact). The service loads the replay the
 *    next turn would send and folds all of it but the newest unit.
 *
 * A fold that runs is bracketed by `socket:thread:compacting` and `socket:thread:compacted` on the
 * thread channel (the avatar shows it, and the usage bar re-reads after it).
 *
 * One compaction at a time per thread and agent: the claim is taken synchronously, before the
 * first await, so two calls made at the same moment can never both fold. A summarizer that cannot
 * do the job raises the summary halt (the thread stops and says which model) and nothing is saved.
 */

import { getErrorMessage } from '@snaglet/shared/utils';
import type { CompactionReason } from '@snaglet/shared/types';
import { Threads } from '@snaglet/db/tables/threads';
import type { ThreadSummaryRow } from '@snaglet/db/tables/thread_summaries';
import { logger } from '@server/config/logger';
import { isConversationCompactionEnabled } from '@server/config/conversationCompactionPolicy';
import { agentService } from '@server/services/AgentService';
import type { ProviderMessage } from '@server/services/ProviderChatService';
import { wsService } from '@server/services/WebSocketService';
import { syncThreadSummaryEmbedding } from './summaryEmbedding';
import { resolveContextBudget, type ContextBudget } from '@server/services/contextWindow/budget';
import { buildCompactionSummaryMessage } from '@server/services/contextWindow/compactionMessage';
import {
  foldBoundary,
  type FoldBoundary,
  type HistoryFoldState,
} from '@server/services/contextWindow/historyFold';
import { buildReplayPayload } from '@server/services/SocketService/handlers/chatPhases/replayLoader';
import {
  unitSourceId,
  type ReplayUnitSpan,
} from '@server/services/SocketService/handlers/chatPhases/replayAssembly';
import {
  saveCompaction,
  type CompactionRecord,
} from '@server/services/compaction/compactionRecord';
import { appendFoldSection } from '@server/services/summary/compactionSummarySections';
import { summarizeFoldedHistory } from '@server/services/summary/historyCompactionSummary';
import { extractMemoriesFromCompaction } from '@server/services/summary/memoryExtraction';
import {
  haltOnSummaryFailure,
  type SummaryFailure,
  type SummaryHalt,
} from '@server/services/summary/summaryHalt';

/** A run's live replay, for a compaction made inside the run. */
interface CompactionRunContext {
  /** The run's message list, as sent to the model. Not modified: the caller applies the fold. */
  messages: readonly ProviderMessage[];
  state: HistoryFoldState;
  /** Fold the whole units that end at or before this index. */
  splitIndex: number;
  budget: ContextBudget;
  carryForward?: string | null;
  abortSignal?: AbortSignal;
}

export interface CompactRequest {
  threadId: string;
  agentId: string;
  /** Open by design: an agent compacting itself is a later reason, through the in-run adapter. */
  reason: CompactionReason;
  /** Shown in a summary halt. */
  agentName?: string | null;
  /** Names for the memory extraction prompt. */
  agentNameMap?: Map<string, string>;
  /** Present when the compaction happens inside a run. */
  run?: CompactionRunContext;
}

type CompactSkipReason = 'in-flight' | 'disabled' | 'nothing-to-fold' | 'not-saved';

export type CompactResult =
  | {
      kind: 'compacted';
      record: CompactionRecord;
      /** Where the fold cut the replay. */
      boundary: FoldBoundary;
      /** The message that stands in for the folded units. */
      summaryMessage: ProviderMessage;
      /** Ids of the folded units (message or run ids). */
      foldedUnitIds: string[];
      modelUsed: string;
    }
  | { kind: 'skipped'; reason: CompactSkipReason }
  | {
      kind: 'failed';
      reason: string;
      detail?: string;
      /** The halt raised, or null when the failure does not stop the thread. */
      halt: SummaryHalt | null;
    };

/** Share of the usable budget a compaction summary may use, clamped below. */
const SUMMARY_BUDGET_FRACTION = 0.12;
const SUMMARY_MIN_OUTPUT_TOKENS = 1_024;
const SUMMARY_MAX_OUTPUT_TOKENS = 12_288;

function summaryMaxOutputTokens(budget: ContextBudget): number {
  return Math.min(
    SUMMARY_MAX_OUTPUT_TOKENS,
    Math.max(SUMMARY_MIN_OUTPUT_TOKENS, Math.floor(budget.usableBudget * SUMMARY_BUDGET_FRACTION))
  );
}

const inFlight = new Set<string>();
const flightKey = (threadId: string, agentId: string): string => `${threadId}::${agentId}`;

export function compact(request: CompactRequest): Promise<CompactResult> {
  // Check and claim in one synchronous step, before any await.
  const key = flightKey(request.threadId, request.agentId);
  if (inFlight.has(key)) return Promise.resolve({ kind: 'skipped', reason: 'in-flight' });
  inFlight.add(key);
  return compactClaimed(request).finally(() => inFlight.delete(key));
}

async function compactClaimed(request: CompactRequest): Promise<CompactResult> {
  const { threadId, agentId } = request;
  if (request.run?.abortSignal?.aborted) throw abortError();
  if (!isConversationCompactionEnabled()) return { kind: 'skipped', reason: 'disabled' };

  const run = request.run ?? (await loadReplayForManualCompaction(threadId, agentId));
  if (!run) return { kind: 'skipped', reason: 'nothing-to-fold' };
  const boundary = foldBoundary(run.state.units, run.splitIndex);
  if (!boundary) return { kind: 'skipped', reason: 'nothing-to-fold' };

  // The agent shows as compacting until the matching `compacted`, whatever the outcome.
  wsService.broadcastToChannel(threadId, {
    type: 'socket:thread:compacting',
    payload: { threadId, agentId, reason: request.reason },
  });
  let result: CompactResult | undefined;
  try {
    result = await foldAndSave(request, run, boundary);
    return result;
  } finally {
    wsService.broadcastToChannel(threadId, {
      type: 'socket:thread:compacted',
      payload: {
        threadId,
        agentId,
        reason: request.reason,
        foldedUnits: result?.kind === 'compacted' ? boundary.unitCount : 0,
      },
    });
  }
}

async function foldAndSave(
  request: CompactRequest,
  run: CompactionRunContext,
  boundary: FoldBoundary
): Promise<CompactResult> {
  const { threadId, agentId } = request;
  const prior = run.state.compaction;
  // The earlier compaction's summary message is index 0; its text goes to the summarizer as the
  // notes so far, not as part of the span.
  const folded = run.messages.slice(prior ? 1 : 0, boundary.endIndex);
  const result = await summarizeFoldedHistory({
    threadId,
    agentId,
    folded,
    priorSummary: prior?.summary ?? null,
    maxOutputTokens: summaryMaxOutputTokens(run.budget),
    signal: run.abortSignal,
  });
  if (!result.ok) {
    return {
      kind: 'failed',
      reason: result.reason,
      ...(result.detail ? { detail: result.detail } : {}),
      halt: await raiseHalt(request, result),
    };
  }

  const newNotes = result.text.trim();
  if (!newNotes) return { kind: 'skipped', reason: 'nothing-to-fold' };
  const summary = result.rolled ? newNotes : appendFoldSection(prior?.summary, newNotes);
  const carry = run.carryForward?.trim() ? run.carryForward.trim() : null;
  const record: CompactionRecord = {
    through: run.state.units[boundary.unitCount - 1]!.key,
    summary,
    carryForward: carry,
    foldedUnits: (prior?.foldedUnits ?? 0) + boundary.unitCount,
  };

  let saved: ThreadSummaryRow;
  try {
    saved = await saveCompaction({ threadId, agentId, record, modelUsed: result.modelUsed });
  } catch (err) {
    logger.warn(`[compaction] thread ${threadId}: the fold was not saved: ${getErrorMessage(err)}`);
    return { kind: 'skipped', reason: 'not-saved' };
  }
  // The fold stands; search catching up is not the caller's concern.
  void syncThreadSummaryEmbedding(saved).catch((err: unknown) => {
    logger.warn(`[compaction] fold summary was not embedded: ${getErrorMessage(err)}`);
  });

  // Message or run ids, as memory extraction matches them: a standalone unit's sortId carries a
  // prefix that no message id has.
  const foldedUnitIds = run.state.units
    .slice(0, boundary.unitCount)
    .map((u) => unitSourceId(u.key.sortId));
  scheduleFoldMemoryExtraction({
    threadId,
    agentId,
    foldedUnitIds,
    agentNameMap: request.agentNameMap,
  });

  logger.info(
    `[compaction] ${request.reason} fold for thread ${threadId} / agent ${agentId}: ` +
      `${boundary.unitCount} units → ${summary.length} chars (${result.modelUsed})`
  );

  return {
    kind: 'compacted',
    record,
    boundary,
    summaryMessage: buildCompactionSummaryMessage(summary, carry),
    foldedUnitIds,
    modelUsed: result.modelUsed,
  };
}

/** The replay the agent's next turn would send, as a fold sees it. Null when the agent is gone. */
async function loadReplayForManualCompaction(
  threadId: string,
  agentId: string
): Promise<CompactionRunContext | null> {
  const agent = await agentService.get(agentId);
  if (!agent) return null;
  const effective = await Threads.getEffectiveModel(threadId, agentId);
  const budget = await resolveContextBudget(
    {
      ...agent,
      provider: effective?.providerId ?? agent.provider,
      modelId: effective?.modelId ?? agent.modelId,
    },
    threadId
  );
  // Same replay and newcomer cut the next turn builds.
  const replay = await buildReplayPayload(threadId, agentId, budget, async (record) => {
    await saveCompaction({ threadId, agentId, record });
  });
  return {
    messages: replay.messages,
    state: { units: replay.units, compaction: replay.compaction },
    splitIndex: manualSplitIndex(replay.units),
    budget,
    carryForward: replay.compaction?.carryForward ?? null,
  };
}

/**
 * Where a manual compaction cuts: everything but the newest unit folds, so the agent keeps the
 * latest exchange verbatim and Compact always frees what it can. A single unit folds nothing.
 */
export function manualSplitIndex(units: readonly ReplayUnitSpan[]): number {
  return units.length < 2 ? 0 : units[units.length - 2]!.end;
}

async function raiseHalt(
  request: CompactRequest,
  failure: SummaryFailure
): Promise<SummaryHalt | null> {
  try {
    return await haltOnSummaryFailure(failure, {
      threadId: request.threadId,
      agentId: request.agentId,
      agentName: request.agentName,
    });
  } catch (err) {
    logger.warn(`[compaction] could not raise the summary halt: ${getErrorMessage(err)}`);
    return null;
  }
}

function abortError(): DOMException {
  return new DOMException('run aborted during context compaction', 'AbortError');
}

/**
 * Folds already mined, keyed by their last unit. In-process: a restart clears it, and the
 * stable-key memory upsert makes a cleared watermark harmless.
 */
const minedFolds = new Set<string>();
const MAX_MINED_FOLDS = 500;

/** Test seam: forget in-flight claims and mined folds. */
export function resetCompactionStateForTests(): void {
  minedFolds.clear();
  inFlight.clear();
}

/**
 * Mine exactly the messages in the units just folded, detached: never awaited, never throws.
 * Announces what was saved so the thread can show it.
 */
function scheduleFoldMemoryExtraction(args: {
  threadId: string;
  agentId: string;
  foldedUnitIds: readonly string[];
  agentNameMap?: Map<string, string>;
}): void {
  const last = args.foldedUnitIds[args.foldedUnitIds.length - 1];
  if (!last) return;
  const mark = `${args.threadId}:${args.agentId}:${last}`;
  if (minedFolds.has(mark)) return;
  minedFolds.add(mark);
  if (minedFolds.size > MAX_MINED_FOLDS) {
    const oldest = minedFolds.values().next().value;
    if (oldest !== undefined) minedFolds.delete(oldest);
  }

  void extractMemoriesFromCompaction({
    threadId: args.threadId,
    agentId: args.agentId,
    agentNameMap: args.agentNameMap,
    foldedUnitIds: [...args.foldedUnitIds],
  })
    .then((result) => {
      if (result.saved === 0 && result.proposed === 0) return;
      wsService.broadcastToChannel(args.threadId, {
        type: 'socket:thread:memory-extraction',
        payload: { threadId: args.threadId, agentId: args.agentId, ...result },
      });
    })
    .catch((error: unknown) => {
      logger.warn(
        `[memory-extraction] thread ${args.threadId} / agent ${args.agentId}: ` +
          `extraction failed: ${getErrorMessage(error)}`
      );
    });
}
