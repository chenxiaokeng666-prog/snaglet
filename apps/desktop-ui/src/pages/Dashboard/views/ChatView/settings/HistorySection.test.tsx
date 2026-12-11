import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.stubEnv('VITE_APP_NAME', 'Snaglet');
});

const api = vi.hoisted(() => ({
  listParticipants: vi.fn(),
  getContextUsage: vi.fn(),
}));

vi.mock('@desktop/utils/api', () => ({ threadsApi: api }));

import { HistorySection } from './HistorySection';

const usage = (messageTokens: number) => ({
  budget: { tokenThreshold: 1000 },
  tokens: { messageTokens },
});

beforeEach(() => {
  api.listParticipants.mockReset().mockResolvedValue([]);
  api.getContextUsage.mockReset();
});

describe('HistorySection', () => {
  it('shows the thread size and the last trim, and opens Trim', async () => {
    const user = userEvent.setup();
    const onOpenTrim = vi.fn();
    render(
      <HistorySection
        threadId="thread-1"
        trimSummary="42 messages · 128 KB"
        trimDetail="Stored: messages 96 KB · embeddings 32 KB."
        trimResult="Trimmed 8 messages; 34 remain."
        onOpenTrim={onOpenTrim}
      />
    );

    expect(screen.getByRole('heading', { name: /History/ })).toBeInTheDocument();
    expect(screen.getByText('42 messages · 128 KB')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Trimmed 8 messages; 34 remain.');

    screen.getByRole('button', { name: 'About trimming message history' }).focus();
    await waitFor(() =>
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        /Nothing is deleted until you review and confirm the trim\. Stored: messages 96 KB/
      )
    );

    await user.click(screen.getByRole('button', { name: 'Trim…' }));
    expect(onOpenTrim).toHaveBeenCalledTimes(1);
  });

  it('says when the current size is loading or unavailable', () => {
    const { rerender } = render(<HistorySection threadId="thread-1" onOpenTrim={vi.fn()} />);
    expect(screen.getByText('Reading current thread size…')).toBeInTheDocument();

    rerender(
      <HistorySection threadId="thread-1" trimError="totals unavailable" onOpenTrim={vi.fn()} />
    );
    expect(screen.getByText('Current size unavailable.')).toBeInTheDocument();
  });

  it('offers Trim from a notice when an agent nears its compaction threshold', async () => {
    const user = userEvent.setup();
    const onOpenTrim = vi.fn();
    api.listParticipants.mockResolvedValue([{ kind: 'agent', agentId: 'agent-1' }]);
    api.getContextUsage.mockResolvedValue(usage(800));
    render(<HistorySection threadId="thread-1" onOpenTrim={onOpenTrim} />);

    await user.click(await screen.findByRole('button', { name: 'Trim now' }));
    expect(onOpenTrim).toHaveBeenCalledTimes(1);
  });

  it('shows no notice below the threshold', async () => {
    api.listParticipants.mockResolvedValue([{ kind: 'agent', agentId: 'agent-1' }]);
    api.getContextUsage.mockResolvedValue(usage(100));
    render(<HistorySection threadId="thread-1" onOpenTrim={vi.fn()} />);

    await waitFor(() => expect(api.getContextUsage).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Trim now' })).toBeNull();
  });

  it("keeps a subagent's thread to Trim: no threshold check", () => {
    render(<HistorySection threadId="thread-1" helperThread onOpenTrim={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Trim…' })).toBeInTheDocument();
    expect(api.listParticipants).not.toHaveBeenCalled();
  });
});
