/**
 * The avatar row above the composer: one avatar per agent with its context
 * ring and compacting sign, the popover each opens, the add chip and
 * "Remove from thread".
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.stubEnv('VITE_APP_NAME', 'Snaglet');
});

const api = vi.hoisted(() => ({
  threads: {
    listParticipants: vi.fn(),
    addParticipant: vi.fn(),
    removeParticipant: vi.fn(),
    getContextUsage: vi.fn(),
  },
  agents: { list: vi.fn(), get: vi.fn() },
  listProposed: vi.fn(),
}));
const ws = vi.hoisted(() => ({ listeners: new Set<(msg: unknown) => void>() }));

vi.mock('@desktop/utils/api', () => ({
  threadsApi: api.threads,
  agentsApi: api.agents,
  memoriesApi: { listProposed: (threadId: string) => api.listProposed(threadId) },
}));
vi.mock('@desktop/ws/useWs', () => ({
  useWs: () => ({
    addMessageListener: (fn: (msg: unknown) => void) => {
      ws.listeners.add(fn);
      return () => ws.listeners.delete(fn);
    },
  }),
}));
vi.mock('@desktop/hooks/useToolOptions.js', () => ({
  useToolOptions: () => [],
  toolAccessOf: () => ({ mode: 'all', allowList: [], denyList: [] }),
}));
vi.mock('@desktop/features/rich-markdown/workspace-editor/index.js', () => ({
  WorkspaceEditor: () => null,
  EditorSaveHint: () => null,
  useEditorSaveStatus: () => ({
    status: { state: 'idle', error: null },
    onSaveStateChange: vi.fn(),
  }),
}));
vi.mock('@desktop/features/skills', () => ({ ThreadSkillsSection: () => null }));
vi.mock('@desktop/components/BudgetControl/BudgetControl.js', () => ({
  BudgetControl: () => null,
}));
vi.mock('@desktop/components/ToolAccessEditor/index.js', () => ({
  ToolAccessEditor: () => null,
}));
vi.mock('@desktop/components/ExportButton', () => ({ ExportButton: () => null }));
vi.mock('@desktop/components/ModelSelector/ModelSelector', () => ({
  refreshModelData: vi.fn(),
  useModelData: () => ({ providers: [], models: [], credentials: [], loading: false }),
}));
vi.mock('./SummaryModel', () => ({ SummaryModel: () => null }));
vi.mock('../settings/AgentThreadMemoriesPanel', () => ({
  AgentThreadMemoriesPanel: ({ agentId }: { agentId: string }) => (
    <div data-testid="context-list">{`memories:${agentId}`}</div>
  ),
}));
vi.mock('./SummaryTimeline', () => ({
  SummaryTimeline: ({
    agentId,
    focusSummaryId,
  }: {
    agentId: string;
    focusSummaryId: string | null;
  }) => <div data-testid="context-list">{`summaries:${agentId}:${focusSummaryId ?? ''}`}</div>,
}));

import { ThreadAvatars } from './ThreadAvatars';
import { THREAD_ID, testAgent, testParticipant } from './testFixtures';

const ALPHA = testAgent({ id: 'a1', name: 'Alpha', role: 'Researcher' });
const BETA = testAgent({ id: 'a2', name: 'Beta', role: 'Builder' });
const GAMMA = testAgent({ id: 'a3', name: 'Gamma', role: 'Reviewer' });

const avatar = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name},`) });
const popover = (name: string) => screen.queryByRole('dialog', { name: `${name} in this thread` });

beforeEach(() => {
  ws.listeners.clear();
  for (const fn of [...Object.values(api.threads), ...Object.values(api.agents)]) fn.mockReset();
  api.listProposed.mockReset().mockResolvedValue([]);
  api.agents.list.mockResolvedValue([ALPHA, BETA, GAMMA]);
  api.threads.listParticipants.mockResolvedValue([testParticipant('a1'), testParticipant('a2')]);
  api.threads.getContextUsage.mockImplementation(async (_threadId: string, agentId: string) => ({
    percent: agentId === 'a1' ? 41.6 : 80,
  }));
});

describe('the avatar row', () => {
  it('shows one avatar per agent, labeled with its name and context use', async () => {
    render(<ThreadAvatars threadId={THREAD_ID} />);

    const row = await screen.findByRole('group', { name: 'Agents in this thread' });
    const alpha = await within(row).findByRole('button', { name: 'Alpha, 42% of context used' });
    const beta = await within(row).findByRole('button', { name: 'Beta, 80% of context used' });
    expect(api.threads.getContextUsage).toHaveBeenCalledWith(THREAD_ID, 'a1');
    expect(api.threads.getContextUsage).toHaveBeenCalledWith(THREAD_ID, 'a2');

    // The ring sweeps the used share; from 80% it takes the warning color.
    expect(alpha.style.getPropertyValue('--ring-deg')).toBe(`${41.6 * 3.6}deg`);
    expect(alpha).not.toHaveAttribute('data-warning');
    expect(beta.style.getPropertyValue('--ring-deg')).toBe('288deg');
    expect(beta).toHaveAttribute('data-warning', 'true');
  });

  it('says so when an agent’s context use is unknown', async () => {
    api.threads.getContextUsage.mockRejectedValue(new Error('no model'));
    render(<ThreadAvatars threadId={THREAD_ID} />);
    const alpha = await screen.findByRole('button', { name: 'Alpha, context usage unknown' });
    expect(alpha.style.getPropertyValue('--ring-deg')).toBe('0deg');
  });

  it('reads an agent’s context use again when its run ends', async () => {
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await screen.findByRole('button', { name: 'Alpha, 42% of context used' });

    api.threads.getContextUsage.mockResolvedValue({ percent: 91 });
    act(() => {
      for (const listener of ws.listeners) {
        listener({ type: 'socket:done', channel: THREAD_ID, payload: { agentId: 'a1' } });
        listener({ type: 'socket:done', channel: 'another-thread', payload: { agentId: 'a2' } });
      }
    });

    const alpha = await screen.findByRole('button', { name: 'Alpha, 91% of context used' });
    expect(alpha).toHaveAttribute('data-warning', 'true');
    expect(screen.getByRole('button', { name: 'Beta, 80% of context used' })).toBeInTheDocument();
  });

  it('re-reads the usage when a compaction ends', async () => {
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await screen.findByRole('button', { name: 'Alpha, 42% of context used' });

    api.threads.getContextUsage.mockResolvedValue({ percent: 12 });
    act(() => {
      for (const listener of ws.listeners) {
        listener({
          type: 'socket:thread:compacted',
          payload: { threadId: THREAD_ID, agentId: 'a1' },
        });
      }
    });

    expect(await screen.findByRole('button', { name: 'Alpha, 12% of context used' })).toBeVisible();
    expect(api.threads.getContextUsage).toHaveBeenLastCalledWith(THREAD_ID, 'a1');
    expect(screen.getByRole('button', { name: 'Beta, 80% of context used' })).toBeInTheDocument();
  });

  it('marks the avatar of an agent that is compacting, and its Compact button', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ThreadAvatars threadId={THREAD_ID} agentStatuses={new Map([['a2', 'compacting']])} />
    );
    const alpha = await avatar('Alpha');
    const beta = await avatar('Beta');

    expect(beta).toHaveAttribute('data-compacting', 'true');
    expect(alpha).not.toHaveAttribute('data-compacting');
    const sign = screen.getByRole('status');
    expect(sign).toHaveTextContent('compacting');
    expect(beta.parentElement).toContainElement(sign);

    await user.click(beta);
    expect(screen.getByRole('button', { name: 'Compacting…' })).toBeDisabled();

    // Another status is not a compaction.
    rerender(<ThreadAvatars threadId={THREAD_ID} agentStatuses={new Map([['a2', 'typing']])} />);
    expect(beta).not.toHaveAttribute('data-compacting');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Compact' })).toBeEnabled();
  });

  it('reloads when the thread’s agents change, keeping an open popover', async () => {
    const { rerender } = render(
      <ThreadAvatars threadId={THREAD_ID} participantAgentIds={['a1', 'a2']} />
    );
    await userEvent.click(await avatar('Beta'));
    expect(popover('Beta')).toBeInTheDocument();

    api.threads.listParticipants.mockResolvedValue([
      testParticipant('a1'),
      testParticipant('a2'),
      testParticipant('a3'),
    ]);
    rerender(<ThreadAvatars threadId={THREAD_ID} participantAgentIds={['a1', 'a2', 'a3']} />);

    expect(await avatar('Gamma')).toBeInTheDocument();
    expect(popover('Beta')).toBeInTheDocument();
  });
});

describe('an agent’s popover', () => {
  it('opens above its avatar with the name, role and the agent’s settings', async () => {
    const user = userEvent.setup();
    render(<ThreadAvatars threadId={THREAD_ID} />);
    const alpha = await avatar('Alpha');
    expect(alpha).toHaveAttribute('aria-expanded', 'false');

    await user.click(alpha);

    const dialog = await screen.findByRole('dialog', { name: 'Alpha in this thread' });
    expect(alpha).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByRole('heading', { name: 'Alpha' })).toBeInTheDocument();
    expect(within(dialog).getByText('Researcher')).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Model' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Settings' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await waitFor(() => expect(dialog).toHaveFocus());
  });

  it('closes on its close button, on Escape and on a press outside, returning focus', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ThreadAvatars threadId={THREAD_ID} />
        <p>elsewhere</p>
      </>
    );
    const alpha = await avatar('Alpha');

    await user.click(alpha);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' })
    );
    expect(popover('Alpha')).toBeNull();
    expect(alpha).toHaveFocus();

    await user.click(alpha);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^More settings/ }));
    await user.keyboard('{Escape}');
    expect(popover('Alpha')).toBeNull();
    expect(alpha).toHaveFocus();

    await user.click(alpha);
    await screen.findByRole('dialog');
    await user.click(screen.getByText('elsewhere'));
    expect(popover('Alpha')).toBeNull();
  });

  it('stays open through a press that may start a drag, and closes if it ends as a click', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ThreadAvatars threadId={THREAD_ID} />
        <div draggable>Doc A</div>
      </>
    );
    await user.click(await avatar('Alpha'));
    await screen.findByRole('dialog');

    fireEvent.pointerDown(screen.getByText('Doc A'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(popover('Alpha')).toBeInTheDocument();

    await user.click(screen.getByText('Doc A'));
    expect(popover('Alpha')).toBeNull();
  });

  it('closes when its avatar is clicked again, and switches to another agent’s', async () => {
    const user = userEvent.setup();
    render(<ThreadAvatars threadId={THREAD_ID} />);
    const alpha = await avatar('Alpha');

    await user.click(alpha);
    expect(popover('Alpha')).toBeInTheDocument();
    await user.click(alpha);
    expect(popover('Alpha')).toBeNull();

    await user.click(alpha);
    await user.click(await avatar('Beta'));
    expect(popover('Alpha')).toBeNull();
    expect(popover('Beta')).toBeInTheDocument();
  });

  it('switches between the settings, memories and summaries of that agent', async () => {
    const user = userEvent.setup();
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await user.click(await avatar('Beta'));

    await user.click(screen.getByRole('button', { name: 'Memories' }));
    expect(screen.getByTestId('context-list')).toHaveTextContent('memories:a2');
    await user.click(screen.getByRole('button', { name: 'Summaries' }));
    expect(screen.getByTestId('context-list')).toHaveTextContent('summaries:a2:');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByTestId('context-list')).toBeNull();
    expect(screen.getByRole('group', { name: 'Model' })).toBeInTheDocument();
  });

  it('opens for a deep-linked agent, on the list a memory or summary link names', async () => {
    const { rerender } = render(<ThreadAvatars threadId={THREAD_ID} focusAgentId="a2" />);
    expect(await screen.findByRole('dialog', { name: 'Beta in this thread' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Model' })).toBeInTheDocument();

    rerender(<ThreadAvatars threadId={THREAD_ID} focusAgentId="a1" focusSummaryId="s1" />);
    expect(await screen.findByRole('dialog', { name: 'Alpha in this thread' })).toBeInTheDocument();
    expect(screen.getByTestId('context-list')).toHaveTextContent('summaries:a1:s1');

    // A link that names no agent opens on the first one.
    rerender(<ThreadAvatars threadId={THREAD_ID} focusMemoryId="m1" />);
    await waitFor(() =>
      expect(screen.getByTestId('context-list')).toHaveTextContent('memories:a1')
    );
  });

  it('stays closed after the user closes a deep-linked popover', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ThreadAvatars threadId={THREAD_ID} focusAgentId="a2" />);
    await screen.findByRole('dialog', { name: 'Beta in this thread' });
    await user.keyboard('{Escape}');
    rerender(<ThreadAvatars threadId={THREAD_ID} focusAgentId="a2" participantAgentIds={['a1']} />);
    await waitFor(() => expect(api.threads.listParticipants).toHaveBeenCalledTimes(2));
    expect(popover('Beta')).toBeNull();
  });

  it('opens an agent’s memories for each click on a memory notice', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ThreadAvatars threadId={THREAD_ID} />);
    await avatar('Alpha');

    rerender(<ThreadAvatars threadId={THREAD_ID} memoryNoticeRequest={{ agentId: 'a2', n: 1 }} />);
    expect(await screen.findByRole('dialog', { name: 'Beta in this thread' })).toBeInTheDocument();
    expect(screen.getByTestId('context-list')).toHaveTextContent('memories:a2');

    await user.keyboard('{Escape}');
    expect(popover('Beta')).toBeNull();
    rerender(<ThreadAvatars threadId={THREAD_ID} memoryNoticeRequest={{ agentId: 'a2', n: 2 }} />);
    expect(await screen.findByRole('dialog', { name: 'Beta in this thread' })).toBeInTheDocument();
  });
});

describe('the add chip', () => {
  it('lists the agents not in the thread, filters them, and adds the one picked', async () => {
    const user = userEvent.setup();
    const onAgentAdded = vi.fn();
    api.agents.list.mockResolvedValue([
      ALPHA,
      BETA,
      GAMMA,
      testAgent({ id: 'a4', name: 'Delta', role: 'Writer' }),
    ]);
    api.threads.addParticipant.mockResolvedValue(testParticipant('a3'));
    render(<ThreadAvatars threadId={THREAD_ID} onAgentAdded={onAgentAdded} />);

    const chip = await screen.findByRole('button', { name: 'Add an agent' });
    await user.click(chip);
    const menu = await screen.findByRole('dialog', { name: 'Add an agent' });
    const search = within(menu).getByRole('searchbox', { name: 'Search agents' });
    await waitFor(() => expect(search).toHaveFocus());
    expect(
      (await within(menu).findAllByRole('button')).map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['Add Gamma', 'Add Delta']);

    await user.type(search, 'review');
    expect(within(menu).queryByRole('button', { name: 'Add Delta' })).toBeNull();

    api.threads.listParticipants.mockResolvedValue([
      testParticipant('a1'),
      testParticipant('a2'),
      testParticipant('a3'),
    ]);
    await user.click(within(menu).getByRole('button', { name: 'Add Gamma' }));

    expect(api.threads.addParticipant).toHaveBeenCalledWith(THREAD_ID, 'a3');
    await waitFor(() => expect(onAgentAdded).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Add an agent' })).toBeNull();
    expect(await avatar('Gamma')).toBeInTheDocument();
  });

  it('says so when a search matches nothing or every agent is already in', async () => {
    const user = userEvent.setup();
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await user.click(await screen.findByRole('button', { name: 'Add an agent' }));
    await user.type(await screen.findByRole('searchbox', { name: 'Search agents' }), 'zzz');
    expect(await screen.findByText('No agents match your search.')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();

    api.agents.list.mockResolvedValue([ALPHA, BETA]);
    await user.click(screen.getByRole('button', { name: 'Add an agent' }));
    expect(await screen.findByText('Every agent is already in this thread.')).toBeInTheDocument();
  });

  it('keeps the list open and reports a failed add', async () => {
    const user = userEvent.setup();
    const onAgentAdded = vi.fn();
    api.threads.addParticipant.mockRejectedValue(new Error('Thread is full'));
    render(<ThreadAvatars threadId={THREAD_ID} onAgentAdded={onAgentAdded} />);
    await user.click(await screen.findByRole('button', { name: 'Add an agent' }));
    await user.click(await screen.findByRole('button', { name: 'Add Gamma' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Thread is full');
    expect(onAgentAdded).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add Gamma' })).toBeEnabled();
  });

  it('is the way in when the thread has no agents, and is absent where none can join', async () => {
    api.threads.listParticipants.mockResolvedValue([]);
    const { unmount } = render(<ThreadAvatars threadId={THREAD_ID} />);
    expect(await screen.findByRole('button', { name: 'Add an agent' })).toBeInTheDocument();
    unmount();

    api.threads.listParticipants.mockResolvedValue([testParticipant('a1')]);
    render(<ThreadAvatars threadId={THREAD_ID} canAdd={false} />);
    await avatar('Alpha');
    expect(screen.queryByRole('button', { name: 'Add an agent' })).toBeNull();
  });
});

describe('"Remove from thread"', () => {
  it('asks first, then removes the agent, its avatar and its popover', async () => {
    const user = userEvent.setup();
    const onAgentRemoved = vi.fn();
    const onAgentAdded = vi.fn();
    api.threads.removeParticipant.mockResolvedValue(undefined);
    render(
      <ThreadAvatars
        threadId={THREAD_ID}
        onAgentAdded={onAgentAdded}
        onAgentRemoved={onAgentRemoved}
      />
    );
    await user.click(await avatar('Alpha'));

    await user.click(screen.getByRole('button', { name: 'Remove from thread' }));
    expect(screen.getByText('Remove Alpha from this thread?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(api.threads.removeParticipant).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Remove from thread' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Remove from thread' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove' }));

    expect(api.threads.removeParticipant).toHaveBeenCalledWith(THREAD_ID, 'a1');
    await waitFor(() => expect(onAgentRemoved).toHaveBeenCalledTimes(1));
    expect(onAgentAdded).not.toHaveBeenCalled();
    expect(popover('Alpha')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Alpha,/ })).toBeNull();
    // Focus lands on what is left of the row, not on the page.
    expect(await avatar('Beta')).toHaveFocus();
  });

  it('is offered for the last agent too: a thread may be left with none', async () => {
    const user = userEvent.setup();
    api.threads.listParticipants.mockResolvedValue([testParticipant('a1')]);
    api.threads.removeParticipant.mockResolvedValue(undefined);
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await user.click(await avatar('Alpha'));
    await user.click(screen.getByRole('button', { name: 'Remove from thread' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Alpha,/ })).toBeNull());
    expect(screen.getByRole('button', { name: 'Add an agent' })).toHaveFocus();
  });

  it('is absent where the thread’s agents are fixed (a home thread)', async () => {
    const user = userEvent.setup();
    render(<ThreadAvatars threadId={THREAD_ID} canAdd={false} canRemove={false} />);
    await user.click(await avatar('Alpha'));
    expect(screen.queryByRole('button', { name: 'Remove from thread' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^More settings/ }));
    expect(screen.getByRole('button', { name: /^Budget/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove from thread' })).toBeNull();
  });

  it('stays at the foot of the popover on every page, and reports a failed removal', async () => {
    const user = userEvent.setup();
    api.threads.removeParticipant.mockRejectedValue(new Error('thread is locked'));
    render(<ThreadAvatars threadId={THREAD_ID} />);
    await user.click(await avatar('Alpha'));

    await user.click(screen.getByRole('button', { name: /^More settings/ }));
    expect(screen.getByRole('button', { name: 'Remove from thread' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Summaries' }));

    await user.click(screen.getByRole('button', { name: 'Remove from thread' }));
    await user.click(screen.getByRole('button', { name: 'Confirm remove' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('thread is locked');
    expect(popover('Alpha')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove from thread' })).toBeInTheDocument();
  });
});
