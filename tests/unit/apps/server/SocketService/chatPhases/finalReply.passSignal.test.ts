/**
 * finalReply: when a reply counts as a pass. An agent's first run in a dispatch
 * always posts, pass token included. A later run is a continuation, whether it
 * is a later wave or a wake inside the same wave: a bare `[PASS]` there ends
 * the agent's part without a message, and a trailing one posts the note
 * without the token.
 */

const persistUtteranceMock = jest.fn();
const routeSpokenMentionsMock = jest.fn();
const lintMock = jest.fn();
const checkStagnationMock = jest.fn();
const wsBroadcast = jest.fn();

jest.mock('onnxruntime-node', () => ({
  InferenceSession: { create: jest.fn() },
  Tensor: class MockTensor {},
}));

jest.mock('@snaglet/db/tables/messages', () => ({ Messages: { create: jest.fn() } }));
jest.mock('@snaglet/db/tables/runs', () => ({
  Runs: {
    markCompleted: jest.fn().mockResolvedValue(undefined),
    markFailed: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@snaglet/db/tables/threads', () => ({ Threads: {} }));
jest.mock('@snaglet/db/tables/users', () => ({
  Users: { getOrCreateLocalUser: jest.fn().mockResolvedValue({ id: 'user-1' }) },
}));
jest.mock('@server/services/ActiveRunTracker', () => ({
  activeRunTracker: { finish: jest.fn(), drainMessages: jest.fn(() => []) },
}));
jest.mock('@server/services/HookService', () => ({ hooks: { emit: jest.fn() } }));
jest.mock('@server/services/EmbeddingService', () => ({
  syncMessageEmbedding: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@server/services/summary/summaryHalt', () => ({
  haltOnSummaryFailure: jest.fn(),
}));
jest.mock('@server/services/SocketService/outboundMessageLinter', () => ({
  lintWorkspaceReferencesInMessage: (...a: unknown[]) => lintMock(...a),
}));
jest.mock('@server/services/WebSocketService', () => ({
  wsService: {
    broadcastToChannel: (...a: unknown[]) => wsBroadcast(...a),
    sendToClient: jest.fn(),
  },
}));
jest.mock('@server/services/SocketService/handlers/chatHelpers', () => ({
  emitAgentStatus: jest.fn(),
  emitAgentTyping: jest.fn(),
  resolveMessageType: () => 'message',
  stripThinkingTags: (s: string) => ({ reply: s ?? '', thinking: '' }),
}));
jest.mock('@server/services/LogsService', () => ({
  LogsService: {
    socket: { event: jest.fn(), error: jest.fn() },
    user: { message: jest.fn() },
    warn: jest.fn(),
  },
}));
jest.mock('@server/services/PendingAgentMessageService', () => ({
  pendingAgentMessages: { enqueue: jest.fn() },
}));
jest.mock('@server/services/SocketService/handlers/chatPhases/detectStagnation', () => ({
  STAGNATION_POLICY: { window: 3, strikesToPass: 2, embeddingThreshold: 0.9 },
  checkReplyStagnation: (...a: unknown[]) => checkStagnationMock(...a),
}));
jest.mock('@server/services/settings', () => ({
  settingsService: { read: () => Promise.resolve(0.9) },
}));
jest.mock('@server/services/settings/categories/dispatch', () => ({
  dispatchSettings: { stagnationSimilarity: {} },
}));
jest.mock('@server/services/SocketService/handlers/chatPhases/mentionRouter', () => ({
  resolveAllModeTargets: jest.fn(),
  routeMentions: jest.fn(),
}));
jest.mock('@server/services/SocketService/handlers/chatPhases/utteranceMessages', () => ({
  persistUtterance: (...a: unknown[]) => persistUtteranceMock(...a),
  routeSpokenMentions: (...a: unknown[]) => routeSpokenMentionsMock(...a),
}));

import { handleFinalReply } from '@server/services/SocketService/handlers/chatPhases/finalReply';
import type {
  RunAgentTurnDeps,
  RunAgentTurnSharedState,
} from '@server/services/SocketService/handlers/chatPhases/types';

const ALPHA = 'test-agent-a';
const BETA = 'test-agent-b';

function makeInput(
  reply: string,
  opts: { runsThisDispatch: number; conversationRound?: number; priorReplies?: string[] }
) {
  const deps = {
    session: { threadId: 'thread-1' },
    sessionId: 'session-1',
    threadName: 'Test thread',
    meta: { clientId: 'client-1' },
    isGroup: true,
    dispatchMode: 'all',
    participantAgentIds: [ALPHA, BETA],
    previewMessage: (v: string) => v,
    wokenByMention: new Set<string>(),
    convBudget: { recordAgentTurn: jest.fn() },
    agentNameMap: new Map([
      [ALPHA, 'Alpha'],
      [BETA, 'Beta'],
    ]),
    agentRoleMap: new Map(),
  } as unknown as RunAgentTurnDeps;
  const shared = {
    recentRepliesByAgent: new Map<string, string[]>(
      opts.priorReplies ? [[ALPHA, [...opts.priorReplies]]] : []
    ),
    passedAgents: new Set<string>(),
    passKinds: new Map(),
    stagnationStrikes: new Map<string, number>(),
    agentDispatchCount: new Map([
      [ALPHA, opts.runsThisDispatch],
      [BETA, 1],
    ]),
    currentWaveResults: [],
    conversationRound: opts.conversationRound ?? 0,
  } as unknown as RunAgentTurnSharedState;
  const agent = {
    id: ALPHA,
    name: 'Alpha',
    role: 'assistant',
    provider: 'scripted',
    modelId: 'test-model',
  };
  const input = {
    deps,
    shared,
    replyAgentId: ALPHA,
    agent,
    runtimeAgent: agent,
    agentMessages: [],
    result: { reply, stopReason: 'end_turn', thinkingContent: '' },
    runId: 'run-1',
    budget: { contextWindowTokens: 200_000, maxOutputTokens: 8192 },
    startedAt: Date.now(),
    totalInputTokens: 100,
    totalOutputTokens: 5,
    runTokens: {
      billedInputTokens: 100,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      providerCalls: 1,
    },
    iterations: 1,
    fanOutAllModeMidRunMessage: jest.fn(),
  } as unknown as Parameters<typeof handleFinalReply>[0];
  return { input, shared };
}

const doneFrames = () =>
  wsBroadcast.mock.calls
    .map(([, event]) => event as { type?: string; payload?: Record<string, unknown> })
    .filter((event) => event.type === 'socket:done');

const postedContents = () =>
  persistUtteranceMock.mock.calls.map(([row]) => (row as { content: string }).content);

describe('handleFinalReply: pass detection inside one dispatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    persistUtteranceMock.mockResolvedValue('message-1');
    lintMock.mockResolvedValue({ content: '', issues: [] });
    checkStagnationMock.mockResolvedValue({ similar: false, similarity: 0, method: 'jaccard' });
  });

  it('suppresses a bare [PASS] from an agent a peer reply woke again in the first wave', async () => {
    const { input, shared } = makeInput('[PASS]', { runsThisDispatch: 2 });

    await handleFinalReply(input);

    // Not saved and not fanned out, so the peer is not woken by it.
    expect(persistUtteranceMock).not.toHaveBeenCalled();
    expect(routeSpokenMentionsMock).not.toHaveBeenCalled();
    expect(shared.passedAgents.has(ALPHA)).toBe(true);
    expect(shared.passKinds.get(ALPHA)).toBe('explicit');
    expect(shared.currentWaveResults).toEqual([{ agentId: ALPHA, passed: true, replyLength: 0 }]);
    expect(doneFrames()).toHaveLength(1);
    expect(doneFrames()[0]!.payload).toMatchObject({ agentId: ALPHA, passed: true, reply: '' });
  });

  it('posts the note without the token when a re-woken agent ends its reply with [PASS]', async () => {
    const { input, shared } = makeInput('Nothing more from me.\n\n[PASS]', {
      runsThisDispatch: 2,
    });

    await handleFinalReply(input);

    expect(postedContents()).toEqual(['Nothing more from me.']);
    expect(routeSpokenMentionsMock).toHaveBeenCalledTimes(1);
    expect(shared.passedAgents.has(ALPHA)).toBe(true);
  });

  it("posts a bare [PASS] as text on an agent's first run in the dispatch", async () => {
    const { input, shared } = makeInput('[PASS]', { runsThisDispatch: 1 });

    await handleFinalReply(input);

    expect(postedContents()).toEqual(['[PASS]']);
    expect(routeSpokenMentionsMock).toHaveBeenCalledTimes(1);
    expect(shared.passedAgents.has(ALPHA)).toBe(false);
  });

  it("keeps a trailing [PASS] in the text of an agent's first reply", async () => {
    const { input, shared } = makeInput('Here is my answer.\n\n[PASS]', { runsThisDispatch: 1 });

    await handleFinalReply(input);

    expect(postedContents()).toEqual(['Here is my answer.\n\n[PASS]']);
    expect(shared.passedAgents.has(ALPHA)).toBe(false);
    expect(shared.currentWaveResults).toMatchObject([{ agentId: ALPHA, passed: false }]);
  });

  it('suppresses a bare [PASS] on a later wave whatever the run count', async () => {
    const { input, shared } = makeInput('[PASS]', { runsThisDispatch: 1, conversationRound: 1 });

    await handleFinalReply(input);

    expect(persistUtteranceMock).not.toHaveBeenCalled();
    expect(shared.passedAgents.has(ALPHA)).toBe(true);
  });

  it('checks a re-woken agent for repetition in the first wave', async () => {
    checkStagnationMock.mockResolvedValue({ similar: true, similarity: 0.97, method: 'jaccard' });
    const { input, shared } = makeInput('Alpha take, once more.', {
      runsThisDispatch: 2,
      priorReplies: ['Alpha take.'],
    });

    await handleFinalReply(input);

    expect(checkStagnationMock).toHaveBeenCalledTimes(1);
    // One strike: the reply still posts and the agent stays in.
    expect(shared.stagnationStrikes.get(ALPHA)).toBe(1);
    expect(postedContents()).toEqual(['Alpha take, once more.']);
    expect(shared.passedAgents.has(ALPHA)).toBe(false);
  });

  it("does not check an agent's first run for repetition", async () => {
    const { input } = makeInput('Alpha take.', {
      runsThisDispatch: 1,
      priorReplies: ['Alpha take.'],
    });

    await handleFinalReply(input);

    expect(checkStagnationMock).not.toHaveBeenCalled();
  });
});
