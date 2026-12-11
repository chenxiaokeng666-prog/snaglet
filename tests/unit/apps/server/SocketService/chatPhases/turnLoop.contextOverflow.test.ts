/**
 * Runs the real prompt builder, compression and history compactor. The summarizer and the
 * compaction store are stubbed.
 */
const wsBroadcast = jest.fn();
const wsSend = jest.fn();
const runsCreate = jest.fn();
const runsMarkFailed = jest.fn();
const streamModelCallMock = jest.fn();
const assembleCtxMock = jest.fn();
const prepareCtxMock = jest.fn();
const dispatchToolCallsMock = jest.fn();
const handleFinalReplyMock = jest.fn();
const logActivityMock = jest.fn();
const resolveUtilityModelMock = jest.fn();
const generateUtilityTextMock = jest.fn();
const logsWarn = jest.fn();
const persistRunErrorMock = jest.fn();
const summarizeFoldedHistoryMock = jest.fn();
const saveCompactionMock = jest.fn();
const haltOnSummaryFailureMock = jest.fn();
const extractMemoriesMock = jest.fn(async () => ({ saved: 0, proposed: 0, dropped: 0 }));

jest.mock('@server/services/WebSocketService', () => ({
  wsService: {
    broadcastToChannel: (...a: unknown[]) => wsBroadcast(...a),
    sendToClient: (...a: unknown[]) => wsSend(...a),
  },
}));

jest.mock('@snaglet/db/tables/runs', () => ({
  Runs: {
    saveProviderReplay: jest.fn().mockResolvedValue(undefined),
    create: (...a: unknown[]) => runsCreate(...a),
    markFailed: (...a: unknown[]) => runsMarkFailed(...a),
  },
}));

jest.mock('@snaglet/db/tables/messages', () => ({
  Messages: { getLastByThread: jest.fn(), listAfter: jest.fn() },
}));

jest.mock('@snaglet/db/tables/agent_activity_log', () => ({
  AgentActivityLog: { logActivity: (...a: unknown[]) => logActivityMock(...a) },
}));

jest.mock('@server/services/ActiveRunTracker', () => ({
  activeRunTracker: {
    start: jest.fn(),
    noteProgress: jest.fn(),
    noteToolCall: jest.fn(),
    takeTurnSummary: jest.fn().mockReturnValue(null),
    finish: jest.fn(),
  },
}));

jest.mock('@server/services/PendingAgentMessageService', () => ({
  pendingAgentMessages: { enqueue: jest.fn(), clearAgent: jest.fn() },
}));

jest.mock('@server/services/LogsService', () => ({
  LogsService: {
    socket: { event: jest.fn(), error: jest.fn() },
    warn: (...a: unknown[]) => logsWarn(...a),
  },
}));

jest.mock('@server/config/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

// The status and typing emitters are stubbed. The real tool-result condenser runs.
jest.mock('@server/services/SocketService/handlers/chatHelpers', () => {
  const actual = jest.requireActual(
    '@server/services/SocketService/handlers/chatHelpers/toolResultCondense'
  );
  return {
    emitAgentStatus: jest.fn(),
    emitAgentTyping: jest.fn(),
    stripThinkingTags: (s: string) => ({ reply: s ?? '', thinking: '' }),
    condenseProcessedToolResults: actual.condenseProcessedToolResults,
    logLlmPayload: jest.fn(),
  };
});

jest.mock('@server/services/settings', () => ({
  settingsService: {
    read: jest.fn(async (def: { key?: string }) =>
      def?.key === 'tool_result_bulk_token_budget' ? 35_000 : 1_500
    ),
  },
}));

jest.mock('@server/services/SocketService/persistRunErrorMessage', () => ({
  persistRunErrorMessage: (...a: unknown[]) => persistRunErrorMock(...a),
  classifyRunError: () => 'model_failure',
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/contextAssembly', () => ({
  assembleAgentTurnContext: (...a: unknown[]) => assembleCtxMock(...a),
  prepareModelAttemptContext: (...a: unknown[]) => prepareCtxMock(...a),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/llmStream', () => ({
  streamModelCall: (...a: unknown[]) => streamModelCallMock(...a),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/finalReply', () => ({
  handleFinalReply: (...a: unknown[]) => handleFinalReplyMock(...a),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/midRunMessages', () => ({
  drainToolLoopMidRunMessages: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/toolDispatch', () => ({
  dispatchToolCalls: (...a: unknown[]) => dispatchToolCallsMock(...a),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/cacheFootprintTracker', () => ({
  estimateAbandonedCacheTokens: jest.fn(() => 0),
  recordCacheFootprint: jest.fn(),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/utteranceMessages', () => ({
  persistUtterance: jest.fn().mockResolvedValue('message-1'),
  routeSpokenMentions: jest.fn(),
}));

jest.mock('@server/services/SocketService/handlers/chatPhases/routeAllModeMidRunMessage', () => ({
  routeAllModeMidRunMessage: jest.fn(() => ({})),
  applyAllModeFanoutEffects: jest.fn(),
}));

jest.mock('@server/services/SocketService/outboundMessageLinter', () => ({
  lintWorkspaceReferencesInMessage: jest.fn().mockResolvedValue({ issues: [] }),
}));

jest.mock('@server/services/SocketService/voiceSession/voiceSessionRegistry', () => ({
  isThreadVoiceActive: jest.fn(() => false),
}));

jest.mock('@server/services/SocketService/voiceSession/voiceStreamEvents', () => ({
  emitVoiceDelta: jest.fn(),
}));

jest.mock('@server/services/SocketService/voiceSession/floorArbiter', () => ({
  acquireGenerationFloor: jest.fn().mockResolvedValue('acquired'),
  releaseGenerationFloor: jest.fn(),
  releaseGenerationFloorAfterPlayback: jest.fn(),
}));

jest.mock('@server/services/summary/UtilityModelResolver', () => ({
  resolveUtilityModel: (...a: unknown[]) => resolveUtilityModelMock(...a),
}));

jest.mock('@server/services/summary/generateUtilityText', () => ({
  generateUtilityText: (...a: unknown[]) => generateUtilityTextMock(...a),
}));

jest.mock('@server/services/summary/historyCompactionSummary', () => ({
  summarizeFoldedHistory: (...a: unknown[]) => summarizeFoldedHistoryMock(...a),
}));

jest.mock('@server/services/compaction/compactionRecord', () => ({
  ...jest.requireActual('@server/services/compaction/compactionRecord'),
  saveCompaction: (...a: unknown[]) => saveCompactionMock(...a),
}));

jest.mock('@server/services/summary/summaryHalt', () => ({
  ...jest.requireActual('@server/services/summary/summaryHalt'),
  haltOnSummaryFailure: (...a: unknown[]) => haltOnSummaryFailureMock(...a),
}));

jest.mock('@server/services/summary/memoryExtraction', () => ({
  extractMemoriesFromCompaction: (...a: unknown[]) => extractMemoriesMock(...(a as [])),
}));

import type { ContextBudget } from '@server/services/ContextWindowService';
import type { ProviderMessage } from '@server/services/ProviderChatService/types';
import type { ReplayUnitSpan } from '@server/services/SocketService/handlers/chatPhases/replayAssembly';
import { COMPACTION_SUMMARY_HEADER } from '@server/services/contextWindow/compactionMessage';
import { ContextOverflowError } from '@server/services/SocketService/handlers/chatPhases/contextOverflowRecovery';
import { runAgentTurnLoop } from '@server/services/SocketService/handlers/chatPhases/turnLoop';
import { resetEstimateRatios } from '@server/services/contextWindow/estimateCalibration';
import type {
  RunAgentTurnDeps,
  RunAgentTurnSharedState,
} from '@server/services/SocketService/handlers/chatPhases/types';

const THREAD_ID = 'thread-1111111111111-aaaaaaaa';
const AGENT_ID = 'test-agent-a';
const HISTORY_UNITS = 14;
// Each history message estimates to about 100 tokens.
const LINE = 'word '.repeat(80);
const TRIGGER = 'Now please summarize what we decided.';

// The estimate (about 1,500 tokens) sits far under the trigger, so nothing folds by itself.
const budget: ContextBudget = {
  provider: 'anthropic',
  modelId: 'test-model',
  contextWindowTokens: 16_000,
  effectiveContextWindowTokens: 16_000,
  safetyMarginPct: 0,
  maxOutputTokens: 200,
  modelMaxOutputTokens: null,
  systemPromptTokens: 0,
  toolCatalogTokens: 0,
  overheadTokens: 0,
  overheadFloored: false,
  usableBudget: 10_000,
  tokenThreshold: 7_500,
  minMessagesBeforeCompression: 6,
  maxSummaryChars: 3_500,
  cacheTtl: '1h',
};

/** The provider counted far more than the estimate: 2,600 real tokens against a 2,000 limit. */
const overflowError = () =>
  new Error(
    'prompt is too long: 2600 tokens > 2000 maximum ' +
      '[status=400, type=invalid_request_error, model=test-model]'
  );

function makeDeps(abortController = new AbortController()): RunAgentTurnDeps {
  return {
    session: { threadId: THREAD_ID },
    sessionId: 'session-1',
    threadId: THREAD_ID,
    threadName: 'Test Thread',
    clientId: 'client-1',
    meta: { clientId: 'client-1' },
    isGroup: false,
    participantAgentIds: [AGENT_ID],
    activeRunIds: new Set<string>(),
    previewMessage: (v: string) => v,
    toToolText: (v: unknown) => String(v),
    triggerMessageId: undefined,
    wokenByMention: new Set<string>(),
    startAgent: () => {},
    HARD_DISPATCH_CEILING: 10,
    dispatchSet: new Set<string>([AGENT_ID]),
    abortController,
    agentNameMap: new Map<string, string>([[AGENT_ID, 'Test Agent']]),
    effectiveParallelDispatch: false,
    dispatchMode: 'all',
    threadRuntimeConfig: null,
    softDispatchThreshold: 5,
    hardDispatchCeiling: 10,
    agentTimeoutMs: 120000,
    wsService: { broadcastToChannel: wsBroadcast, sendToClient: wsSend },
  } as unknown as RunAgentTurnDeps;
}

function makeShared(): RunAgentTurnSharedState {
  return {
    runningAgents: new Set<string>(),
    agentMentionQueues: new Map<string, string[]>(),
    agentDispatchCount: new Map<string, number>(),
    agentSoftThresholdNotified: new Set<string>(),
    passedAgents: new Set<string>(),
    passKinds: new Map(),
    recentRepliesByAgent: new Map<string, string[]>(),
    stagnationStrikes: new Map<string, number>(),
    currentWaveResults: [],
    tokenTotals: { input: 0, output: 0 },
    conversationRound: 0,
  } as unknown as RunAgentTurnSharedState;
}

const READY_CTX = () => ({
  status: 'ready' as const,
  agent: { id: AGENT_ID, name: 'Test Agent', systemPrompt: '', disableModelFallback: false },
  agentTools: [],
  toolAccess: { mode: 'all', allowList: [], denyList: [] },
  modelCandidates: [
    {
      provider_id: 'anthropic',
      model_id: 'test-model',
      credential_id: null,
      source: 'agent_default',
    },
  ],
  runtimeAgentTemplate: {
    id: AGENT_ID,
    name: 'Test Agent',
    provider: 'anthropic',
    modelId: 'test-model',
    credentialId: null,
    systemPrompt: '',
    disableModelFallback: false,
  },
  systemBlocks: [],
  turnContextData: '',
  startedAt: Date.now(),
});

/** Fourteen replayed one-message units, then the run's head: the trigger and the turn tail. */
const ATTEMPT_CTX = (overrides: Record<string, unknown> = {}) => {
  const history = Array.from({ length: HISTORY_UNITS }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `line ${i} ${LINE}`,
  })) as ProviderMessage[];
  const units: ReplayUnitSpan[] = Array.from({ length: HISTORY_UNITS }, (_, i) => ({
    key: { effectiveStart: `t${i}`, startAt: `t${i}`, sortId: `unit-${i}` },
    end: i + 1,
  }));
  return {
    toolRows: [],
    toolMap: new Map(),
    threadBlockedToolMap: new Map(),
    visibleToolIds: new Set<string>(),
    budget,
    agentMessages: [
      ...history,
      { role: 'user', content: TRIGGER },
      { role: 'user', content: '[turn context] coordinates', ephemeral: true },
    ] as ProviderMessage[],
    historyFold: { units, compaction: null },
    maxToolIterations: 40,
    shouldStreamThinking: false,
    compactionCarryForward: '',
    contextWatermark: null,
    currentRunBoundary: HISTORY_UNITS,
    visionAccessCandidate: null,
    ...overrides,
  };
};

type WsCall = [string, { type: string; payload: Record<string, unknown> }];
const broadcastsOf = (type: string): WsCall[] =>
  (wsBroadcast.mock.calls as WsCall[]).filter(([, msg]) => msg?.type === type);

/** Payload snapshots, one per model call. */
let payloads: ProviderMessage[][] = [];
const text = (m: ProviderMessage | undefined): string =>
  m && typeof m.content === 'string' ? m.content : '';

const finalResult = () => ({
  result: {
    reply: 'Done.',
    toolCalls: [],
    stopReason: 'end_turn',
    usage: { inputTokens: 1_200, outputTokens: 5 },
  },
  emittedTyping: false,
  latestThinking: '',
});

/** Rejects the first `rejections` model calls with `error()`, then answer. */
function provider(rejections: number, error: () => unknown = overflowError) {
  let calls = 0;
  streamModelCallMock.mockImplementation(
    async ({ messagesForAgent }: { messagesForAgent: ProviderMessage[] }) => {
      payloads.push([...messagesForAgent]);
      calls++;
      if (calls <= rejections) throw error();
      return finalResult();
    }
  );
}

beforeEach(() => {
  delete process.env.COMPACT_CONVERSATIONS;
  resetEstimateRatios();
  payloads = [];
  wsBroadcast.mockReset();
  wsSend.mockReset();
  runsCreate.mockReset().mockResolvedValue(undefined);
  runsMarkFailed.mockReset().mockResolvedValue(undefined);
  streamModelCallMock.mockReset();
  assembleCtxMock.mockReset().mockResolvedValue(READY_CTX());
  prepareCtxMock.mockReset().mockResolvedValue(ATTEMPT_CTX());
  dispatchToolCallsMock.mockReset().mockResolvedValue({ latestThinking: '' });
  handleFinalReplyMock.mockReset().mockResolvedValue(undefined);
  logActivityMock.mockReset().mockResolvedValue({});
  resolveUtilityModelMock.mockReset();
  generateUtilityTextMock.mockReset();
  logsWarn.mockReset();
  persistRunErrorMock.mockReset().mockResolvedValue(null);
  summarizeFoldedHistoryMock.mockReset().mockResolvedValue({
    ok: true,
    text: 'MODEL NOTES about the folded lines.',
    modelUsed: 'anthropic/test-summary-model',
  });
  saveCompactionMock.mockReset().mockResolvedValue(undefined);
  haltOnSummaryFailureMock.mockReset().mockResolvedValue(null);
  extractMemoriesMock.mockClear();
});

describe('turnLoop — a provider rejects the prompt as too long', () => {
  it('folds the history once, retries once, and finishes the turn', async () => {
    provider(1);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(saveCompactionMock).toHaveBeenCalledTimes(1);
    expect(extractMemoriesMock).toHaveBeenCalledTimes(1);
    expect(streamModelCallMock).toHaveBeenCalledTimes(2);

    // The retry carries the summary in place of the folded history, and still ends on the
    // request that started the run.
    const [rejected, retried] = payloads as [ProviderMessage[], ProviderMessage[]];
    expect(rejected).toHaveLength(HISTORY_UNITS + 2);
    expect(text(retried[0])).toContain(COMPACTION_SUMMARY_HEADER);
    expect(text(retried[0])).toContain('MODEL NOTES about the folded lines.');
    expect(retried.length).toBeLessThan(rejected.length);
    expect(retried.map(text)).toContain(TRIGGER);
    expect(retried.map(text).join('\n')).not.toContain('line 0 ');

    expect(handleFinalReplyMock).toHaveBeenCalledTimes(1);
    expect(runsCreate).toHaveBeenCalledTimes(1);
    expect(runsMarkFailed).not.toHaveBeenCalled();
    expect(persistRunErrorMock).not.toHaveBeenCalled();
    expect(broadcastsOf('socket:error')).toHaveLength(0);

    // Usage holds the accepted call alone: the rejected one billed nothing and is not counted.
    const { runTokens } = handleFinalReplyMock.mock.calls[0]![0] as {
      runTokens: { providerCalls: number; billedInputTokens: number; outputTokens: number };
    };
    expect(runTokens).toMatchObject({
      providerCalls: 1,
      billedInputTokens: 1_200,
      outputTokens: 5,
    });
  });

  it('logs a warning and clears the pending bubble', async () => {
    provider(1);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(logsWarn).toHaveBeenCalledWith(
      'context overflow: compacted the history to retry once',
      expect.objectContaining({ threadId: THREAD_ID, normalTrigger: 7_500 })
    );
    expect(broadcastsOf('socket:agent:stream:retry')).toHaveLength(1);
  });

  it('folds to half the rejected size', async () => {
    provider(
      1,
      () =>
        new Error(
          'Codex request failed (400): Your input exceeds the context window of this model. ' +
            'Please adjust your input and try again. (context_length_exceeded)'
        )
    );

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(streamModelCallMock).toHaveBeenCalledTimes(2);
    expect(handleFinalReplyMock).toHaveBeenCalledTimes(1);
    const { estimateSessionTokens } = jest.requireActual('@server/services/TokenEstimator');
    const retried = estimateSessionTokens(payloads[1]!, '', 'anthropic', 'test-model') as number;
    const rejected = estimateSessionTokens(payloads[0]!, '', 'anthropic', 'test-model') as number;
    expect(retried).toBeLessThanOrEqual(rejected / 2);
  });

  it('fails the turn with a message a person can act on when the retry is rejected too', async () => {
    provider(5);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(streamModelCallMock).toHaveBeenCalledTimes(2);
    expect(handleFinalReplyMock).not.toHaveBeenCalled();

    expect(runsMarkFailed).toHaveBeenCalledTimes(1);
    const errors = broadcastsOf('socket:error');
    expect(errors).toHaveLength(1);
    const message = String(errors[0]![1].payload.message);
    expect(message).toContain("too large for the model's context window");
    expect(message).toContain('start a new thread');
    expect(message).toContain('The provider said: prompt is too long: 2600 tokens > 2000');

    expect(persistRunErrorMock).toHaveBeenCalledTimes(1);
    const persisted = persistRunErrorMock.mock.calls[0]![0] as { rawError: ContextOverflowError };
    expect(persisted.rawError).toBeInstanceOf(ContextOverflowError);
  });

  it('allows one forced fold per model attempt, even when a later call overflows', async () => {
    // Call 1 is rejected, the retry asks for a tool, and the call after the tool is rejected.
    let calls = 0;
    streamModelCallMock.mockImplementation(
      async ({ messagesForAgent }: { messagesForAgent: ProviderMessage[] }) => {
        payloads.push([...messagesForAgent]);
        calls++;
        if (calls !== 2) throw overflowError();
        return {
          result: {
            reply: '',
            toolCalls: [{ id: 'call-1', name: 'action', input: { tool: 'file_read' } }],
            stopReason: 'tool_use',
            usage: { inputTokens: 1_200, outputTokens: 5 },
          },
          emittedTyping: false,
          latestThinking: '',
        };
      }
    );
    dispatchToolCallsMock.mockImplementation(
      async (input: { agentMessages: ProviderMessage[] }) => {
        input.agentMessages.push({
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'ok' }],
        });
        return { latestThinking: '' };
      }
    );

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(3);
    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(runsMarkFailed).toHaveBeenCalledTimes(1);
    expect(String(broadcastsOf('socket:error')[0]![1].payload.message)).toContain(
      "too large for the model's context window"
    );
  });

  it('does not retry when nothing can fold', async () => {
    // A fresh thread: the whole payload is the run's own head.
    prepareCtxMock.mockResolvedValue(
      ATTEMPT_CTX({
        agentMessages: [
          { role: 'user', content: `Read this: ${'data '.repeat(2_000)}` },
          { role: 'user', content: '[turn context] coordinates', ephemeral: true },
        ],
        historyFold: { units: [], compaction: null },
        currentRunBoundary: 0,
      })
    );
    provider(5);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(1);
    expect(summarizeFoldedHistoryMock).not.toHaveBeenCalled();
    expect(runsMarkFailed).toHaveBeenCalledTimes(1);
    const message = String(broadcastsOf('socket:error')[0]![1].payload.message);
    expect(message).toContain('compacting its history did not make it fit');
  });

  it('still retries on a digest when the summary model fails, and raises the summary halt', async () => {
    summarizeFoldedHistoryMock.mockResolvedValue({ ok: false, reason: 'no-model' });
    provider(1);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(haltOnSummaryFailureMock).toHaveBeenCalledTimes(1);
    expect(saveCompactionMock).not.toHaveBeenCalled();
    expect(streamModelCallMock).toHaveBeenCalledTimes(2);
    expect(payloads[1]!.length).toBeLessThan(payloads[0]!.length);
    expect(handleFinalReplyMock).toHaveBeenCalledTimes(1);
    expect(runsMarkFailed).not.toHaveBeenCalled();
  });

  it('honors a stop pressed while the fold is summarizing', async () => {
    const abortController = new AbortController();
    summarizeFoldedHistoryMock.mockImplementation(async () => {
      abortController.abort();
      throw new DOMException('run aborted during context compaction', 'AbortError');
    });
    provider(1);

    await runAgentTurnLoop(makeDeps(abortController), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(1);
    expect(handleFinalReplyMock).not.toHaveBeenCalled();
    expect(broadcastsOf('socket:error')).toHaveLength(0);
    expect(broadcastsOf('socket:chat:aborted')).toHaveLength(1);
    expect(runsMarkFailed).toHaveBeenCalledTimes(1);
    expect(runsMarkFailed.mock.calls[0]![1]).toBe('Aborted by user');
  });

  it('honors a stop pressed during the retry', async () => {
    const abortController = new AbortController();
    let calls = 0;
    streamModelCallMock.mockImplementation(async () => {
      calls++;
      if (calls === 1) throw overflowError();
      abortController.abort();
      throw new DOMException('aborted', 'AbortError');
    });

    await runAgentTurnLoop(makeDeps(abortController), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(2);
    expect(broadcastsOf('socket:error')).toHaveLength(0);
    expect(broadcastsOf('socket:chat:aborted')).toHaveLength(1);
    expect(runsMarkFailed.mock.calls[0]![1]).toBe('Aborted by user');
  });

  it('does not fold for a rejection that arrives after the run was stopped', async () => {
    const abortController = new AbortController();
    streamModelCallMock.mockImplementation(async () => {
      abortController.abort();
      throw overflowError();
    });

    await runAgentTurnLoop(makeDeps(abortController), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(1);
    expect(summarizeFoldedHistoryMock).not.toHaveBeenCalled();
  });

  it('leaves an ordinary provider error alone: no fold, no retry', async () => {
    provider(5, () => new Error('OpenAI request failed (401): invalid api key'));

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(1);
    expect(summarizeFoldedHistoryMock).not.toHaveBeenCalled();
    expect(runsMarkFailed).toHaveBeenCalledTimes(1);
    expect(String(broadcastsOf('socket:error')[0]![1].payload.message)).toContain(
      'invalid api key'
    );
  });
});

describe('turnLoop — the provider counts more tokens than the estimate', () => {
  // The estimate (about 1,500) is under this trigger; the provider's count of 6,000 is over it.
  const tightBudget: ContextBudget = { ...budget, usableBudget: 6_000, tokenThreshold: 4_000 };
  const reply = (toolCalls: unknown[]) => ({
    result: {
      reply: toolCalls.length > 0 ? '' : 'Done.',
      toolCalls,
      stopReason: toolCalls.length > 0 ? 'tool_use' : 'end_turn',
      usage: { inputTokens: 6_000, outputTokens: 5 },
    },
    emittedTyping: false,
    latestThinking: '',
  });
  const record = (replies: Array<ReturnType<typeof reply>>) => {
    let calls = 0;
    streamModelCallMock.mockImplementation(
      async ({ messagesForAgent }: { messagesForAgent: ProviderMessage[] }) => {
        payloads.push([...messagesForAgent]);
        return replies[calls++]!;
      }
    );
  };

  it('compacts before the next call in the same run', async () => {
    prepareCtxMock.mockResolvedValue(ATTEMPT_CTX({ budget: tightBudget }));
    record([reply([{ id: 'call-1', name: 'action', input: { tool: 'file_read' } }]), reply([])]);
    dispatchToolCallsMock.mockImplementation(
      async (input: { agentMessages: ProviderMessage[] }) => {
        input.agentMessages.push({
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'ok' }],
        });
        return { latestThinking: '' };
      }
    );

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(streamModelCallMock).toHaveBeenCalledTimes(2);
    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(text(payloads[0]![0])).not.toContain(COMPACTION_SUMMARY_HEADER);
    expect(text(payloads[1]![0])).toContain(COMPACTION_SUMMARY_HEADER);
    expect(runsMarkFailed).not.toHaveBeenCalled();
  });

  it('compacts before the first call of the next turn in the thread', async () => {
    prepareCtxMock.mockImplementation(async () => ATTEMPT_CTX({ budget: tightBudget }));
    record([reply([]), reply([])]);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);
    expect(summarizeFoldedHistoryMock).not.toHaveBeenCalled();

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);
    expect(summarizeFoldedHistoryMock).toHaveBeenCalledTimes(1);
    expect(text(payloads[1]![0])).toContain(COMPACTION_SUMMARY_HEADER);
  });

  it('leaves the trigger alone when the provider reports no count', async () => {
    prepareCtxMock.mockImplementation(async () => ATTEMPT_CTX({ budget: tightBudget }));
    const silent = reply([]);
    silent.result.usage = { inputTokens: 0, outputTokens: 0 };
    record([silent, reply([])]);

    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);
    await runAgentTurnLoop(makeDeps(), makeShared(), AGENT_ID);

    expect(summarizeFoldedHistoryMock).not.toHaveBeenCalled();
  });
});
