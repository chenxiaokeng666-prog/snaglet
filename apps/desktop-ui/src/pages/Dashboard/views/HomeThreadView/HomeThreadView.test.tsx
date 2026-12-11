/**
 * HomeThreadView — an agent's home thread in the detail pane: chat bubbles with
 * each author's avatar and name, a composer that sends through the normal chat
 * path, read marking on open and on arrival, Clear and Fork (never Delete),
 * and closing when the agent is deleted.
 *
 * The realtime transcript (`useChatStream`) and the rich composer are stubbed;
 * the message list is the real shared component.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnagletAgent } from '@snaglet/shared/types';
import type { ThreadMessage } from '@desktop/utils/api';
import type { UseChatStreamResult } from '../ChatView/hooks/types';

vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.stubEnv('VITE_APP_NAME', 'Snaglet');
});

const api = vi.hoisted(() => ({
  listParticipants: vi.fn(),
  markRead: vi.fn(),
  listAgents: vi.fn(),
  getUser: vi.fn(),
  fork: vi.fn(),
}));
vi.mock('@desktop/utils/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@desktop/utils/api')>();
  return {
    ...actual,
    agentsApi: { ...actual.agentsApi, list: (...a: unknown[]) => api.listAgents(...a) },
    userProfileApi: { ...actual.userProfileApi, get: () => api.getUser() },
    threadsApi: {
      ...actual.threadsApi,
      listParticipants: (threadId: string) => api.listParticipants(threadId),
      markRead: (threadId: string) => api.markRead(threadId),
      fork: (threadId: string, body: unknown) => api.fork(threadId, body),
    },
  };
});

// Fork dialog's project picker and the success toast / open-thread wiring.
const projectList = vi.hoisted(() => ({ projects: [] as unknown[], error: null as string | null }));
vi.mock('@desktop/features/database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@desktop/features/database')>()),
  useProjectList: () => ({ ...projectList, loading: false, reload: vi.fn() }),
}));
const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@desktop/utils/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@desktop/utils/toast')>()),
  showToast: (...a: unknown[]) => toast.show(...a),
}));
const openThread = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@desktop/utils/openThread', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@desktop/utils/openThread')>()),
  requestOpenThread: (...a: unknown[]) => openThread.request(...a),
}));

const stream = vi.hoisted(() => ({ current: null as UseChatStreamResult | null }));
vi.mock('../ChatView/hooks/useChatStream', () => ({
  useChatStream: () => stream.current,
}));
vi.mock('../ChatView/Composer/Composer', () => ({
  Composer: ({ onSubmit }: { onSubmit?: (text: string) => void }) => (
    <button type="button" data-testid="home-composer" onClick={() => onSubmit?.('hello')}>
      composer
    </button>
  ),
}));

// The avatar row above the composer has its own suite (HomeThreadView.avatars.test.tsx).
vi.mock('../ChatView/ThreadAvatars/ThreadAvatars', () => ({ ThreadAvatars: () => null }));

import { emitLibraryEvent } from '@desktop/utils/workspaceEvents';
import { HomeThreadView } from './HomeThreadView';

const THREAD = 'thread-home-1111111111111-aaaaaaaaa';
const AGENT_A = 'test-agent-a';

function agent(id: string, name: string): SnagletAgent {
  return { id, name, archived: false, archivedAt: null } as unknown as SnagletAgent;
}

function message(over: Partial<ThreadMessage> & { id: string }): ThreadMessage {
  return {
    threadId: THREAD,
    role: 'assistant',
    agentId: AGENT_A,
    content: `text of ${over.id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    messageType: 'message',
    ...over,
  };
}

function chatStream(over: Partial<UseChatStreamResult> = {}): UseChatStreamResult {
  return {
    messages: [],
    activities: new Map(),
    agentStatuses: new Map(),
    memoryExtractions: [],
    ready: true,
    loading: false,
    historyError: null,
    retryHistory: vi.fn(),
    working: false,
    currentWave: null,
    participantCount: 1,
    participantAgentIds: [AGENT_A],
    refetchParticipants: vi.fn(async () => undefined),
    sendMessage: vi.fn(),
    stopGeneration: vi.fn(),
    stopAgentGeneration: vi.fn(),
    pendingClarification: null,
    respondToClarification: vi.fn(),
    pendingToolConfirmations: [],
    respondToToolConfirmation: vi.fn(),
    hasMoreOlder: false,
    hasMoreNewer: false,
    paginating: false,
    pageError: null,
    loadOlder: vi.fn(async () => undefined),
    loadNewer: vi.fn(async () => undefined),
    initialFocusMessageId: null,
    initialFocusRequestId: null,
    initialFocusIsNavigation: false,
    dispatchHint: null,
    clearDispatchHint: vi.fn(),
    lastSendError: null,
    clearSendError: vi.fn(),
    ...over,
  } as UseChatStreamResult;
}

beforeEach(() => {
  vi.clearAllMocks();
  stream.current = chatStream();
  api.listParticipants.mockResolvedValue([]);
  api.markRead.mockResolvedValue(null);
  api.listAgents.mockResolvedValue([agent(AGENT_A, 'Test Agent A')]);
  api.getUser.mockResolvedValue({ id: 'user-1', name: 'Test User' });
  projectList.projects = [];
  projectList.error = null;
  api.fork.mockResolvedValue({ id: 'thread-forked-1', title: 'Forked', kind: 'chat' });
});

it('the header offers Clear (opens the clear dialog), not Trim older messages', async () => {
  render(<HomeThreadView threadId={THREAD} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Clear' }));
  expect(await screen.findByRole('button', { name: 'Clear thread' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Trim older messages' })).toBeNull();
});

describe('HomeThreadView', () => {
  it('has a composer that sends through the normal chat path', async () => {
    render(<HomeThreadView threadId={THREAD} />);

    const composer = await screen.findByTestId('home-composer');
    // The normal chat send: the agent wakes in its home thread.
    fireEvent.click(composer);
    expect(stream.current?.sendMessage).toHaveBeenCalledWith('hello');
  });

  it('uses the streamed participants without fetching them again', async () => {
    stream.current = chatStream({ participantAgentIds: [] });
    const view = render(<HomeThreadView threadId={THREAD} title="Cached title" />);
    expect(screen.getByRole('heading', { name: 'Cached title' })).toBeInTheDocument();
    stream.current = chatStream();
    view.rerender(<HomeThreadView threadId={THREAD} title="Cached title" />);
    expect(
      await screen.findByRole('heading', { name: 'Test Agent A · Home thread' })
    ).toBeInTheDocument();
    expect(api.listParticipants).not.toHaveBeenCalled();
  });

  it('shows participant-load failures from the chat stream and retries', async () => {
    stream.current = chatStream({ historyError: 'Could not load participants' });
    render(<HomeThreadView threadId={THREAD} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load participants');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(stream.current?.retryHistory).toHaveBeenCalledOnce();
  });

  it('marks read only once the history has loaded, once per stored message', async () => {
    stream.current = chatStream({ loading: true });
    const view = render(<HomeThreadView threadId={THREAD} />);
    await waitFor(() => expect(api.listAgents).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.markRead).not.toHaveBeenCalled();

    stream.current = chatStream({ messages: [message({ id: 'message-1' })] });
    view.rerender(<HomeThreadView threadId={THREAD} />);
    await waitFor(() => expect(api.markRead).toHaveBeenCalledTimes(1));

    // A re-render, or a history reload, with nothing new stored: no new call.
    stream.current = chatStream({ messages: [message({ id: 'message-1' })], loading: true });
    view.rerender(<HomeThreadView threadId={THREAD} />);
    stream.current = chatStream({ messages: [message({ id: 'message-1' })] });
    view.rerender(<HomeThreadView threadId={THREAD} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.markRead).toHaveBeenCalledTimes(1);

    stream.current = chatStream({
      messages: [message({ id: 'message-1' }), message({ id: 'message-2' })],
    });
    view.rerender(<HomeThreadView threadId={THREAD} />);
    await waitFor(() => expect(api.markRead).toHaveBeenCalledTimes(2));
  });

  it('shows each message as a bubble with its author’s avatar and name', async () => {
    stream.current = chatStream({
      messages: [
        message({ id: 'message-1', content: 'hello from the agent' }),
        message({ id: 'message-2', role: 'user', agentId: null, content: 'hello back' }),
      ],
    });
    render(<HomeThreadView threadId={THREAD} />);

    const agentRow = (await screen.findByText('hello from the agent')).closest<HTMLElement>(
      '[data-message-id]'
    );
    const userRow = screen.getByText('hello back').closest<HTMLElement>('[data-message-id]');
    await waitFor(() => expect(within(agentRow!).getByText(/test agent a/i)).toBeInTheDocument());
    expect(within(agentRow!).getByTestId('party-avatar')).toHaveAttribute('data-kind', 'agent');
    await waitFor(() => expect(within(userRow!).getByText(/test user/i)).toBeInTheDocument());
    expect(userRow).toHaveTextContent('Test User (you)');
    expect(agentRow).not.toHaveTextContent('(you)');
    expect(within(userRow!).queryByTestId('party-avatar')).toBeNull();
  });

  it('opening a thread marks it read', async () => {
    const view = render(<HomeThreadView threadId={THREAD} />);
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith(THREAD));
    const calls = api.markRead.mock.calls.length;

    // A message arriving while the pane is open keeps the thread read.
    stream.current = chatStream({ messages: [message({ id: 'message-9' })] });
    view.rerender(<HomeThreadView threadId={THREAD} />);
    await waitFor(() => expect(api.markRead.mock.calls.length).toBeGreaterThan(calls));
  });

  it('offers Clear and Fork, never Delete', async () => {
    render(<HomeThreadView threadId={THREAD} />);

    expect(await screen.findByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fork thread to workspace' })).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Test Agent A · Home thread' });
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
  });

  it('closes once when its agent (and so the thread) is deleted', async () => {
    const onClosePane = vi.fn();
    render(<HomeThreadView threadId={THREAD} onClosePane={onClosePane} />);
    await screen.findByTestId('home-composer');

    act(() => emitLibraryEvent({ type: 'deleted', kind: 'thread', id: 'thread-other' }));
    expect(onClosePane).not.toHaveBeenCalled();
    act(() => emitLibraryEvent({ type: 'deleted', kind: 'thread', id: THREAD }));
    expect(onClosePane).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Home thread deleted')).toBeInTheDocument();
    // A second echo of the same delete does not close a second pane.
    act(() => emitLibraryEvent({ type: 'deleted', kind: 'thread', id: THREAD }));
    expect(onClosePane).toHaveBeenCalledTimes(1);
  });
});

describe('HomeThreadView — fork to workspace', () => {
  it('disables the Fork button when the thread has no messages', async () => {
    stream.current = chatStream({ messages: [] });
    render(<HomeThreadView threadId={THREAD} />);
    const forkBtn = await screen.findByRole('button', { name: 'Fork thread to workspace' });
    expect(forkBtn).toBeDisabled();
  });

  it('disables the Fork button while the agent is working, with a why tooltip', async () => {
    stream.current = chatStream({
      messages: [message({ id: 'message-1', content: 'a stored reply' })],
      working: true,
    });
    render(<HomeThreadView threadId={THREAD} />);
    const forkBtn = await screen.findByRole('button', { name: 'Fork thread to workspace' });
    expect(forkBtn).toBeDisabled();
    expect(forkBtn).toHaveAttribute('title', expect.stringMatching(/replying/i));
  });

  it('opens the dialog, forks with title + project, and shows a confirmation link', async () => {
    projectList.projects = [{ id: 'project-1', name: 'Demo', ancestors: [], archived: false }];
    stream.current = chatStream({
      messages: [message({ id: 'message-1', content: 'a stored reply' })],
    });
    render(<HomeThreadView threadId={THREAD} />);

    const forkBtn = await screen.findByRole('button', { name: 'Fork thread to workspace' });
    expect(forkBtn).toBeEnabled();
    fireEvent.click(forkBtn);

    // Dialog: a prefilled title and the optional project picker.
    const titleInput = await screen.findByDisplayValue(/Home thread/);
    expect((titleInput as HTMLInputElement).value).toMatch(
      /^Test Agent A \u00b7 Home thread \u00b7 /
    );
    fireEvent.change(titleInput, { target: { value: 'My fork' } });
    fireEvent.change(screen.getByLabelText('Project for the forked thread'), {
      target: { value: 'project-1' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Fork' }));

    await waitFor(() =>
      expect(api.fork).toHaveBeenCalledWith(THREAD, { title: 'My fork', projectId: 'project-1' })
    );
    // The confirmation toast carries an "Open thread" action onto the new thread.
    await waitFor(() => expect(toast.show).toHaveBeenCalledTimes(1));
    const [, opts] = toast.show.mock.calls[0] as [string, { action: { run: () => void } }];
    opts.action.run();
    expect(openThread.request).toHaveBeenCalledWith('thread-forked-1', 'Forked');
  });
});
