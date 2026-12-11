/**
 * compactionService — the one compaction (the fold), for every caller. The summarizer, the store,
 * memory extraction, the halt and the socket are stubbed; the fold planning is real.
 */

import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const summarize = jest.fn<(args: unknown) => Promise<unknown>>();
const save = jest.fn<(args: unknown) => Promise<unknown>>();
const extract = jest.fn<(args: unknown) => Promise<unknown>>();
const halt = jest.fn<(outcome: unknown, ctx: unknown) => Promise<unknown>>();
const broadcast = jest.fn();
const buildReplay = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let compactionEnabled = true;

jest.mock('@server/config/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() },
}));
jest.mock('@server/config/conversationCompactionPolicy', () => ({
  isConversationCompactionEnabled: () => compactionEnabled,
}));
jest.mock('@server/config/localIntelligencePolicy', () => ({
  isAutomaticLocalIntelligenceEnabled: () => false,
}));
jest.mock('@server/services/summary/historyCompactionSummary', () => ({
  summarizeFoldedHistory: (args: unknown) => summarize(args),
}));
jest.mock('@server/services/compaction/compactionRecord', () => ({
  saveCompaction: (args: unknown) => save(args),
}));
jest.mock('@server/services/summary/memoryExtraction', () => ({
  extractMemoriesFromCompaction: (args: unknown) => extract(args),
}));
jest.mock('@server/services/summary/summaryHalt', () => ({
  haltOnSummaryFailure: (outcome: unknown, ctx: unknown) => halt(outcome, ctx),
}));
jest.mock('@server/services/WebSocketService', () => ({
  wsService: { broadcastToChannel: (...a: unknown[]) => broadcast(...a) },
}));
jest.mock('@server/services/AgentService', () => ({
  agentService: { get: async (id: string) => ({ id, name: 'Test Agent', provider: 'p' }) },
}));
jest.mock('@snaglet/db/tables/threads', () => ({
  Threads: { getEffectiveModel: async () => ({ providerId: 'p', modelId: 'm' }) },
}));
jest.mock('@server/services/contextWindow/budget', () => ({
  resolveContextBudget: async () => ({ usableBudget: 100_000, tokenThreshold: 60_000 }),
}));
jest.mock('@server/services/SocketService/handlers/chatPhases/replayLoader', () => ({
  buildReplayPayload: (...a: unknown[]) => buildReplay(...a),
}));

import type { ProviderMessage } from '@server/services/ProviderChatService';
import type { ContextBudget } from '@server/services/contextWindow/budget';
import type { HistoryFoldState } from '@server/services/contextWindow/historyFold';
import {
  compact,
  manualSplitIndex,
  resetCompactionStateForTests,
} from '@server/services/compaction/compactionService';
import { COMPACTION_SUMMARY_HEADER } from '@server/services/contextWindow/compactionMessage';

const THREAD = 'thread-1';
const AGENT = 'agent-1';
const budget = { usableBudget: 100_000, tokenThreshold: 60_000 } as ContextBudget;
const key = (n: number) => ({ effectiveStart: `t${n}`, startAt: `t${n}`, sortId: `unit-${n}` });
const messages = (n = 5): ProviderMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: 'user', content: `m${i}` }) as ProviderMessage);
// 3 units over 5 messages: [m0 m1] [m2] [m3 m4].
const state = (): HistoryFoldState => ({
  units: [
    { key: key(1), end: 2 },
    { key: key(2), end: 3 },
    { key: key(3), end: 5 },
  ],
  compaction: null,
});
const run = (over: Partial<Parameters<typeof compact>[0]['run']> = {}) => ({
  messages: messages(),
  state: state(),
  splitIndex: 3,
  budget,
  carryForward: '[current roster: Test Agent]',
  ...over,
});
const text = (m: ProviderMessage) => (typeof m.content === 'string' ? m.content : '');
const eventTypes = () => broadcast.mock.calls.map((c) => (c[1] as { type: string }).type);
const compactionEvents = () => eventTypes().filter((t) => t.startsWith('socket:thread:compact'));

beforeEach(() => {
  jest.clearAllMocks();
  resetCompactionStateForTests();
  compactionEnabled = true;
  summarize.mockResolvedValue({ ok: true, text: 'NOTES', modelUsed: 'p/m', rolled: true });
  save.mockImplementation(async (args) => ({
    id: 'summary-1',
    threadId: THREAD,
    ...(args as object),
  }));
  extract.mockResolvedValue({ saved: 2, proposed: 0, dropped: 0 });
  halt.mockResolvedValue(null);
});

describe('compact', () => {
  it('auto: folds the whole units before the split and returns the fold without touching the list', async () => {
    const list = messages();
    const result = await compact({
      threadId: THREAD,
      agentId: AGENT,
      reason: 'auto',
      run: run({ messages: list }),
    });

    expect(result.kind).toBe('compacted');
    if (result.kind !== 'compacted') return;
    expect(result.boundary).toEqual({ unitCount: 2, endIndex: 3 });
    expect(result.record).toMatchObject({ through: key(2), summary: 'NOTES', foldedUnits: 2 });
    expect(text(result.summaryMessage)).toContain(COMPACTION_SUMMARY_HEADER);
    expect(text(result.summaryMessage)).toContain('[current roster: Test Agent]');
    expect(list).toHaveLength(5);
    const summarized = (summarize.mock.calls[0]![0] as { folded: ProviderMessage[] }).folded;
    expect(summarized.map(text)).toEqual(['m0', 'm1', 'm2']);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: THREAD, agentId: AGENT, modelUsed: 'p/m' })
    );
    expect(compactionEvents()).toEqual(['socket:thread:compacting', 'socket:thread:compacted']);
  });

  it('mines memories from the folded units only, and announces what was saved', async () => {
    await compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() });
    expect(extract).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: THREAD,
        agentId: AGENT,
        foldedUnitIds: ['unit-1', 'unit-2'],
      })
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(eventTypes()).toContain('socket:thread:memory-extraction');
  });

  it('manual: folds the replay the next turn would send, all but the newest unit', async () => {
    buildReplay.mockResolvedValue({
      messages: messages(),
      units: state().units,
      compaction: null,
      watermark: null,
    });
    const result = await compact({ threadId: THREAD, agentId: AGENT, reason: 'manual' });

    expect(buildReplay).toHaveBeenCalledWith(
      THREAD,
      AGENT,
      expect.anything(),
      expect.any(Function)
    );
    expect(result.kind).toBe('compacted');
    if (result.kind !== 'compacted') return;
    expect(result.boundary.unitCount).toBe(2);
    expect(extract).toHaveBeenCalledWith(
      expect.objectContaining({ foldedUnitIds: ['unit-1', 'unit-2'] })
    );
    const compacted = broadcast.mock.calls.find(
      (c) => (c[1] as { type: string }).type === 'socket:thread:compacted'
    )![1] as { payload: unknown };
    expect(compacted.payload).toMatchObject({ reason: 'manual', foldedUnits: 2 });
  });

  it('rolls the earlier fold into the new summary', async () => {
    const prior = { through: key(0), summary: 'EARLIER', foldedUnits: 4 };
    const list = [{ role: 'user', content: 'summary msg' } as ProviderMessage, ...messages(4)];
    const result = await compact({
      threadId: THREAD,
      agentId: AGENT,
      reason: 'auto',
      run: run({
        messages: list,
        state: {
          compaction: prior,
          units: [
            { key: key(1), end: 3 },
            { key: key(2), end: 5 },
          ],
        },
      }),
    });
    expect(result).toMatchObject({ kind: 'compacted', record: { foldedUnits: 5 } });
    const args = summarize.mock.calls[0]![0] as { folded: ProviderMessage[]; priorSummary: string };
    expect(args.folded.map(text)).toEqual(['m0', 'm1']);
    expect(args.priorSummary).toBe('EARLIER');
  });

  it('two calls at the same moment: one folds, the other is skipped in flight', async () => {
    let release!: () => void;
    summarize.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, text: 'NOTES', modelUsed: 'p/m', rolled: true });
        })
    );
    const first = compact({ threadId: THREAD, agentId: AGENT, reason: 'manual', run: run() });
    const second = compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() });

    await expect(second).resolves.toEqual({ kind: 'skipped', reason: 'in-flight' });
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await expect(first).resolves.toMatchObject({ kind: 'compacted' });
    expect(save).toHaveBeenCalledTimes(1);
    // The claim is released after the fold.
    await expect(
      compact({ threadId: THREAD, agentId: AGENT, reason: 'manual', run: run() })
    ).resolves.toMatchObject({ kind: 'compacted' });
  });

  it('another agent in the same thread is not blocked', async () => {
    const [a, b] = await Promise.all([
      compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() }),
      compact({ threadId: THREAD, agentId: 'agent-2', reason: 'auto', run: run() }),
    ]);
    expect(a.kind).toBe('compacted');
    expect(b.kind).toBe('compacted');
  });

  it('skips when no whole unit sits before the split', async () => {
    const result = await compact({
      threadId: THREAD,
      agentId: AGENT,
      reason: 'auto',
      run: run({ splitIndex: 1 }),
    });
    expect(result).toEqual({ kind: 'skipped', reason: 'nothing-to-fold' });
    expect(summarize).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('skips when conversation compaction is turned off', async () => {
    compactionEnabled = false;
    const result = await compact({
      threadId: THREAD,
      agentId: AGENT,
      reason: 'manual',
      run: run(),
    });
    expect(result).toEqual({ kind: 'skipped', reason: 'disabled' });
    expect(summarize).not.toHaveBeenCalled();
  });

  it('raises the halt and saves nothing when the summarizer fails', async () => {
    summarize.mockResolvedValueOnce({
      ok: false,
      reason: 'generation-failed',
      detail: '404 model not found',
      providerId: 'p',
      modelId: 'retired',
    });
    halt.mockResolvedValueOnce({ kind: 'model-failing' });
    const result = await compact({
      threadId: THREAD,
      agentId: AGENT,
      reason: 'manual',
      agentName: 'Test Agent',
      run: run(),
    });

    expect(result).toMatchObject({
      kind: 'failed',
      reason: 'generation-failed',
      halt: { kind: 'model-failing' },
    });
    expect(halt).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        reason: 'generation-failed',
        modelId: 'retired',
      }),
      { threadId: THREAD, agentId: AGENT, agentName: 'Test Agent' }
    );
    expect(save).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
    // The avatar still stops showing the compaction.
    expect(compactionEvents()).toEqual(['socket:thread:compacting', 'socket:thread:compacted']);
  });

  it('does not persist an empty summary', async () => {
    summarize.mockResolvedValueOnce({ ok: true, text: '  ', modelUsed: 'p/m', rolled: true });
    const result = await compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() });
    expect(result).toEqual({ kind: 'skipped', reason: 'nothing-to-fold' });
    expect(save).not.toHaveBeenCalled();
  });

  it('reports an unsaved fold as skipped, so the run keeps its list', async () => {
    save.mockRejectedValueOnce(new Error('db down'));
    const result = await compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() });
    expect(result).toEqual({ kind: 'skipped', reason: 'not-saved' });
    expect(extract).not.toHaveBeenCalled();
  });

  it('lets a stopped run through', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      compact({
        threadId: THREAD,
        agentId: AGENT,
        reason: 'auto',
        run: run({ abortSignal: controller.signal }),
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    // A stopped run does not hold the claim.
    await expect(
      compact({ threadId: THREAD, agentId: AGENT, reason: 'auto', run: run() })
    ).resolves.toMatchObject({ kind: 'compacted' });
  });
});

describe('manualSplitIndex', () => {
  it('folds everything but the newest unit', () => {
    expect(manualSplitIndex(state().units)).toBe(3);
  });
  it('folds nothing with a single unit', () => {
    expect(manualSplitIndex([{ key: key(1), end: 2 }])).toBe(0);
  });
});
