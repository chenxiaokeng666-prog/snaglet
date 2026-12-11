import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { PostgresAdapter } from '@snaglet/db/adapters/postgres';
import { migrationFiles, resolveMigrationsDir } from '@snaglet/db/migration-files';
import { applyPendingMigrations } from '@snaglet/db/migrations';
import { createEmptyTestDatabase, type EmptyTestDatabase } from '../../../support/pgTestCluster';

const migration = '0007_delete_thread_digests.sql';
const FOLD = `'{"through":{"effectiveStart":"t1","startAt":"t1","sortId":"m1"},"folded_units":1}'::jsonb`;

describe('upgrade a database that holds thread digests', () => {
  let target: EmptyTestDatabase;
  let db: PostgresAdapter;

  const rows = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows;
  const ids = async (sql: string) => (await rows(sql)).map((r) => (r as { id: string }).id);

  beforeEach(async () => {
    target = createEmptyTestDatabase('delete_digests');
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
      INSERT INTO public.agents(id, name) VALUES ('agent-1', 'Ada'), ('agent-2', 'Bo');
      INSERT INTO public.nodes(id, type) VALUES
        ('thread-1', 'thread'), ('message-1', 'message'), ('memory-1', 'memory'),
        ('digest-1', 'thread_summary'), ('digest-2', 'thread_summary'),
        ('fold-1', 'thread_summary'), ('fold-2', 'thread_summary');
      INSERT INTO public.threads(id, title) VALUES ('thread-1', 'T');
      INSERT INTO public.messages(id, thread_id, role, content) VALUES ('message-1', 'thread-1', 'user', 'hi');
      INSERT INTO public.memories(id, agent_id, content) VALUES ('memory-1', 'agent-1', 'likes tea');

      -- agent-1: an old fold, then a digest that is current.
      INSERT INTO public.thread_summaries(id, thread_id, agent_id, summary_text, version, is_current, compaction)
        VALUES ('fold-1', 'thread-1', 'agent-1', 'fold one', 1, false, ${FOLD}),
               ('digest-1', 'thread-1', 'agent-1', 'digest one', 2, true, NULL);
      -- agent-2: a digest, then a current fold.
      INSERT INTO public.thread_summaries(id, thread_id, agent_id, summary_text, version, is_current, compaction)
        VALUES ('digest-2', 'thread-1', 'agent-2', 'digest two', 1, false, NULL),
               ('fold-2', 'thread-1', 'agent-2', 'fold two', 2, true, ${FOLD});

      INSERT INTO public.links(id, source_id, target_id, relation) VALUES
        ('l1', 'digest-1', 'thread-1', 'summarizes'), ('l2', 'digest-1', 'message-1', 'summarizes'),
        ('l3', 'memory-1', 'digest-1', 'context'),
        ('l4', 'fold-1', 'thread-1', 'summarizes'), ('l5', 'memory-1', 'fold-2', 'context');

      INSERT INTO public.agent_activity_log(agent_id, action_type, trigger_type, tool) VALUES
        ('agent-1', 'tool_call', 'cron', 'thread_summary'),
        ('agent-1', 'tool_call', 'manual', 'file');
    `);
    const vector = `[${Array.from({ length: 768 }, () => '0.01').join(',')}]`;
    for (const node of ['digest-1', 'digest-2', 'fold-2']) {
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

  it('deletes digests and what hangs off them, and leaves folds and memories alone', async () => {
    await applyPendingMigrations(db);

    expect(await ids(`SELECT id FROM public.thread_summaries ORDER BY id`)).toEqual([
      'fold-1',
      'fold-2',
    ]);
    expect(await ids(`SELECT id FROM public.nodes WHERE id LIKE 'digest-%'`)).toEqual([]);
    expect(await rows(`SELECT node_id FROM public.embeddings ORDER BY node_id`)).toEqual([
      { node_id: 'fold-2' },
    ]);
    expect(
      await rows(`SELECT source_id, target_id, relation FROM public.links ORDER BY source_id`)
    ).toEqual([
      { source_id: 'fold-1', target_id: 'thread-1', relation: 'summarizes' },
      { source_id: 'memory-1', target_id: 'fold-2', relation: 'context' },
    ]);
    expect(await ids(`SELECT id FROM public.memories`)).toEqual(['memory-1']);
    expect(await rows(`SELECT tool FROM public.agent_activity_log`)).toEqual([{ tool: 'file' }]);
    expect(await rows(`SELECT name FROM public._migrations WHERE name = $1`, [migration])).toEqual([
      { name: migration },
    ]);
  });

  it('makes the newest remaining fold current where a digest was', async () => {
    await applyPendingMigrations(db);

    expect(
      await rows(
        `SELECT id, compaction IS NOT NULL AS folded, is_current
           FROM public.thread_summaries ORDER BY id`
      )
    ).toEqual([
      { id: 'fold-1', folded: true, is_current: true },
      { id: 'fold-2', folded: true, is_current: true },
    ]);
  });

  it('changes nothing on a database with folds only', async () => {
    await db.exec(`DELETE FROM public.nodes WHERE id LIKE 'digest-%';
      DELETE FROM public.agent_activity_log WHERE tool = 'thread_summary';
      UPDATE public.thread_summaries SET is_current = true WHERE id = 'fold-1';`);
    const snapshot = () =>
      Promise.all([
        rows(`SELECT * FROM public.thread_summaries ORDER BY id`),
        rows(`SELECT id, node_id FROM public.embeddings ORDER BY id`),
        rows(
          `SELECT source_id, target_id, relation FROM public.links ORDER BY source_id, target_id`
        ),
        rows(`SELECT id, tool FROM public.agent_activity_log ORDER BY id`),
      ]);
    const before = await snapshot();
    await applyPendingMigrations(db);
    expect(await snapshot()).toEqual(before);
  });
});
