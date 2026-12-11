/**
 * The compaction record: the thread summary that says "everything up to this replay unit is folded
 * into this summary". It is a row of thread_summaries whose `compaction` column is set (where the
 * fold stopped, how many replay units it stands in for, the carry-forward note); the summary text
 * is the row's summary_text, so search, embeddings and the thread list read it like any other
 * thread summary.
 *
 * Replay applies the newest such row for the thread and agent (replayAssembly's `compaction`), so
 * the summary covers exactly the folded units and the units after it replay in full: no gap and
 * no overlap, by construction. Each fold writes a new version holding the whole rolled summary;
 * the older versions are history.
 *
 * Kept free of heavy imports so the replay loader can read it.
 */

import { Links } from '@snaglet/db/tables/links';
import { ThreadSummaries, type ThreadSummaryRow } from '@snaglet/db/tables/thread_summaries';
import { generateId, isoNow, isRecord } from '@snaglet/shared/utils';
import type { ReplayCompaction } from '@server/services/SocketService/handlers/chatPhases/replayAssembly';

export interface CompactionRecord extends ReplayCompaction {
  /** How many replay units the summary stands in for (for logs and the UI). */
  foldedUnits: number;
}

/** What a fold row keeps in its `compaction` column; the summary text is the row's own. */
export function serializeFoldColumn(record: CompactionRecord): Record<string, unknown> {
  return {
    through: record.through,
    carry_forward: record.carryForward ?? null,
    folded_units: record.foldedUnits,
    ...(record.cut ? { cut: true } : {}),
  };
}

/** A record from a fold row of thread_summaries, or null when its column is not well-formed. */
export function parseFoldRow(
  row: Pick<ThreadSummaryRow, 'summaryText' | 'compaction'>
): CompactionRecord | null {
  const summary = row.summaryText;
  const fold = row.compaction;
  if (!summary.trim() || !isRecord(fold)) return null;
  const { through, folded_units: folded, carry_forward: carry, cut } = fold;
  if (!isRecord(through)) return null;
  const { effectiveStart, startAt, sortId } = through;
  if (
    typeof effectiveStart !== 'string' ||
    typeof startAt !== 'string' ||
    typeof sortId !== 'string'
  ) {
    return null;
  }
  return {
    through: { effectiveStart, startAt, sortId },
    summary,
    carryForward: typeof carry === 'string' && carry.trim() ? carry : null,
    foldedUnits: typeof folded === 'number' ? folded : 0,
    ...(cut === true ? { cut: true } : {}),
  };
}

/**
 * The newest compaction for this agent in this thread, or null. Never another agent's: a newcomer
 * gets a cut of its own (newcomerCut), not a borrowed summary.
 */
export async function loadLatestCompaction(
  threadId: string,
  agentId: string
): Promise<CompactionRecord | null> {
  const row = await ThreadSummaries.getLatestCompaction(threadId, agentId);
  return row ? parseFoldRow(row) : null;
}

/**
 * Persist a fold as the thread's newest summary version. `messages_covered` counts the replay units
 * folded (a unit is a turn or a run, not a message) and `last_message_id` stays empty, which the
 * trim repair reads as "bounded by created_at" and zeroes if history is cut.
 */
export async function saveCompaction(args: {
  threadId: string;
  agentId: string;
  record: CompactionRecord;
  /** The summary model; absent for a newcomer cut, which used none. */
  modelUsed?: string;
}): Promise<ThreadSummaryRow> {
  const row = await ThreadSummaries.insertNewVersion({
    id: generateId('thread_summary'),
    threadId: args.threadId,
    agentId: args.agentId,
    summaryText: args.record.summary,
    messagesCovered: args.record.foldedUnits,
    ...(args.modelUsed ? { modelUsed: args.modelUsed } : {}),
    compaction: serializeFoldColumn(args.record),
  });
  try {
    await Links.upsert({
      sourceId: row.id,
      targetId: args.threadId,
      relation: 'summarizes',
      metadata: { folded_units: args.record.foldedUnits, generated_at: isoNow() },
    });
  } catch {
    // The link only places the summary in the graph; the summary is saved without it.
  }
  return row;
}
