/**
 * Home threads are never embedded and never surface through the vector
 * lane, against the real database. The backfill and sweeps skip them
 * (the shared eligibility SQL); this covers the live path every chat send and
 * agent reply takes (`syncMessageEmbedding` -> `embedNode`), the per-id
 * embedding target, the live summary embed, and semantic-hit hydration, which
 * drops a hit inside a home thread even when a vector for it exists.
 *
 * Only socket fan-out, the dispatch wave and the embedding model are stubbed.
 */
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { EmbeddingProvider } from '@server/services/embedding/EmbeddingProvider';

jest.mock('@server/services/WebSocketService', () => ({
  wsService: { sendToClient: jest.fn(), broadcastToChannel: jest.fn(), registerHandler: jest.fn() },
  addChannelObserver: jest.fn(),
}));
jest.mock('@server/services/SocketService/dispatch/dispatchToThread', () => ({
  dispatchToThread: jest.fn(async () => ({
    ok: true as const,
    wakeCount: 0,
    capHit: false,
    reason: 'completed' as const,
  })),
  dispatchToThreadInternal: jest.fn(),
  redispatchPersistedMessage: jest.fn(async () => undefined),
}));
// The embedding model the chat path resolves, stubbed with a fixed vector.
jest.mock('@server/services/embedding/EmbeddingProvider', () => ({
  ...jest.requireActual<object>('@server/services/embedding/EmbeddingProvider'),
  resolveEmbeddingProvider: async () => testProvider(),
}));

import { getDb } from '@snaglet/db';
import { Embeddings } from '@snaglet/db/tables/embeddings';
import { Messages } from '@snaglet/db/tables/messages';
import { ThreadSummaries } from '@snaglet/db/tables/thread_summaries';
import { Threads } from '@snaglet/db/tables/threads';
import { Users } from '@snaglet/db/tables/users';
import { syncMessageEmbedding } from '@server/services/EmbeddingService';
import { syncThreadSummaryEmbedding } from '@server/services/compaction/summaryEmbedding';
import { buildEmbeddingTarget } from '@server/services/embedding/EmbeddingNodeClassifier';
import { agentService } from '@server/services/AgentService';
import { isHelperThread, isHiddenThread } from '@server/services/subagents/helperVisibility';
import { hydrateSemanticHits } from '@server/services/ToolService/handlers/search/workspaceSearch/hydration';

const PROVIDER_ID = 'test-provider-a';
const MODEL_KEY = 'test-embedding-model-a';
const MODEL_ID = 'model-1111111111111-aaaaaaaaa';
const AGENT_A = 'test-agent-a';
const CHAT_THREAD = 'thread-1111111111111-aaaaaaaaa';
const CHAT_MESSAGE = 'message-1111111111111-aaaaaaaaa';
const HOME_MESSAGE = 'message-2222222222222-bbbbbbbbb';
const CHAT_SUMMARY = 'thread_summary-1111111111111-aaaaaaaaa';
const HOME_SUMMARY = 'thread_summary-2222222222222-bbbbbbbbb';

function topicVector(): number[] {
  const vector = new Array<number>(768).fill(0);
  vector[17] = 1;
  return vector;
}

function testProvider(): EmbeddingProvider {
  return {
    info: { provider: PROVIDER_ID, model: MODEL_KEY, dimensions: 768 },
    embedDocument: async () => topicVector(),
    embedQuery: async () => topicVector(),
  };
}

let userId: string;
let homeThread: string;
const previousIntelligence = process.env.SNAGLET_LOCAL_INTELLIGENCE;

beforeAll(async () => {
  // Automatic write-side embedding is opt-in; the chat path checks this.
  process.env.SNAGLET_LOCAL_INTELLIGENCE = 'true';
  const pool = getDb();
  await pool.query(
    `INSERT INTO public.providers (id, name, type) VALUES ($1, 'Test Provider A', 'runtime')`,
    [PROVIDER_ID]
  );
  await pool.query(
    `INSERT INTO public.models (id, provider_id, model_id, display_name, type, dimensions)
     VALUES ($1, $2, $3, 'Test Embedding Model A', 'embedding', 768)`,
    [MODEL_ID, PROVIDER_ID, MODEL_KEY]
  );
  const user =
    (await Users.findByName('Test User')) ??
    (await Users.createLocalUser({ name: 'Test User', email: 'user@example.com' }));
  userId = user.id;
  const agent = await agentService.create({ name: 'Test Agent A' } as Parameters<
    typeof agentService.create
  >[0]);
  expect(agent.id).toBe(AGENT_A);

  await Threads.create({ id: CHAT_THREAD, title: 'Release planning' });
  await Messages.create({
    id: CHAT_MESSAGE,
    threadId: CHAT_THREAD,
    role: 'user',
    userId,
    content: 'Ship the release notes on Friday.',
  });

  // The agent's home thread: the user writes in it through the chat path.
  homeThread = (await Threads.findHomeThread(AGENT_A))!.id;
  await Messages.create({
    id: HOME_MESSAGE,
    threadId: homeThread,
    role: 'user',
    userId,
    content: 'Ship the release notes on Friday, privately.',
  });

  await ThreadSummaries.insertNewVersion({
    id: CHAT_SUMMARY,
    threadId: CHAT_THREAD,
    agentId: AGENT_A,
    summaryText: 'The team planned the release notes.',
    messagesCovered: 1,
  });
  await ThreadSummaries.insertNewVersion({
    id: HOME_SUMMARY,
    threadId: homeThread,
    agentId: AGENT_A,
    summaryText: 'The user and Test Agent A planned the release notes privately.',
    messagesCovered: 1,
  });
});

afterAll(() => {
  if (previousIntelligence === undefined) delete process.env.SNAGLET_LOCAL_INTELLIGENCE;
  else process.env.SNAGLET_LOCAL_INTELLIGENCE = previousIntelligence;
});

describe('the hidden-thread check', () => {
  it('treats a home thread as hidden while isHelperThread keeps its helper-only answer', async () => {
    expect(await isHiddenThread(homeThread)).toBe(true);
    expect(await isHiddenThread(CHAT_THREAD)).toBe(false);
    expect(await isHiddenThread(null)).toBe(false);
    // Notifications and subagent bookkeeping rely on the helper-only answer.
    expect(await isHelperThread(homeThread)).toBe(false);
  });
});

describe('live embedding', () => {
  it('a user message in a home thread gets no vector, and one written earlier is dropped', async () => {
    await Embeddings.create({
      nodeId: HOME_MESSAGE,
      modelId: MODEL_ID,
      vector: topicVector(),
      contentHash: `hash-${HOME_MESSAGE}`,
    });
    await syncMessageEmbedding(HOME_MESSAGE, 'Ship the release notes on Friday, privately.');
    expect(await Embeddings.listByNode(HOME_MESSAGE)).toHaveLength(0);
  });

  it('a message in an ordinary thread is still embedded', async () => {
    await syncMessageEmbedding(CHAT_MESSAGE, 'Ship the release notes on Friday.');
    expect(await Embeddings.listByNode(CHAT_MESSAGE)).toHaveLength(1);
  });

  it('a home-thread message or summary is never an embedding target; ordinary ones are', async () => {
    expect(await buildEmbeddingTarget('message', HOME_MESSAGE)).toBeNull();
    expect(await buildEmbeddingTarget('message', CHAT_MESSAGE)).not.toBeNull();
    expect(await buildEmbeddingTarget('thread_summary', HOME_SUMMARY)).toBeNull();
    expect(await buildEmbeddingTarget('thread_summary', CHAT_SUMMARY)).not.toBeNull();
  });

  it('a home-thread summary gets no vector; an ordinary one does', async () => {
    const homeSummary = await ThreadSummaries.findById(HOME_SUMMARY);
    const chatSummary = await ThreadSummaries.findById(CHAT_SUMMARY);
    if (!homeSummary || !chatSummary) throw new Error('summaries were not seeded');
    await syncThreadSummaryEmbedding(homeSummary);
    await syncThreadSummaryEmbedding(chatSummary);
    expect(await Embeddings.listByNode(HOME_SUMMARY)).toHaveLength(0);
    expect(await Embeddings.listByNode(CHAT_SUMMARY)).toHaveLength(1);
  });
});

describe('semantic-hit hydration', () => {
  it('drops a message or summary hit inside a home thread even when a vector exists', async () => {
    for (const nodeId of [HOME_MESSAGE, HOME_SUMMARY]) {
      await Embeddings.create({
        nodeId,
        modelId: MODEL_ID,
        vector: topicVector(),
        contentHash: `hash-${nodeId}`,
      });
    }
    const hits = await hydrateSemanticHits([
      { id: HOME_MESSAGE, kind: 'message', score: 1, channels: ['vector'] },
      { id: CHAT_MESSAGE, kind: 'message', score: 0.8, channels: ['vector'] },
      { id: HOME_SUMMARY, kind: 'thread_summary', score: 0.7, channels: ['vector'] },
      { id: CHAT_SUMMARY, kind: 'thread_summary', score: 0.6, channels: ['vector'] },
    ]);
    expect(hits.map((hit) => hit.id)).toEqual([CHAT_MESSAGE, CHAT_SUMMARY]);
  });
});
