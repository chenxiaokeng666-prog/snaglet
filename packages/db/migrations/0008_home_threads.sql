-- Every agent has one home thread: a thread of kind 'home' that belongs to it
-- (`threads.home_agent_id`), shared by the agent and the workspace's local
-- users. This migration brings an older database to that model:
--
--   1. Threads of kind 'dm' with no user member are deleted with everything a
--      thread delete removes (threadDeleteResidue.ts): their subagent helper
--      threads; the nodes of their messages, summaries and memories (with
--      embeddings and links); their runs and activity; their automations with
--      schedules and reminder ledger rows; tray notifications and finished
--      hook runs that name them. Helper agents are archived and leave every
--      thread, as a thread delete leaves them.
--   2. Each remaining 'dm' thread (a user with one agent) becomes that agent's
--      home thread. An agent with several keeps the most recent as its home
--      thread; the others, and any whose agent cannot have one, become
--      ordinary 'chat' threads, so no conversation is lost.
--   3. Every agent that can have a home thread and has none gets one: not the
--      ghost, not a subagent helper, not a deleted agent.
--   4. `threads.dm_pair_key` and `agents.dm_enabled` are dropped, and `kind`
--      takes the values 'chat' and 'home'.
--   5. The built-in `snaglet-dms` skill row is deleted; its assignments cascade.
--
-- The runner applies this file in one transaction; the temp tables go with it.

-- 1. Delete the threads that have no user member, with what they own.

ALTER TABLE public.threads DROP CONSTRAINT threads_kind_chk;
ALTER TABLE public.threads DROP CONSTRAINT threads_dm_pair_key_chk;

CREATE TEMP TABLE m0008_gone ON COMMIT DROP AS
SELECT t.id
  FROM public.threads t
 WHERE t.kind = 'dm'
   AND NOT EXISTS (
         SELECT 1
           FROM public.thread_participants tp
           JOIN public.members m ON m.id = tp.member_id
          WHERE tp.thread_id = t.id AND m.kind = 'user'
       );

-- The threads and their subagent helper threads.
CREATE TEMP TABLE m0008_scope ON COMMIT DROP AS
SELECT id FROM m0008_gone
UNION
SELECT t.id FROM public.threads t JOIN m0008_gone g ON g.id = t.parent_thread_id
UNION
SELECT s.thread_id FROM public.subagents s JOIN m0008_gone g ON g.id = s.parent_thread_id
 WHERE s.thread_id IS NOT NULL;

CREATE TEMP TABLE m0008_helper_agents ON COMMIT DROP AS
SELECT DISTINCT s.agent_id AS id
  FROM public.subagents s JOIN m0008_gone g ON g.id = s.parent_thread_id;

-- A helper's runs are found through its thread while that exists, and through
-- its agent once a retire has deleted the thread (runs.thread_id is SET NULL).
CREATE TEMP TABLE m0008_runs ON COMMIT DROP AS
SELECT r.id FROM public.runs r JOIN m0008_scope s ON s.id = r.thread_id
UNION
SELECT r.id
  FROM public.runs r JOIN m0008_helper_agents h ON h.id = r.agent_id
 WHERE r.thread_id IS NULL;

CREATE TEMP TABLE m0008_automations ON COMMIT DROP AS
SELECT a.id FROM public.automations a JOIN m0008_scope s ON s.id = a.thread_id;

-- Activity before runs: agent_activity_log.run_id is ON DELETE SET NULL.
DELETE FROM public.agent_activity_log a USING m0008_runs r WHERE a.run_id = r.id;

DELETE FROM public.notifications n
 WHERE n.thread_id IN (SELECT id FROM m0008_scope)
    OR n.run_id IN (SELECT id FROM m0008_runs);

-- A hook run still going keeps its row: its runner writes the result into it.
DELETE FROM public.hook_runs h
 WHERE h.thread_id IN (SELECT id FROM m0008_scope) AND h.status <> 'running';

DELETE FROM public.runs r USING m0008_runs g WHERE r.id = g.id;

-- An automation's schedule names it only in action_json, and the reminders it
-- fired only in their ledger keys ('automation:<id>@...').
DELETE FROM public.automations a USING m0008_automations g WHERE a.id = g.id;
DELETE FROM public.schedules s
 WHERE s.action_kind = 'automation'
   AND s.action_json->>'automationId' IN (SELECT id FROM m0008_automations);
DELETE FROM public.reminder_deliveries d
 WHERE EXISTS (
         SELECT 1 FROM m0008_automations g
          WHERE left(d.key, length('automation:' || g.id || '@')) = 'automation:' || g.id || '@'
       );

-- Message, summary and memory nodes: the node delete cascades the row, its
-- embeddings and its links.
DELETE FROM public.nodes n
 WHERE n.id IN (
         SELECT m.id FROM public.messages m JOIN m0008_scope s ON s.id = m.thread_id
         UNION ALL
         SELECT ts.id FROM public.thread_summaries ts JOIN m0008_scope s ON s.id = ts.thread_id
         UNION ALL
         SELECT mem.id FROM public.memories mem JOIN m0008_scope s ON s.id = mem.source_thread_id
       );

-- Helper agents stay, archived and out of every thread: docs, containers and
-- calendar events they wrote name their member.
DELETE FROM public.agent_skill_assignments asg
 USING public.thread_participants tp, public.members m, m0008_helper_agents h, public.agents a
 WHERE m.id = tp.member_id AND m.agent_id = h.id AND a.id = h.id AND a.parent_agent_id IS NOT NULL
   AND asg.agent_id = h.id AND asg.thread_id = tp.thread_id;
DELETE FROM public.thread_participants tp
 USING public.members m, m0008_helper_agents h, public.agents a
 WHERE m.id = tp.member_id AND m.agent_id = h.id AND a.id = h.id AND a.parent_agent_id IS NOT NULL;
UPDATE public.agents a
   SET archived = true, archived_at = COALESCE(a.archived_at, now())
  FROM m0008_helper_agents h
 WHERE a.id = h.id AND a.parent_agent_id IS NOT NULL;

-- The threads last: the node delete cascades the threads rows, participants,
-- skill picks and subagents rows (whose trigger removes any helper thread left).
DELETE FROM public.nodes n USING m0008_scope s WHERE n.id = s.id;

-- 2. The user's thread with each agent becomes the agent's home thread.

ALTER TABLE public.threads ADD COLUMN home_agent_id text;

CREATE TEMP TABLE m0008_user_threads ON COMMIT DROP AS
SELECT t.id AS thread_id,
       m.agent_id,
       row_number() OVER (
         PARTITION BY m.agent_id
         ORDER BY t.last_message_at DESC NULLS LAST, t.created_at DESC, t.id DESC
       ) AS rank
  FROM public.threads t
  JOIN public.thread_participants tp ON tp.thread_id = t.id
  JOIN public.members m ON m.id = tp.member_id AND m.kind = 'agent'
  JOIN public.agents a ON a.id = m.agent_id
 WHERE t.kind = 'dm'
   AND a.id <> 'ghost'
   AND a.parent_agent_id IS NULL
   AND a.deleted_at IS NULL;

UPDATE public.threads t
   SET kind = 'home', home_agent_id = u.agent_id
  FROM m0008_user_threads u
 WHERE u.thread_id = t.id AND u.rank = 1;

UPDATE public.threads SET kind = 'chat' WHERE kind = 'dm';

-- 3. A home thread for every agent that can have one and has none.

CREATE TEMP TABLE m0008_new_homes ON COMMIT DROP AS
SELECT 'thread-' || gen_random_uuid()::text AS thread_id, a.id AS agent_id, a.name
  FROM public.agents a
 WHERE a.id <> 'ghost'
   AND a.parent_agent_id IS NULL
   AND a.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.threads t WHERE t.home_agent_id = a.id);

INSERT INTO public.nodes (id, type)
SELECT thread_id, 'thread' FROM m0008_new_homes;

INSERT INTO public.threads (id, title, dispatch_mode, kind, home_agent_id)
SELECT thread_id, name, 'mentioned', 'home', agent_id FROM m0008_new_homes;

INSERT INTO public.members (kind, agent_id)
SELECT 'agent', agent_id FROM m0008_new_homes
ON CONFLICT (agent_id) WHERE agent_id IS NOT NULL DO NOTHING;

INSERT INTO public.members (kind, user_id)
SELECT 'user', u.id FROM public.users u
ON CONFLICT (user_id) WHERE user_id IS NOT NULL DO NOTHING;

INSERT INTO public.thread_participants (thread_id, member_id)
SELECT h.thread_id, m.id
  FROM m0008_new_homes h JOIN public.members m ON m.agent_id = h.agent_id;

-- Every home thread, the converted ones included, is shared by every local user.
INSERT INTO public.thread_participants (thread_id, member_id)
SELECT t.id, m.id
  FROM public.threads t CROSS JOIN public.members m
 WHERE t.kind = 'home' AND m.kind = 'user'
ON CONFLICT (thread_id, member_id) DO NOTHING;

-- 4. The new shape.

DROP INDEX public.threads_dm_pair_key_key;
ALTER TABLE public.threads DROP COLUMN dm_pair_key;
ALTER TABLE public.agents DROP COLUMN dm_enabled;

ALTER TABLE public.threads
  ADD CONSTRAINT threads_kind_chk CHECK (kind = ANY (ARRAY['chat'::text, 'home'::text])),
  ADD CONSTRAINT threads_home_agent_id_chk CHECK ((kind = 'home') = (home_agent_id IS NOT NULL)),
  -- No ON DELETE CASCADE: an agent's home thread goes through the thread
  -- purge before the agent row, which removes what a cascade would leave.
  ADD CONSTRAINT threads_home_agent_id_fkey
    FOREIGN KEY (home_agent_id) REFERENCES public.agents(id) ON UPDATE CASCADE;

CREATE UNIQUE INDEX threads_home_agent_id_key
  ON public.threads USING btree (home_agent_id) WHERE (home_agent_id IS NOT NULL);

-- 5. The skill for the removed ops.

DELETE FROM public.skill_registry WHERE scope = 'builtin' AND slug = 'snaglet-dms';

COMMENT ON COLUMN public.threads.kind IS 'chat: an ordinary thread. home: an agent''s home thread, one per agent (home_agent_id), shared by the agent and the local users.';
COMMENT ON COLUMN public.threads.home_agent_id IS 'The agent whose home thread this is; set exactly when kind = ''home'', unique.';
