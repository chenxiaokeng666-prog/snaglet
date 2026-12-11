/**
 * The home-thread routes against a real database:
 * - creating an agent creates its home thread (agent and every local user,
 *   kind 'home', flat, titled with the agent's name), in the agent's
 *   transaction: a failed thread write leaves no agent behind; a local user
 *   created later joins every home thread;
 * - GET /api/agents/:id/home-thread returns it with the local user's unread
 *   count, and is a 404 (never a create) for an unknown agent or one without;
 * - POST /api/threads/:id/read moves the local user's read cursor in any
 *   thread the user is in, and is a 404 otherwise.
 */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

// Creation-time guarded defaults load the whole tool registry; not tested here.
jest.mock('@server/services/ToolService/lib/guardedTools', () => ({
  withGuardedConfirmationDefaults: async (existing: Record<string, unknown> | null) => ({
    ...(existing ?? {}),
  }),
}));
jest.mock('@server/realtime/emit', () => ({ emitWorkspaceEvent: jest.fn() }));

import { getDb, Agents, Messages, Threads, Users } from '@snaglet/db';
import { errorHandler } from '@server/middleware';
import agentsRouter from '@server/domains/agents/agents.routes';
import threadsRouter from '@server/domains/threads/threads.routes';
import { agentService } from '@server/services/AgentService';
import { HomeThreadService } from '@server/services/homeThread/HomeThreadService';

const AGENT = 'test-agent-a';
const FAILING = 'test-agent-b';

let app: express.Application;
let userId: string;

async function removeAgent(id: string): Promise<void> {
  if (await Agents.findById(id)) await agentService.purge(id);
}

describe('home thread routes', () => {
  beforeAll(async () => {
    app = express();
    app.use(express.json());
    app.use('/api/agents', agentsRouter);
    app.use('/api/threads', threadsRouter);
    app.use(errorHandler);
    userId = ((await Users.getActiveUser()) ?? (await Users.getOrCreateLocalUser())).id;
    await removeAgent(AGENT);
    await agentService.create({ name: 'Test Agent A' } as Parameters<
      typeof agentService.create
    >[0]);
  });

  afterAll(async () => {
    await removeAgent(AGENT);
  });

  describe('creating an agent', () => {
    it('creates its home thread with the agent and the local user', async () => {
      const thread = await Threads.findHomeThread(AGENT);
      expect(thread).toMatchObject({
        kind: 'home',
        homeAgentId: AGENT,
        title: 'Test Agent A',
        projectId: null,
        parentThreadId: null,
      });
      const { rows } = await getDb().query<{ kind: string; who: string }>(
        `SELECT m.kind, COALESCE(m.agent_id, m.user_id) AS who
           FROM public.thread_participants tp JOIN public.members m ON m.id = tp.member_id
          WHERE tp.thread_id = $1 ORDER BY m.kind`,
        [thread!.id]
      );
      expect(rows).toEqual([
        { kind: 'agent', who: AGENT },
        { kind: 'user', who: userId },
      ]);
    });

    it('leaves no agent behind when its home thread cannot be written', async () => {
      const spy = jest
        .spyOn(HomeThreadService, 'createForAgent')
        .mockRejectedValueOnce(new Error('thread write failed'));
      try {
        await expect(
          agentService.create({ name: 'Test Agent B' } as Parameters<typeof agentService.create>[0])
        ).rejects.toThrow('thread write failed');
      } finally {
        spy.mockRestore();
      }
      expect(await Agents.findById(FAILING)).toBeNull();
      expect(await Threads.findHomeThread(FAILING)).toBeNull();
      const { rows } = await getDb().query(`SELECT 1 FROM public.members WHERE agent_id = $1`, [
        FAILING,
      ]);
      expect(rows).toHaveLength(0);
    });
  });

  describe('a local user created later', () => {
    it('joins every home thread', async () => {
      const user = await Users.createLocalUser({ name: 'Second Person', email: 's@example.com' });
      try {
        const thread = (await Threads.findHomeThread(AGENT))!;
        const { rows } = await getDb().query(
          `SELECT 1 FROM public.thread_participants tp
             JOIN public.members m ON m.id = tp.member_id
            WHERE tp.thread_id = $1 AND m.user_id = $2`,
          [thread.id, user.id]
        );
        expect(rows).toHaveLength(1);
      } finally {
        await getDb().query(`DELETE FROM public.members WHERE user_id = $1`, [user.id]);
        await getDb().query(`DELETE FROM public.users WHERE id = $1`, [user.id]);
      }
    });
  });

  describe('GET /api/agents/:id/home-thread', () => {
    it("returns the agent's home thread with the user's unread count", async () => {
      const thread = (await Threads.findHomeThread(AGENT))!;
      await Messages.create({
        id: 'message-1111111111111-homeread1',
        threadId: thread.id,
        role: 'assistant',
        agentId: AGENT,
        content: 'Morning.',
      });
      await Messages.create({
        id: 'message-1111111111111-homeread2',
        threadId: thread.id,
        role: 'user',
        userId,
        content: 'Hi.',
      });

      const res = await request(app).get(`/api/agents/${AGENT}/home-thread`).expect(200);

      expect(res.body.data.thread).toEqual({
        id: thread.id,
        title: 'Test Agent A',
        agentId: AGENT,
        // The user's own message is not unread to them.
        unread: 1,
        lastMessageAt: expect.any(String),
      });
    });

    it('is a 404 for an unknown agent, and creates nothing', async () => {
      const before = await getDb().query(`SELECT count(*)::int AS n FROM public.threads`);
      await request(app).get('/api/agents/no-such-agent/home-thread').expect(404);
      const after = await getDb().query(`SELECT count(*)::int AS n FROM public.threads`);
      expect(after.rows).toEqual(before.rows);
    });
  });

  describe('POST /api/threads/:id/read', () => {
    it("clears the user's unread in the home thread", async () => {
      const thread = (await Threads.findHomeThread(AGENT))!;
      await request(app).post(`/api/threads/${thread.id}/read`).expect(200);
      const res = await request(app).get(`/api/agents/${AGENT}/home-thread`).expect(200);
      expect(res.body.data.thread.unread).toBe(0);
    });

    it('works for any thread the user is in', async () => {
      const id = 'thread-1111111111111-readchat1';
      await Threads.create({ id, title: 'Chat' });
      try {
        await getDb().query(
          `INSERT INTO public.thread_participants (thread_id, member_id)
           SELECT $1, id FROM public.members WHERE user_id = $2`,
          [id, userId]
        );
        await request(app).post(`/api/threads/${id}/read`).expect(200);
        const { rows } = await getDb().query<{ last_read_at: string | null }>(
          `SELECT tp.last_read_at FROM public.thread_participants tp
             JOIN public.members m ON m.id = tp.member_id
            WHERE tp.thread_id = $1 AND m.user_id = $2`,
          [id, userId]
        );
        expect(rows[0]?.last_read_at).not.toBeNull();
      } finally {
        await getDb().query(`DELETE FROM public.nodes WHERE id = $1`, [id]);
      }
    });

    it('is a 404 for a thread the user is not in, and for an unknown thread', async () => {
      const id = 'thread-1111111111111-readchat2';
      await Threads.create({ id, title: 'Not mine' });
      try {
        await request(app).post(`/api/threads/${id}/read`).expect(404);
        await request(app).post('/api/threads/thread-none/read').expect(404);
      } finally {
        await getDb().query(`DELETE FROM public.nodes WHERE id = $1`, [id]);
      }
    });
  });
});
