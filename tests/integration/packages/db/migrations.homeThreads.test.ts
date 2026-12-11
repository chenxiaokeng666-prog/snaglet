import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { PostgresAdapter } from '@snaglet/db/adapters/postgres';
import { migrationFiles, resolveMigrationsDir } from '@snaglet/db/migration-files';
import { applyPendingMigrations } from '@snaglet/db/migrations';
import { createEmptyTestDatabase, type EmptyTestDatabase } from '../../../support/pgTestCluster';

const migration = '0008_home_threads.sql';

/**
 * The database before 0008: the user's thread with Ada (`thread-home`), an
 * agent-to-agent thread between Ada and Bo (`thread-pair`) holding one of
 * everything a thread owns, Cy with no thread, a helper and a deleted agent.
 */
describe('upgrade to one home thread per agent', () => {
  let target: EmptyTestDatabase;
  let db: PostgresAdapter;

  const rows = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows;
  const count = async (sql: string, params: unknown[] = []) =>
    Number(((await rows(sql, params))[0] as { n: string }).n);

  beforeEach(async () => {
    target = createEmptyTestDatabase('home_threads');
    db = new PostgresAdapter({ connectionString: target.url });
    await db.exec(
      `CREATE TABLE public._migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`
    );
    for (const name of migrationFiles().filter((file) => file < migration)) {
      await db.exec(readFileSync(join(resolveMigrationsDir(), name), 'utf8'));
      await db.query('INSERT INTO public._migrations(name) VALUES ($1)', [name]);
    }

    const [{ id: model }] = (await rows(
      `SELECT id FROM public.models WHERE type = 'embedding' ORDER BY id LIMIT 1`
    )) as { id: string }[];
    await db.exec(`
      INSERT INTO public.users(id, email, name, auth_provider, auth_provider_id, active)
        VALUES ('user-1', 'u@example.com', 'Gracie', 'local', 'local-1', true);
      INSERT INTO public.agents(id, name) VALUES ('ada', 'Ada'), ('bo', 'Bo'), ('cy', 'Cy');
      INSERT INTO public.agents(id, name, parent_agent_id) VALUES ('helper', 'Helper', 'ada');
      INSERT INTO public.agents(id, name, archived, archived_at, deleted_at)
        VALUES ('gone', 'Gone', true, now(), now());
      INSERT INTO public.members(id, kind, user_id) VALUES ('m-user', 'user', 'user-1');
      INSERT INTO public.members(id, kind, agent_id) VALUES
        ('m-ada', 'agent', 'ada'), ('m-bo', 'agent', 'bo'), ('m-helper', 'agent', 'helper');

      INSERT INTO public.nodes(id, type) VALUES
        ('thread-home', 'thread'), ('msg-home', 'message'),
        ('thread-pair', 'thread'), ('msg-pair', 'message'), ('sum-pair', 'thread_summary'),
        ('mem-pair', 'memory'), ('thread-helper', 'thread'), ('msg-helper', 'message'),
        ('thread-chat', 'thread');
      INSERT INTO public.threads(id, title, kind, dm_pair_key) VALUES
        ('thread-home', 'Gracie ↔ Ada', 'dm', 'm-ada:m-user'),
        ('thread-pair', 'Ada ↔ Bo', 'dm', 'm-ada:m-bo');
      INSERT INTO public.threads(id, title, parent_thread_id) VALUES
        ('thread-helper', 'helper', 'thread-pair');
      INSERT INTO public.threads(id, title) VALUES ('thread-chat', 'Chat');
      INSERT INTO public.thread_participants(thread_id, member_id) VALUES
        ('thread-home', 'm-user'), ('thread-home', 'm-ada'),
        ('thread-pair', 'm-ada'), ('thread-pair', 'm-bo'),
        ('thread-helper', 'm-helper'), ('thread-chat', 'm-helper'), ('thread-chat', 'm-user');
      INSERT INTO public.subagents(parent_thread_id, orchestrator_agent_id, agent_id, thread_id,
                                   name, provider_id, model_id)
        VALUES ('thread-pair', 'ada', 'helper', 'thread-helper', 'helper', 'p', 'm');

      INSERT INTO public.messages(id, thread_id, role, content) VALUES
        ('msg-home', 'thread-home', 'user', 'hello Ada'),
        ('msg-pair', 'thread-pair', 'assistant', 'hi Bo'),
        ('msg-helper', 'thread-helper', 'assistant', 'working');
      INSERT INTO public.thread_summaries(id, thread_id, agent_id, summary_text, version, is_current)
        VALUES ('sum-pair', 'thread-pair', 'ada', 'they talked', 1, true);
      INSERT INTO public.memories(id, agent_id, content, source_thread_id)
        VALUES ('mem-pair', 'ada', 'Bo likes tea', 'thread-pair');
      INSERT INTO public.links(id, source_id, target_id, relation) VALUES
        ('link-pair', 'sum-pair', 'msg-pair', 'summarizes'),
        ('link-home', 'msg-home', 'thread-home', 'context');

      INSERT INTO public.runs(id, thread_id, agent_id, provider_id, model, status, started_at) VALUES
        ('run-pair', 'thread-pair', 'ada', 'p', 'm', 'completed', now()),
        ('run-helper', 'thread-helper', 'helper', 'p', 'm', 'completed', now()),
        ('run-home', 'thread-home', 'ada', 'p', 'm', 'completed', now());
      INSERT INTO public.agent_activity_log(agent_id, action_type, trigger_type, run_id) VALUES
        ('ada', 'tool_call', 'manual', 'run-pair'),
        ('ada', 'tool_call', 'manual', 'run-home');
      INSERT INTO public.notifications(id, type, title, thread_id) VALUES
        ('note-pair', 'thread_activity', 'Ada wrote', 'thread-pair'),
        ('note-home', 'thread_activity', 'Ada wrote', 'thread-home');
      INSERT INTO public.hook_runs(id, hook_name, source, event_name, status, thread_id) VALUES
        ('hook-pair', 'h', 'event', 'message:create', 'succeeded', 'thread-pair'),
        ('hook-home', 'h', 'event', 'message:create', 'succeeded', 'thread-home');

      INSERT INTO public.skill_registry(id, scope, slug, source_path)
        VALUES ('skill-dms', 'builtin', 'snaglet-dms', '/builtin/snaglet-dms'),
               ('skill-search', 'builtin', 'snaglet-search', '/builtin/snaglet-search');
      INSERT INTO public.agent_skill_assignments(agent_id, skill_id) VALUES
        ('ada', 'skill-dms'), ('ada', 'skill-search');
    `);
    const vector = `[${Array.from({ length: 768 }, () => '0.01').join(',')}]`;
    for (const node of ['msg-pair', 'sum-pair', 'mem-pair', 'msg-home']) {
      await db.query(
        `INSERT INTO public.embeddings(id, node_id, model_id, vector) VALUES ($1, $2, $3, $4::vector)`,
        [`emb-${node}`, node, model, vector]
      );
    }
  });

  afterEach(async () => {
    try {
      await db?.end();
    } finally {
      target?.drop();
    }
  });

  it('deletes the agent-to-agent thread with everything it owns', async () => {
    await applyPendingMigrations(db);

    const pair = ['thread-pair', 'thread-helper', 'msg-pair', 'msg-helper', 'sum-pair', 'mem-pair'];
    expect(await count(`SELECT count(*) AS n FROM public.threads WHERE id = ANY($1)`, [pair])).toBe(
      0
    );
    expect(await count(`SELECT count(*) AS n FROM public.nodes WHERE id = ANY($1)`, [pair])).toBe(
      0
    );
    expect(
      await count(`SELECT count(*) AS n FROM public.messages WHERE id = ANY($1)`, [pair])
    ).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM public.embeddings WHERE node_id = ANY($1)`, [pair])
    ).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM public.links WHERE id = 'link-pair'`)).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM public.notifications WHERE id = 'note-pair'`)
    ).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM public.runs WHERE id IN ('run-pair', 'run-helper')`)
    ).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM public.agent_activity_log WHERE run_id = 'run-pair'`)
    ).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM public.hook_runs WHERE id = 'hook-pair'`)).toBe(
      0
    );
    expect(await count(`SELECT count(*) AS n FROM public.subagents`)).toBe(0);

    // The helper agent stays, archived and out of every thread.
    expect(await rows(`SELECT archived FROM public.agents WHERE id = 'helper'`)).toEqual([
      { archived: true },
    ]);
    expect(
      await count(
        `SELECT count(*) AS n FROM public.thread_participants WHERE member_id = 'm-helper'`
      )
    ).toBe(0);
  });

  it("makes the user's thread with an agent its home thread, untouched", async () => {
    await applyPendingMigrations(db);

    expect(
      await rows(
        `SELECT id, title, kind, home_agent_id FROM public.threads WHERE id = 'thread-home'`
      )
    ).toEqual([{ id: 'thread-home', title: 'Gracie ↔ Ada', kind: 'home', home_agent_id: 'ada' }]);
    expect(
      await rows(`SELECT id, content FROM public.messages WHERE thread_id = 'thread-home'`)
    ).toEqual([{ id: 'msg-home', content: 'hello Ada' }]);
    for (const [table, where] of [
      ['embeddings', "node_id = 'msg-home'"],
      ['links', "id = 'link-home'"],
      ['notifications', "id = 'note-home'"],
      ['runs', "id = 'run-home'"],
      ['agent_activity_log', "run_id = 'run-home'"],
      ['hook_runs', "id = 'hook-home'"],
    ]) {
      expect(await count(`SELECT count(*) AS n FROM public.${table} WHERE ${where}`)).toBe(1);
    }
    expect(await rows(`SELECT kind FROM public.threads WHERE id = 'thread-chat'`)).toEqual([
      { kind: 'chat' },
    ]);
  });

  it('with two local users, keeps the newest thread per agent and shares every home thread', async () => {
    // A second person with an older thread to Ada, and no thread with Bo or Cy.
    await db.exec(`
      INSERT INTO public.users(id, email, name, auth_provider, auth_provider_id, active)
        VALUES ('user-2', 'u2@example.com', 'Second', 'local', 'local-2', false);
      INSERT INTO public.members(id, kind, user_id) VALUES ('m-user-2', 'user', 'user-2');
      INSERT INTO public.nodes(id, type) VALUES ('thread-older', 'thread'), ('msg-older', 'message');
      INSERT INTO public.threads(id, title, kind, dm_pair_key, created_at, last_message_at) VALUES
        ('thread-older', 'Second ↔ Ada', 'dm', 'm-ada:m-user-2',
         now() - interval '2 days', now() - interval '2 days');
      UPDATE public.threads SET last_message_at = now() WHERE id = 'thread-home';
      INSERT INTO public.thread_participants(thread_id, member_id) VALUES
        ('thread-older', 'm-user-2'), ('thread-older', 'm-ada');
      INSERT INTO public.messages(id, thread_id, role, content)
        VALUES ('msg-older', 'thread-older', 'user', 'older hello');
    `);

    await applyPendingMigrations(db);

    // The newest thread with Ada is its home thread; the older one stays, as a chat thread.
    expect(
      await rows(`SELECT id, kind, home_agent_id FROM public.threads
                   WHERE id IN ('thread-home', 'thread-older') ORDER BY id`)
    ).toEqual([
      { id: 'thread-home', kind: 'home', home_agent_id: 'ada' },
      { id: 'thread-older', kind: 'chat', home_agent_id: null },
    ]);
    expect(await rows(`SELECT id FROM public.messages WHERE thread_id = 'thread-older'`)).toEqual([
      { id: 'msg-older' },
    ]);
    // Both users are in every home thread, the converted one included.
    expect(
      await rows(`SELECT t.home_agent_id AS agent, count(*)::int AS users
                    FROM public.threads t
                    JOIN public.thread_participants tp ON tp.thread_id = t.id
                    JOIN public.members m ON m.id = tp.member_id AND m.kind = 'user'
                   WHERE t.kind = 'home'
                   GROUP BY t.home_agent_id ORDER BY t.home_agent_id`)
    ).toEqual([
      { agent: 'ada', users: 2 },
      { agent: 'bo', users: 2 },
      { agent: 'cy', users: 2 },
    ]);
  });

  it('gives every other agent one home thread, shared with the user', async () => {
    await applyPendingMigrations(db);

    expect(
      await rows(
        `SELECT home_agent_id AS agent, count(*)::int AS n
           FROM public.threads WHERE kind = 'home' GROUP BY 1 ORDER BY 1`
      )
    ).toEqual([
      { agent: 'ada', n: 1 },
      { agent: 'bo', n: 1 },
      { agent: 'cy', n: 1 },
    ]);
    const roster = await rows(
      `SELECT m.kind, COALESCE(m.agent_id, m.user_id) AS who
         FROM public.threads t
         JOIN public.thread_participants tp ON tp.thread_id = t.id
         JOIN public.members m ON m.id = tp.member_id
        WHERE t.home_agent_id = 'cy' ORDER BY m.kind`
    );
    expect(roster).toEqual([
      { kind: 'agent', who: 'cy' },
      { kind: 'user', who: 'user-1' },
    ]);
    expect(
      await rows(
        `SELECT n.type, n.project_id FROM public.threads t JOIN public.nodes n ON n.id = t.id
          WHERE t.home_agent_id = 'cy'`
      )
    ).toEqual([{ type: 'thread', project_id: null }]);
  });

  it('leaves no dm kind, pair key, dm switch or dm skill behind', async () => {
    await applyPendingMigrations(db);

    expect(await count(`SELECT count(*) AS n FROM public.threads WHERE kind = 'dm'`)).toBe(0);
    expect(
      await count(
        `SELECT count(*) AS n FROM information_schema.columns
          WHERE table_schema = 'public'
            AND ((table_name = 'threads' AND column_name = 'dm_pair_key')
              OR (table_name = 'agents' AND column_name = 'dm_enabled'))`
      )
    ).toBe(0);
    expect(
      await rows(`SELECT skill_id FROM public.agent_skill_assignments WHERE agent_id = 'ada'`)
    ).toEqual([{ skill_id: 'skill-search' }]);
  });

  it('holds the home-thread rules in the schema', async () => {
    await applyPendingMigrations(db);

    await expect(
      db.exec(`INSERT INTO public.nodes(id, type) VALUES ('t-x', 'thread');
               INSERT INTO public.threads(id, title, kind) VALUES ('t-x', 'x', 'dm');`)
    ).rejects.toThrow(/threads_kind_chk/);
    await expect(
      db.exec(`INSERT INTO public.nodes(id, type) VALUES ('t-y', 'thread');
               INSERT INTO public.threads(id, title, kind) VALUES ('t-y', 'y', 'home');`)
    ).rejects.toThrow(/threads_home_agent_id_chk/);
    await expect(
      db.exec(`INSERT INTO public.nodes(id, type) VALUES ('t-z', 'thread');
               INSERT INTO public.threads(id, title, kind, home_agent_id) VALUES ('t-z', 'z', 'home', 'ada');`)
    ).rejects.toThrow(/threads_home_agent_id_key/);
  });
});
