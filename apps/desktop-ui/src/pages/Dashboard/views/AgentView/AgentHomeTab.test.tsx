/**
 * AgentHomeTab — the agent page's Home tab: it reads the agent's one home
 * thread and shows it, with nothing to choose or start; a failed read offers
 * Retry.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnagletAgent } from '@snaglet/shared/types';
import type { HomeThreadSummary } from '@desktop/utils/api';

vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.stubEnv('VITE_APP_NAME', 'Snaglet');
});

const api = vi.hoisted(() => ({ getHomeThread: vi.fn() }));
vi.mock('@desktop/utils/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@desktop/utils/api')>();
  return {
    ...actual,
    agentsApi: {
      ...actual.agentsApi,
      getHomeThread: (agentId: string) => api.getHomeThread(agentId),
    },
  };
});

// The thread view has its own suites.
vi.mock('../HomeThreadView', () => ({
  HomeThreadView: ({ threadId, title }: { threadId: string; title?: string | null }) => (
    <div data-testid="home-thread-view" data-thread={threadId}>
      {title}
    </div>
  ),
}));

import { AgentHomeTab } from './AgentHomeTab';

const AGENT_ID = 'test-agent-a';

function makeAgent(over: Partial<SnagletAgent> = {}): SnagletAgent {
  return { id: AGENT_ID, name: 'Test Agent A', ...over } as unknown as SnagletAgent;
}

const HOME: HomeThreadSummary = {
  id: 'thread-home-a',
  title: 'Test Agent A · Home thread',
  agentId: AGENT_ID,
  unread: 0,
  lastMessageAt: null,
};

beforeEach(() => {
  api.getHomeThread.mockReset();
});

describe('AgentHomeTab', () => {
  it('shows the agent’s home thread', async () => {
    api.getHomeThread.mockResolvedValue(HOME);
    render(<AgentHomeTab agent={makeAgent()} />);

    const view = await screen.findByTestId('home-thread-view');
    expect(view).toHaveAttribute('data-thread', HOME.id);
    expect(view).toHaveTextContent(HOME.title);
    expect(api.getHomeThread).toHaveBeenCalledWith(AGENT_ID);
  });

  it('offers nothing to create or choose', async () => {
    api.getHomeThread.mockResolvedValue(HOME);
    render(<AgentHomeTab agent={makeAgent()} />);

    await screen.findByTestId('home-thread-view');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('a failed read names the agent and retries', async () => {
    api.getHomeThread.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(HOME);
    render(<AgentHomeTab agent={makeAgent()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t load Test Agent A’s home thread: offline'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByTestId('home-thread-view');
    expect(api.getHomeThread).toHaveBeenCalledTimes(2);
  });

  it('follows the agent when it changes', async () => {
    api.getHomeThread.mockResolvedValue(HOME);
    const { rerender } = render(<AgentHomeTab agent={makeAgent()} />);
    await screen.findByTestId('home-thread-view');

    const other = { ...HOME, id: 'thread-home-b', agentId: 'test-agent-b' };
    api.getHomeThread.mockResolvedValue(other);
    rerender(<AgentHomeTab agent={makeAgent({ id: 'test-agent-b', name: 'Test Agent B' })} />);
    await waitFor(() =>
      expect(screen.getByTestId('home-thread-view')).toHaveAttribute('data-thread', other.id)
    );
    expect(api.getHomeThread).toHaveBeenLastCalledWith('test-agent-b');
  });
});
