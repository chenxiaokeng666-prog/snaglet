import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { threadsApi, type ThreadSummaryRecord } from '@desktop/utils/api';
import { formatDateTime } from '@snaglet/shared/utils';
import { AnchoredDialog } from '@desktop/components/Popover';
import { SummaryTimeline } from './SummaryTimeline';
import styles from './SummaryTimeline.module.scss';

vi.mock('@desktop/utils/api', () => ({
  threadsApi: { listAgentSummaries: vi.fn() },
}));

const listAgentSummaries = vi.mocked(threadsApi.listAgentSummaries);

function summary(version: number, over: Partial<ThreadSummaryRecord> = {}): ThreadSummaryRecord {
  const at = `2026-01-${10 + version}T10:00:00.000Z`;
  return {
    id: `ts-${version}`,
    threadId: 't1',
    agentId: 'a1',
    summaryText: `Summary text ${version}.`,
    messagesCovered: 100 * version,
    messagesInWindow: 12,
    lastMessageId: null,
    modelUsed: 'anthropic/claude-opus-4',
    version,
    isCurrent: false,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}

function renderTimeline(focusSummaryId: string | null = null) {
  return render(
    <SummaryTimeline threadId="t1" agentId="a1" agentName="Clio" focusSummaryId={focusSummaryId} />
  );
}

/** The timeline inside the real popover surface, as AgentPopover shows it. */
function InPopover({ onDismiss }: { onDismiss: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button type="button" ref={setAnchor}>
        avatar
      </button>
      {anchor && (
        <AnchoredDialog
          anchor={anchor}
          label="Clio in this thread"
          width={460}
          onDismiss={onDismiss}
        >
          <SummaryTimeline threadId="t1" agentId="a1" agentName="Clio" focusSummaryId={null} />
        </AnchoredDialog>
      )}
    </>
  );
}

const entries = () => within(screen.getByRole('list')).getAllByRole('listitem');
const modal = () => screen.queryByRole('dialog', { name: /^Summary/ });

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});

describe('SummaryTimeline', () => {
  it('lists the summaries newest first, each with when it was made', async () => {
    listAgentSummaries.mockResolvedValue([summary(1), summary(3, { isCurrent: true }), summary(2)]);
    renderTimeline();

    await screen.findByRole('list', { name: 'Summaries from Clio' });
    expect(listAgentSummaries).toHaveBeenCalledWith('t1', 'a1');
    expect(entries().map((entry) => entry.getAttribute('data-summary-id'))).toEqual([
      'ts-3',
      'ts-2',
      'ts-1',
    ]);
    const [newest, older] = entries();
    expect(within(newest).getByText(formatDateTime(summary(3).createdAt))).toBeInTheDocument();
    expect(newest).toHaveAttribute('data-current');
    expect(older).not.toHaveAttribute('data-current');
  });

  it('builds the meta line only from what the row holds', async () => {
    listAgentSummaries.mockResolvedValue([
      summary(3, { isCurrent: true }),
      summary(2, { messagesInWindow: 1, modelUsed: 'qwen2.5:3b' }),
      summary(1, { messagesInWindow: 0, modelUsed: null }),
    ]);
    renderTimeline();

    await screen.findByRole('list');
    const [current, fold, bare] = entries();
    expect(
      within(current).getByText(
        'Version 3 · in use · 12 turns summarized · via anthropic/claude-opus-4'
      )
    ).toBeInTheDocument();
    expect(
      within(fold).getByText('Version 2 · 1 turn summarized · via qwen2.5:3b')
    ).toBeInTheDocument();
    expect(within(bare).getByText('Version 1')).toBeInTheDocument();
  });

  it('previews the summary text, clamped to three lines', async () => {
    listAgentSummaries.mockResolvedValue([summary(1)]);
    renderTimeline();

    expect(await screen.findByText('Summary text 1.')).toHaveClass(styles.preview);
    // jsdom applies no CSS, so the clamp is read from the stylesheet.
    const scss = readFileSync(join(__dirname, 'SummaryTimeline.module.scss'), 'utf8');
    const block = scss.slice(scss.indexOf('.preview {'));
    expect(block.slice(0, block.indexOf('}'))).toContain('-webkit-line-clamp: 3');
  });

  it('says so when the agent has no summaries in this thread', async () => {
    listAgentSummaries.mockResolvedValue([]);
    renderTimeline();

    expect(
      await screen.findByText('No summaries yet. Clio has not been compacted in this thread.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('shows loading, then a failed load with a way to try again', async () => {
    const user = userEvent.setup();
    listAgentSummaries.mockRejectedValueOnce(new Error('summaries unavailable'));
    renderTimeline();

    expect(screen.getByRole('status')).toHaveTextContent('Loading summaries…');
    expect(await screen.findByRole('alert')).toHaveTextContent('summaries unavailable');
    expect(screen.queryByText(/No summaries yet/)).toBeNull();

    listAgentSummaries.mockResolvedValue([summary(1)]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Summary text 1.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('scrolls a deep-linked summary into view and highlights it', async () => {
    listAgentSummaries.mockResolvedValue([summary(3), summary(2), summary(1)]);
    renderTimeline('ts-2');

    await screen.findByRole('list');
    const [newest, linked] = entries();
    expect(linked).toHaveAttribute('data-focused');
    expect(newest).not.toHaveAttribute('data-focused');
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    // The scroll runs in an effect after the list paints.
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.instances[0]).toBe(linked);
    expect(modal()).toBeNull();
  });
});

describe('the full summary modal over the popover', () => {
  const FULL = 'First paragraph.\n\nSecond paragraph, far past three lines.';

  async function openFull(onDismiss: () => void) {
    const user = userEvent.setup();
    listAgentSummaries.mockResolvedValue([summary(2, { summaryText: FULL }), summary(1)]);
    render(<InPopover onDismiss={onDismiss} />);
    const open = await screen.findByRole('button', { name: 'Open full summary, version 2' });
    await user.click(open);
    return { user, open };
  }

  it('opens the whole text in a modal and leaves the popover open beneath', async () => {
    const onDismiss = vi.fn();
    await openFull(onDismiss);

    const dialog = modal();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName(`Summary · ${formatDateTime(summary(2).createdAt)}`);
    expect(dialog).toHaveClass(styles.fullPanel);
    expect(dialog?.querySelector(`.${styles.fullText}`)?.textContent).toBe(FULL);
    await waitFor(() =>
      expect(within(dialog!).getByRole('button', { name: 'Close' })).toHaveFocus()
    );
    expect(screen.getByRole('dialog', { name: 'Clio in this thread' })).toBeInTheDocument();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('closes on Escape back to its entry, and only the next Escape closes the popover', async () => {
    const onDismiss = vi.fn();
    const { user, open } = await openFull(onDismiss);

    await user.keyboard('{Escape}');
    expect(modal()).toBeNull();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(open).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps the popover open through presses in the modal, on its backdrop and on Close', async () => {
    const onDismiss = vi.fn();
    const { user, open } = await openFull(onDismiss);

    await user.click(modal()!.querySelector(`.${styles.fullText}`)!);
    expect(modal()).toBeInTheDocument();

    await user.click(modal()!.parentElement!);
    expect(modal()).toBeNull();

    await user.click(open);
    await user.click(within(modal()!).getByRole('button', { name: 'Close' }));
    expect(modal()).toBeNull();
    expect(open).toHaveFocus();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
