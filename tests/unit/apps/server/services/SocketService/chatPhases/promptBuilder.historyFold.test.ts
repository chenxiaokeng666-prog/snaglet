import { beforeEach, describe, expect, it, jest } from '@jest/globals';
/**
 * promptBuilder — a history fold end to end: the real compressMessages decides where to cut, the
 * real compaction service folds whole replay units into a persisted compaction (summarizer, store,
 * memory extraction, halt and socket stubbed), and the payload that goes to the model is built from
 * the rewritten list.
 */

const summarize = jest.fn<(args: unknown) => Promise<unknown>>();
const save = jest.fn<(args: unknown) => Promise<unknown>>();
const halt = jest.fn<(outcome: unknown, ctx: unknown) => Promise<unknown>>();
jest.mock('@server/services/summary/historyCompactionSummary', () => ({
  summarizeFoldedHistory: (args: unknown) => summarize(args),
}));
jest.mock('@server/services/compaction/compactionRecord', () => ({
  saveCompaction: (args: unknown) => save(args),
}));
jest.mock('@server/services/summary/memoryExtraction', () => ({
  extractMemoriesFromCompaction: async () => ({ saved: 0, proposed: 0, dropped: 0 }),
}));
jest.mock('@server/services/summary/summaryHalt', () => ({
  haltOnSummaryFailure: (outcome: unknown, ctx: unknown) => halt(outcome, ctx),
}));
jest.mock('@server/services/WebSocketService', () => ({
  wsService: { broadcastToChannel: jest.fn() },
}));
jest.mock('@server/config/localIntelligencePolicy', () => ({
  isAutomaticLocalIntelligenceEnabled: () => false,
}));

jest.mock('@server/services/settings', () => ({
  settingsService: { read: jest.fn(async () => 1_500) },
}));
jest.mock('@server/services/SocketService/handlers/chatHelpers', () => {
  const actual = jest.requireActual(
    '@server/services/SocketService/handlers/chatHelpers/toolResultCondense'
  );
  return {
    condenseProcessedToolResults: actual.condenseProcessedToolResults,
    logLlmPayload: jest.fn(),
  };
});
jest.mock('@server/config/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() },
}));

import type { SnagletAgent } from '@server/services/AgentService';
import type { ContextBudget } from '@server/services/ContextWindowService';
import type { ProviderMessage } from '@server/services/ProviderChatService';
import type { ReplayUnitSpan } from '@server/services/SocketService/handlers/chatPhases/replayAssembly';
import type { HistoryFoldState } from '@server/services/contextWindow/historyFold';
import { COMPACTION_SUMMARY_HEADER } from '@server/services/contextWindow/compactionMessage';
import { buildPromptMessagesForIteration } from '@server/services/SocketService/handlers/chatPhases/promptBuilder';
import { createHistoryCompactor } from '@server/services/SocketService/handlers/chatPhases/historyCompactor';
import { resetCompactionStateForTests } from '@server/services/compaction/compactionService';

const text = (m: ProviderMessage) => (typeof m.content === 'string' ? m.content : '');
// 14 one-message units, each about 100 tokens.
const LINE = 'word '.repeat(80);
const history = (): ProviderMessage[] =>
  Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `line ${i} ${LINE}`,
  })) as ProviderMessage[];
const spans = (): ReplayUnitSpan[] =>
  Array.from({ length: 14 }, (_, i) => ({
    key: { effectiveStart: `t${i}`, startAt: `t${i}`, sortId: `unit-${i}` },
    end: i + 1,
  }));

const budget = {
  provider: 'anthropic',
  modelId: 'test-model',
  usableBudget: 4_000,
  tokenThreshold: 800,
  minMessagesBeforeCompression: 4,
  maxSummaryChars: 3_500,
  tailMessages: 4,
} as unknown as ContextBudget;

beforeEach(() => {
  jest.clearAllMocks();
  resetCompactionStateForTests();
  summarize.mockResolvedValue({
    ok: true,
    text: 'MODEL NOTES about the folded lines.',
    modelUsed: 'anthropic/test',
    rolled: true,
  });
  save.mockImplementation(async (args) => ({ id: 'summary-1', ...(args as object) }));
  halt.mockResolvedValue(null);
});

async function build(opts: {
  list: ProviderMessage[];
  state: HistoryFoldState;
  compactor?: ReturnType<typeof createHistoryCompactor>;
  onHistoryFolded?: jest.Mock;
}) {
  const agent = {
    id: 'test-agent-a',
    name: 'Test Agent',
    systemPrompt: 'You help.',
  } as SnagletAgent;
  return buildPromptMessagesForIteration({
    agent,
    runtimeAgent: agent,
    agentMessages: opts.list as never,
    budget,
    isGroup: false,
    threadName: 'Test thread',
    threadId: 'thread-1',
    systemBlocks: [],
    toolRows: [],
    iteration: 0,
    compactionCarryForward: '[current roster: Test Agent · dispatch mode: solo]',
    currentRunBoundary: opts.list.length,
    historyCompactor: opts.compactor,
    historyFold: opts.compactor ? opts.state : undefined,
    onHistoryFolded: opts.onHistoryFolded,
  });
}

const compactor = () =>
  createHistoryCompactor({
    threadId: 'thread-1',
    agentId: 'test-agent-a',
    agentName: 'Test Agent',
    abortSignal: new AbortController().signal,
  });

describe('buildPromptMessagesForIteration with a history compactor', () => {
  it('drops native reasoning from the kept tail when earlier context is folded', async () => {
    const list = history();
    for (const message of list) {
      if (message.role === 'assistant')
        message.responses = {
          provider: 'openai',
          model: 'test-model',
          credentialId: null,
          contentHash: 'test-hash',
          reasoningTokens: 12,
          items: [
            {
              type: 'reasoning',
              id: 'rs_test',
              summary: [],
              encrypted_content: 'opaque-test-state',
            },
          ],
        };
    }
    const payload = await build({
      list,
      state: { units: spans(), compaction: null },
      compactor: compactor(),
    });
    expect(payload.map(text).join('\n')).toContain(COMPACTION_SUMMARY_HEADER);
    expect(JSON.stringify(payload)).not.toContain('opaque-test-state');
    expect(JSON.stringify(list)).not.toContain('opaque-test-state');
  });
  it('folds whole units, saves the cut, and sends the model summary instead of the folded lines', async () => {
    const list = history();
    const state: HistoryFoldState = { units: spans(), compaction: null };
    const onHistoryFolded = jest.fn();

    const payload = await build({ list, state, compactor: compactor(), onHistoryFolded });

    // The saved cut names a whole unit, and the summarizer read exactly the units it covers.
    const saved = save.mock.calls[0]![0] as {
      record: { through: { sortId: string }; foldedUnits: number };
    };
    const folded = (summarize.mock.calls[0]![0] as { folded: ProviderMessage[] }).folded;
    expect(saved.record.foldedUnits).toBe(folded.length);
    expect(saved.record.through.sortId).toBe(`unit-${folded.length - 1}`);

    // The model gets the model-written summary first, then the kept units: no gap, no overlap.
    expect(text(payload[0]!)).toContain(COMPACTION_SUMMARY_HEADER);
    expect(text(payload[0]!)).toContain('MODEL NOTES about the folded lines.');
    expect(text(payload[0]!)).toContain('[current roster: Test Agent · dispatch mode: solo]');
    const firstKept = folded.length;
    expect(text(payload[1]!).startsWith(`line ${firstKept} `)).toBe(true);
    expect(payload.map(text).join('\n')).not.toContain(`line ${firstKept - 1} `);

    // The list the run keeps is the rewritten one, and the caller is told how far it moved.
    expect(text(list[0]!)).toContain(COMPACTION_SUMMARY_HEADER);
    expect(list).toHaveLength(14 - folded.length + 1);
    expect(onHistoryFolded).toHaveBeenCalledWith(folded.length - 1);
  });

  it('falls back to the synthesized summary, and still sends, when the summarizer fails', async () => {
    summarize.mockResolvedValueOnce({
      ok: false,
      reason: 'generation-failed',
      detail: 'down',
      providerId: 'anthropic',
      modelId: 'test',
    });
    const list = history();
    const state: HistoryFoldState = { units: spans(), compaction: null };

    const payload = await build({ list, state, compactor: compactor() });

    expect(save).not.toHaveBeenCalled();
    expect(halt).toHaveBeenCalledTimes(1);
    expect(list).toHaveLength(14); // untouched
    expect(text(payload[0]!)).toContain('Historical context summary');
    expect(text(payload[0]!)).not.toContain('MODEL NOTES');
  });

  it('without a compactor it uses the synthesized summary of the span', async () => {
    const list = history();
    const payload = await build({ list, state: { units: [], compaction: null } });
    expect(text(payload[0]!)).toContain('Historical context summary');
    expect(list).toHaveLength(14);
  });
});
