-- Snaglet has one kind of thread summary: the fold (a thread_summaries row
-- with `compaction` set), which an agent's replay reads. The thread digest
-- (`compaction IS NULL`) was never agent context, and nothing writes it any
-- more. This deletes the digests and what hangs off them:
--
--   * the digest rows, through their node: the node cascade removes the row,
--     its embeddings and every link from or to it (its `summarizes` links and
--     the `context` links memories had to it; the memories stay);
--   * the activity rows the digest logged (tool 'thread_summary').
--
-- Folds are not touched, except one whose `compaction` a trim cleared, which
-- reads as a digest. Where a deleted digest was the current version, the
-- newest remaining version for that thread and agent becomes current, so
-- search and memory provenance keep pointing at a summary.

CREATE TEMP TABLE digest_ids ON COMMIT DROP AS
SELECT id, thread_id, agent_id, is_current
  FROM public.thread_summaries
 WHERE compaction IS NULL;

DELETE FROM public.nodes n USING digest_ids d WHERE n.id = d.id;

DELETE FROM public.agent_activity_log WHERE tool = 'thread_summary';

UPDATE public.thread_summaries ts
   SET is_current = true
 WHERE ts.id IN (
         SELECT DISTINCT ON (s.thread_id, COALESCE(s.agent_id, '__none__')) s.id
           FROM public.thread_summaries s
           JOIN digest_ids d
             ON d.is_current
            AND d.thread_id = s.thread_id
            AND COALESCE(d.agent_id, '__none__') = COALESCE(s.agent_id, '__none__')
          ORDER BY s.thread_id, COALESCE(s.agent_id, '__none__'), s.version DESC
       )
   AND NOT EXISTS (
         SELECT 1 FROM public.thread_summaries c
          WHERE c.is_current
            AND c.thread_id = ts.thread_id
            AND COALESCE(c.agent_id, '__none__') = COALESCE(ts.agent_id, '__none__')
       );

COMMENT ON COLUMN public.thread_summaries.compaction IS 'Where a fold stopped: {through, folded_units, carry_forward}. NULL once a trim has cleared it.';
