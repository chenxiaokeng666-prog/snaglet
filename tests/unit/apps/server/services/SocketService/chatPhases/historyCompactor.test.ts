/**
 * historyCompactor — the in-run adapter: it hands the run's replay to the compaction service and,
 * when the service folds, rewrites the run's list and fold state the way replay will next turn.
 */

import { describe, expect, it, jest } from '@jest/globals';
import type { ProviderMessage } from '@server/services/ProviderChatService';
import type { ReplayUnitSpan } from '@server/services/SocketService/handlers/chatPhases/replayAssembly';
import type { HistoryFoldState } from '@server/services/contextWindow/historyFold';
import type { ContextBudget } from '@server/services/contextWindow/budget';
import type { CompactResult } from '@server/services/compaction/compactionService';
import { createHistoryCompactor } from '@server/services/SocketService/handlers/chatPhases/historyCompactor';

const budget = { usableBudget: 100_000, tokenThreshold: 60_000 } as ContextBudget;
const key = (n: number) => ({ effectiveStart: `t${n}`, startAt: `t${n}`, sortId: `unit-${n}` });
const units = (): ReplayUnitSpan[] => [
  { key: key(1), end: 2 },
  { key: key(2), end: 3 },
  { key: key(3), end: 5 },
];
const messages = (): ProviderMessage[] =>
  Array.from({ length: 5 }, (_, i) => ({ role: 'user', content: `m${i}` }) as ProviderMessage);
const text = (m: ProviderMessage) => (typeof m.content === 'string' ? m.content : '');
const ctx = {
  threadId: 'thread-1',
  agentId: 'agent-1',
  agentName: 'Test Agent',
  abortSignal: new AbortController().signal,
};

const folded: CompactResult = {
  kind: 'compacted',
  record: { through: key(2), summary: 'NOTES', carryForward: null, foldedUnits: 2 },
  boundary: { unitCount: 2, endIndex: 3 },
  summaryMessage: { role: 'user', content: 'SUMMARY' },
  foldedUnitIds: ['unit-1', 'unit-2'],
  modelUsed: 'p/m',
};

describe('createHistoryCompactor', () => {
  it('passes the run to the service as an automatic compaction and applies the fold', async () => {
    const service = jest.fn(async (_req: unknown) => folded);
    const list = messages();
    const state: HistoryFoldState = { units: units(), compaction: null };

    const result = await createHistoryCompactor(ctx, service as never).compact({
      messages: list,
      state,
      splitIndex: 3,
      budget,
      carryForward: 'roster',
    });

    expect(result).toBe(folded);
    expect(service).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'thread-1',
        agentId: 'agent-1',
        reason: 'auto',
        run: expect.objectContaining({ splitIndex: 3, carryForward: 'roster' }),
      })
    );
    expect(list.map(text)).toEqual(['SUMMARY', 'm3', 'm4']);
    expect(state.units).toEqual([{ key: key(3), end: 3 }]);
    expect(state.compaction).toBe(folded.record);
  });

  it('changes nothing when the service does not fold', async () => {
    const service = jest.fn(async (_req: unknown) => ({
      kind: 'skipped' as const,
      reason: 'in-flight' as const,
    }));
    const list = messages();
    const state: HistoryFoldState = { units: units(), compaction: null };

    const result = await createHistoryCompactor(ctx, service as never).compact({
      messages: list,
      state,
      splitIndex: 3,
      budget,
    });

    expect(result.kind).toBe('skipped');
    expect(list).toHaveLength(5);
    expect(state.units).toEqual(units());
  });
});
