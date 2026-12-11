import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentsApi } from './agents';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agentsApi.getHomeThread', () => {
  it('reads the agent’s home thread', async () => {
    const thread = {
      id: 'thread-home-1',
      title: 'Clio · Home thread',
      agentId: 'agent-1',
      unread: 2,
      lastMessageAt: '2026-12-10T10:00:00.000Z',
    };
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: { thread } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(agentsApi.getHomeThread('agent-1')).resolves.toEqual(thread);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
    expect(url).toMatch(/\/agents\/agent-1\/home-thread$/);
    expect(init?.method ?? 'GET').toBe('GET');
  });
});
