/** Real PostgreSQL coverage of the home-thread schema: thread kind, the
 * home agent key, and the participant read cursor. */

import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import { visibleThreadRowSql } from '@snaglet/db/tables/threads/visibility';
import { Agents, ThreadParticipants, Threads, getDb } from '@snaglet/db';

const PREFIX = 'home1';
const THREAD = `thread-${PREFIX}-main`;
const HOME_THREAD = `thread-${PREFIX}-home`;
const HOME_THREAD_B = `thread-${PREFIX}-homeb`;
const AGENT = `agent-${PREFIX}-a`;

async function cleanup(): Promise<void> {
  const pool = getDb();
  await pool.query(`DELETE FROM thread_participants WHERE thread_id = ANY($1::text[])`, [
    [THREAD, HOME_THREAD, HOME_THREAD_B],
  ]);
  await pool.query(`DELETE FROM nodes WHERE id = ANY($1::text[])`, [
    [THREAD, HOME_THREAD, HOME_THREAD_B],
  ]);
  await pool.query(`DELETE FROM members WHERE agent_id = $1`, [AGENT]);
  await pool.query(`DELETE FROM agents WHERE id = $1`, [AGENT]);
}

async function createAgent(): Promise<void> {
  await Agents.create({
    id: AGENT,
    name: AGENT,
    providerId: null,
    modelId: null,
    credentialId: null,
  });
}

describe('home thread schema', () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  it('threads default to kind chat', async () => {
    const thread = await Threads.create({ id: THREAD, title: 'Test thread' });
    expect(thread.kind).toBe('chat');
    expect(thread.homeAgentId).toBeNull();
  });

  it("creates an agent's home thread and finds it by agent", async () => {
    await createAgent();
    const thread = await Threads.create({ id: HOME_THREAD, kind: 'home', homeAgentId: AGENT });
    expect(thread.kind).toBe('home');
    expect(thread.homeAgentId).toBe(AGENT);
    expect((await Threads.findHomeThread(AGENT))?.id).toBe(HOME_THREAD);
    expect(await Threads.findHomeThread(`${AGENT}-none`)).toBeNull();
    expect(await Threads.listHomeThreadIds([THREAD, HOME_THREAD])).toEqual([HOME_THREAD]);
  });

  it('hides a home thread from lists but still resolves it by id', async () => {
    await createAgent();
    await Threads.create({ id: THREAD, title: 'Test thread' });
    await Threads.create({ id: HOME_THREAD, kind: 'home', homeAgentId: AGENT });
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    expect(ids(await Threads.listAllOrdered())).toContain(THREAD);
    expect(ids(await Threads.listAllOrdered())).not.toContain(HOME_THREAD);
    expect(ids(await Threads.findFlat())).not.toContain(HOME_THREAD);
    expect(ids(await Threads.list())).not.toContain(HOME_THREAD);
    expect((await Threads.findById(HOME_THREAD))?.kind).toBe('home');
  });

  it('visibleThreadRowSql keeps LEFT JOIN misses and hides home threads', async () => {
    const pool = getDb();
    const DOC = `doc-${PREFIX}-orient`;
    await createAgent();
    await Threads.create({ id: THREAD, title: 'Test thread' });
    await Threads.create({ id: HOME_THREAD, kind: 'home', homeAgentId: AGENT });
    await pool.query(`INSERT INTO nodes (id, type) VALUES ($1, 'doc')`, [DOC]);
    try {
      const { rows } = await pool.query(
        `SELECT n.id FROM public.nodes n
           LEFT JOIN public.threads t ON t.id = n.id
          WHERE n.id = ANY($1::text[]) AND ${visibleThreadRowSql('t')}`,
        [[DOC, THREAD, HOME_THREAD]]
      );
      expect(rows.map((r: { id: string }) => r.id).sort()).toEqual([DOC, THREAD].sort());
    } finally {
      await pool.query(`DELETE FROM nodes WHERE id = $1`, [DOC]);
    }
  });

  it('a home thread requires its agent, and a chat thread takes none', async () => {
    await createAgent();
    await expect(Threads.create({ id: HOME_THREAD, kind: 'home' })).rejects.toThrow();
    await expect(
      Threads.create({ id: THREAD, kind: 'chat', homeAgentId: AGENT })
    ).rejects.toThrow();
    // The database refuses both too, not only the model.
    await getDb().query(`INSERT INTO nodes (id, type) VALUES ($1, 'thread')`, [HOME_THREAD]);
    await expect(
      getDb().query(`INSERT INTO threads (id, kind) VALUES ($1, 'home')`, [HOME_THREAD])
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      getDb().query(`INSERT INTO threads (id, kind, home_agent_id) VALUES ($1, 'chat', $2)`, [
        HOME_THREAD,
        AGENT,
      ])
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('an agent has one home thread', async () => {
    await createAgent();
    await Threads.create({ id: HOME_THREAD, kind: 'home', homeAgentId: AGENT });
    await expect(
      Threads.create({ id: HOME_THREAD_B, kind: 'home', homeAgentId: AGENT })
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('markRead sets last_read_at', async () => {
    await Threads.create({ id: THREAD, title: 'Test thread' });
    await Agents.create({
      id: AGENT,
      name: AGENT,
      providerId: null,
      modelId: null,
      credentialId: null,
    });
    const participant = await ThreadParticipants.addParticipant({
      threadId: THREAD,
      agentId: AGENT,
    });
    expect(participant.lastReadAt).toBeNull();

    const at = new Date('2026-01-02T03:04:05.000Z');
    await ThreadParticipants.markRead(THREAD, participant.memberId, at);
    const read = (await ThreadParticipants.listByThread(THREAD))[0];
    expect(new Date(read!.lastReadAt!).toISOString()).toBe(at.toISOString());

    await ThreadParticipants.markRead(THREAD, participant.memberId);
    const later = (await ThreadParticipants.listByThread(THREAD))[0];
    expect(new Date(later!.lastReadAt!).getTime()).toBeGreaterThan(at.getTime());
  });

  it('markRead never moves the cursor backwards', async () => {
    await Threads.create({ id: THREAD, title: 'Test thread' });
    await Agents.create({ id: AGENT, name: AGENT });
    const participant = await ThreadParticipants.addParticipant({
      threadId: THREAD,
      agentId: AGENT,
    });
    const future = new Date('2099-01-01T00:00:00.000Z');
    await ThreadParticipants.markRead(THREAD, participant.memberId, future);
    await ThreadParticipants.markRead(
      THREAD,
      participant.memberId,
      new Date('2026-01-02T03:04:05.000Z')
    );
    await ThreadParticipants.markRead(THREAD, participant.memberId);

    const read = (await ThreadParticipants.listByThread(THREAD))[0];
    expect(new Date(read!.lastReadAt!).toISOString()).toBe(future.toISOString());
  });
});
