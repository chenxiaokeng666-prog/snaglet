/**
 * HomeThreadView — a home thread's agent settings: the agent's avatar sits above the
 * composer, as in a workspace thread, and opens the agent's settings for this
 * thread. A home thread belongs to exactly one agent, so there is no add chip
 * and no "Remove from thread". The header carries Clear, not Trim.
 *
 * The avatar row, its popover and the agent detail form are the real shared
 * components; the agent form's heavy editors and the realtime transcript are
 * stubbed, as in the chat settings suites.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnagletAgent } from '@snaglet/shared/types';
import type { ThreadParticipant } from '@desktop/utils/api';
import type { UseChatStreamResult } from '../ChatView/hooks/types';

vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.stubEnv('VITE_APP_NAME', 'Snaglet');
});

const api = vi.hoisted(() => ({
  listParticipants: vi.fn(),
  markRead: vi.fn(),
  deleteThread: vi.fn(),
  updateParticipantOverrides: vi.fn(),
  clear: vi.fn(),
  getContextUsage: vi.fn(),
  listAgents: vi.fn(),
  getUser: vi.fn(),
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
      delete: (threadId: string) => api.deleteThread(threadId),
      updateParticipantOverrides: (...a: unknown[]) => api.updateParticipantOverrides(...a),
      clear: (...a: unknown[]) => api.clear(...a),
      getContextUsage: (...a: unknown[]) => api.getContextUsage(...a),
    },
    memoriesApi: { ...actual.memoriesApi, listProposed: async () => [] },
  };
});

vi.mock('@desktop/ws/useWs', () => ({
  useWs: () => ({ addMessageListener: () => () => undefined }),
}));

const stream = vi.hoisted(() => ({ current: null as UseChatStreamResult | null }));
vi.mock('../ChatView/hooks/useChatStream', () => ({
  useChatStream: () => stream.current,
}));
vi.mock('../ChatView/Composer/Composer', () => ({
  Composer: () => <div data-testid="home-composer" />,
}));

// The heavy editors of the popover's More settings page.
vi.mock('@desktop/hooks/useToolOptions', () => ({
  useToolOptions: () => [],
  toolAccessOf: () => ({ mode: 'all', allowList: [], denyList: [] }),
}));
vi.mock('@desktop/features/rich-markdown/workspace-editor', () => ({
  WorkspaceEditor: () => null,
  EditorSaveHint: () => null,
  useEditorSaveStatus: () => ({
    status: { state: 'idle', error: null },
    onSaveStateChange: vi.fn(),
  }),
}));
vi.mock('@desktop/components/ToolAccessEditor', () => ({ ToolAccessEditor: () => null }));
vi.mock('@desktop/components/ModelSelector/ModelSelector', () => ({
  refreshModelData: vi.fn(),
  useModelData: () => ({ providers: [], models: [], credentials: [], loading: false }),
}));
vi.mock('../ChatView/ThreadAvatars/SummaryModel', () => ({ SummaryModel: () => null }));
vi.mock('@desktop/features/skills', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@desktop/features/skills')>()),
  ThreadSkillsSection: () => null,
}));

import { HomeThreadView } from './HomeThreadView';

const THREAD = 'thread-home-1111111111111-aaaaaaaaa';
const AGENT_A = 'test-agent-a';

function agent(id: string, name: string): SnagletAgent {
  return {
    id,
    name,
    provider: 'provider-a',
    modelId: 'model-a',
    credentialId: null,
    archived: false,
    archivedAt: null,
  } as unknown as SnagletAgent;
}

function participant(kind: 'agent' | 'user', agentId = ''): ThreadParticipant {
  return {
    id: `participant-${kind}-${agentId}`,
    threadId: THREAD,
    memberId: `member-${kind}-${agentId}`,
    kind,
    agentId,
    role: 'participant',
    credentialId: null,
    providerId: null,
    modelId: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    systemPromptAddendum: null,
    toolAccessMode: null,
    toolAccessAllowList: null,
    toolAccessDenyList: null,
    toolOverrides: null,
    maxToolCallsPerTurn: null,
    maxDurationSeconds: null,
    autoRespond: true,
    disableFallback: false,
  } as ThreadParticipant;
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
  api.listParticipants.mockResolvedValue([participant('agent', AGENT_A), participant('user')]);
  api.markRead.mockResolvedValue(null);
  api.listAgents.mockResolvedValue([agent(AGENT_A, 'Test Agent A')]);
  api.getUser.mockResolvedValue({ id: 'user-1', name: 'Test User' });
  api.updateParticipantOverrides.mockImplementation(
    async (_threadId: string, agentId: string, patch: Partial<ThreadParticipant>) => ({
      ...participant('agent', agentId),
      ...patch,
    })
  );
  api.clear.mockResolvedValue({ deletedMessages: 4 });
  api.getContextUsage.mockResolvedValue({ percent: 35 });
});

describe('HomeThreadView — the agent avatar above the composer', () => {
  it('a home thread shows its agent’s avatar with the context ring and no add chip', async () => {
    render(<HomeThreadView threadId={THREAD} />);

    const row = await screen.findByRole('group', { name: 'Agents in this thread' });
    expect(
      await within(row).findByRole('button', { name: 'Test Agent A, 35% of context used' })
    ).toBeInTheDocument();
    expect(within(row).getAllByRole('button')).toHaveLength(1);
  });

  it('the avatar opens the agent’s settings, edited through the chat settings API, with no remove', async () => {
    const user = userEvent.setup();
    render(<HomeThreadView threadId={THREAD} />);
    await user.click(await screen.findByRole('button', { name: /^Test Agent A,/ }));

    const popover = await screen.findByRole('dialog', { name: 'Test Agent A in this thread' });
    expect(within(popover).getByRole('heading', { name: 'Test Agent A' })).toBeInTheDocument();
    expect(within(popover).queryByRole('button', { name: 'Remove from thread' })).toBeNull();
    await user.click(within(popover).getByRole('button', { name: /^More settings/ }));
    await user.click(within(popover).getByRole('button', { name: /^Budget/ }));

    await user.click(within(popover).getByRole('radio', { name: 'Limited' }));
    await waitFor(() =>
      expect(api.updateParticipantOverrides).toHaveBeenCalledWith(THREAD, AGENT_A, {
        maxToolCallsPerTurn: null,
        maxDurationSeconds: 900,
      })
    );
  });

  it('the header carries Clear, not Trim older messages', async () => {
    render(<HomeThreadView threadId={THREAD} />);

    await screen.findByRole('group', { name: 'Agents in this thread' });
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trim older messages' })).toBeNull();
  });
});
