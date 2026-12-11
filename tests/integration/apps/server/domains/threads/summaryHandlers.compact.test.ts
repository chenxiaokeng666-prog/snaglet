/**
 * The Compact button's route (POST /api/threads/:id/compact) runs the compaction service: the
 * agent's replay is folded into a compaction record that its next turn replays from, memories are
 * mined from the folded turns, and a summary model that cannot run halts the thread. Everything is
 * real against the DB except the WS seam, the summarizer call and memory extraction.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const broadcastToChannel = jest.fn();
jest.mock('@server/services/WebSocketService', () => ({
  wsService: {
    sendToClient: jest.fn(),
    broadcastToChannel: (...a: unknown[]) => broadcastToChannel(...a),
    registerHandler: jest.fn(),
  },
}));

let releaseSummary: (() => void) | null = null;
const summarize = jest.fn(async (_args: unknown): Promise<unknown> => {
  if (releaseSummary === null) {
    await new Promise<void>((resolve) => {
      releaseSummary = resolve;
    });
  }
  return { ok: true, text: 'FOLDED NOTES', modelUsed: 'ollama/qwen2.5:3b', rolled: true };
});
jest.mock('@server/services/summary/historyCompactionSummary', () => ({
  summarizeFoldedHistory: (args: unknown) => summarize(args),
}));
const extract = jest.fn(async (_args: unknown) => ({ saved: 0, proposed: 0, dropped: 0 }));
jest.mock('@server/services/summary/memoryExtraction', () => ({
  extractMemoriesFromCompaction: (args: unknown) => extract(args),
}));

import { getDb, getDbClient, Messages, Threads, Users } from '@snaglet/db';
import { Agents } from '@snaglet/db/tables/agents';
import { ThreadParticipants } from '@snaglet/db/tables/thread_participants';
import { ThreadSummaries } from '@snaglet/db/tables/thread_summaries';
import { ensureBuiltinCatalog } from '@snaglet/db/migrations';
import { errorHandler } from '@server/middleware';
import { registerSummaryRoutes } from '@server/domains/threads/handlers/summaryHandlers';
import { buildReplayPayload } from '@server/services/SocketService/handlers/chatPhases/replayLoader';
import {
  clearAgentAbortController,
  createAgentAbortController,
} from '@server/services/SocketService/abortStore';
import { resetCompactionStateForTests } from '@server/services/compaction/compactionService';
import {
  isThreadSummaryHalted,
  resetSummaryHaltsForTests,
} from '@server/services/summary/summaryHalt';

const PREFIX = 'manual-compact-rest';
const THREAD_ID = `thread-${PREFIX}`;
const AGENT_ID = `agent-${PREFIX}`;
const RETIRED_MODEL = 'claude-3-haiku-20240307';

async function cleanup(): Promise<void> {
  const pool = getDb();
  await pool.query(`DELETE FROM thread_summaries WHERE thread_id = $1`, [THREAD_ID]);
  await pool.query(`DELETE FROM messages WHERE thread_id = $1`, [THREAD_ID]);
  await pool.query(`DELETE FROM thread_participants WHERE thread_id = $1`, [THREAD_ID]);
  await pool.query(`DELETE FROM threads WHERE id = $1`, [THREAD_ID]);
  await pool.query(`DELETE FROM agents WHERE id = $1`, [AGENT_ID]);
  await pool.query(`DELETE FROM notifications WHERE thread_id = $1`, [THREAD_ID]);
  await pool.query(`DELETE FROM nodes WHERE id = $1 OR id LIKE $2`, [
    THREAD_ID,
    `message-${PREFIX}-%`,
  ]);
}

function makeApp(): express.Application {
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerSummaryRoutes(router);
  app.use('/api/threads', router);
  app.use(errorHandler);
  return app;
}

const compact = (app: express.Application) =>
  request(app).post(`/api/threads/${THREAD_ID}/compact`).send({ agentId: AGENT_ID });

const broadcastTypes = (): string[] =>
  broadcastToChannel.mock.calls.map((call) => (call[1] as { type: string }).type);

async function folds(): Promise<number> {
  const { rows } = await getDb().query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM thread_summaries
      WHERE thread_id = $1 AND agent_id = $2 AND compaction IS NOT NULL`,
    [THREAD_ID, AGENT_ID]
  );
  return rows[0]!.n;
}

let app: express.Application;
let priorCompactPolicy: string | undefined;

beforeAll(async () => {
  // The repo .env ships COMPACT_CONVERSATIONS=false; the route would 503 every request.
  priorCompactPolicy = process.env.COMPACT_CONVERSATIONS;
  process.env.COMPACT_CONVERSATIONS = 'true';
  await cleanup();
  await ensureBuiltinCatalog(await getDbClient());
  const user = await Users.getOrCreateLocalUser();
  await Agents.create({ id: AGENT_ID, name: `${PREFIX}-agent` });
  await Threads.create({ id: THREAD_ID, title: `${PREFIX} thread` });
  await ThreadParticipants.addParticipant({ threadId: THREAD_ID, agentId: AGENT_ID });
  for (let i = 0; i < 6; i++) {
    await Messages.create({
      id: `message-${PREFIX}-${i}`,
      threadId: THREAD_ID,
      role: 'user',
      content: `plain user line ${i + 1}`,
      agentId: null,
      userId: user.id,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  app = makeApp();
});

describe('POST /threads/:id/compact', () => {
  // Nested so this DB-querying afterAll unwinds before the shared closeDatabase().
  afterAll(async () => {
    if (priorCompactPolicy === undefined) delete process.env.COMPACT_CONVERSATIONS;
    else process.env.COMPACT_CONVERSATIONS = priorCompactPolicy;
    resetSummaryHaltsForTests();
    await cleanup();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    resetSummaryHaltsForTests();
    resetCompactionStateForTests();
    releaseSummary = () => undefined;
    await getDb().query(`DELETE FROM thread_summaries WHERE thread_id = $1`, [THREAD_ID]);
    await getDb().query(`DELETE FROM messages WHERE thread_id = $1 AND message_type = $2`, [
      THREAD_ID,
      'thread_event',
    ]);
  });

  it('folds the agent history: the next replay starts from the fold, memories come from it', async () => {
    const res = await compact(app);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ agentId: AGENT_ID, folded: true });
    expect(await folds()).toBe(1);
    expect(broadcastTypes()).toEqual(['socket:thread:compacting', 'socket:thread:compacted']);

    // The summarizer read every line but the newest one.
    const folded = (summarize.mock.calls[0]![0] as { folded: { content: unknown }[] }).folded;
    const foldedText = JSON.stringify(folded);
    expect(foldedText).toContain('plain user line 1');
    expect(foldedText).toContain('plain user line 5');
    expect(foldedText).not.toContain('plain user line 6');

    // Memories are mined from exactly the folded messages.
    const mined = (extract.mock.calls[0]![0] as { foldedUnitIds: string[] }).foldedUnitIds;
    expect(mined).toEqual([0, 1, 2, 3, 4].map((i) => `message-${PREFIX}-${i}`));

    // What the agent's next turn sends: the fold first, then the kept lines.
    const replay = await buildReplayPayload(THREAD_ID, AGENT_ID);
    expect(JSON.stringify(replay.messages[0]!.content)).toContain('FOLDED NOTES');
    expect(replay.messages).toHaveLength(2);
    expect(JSON.stringify(replay.messages)).not.toContain('plain user line 5');
    expect(JSON.stringify(replay.messages)).toContain('plain user line 6');
  });

  it('two Compacts at the same moment: one folds, the other answers 409', async () => {
    releaseSummary = null;
    const first = compact(app).then((r) => r);
    // Let the first request reach the service and take its claim.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const second = await compact(app);
    releaseSummary?.();
    const firstRes = await first;

    expect(firstRes.status).toBe(200);
    expect(firstRes.body.data.folded).toBe(true);
    expect(second.status).toBe(409);
    expect(summarize).toHaveBeenCalledTimes(1);
    expect(await folds()).toBe(1);
  });

  it('two Compacts fired together without waiting: exactly one folds', async () => {
    const results = await Promise.all([compact(app), compact(app)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    expect(await folds()).toBe(1);
  });

  it('refuses with 409 while the agent is running', async () => {
    const controller = createAgentAbortController(
      'session-1',
      THREAD_ID,
      AGENT_ID,
      new AbortController().signal
    );
    try {
      const res = await compact(app);
      expect(res.status).toBe(409);
      expect(summarize).not.toHaveBeenCalled();
    } finally {
      clearAgentAbortController(THREAD_ID, AGENT_ID, controller);
    }
  });

  it('no summary model configured → 503 and the thread halts; nothing is saved', async () => {
    summarize.mockResolvedValueOnce({
      ok: false,
      reason: 'no-summary-model-configured',
      detail: 'agent has no summary model',
    });

    const res = await compact(app);

    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('no summary model is available');
    expect(res.body.error.message).toContain('Set a summary model');
    expect(isThreadSummaryHalted(THREAD_ID)).toBe(true);
    expect(await folds()).toBe(0);
    // The avatar still stops showing the compaction.
    expect(broadcastTypes()).toContain('socket:thread:compacted');
  });

  it('a summary model that fails is named, and no other model is picked', async () => {
    summarize.mockResolvedValueOnce({
      ok: false,
      reason: 'generation-failed',
      detail: 'status=404, type=not_found_error',
      providerId: 'anthropic',
      modelId: RETIRED_MODEL,
    });

    const res = await compact(app);

    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain(`anthropic/${RETIRED_MODEL}`);
    expect(res.body.error.message).toContain('no fallback model will be chosen for you');
    expect(isThreadSummaryHalted(THREAD_ID)).toBe(true);
    const events = (await Messages.listByThreadId(THREAD_ID))
      .filter((m) => m.messageType === 'thread_event')
      .map((m) => m.content);
    expect(events).toHaveLength(1);
    expect(events[0]).toContain(`anthropic/${RETIRED_MODEL}`);
  });

  it('a fold that cannot be saved answers 503, not "nothing to fold"', async () => {
    const insert = jest
      .spyOn(ThreadSummaries, 'insertNewVersion')
      .mockRejectedValueOnce(new Error('db down'));
    try {
      const res = await compact(app);

      expect(res.status).toBe(503);
      expect(res.body.error.message).toBe('The compaction could not be saved');
      expect(await folds()).toBe(0);
    } finally {
      insert.mockRestore();
    }
  });

  it('a failed pass releases the claim, so the next Compact runs', async () => {
    summarize.mockResolvedValueOnce({ ok: false, reason: 'quality-floor' });
    await compact(app);
    const res = await compact(app);
    expect(res.status).toBe(200);
    expect(res.body.data.folded).toBe(true);
  });
});
