import { Embeddings } from '@snaglet/db/tables/embeddings';
import type { ThreadSummaryRow } from '@snaglet/db/tables/thread_summaries';
import { logger } from '@server/config/logger';
import { isAutomaticLocalIntelligenceEnabled } from '@server/config/localIntelligencePolicy';
import { embedNode } from '@server/services/embedding/EmbeddingOrchestrator';
import { isHiddenThread } from '@server/services/subagents/helperVisibility';

/** Embed a thread summary for search, in chunks. Hidden threads and empty summaries get none. */
export async function syncThreadSummaryEmbedding(summaryRow: ThreadSummaryRow): Promise<void> {
  if (!isAutomaticLocalIntelligenceEnabled()) return;
  const summaryText = summaryRow.summaryText?.trim() ?? '';
  if (!summaryText) return;
  // A subagent helper's summaries compact its own context until it is removed, and a home
  // thread's stay with its agent and the user; neither is ever searched, so they get no vector.
  if (await isHiddenThread(summaryRow.threadId)) return;
  // Already embedded: re-embeds happen in the sweep.
  const existing = await Embeddings.listByNode(summaryRow.id);
  if (existing.length > 0) return;
  // A long summary is cut at its headings and paragraph breaks and embedded piece by piece, so a
  // search can reach any part of it.
  const result = await embedNode({ nodeId: summaryRow.id, content: summaryText });
  if (!result.ok && result.skipped !== 'empty') {
    logger.debug(
      `[compaction] summary ${summaryRow.id} was not embedded (${result.skipped ?? 'unknown'}): ` +
        `${result.error ?? 'no detail'}`
    );
  }
}
