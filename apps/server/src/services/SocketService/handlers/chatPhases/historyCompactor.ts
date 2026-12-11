/**
 * historyCompactor — the in-run adapter over the compaction service.
 *
 * promptBuilder calls `compact` when the payload is over the fold threshold and compressMessages
 * has picked where it would cut (`splitIndex`). The service folds the whole replay units before
 * the cut and saves the compaction (see compaction/compactionService); this adapter then rewrites
 * the run's own message list and fold state the way replay will build them next turn, so this run
 * and the next send the same prefix. When the service folds nothing, nothing changes and the
 * caller carries on this turn with compression's synthesized summary of the span. A stop of the
 * run throws AbortError.
 */

import type { ProviderMessage } from '@server/services/ProviderChatService';
import type { ContextBudget } from '@server/services/contextWindow/budget';
import {
  applyHistoryFold,
  type HistoryFoldState,
} from '@server/services/contextWindow/historyFold';
import type { CompactionReason } from '@snaglet/shared/types';
import {
  compact as compactThread,
  type CompactResult,
} from '@server/services/compaction/compactionService';

interface HistoryCompactorContext {
  readonly threadId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly agentNameMap?: Map<string, string>;
  readonly abortSignal: AbortSignal;
  readonly reason?: CompactionReason;
}

export interface HistoryCompactor {
  /**
   * Fold the whole units at or before `splitIndex` of `messages` (rewriting the list and `state`
   * in place) when everything succeeds; otherwise change nothing.
   */
  compact(args: {
    messages: ProviderMessage[];
    state: HistoryFoldState;
    splitIndex: number;
    budget: ContextBudget;
    carryForward?: string | null;
  }): Promise<CompactResult>;
}

export function createHistoryCompactor(
  ctx: HistoryCompactorContext,
  service: typeof compactThread = compactThread
): HistoryCompactor {
  return {
    async compact({ messages, state, splitIndex, budget, carryForward }) {
      const result = await service({
        threadId: ctx.threadId,
        agentId: ctx.agentId,
        reason: ctx.reason ?? 'auto',
        agentName: ctx.agentName,
        agentNameMap: ctx.agentNameMap,
        run: { messages, state, splitIndex, budget, carryForward, abortSignal: ctx.abortSignal },
      });
      if (result.kind === 'compacted') {
        applyHistoryFold(messages, state, result.boundary, result.summaryMessage);
        state.compaction = result.record;
      }
      return result;
    },
  };
}
