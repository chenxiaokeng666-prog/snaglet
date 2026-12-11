import { useCallback, useEffect, useRef, useState, type CSSProperties, type FC } from 'react';
import { PartyAvatar } from '@desktop/features/home-thread';
import type { ThreadParticipant } from '@desktop/utils/api';
import { getErrorMessage } from '@snaglet/shared/utils';
import type { AgentStatus } from '../hooks/types';
import type { AgentEntry } from '../settings/settings-types';
import { agentEntries, loadThreadAgents } from '../settings/threadAgents';
import { AddAgentMenu } from './AddAgentMenu';
import { AgentPopover, agentEntryName, type AgentPopoverView } from './AgentPopover';
import { CONTEXT_WARNING_PERCENT, useContextUsage } from './useContextUsage';
import styles from './ThreadAvatars.module.scss';

const ADD_MENU = 'add';

interface ThreadAvatarsProps {
  threadId: string;
  /** The thread's agents as the chat stream knows them; a change reloads the row. */
  participantAgentIds?: readonly string[];
  /** What each agent is doing, as the chat stream reports it; a compacting one says so. */
  agentStatuses?: ReadonlyMap<string, AgentStatus>;
  /** False in a subagent's thread and in a home thread: no agent can join either. */
  canAdd?: boolean;
  /** False in a home thread, whose participants are fixed. */
  canRemove?: boolean;
  /** Open this agent's popover (a deep link from the workspace tree or a chip). */
  focusAgentId?: string | null;
  /** Open on the memories or summaries list, with this row in view. */
  focusMemoryId?: string | null;
  focusSummaryId?: string | null;
  /**
   * A click on a memory-extraction notice: open that agent's memories, where
   * proposals are listed first. `n` tells one click from the next.
   */
  memoryNoticeRequest?: { agentId: string; n: number } | null;
  onAgentAdded?: () => void;
  onAgentRemoved?: () => void;
}

interface AgentAvatarButtonProps {
  threadId: string;
  entry: AgentEntry;
  compacting: boolean;
  open: boolean;
  onToggle: (agentId: string) => void;
  anchorRef: (agentId: string, element: HTMLButtonElement | null) => void;
}

const AgentAvatarButton: FC<AgentAvatarButtonProps> = ({
  threadId,
  entry,
  compacting,
  open,
  onToggle,
  anchorRef,
}) => {
  const { participant, agent } = entry;
  const agentId = participant.agentId;
  const modelKey = `${participant.providerId ?? agent?.provider ?? ''}/${participant.modelId ?? agent?.modelId ?? ''}`;
  const percent = useContextUsage(threadId, agentId, modelKey)?.percent ?? null;
  const name = agentEntryName(entry);
  const label =
    percent === null
      ? `${name}, context usage unknown`
      : `${name}, ${Math.round(percent)}% of context used`;
  const ringStyle = {
    '--ring-deg': `${Math.max(0, Math.min(100, percent ?? 0)) * 3.6}deg`,
  } as CSSProperties;

  return (
    <span className={styles.avatarSlot}>
      {compacting && (
        <span className={styles.thought} role="status">
          compacting
          <span className={styles.thoughtDots} aria-hidden>
            <span />
            <span />
            <span />
          </span>
        </span>
      )}
      <button
        ref={(element) => anchorRef(agentId, element)}
        type="button"
        className={styles.avatarButton}
        style={ringStyle}
        data-warning={percent !== null && percent >= CONTEXT_WARNING_PERCENT ? 'true' : undefined}
        data-compacting={compacting ? 'true' : undefined}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => onToggle(agentId)}
      >
        <span className={styles.avatarFace}>
          <PartyAvatar
            size={34}
            party={{
              agentId,
              cursorSpec: agent?.cursorSpec ?? null,
              avatarUrl: agent?.avatarUrl ?? null,
            }}
          />
        </span>
      </button>
    </span>
  );
};

/** The thread's agents above the composer, each ringed by its context-window use. */
export const ThreadAvatars: FC<ThreadAvatarsProps> = ({
  threadId,
  participantAgentIds,
  agentStatuses,
  canAdd = true,
  canRemove = true,
  focusAgentId = null,
  focusMemoryId = null,
  focusSummaryId = null,
  memoryNoticeRequest = null,
  onAgentAdded,
  onAgentRemoved,
}) => {
  const [entries, setEntries] = useState<AgentEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadN, setReloadN] = useState(0);
  // An agent id, or ADD_MENU for the add list.
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<AgentPopoverView>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const avatarButtons = useRef(new Map<string, HTMLButtonElement>());
  const setAvatarButton = useCallback((agentId: string, element: HTMLButtonElement | null) => {
    if (element) avatarButtons.current.set(agentId, element);
    else avatarButtons.current.delete(agentId);
  }, []);
  const addChipRef = useRef<HTMLButtonElement | null>(null);

  const rosterKey = participantAgentIds?.join('|') ?? '';
  const loadedThread = useRef<string | null>(null);
  useEffect(() => {
    let canceled = false;
    // A roster change keeps the avatars (and an open popover) while it reloads.
    if (loadedThread.current !== threadId) {
      loadedThread.current = threadId;
      setEntries(null);
      setOpenId(null);
    }
    setError(null);
    loadThreadAgents(threadId).then(
      (loaded) => {
        if (!canceled) setEntries(agentEntries(loaded));
      },
      (err: unknown) => {
        if (!canceled) setError(getErrorMessage(err, 'Failed to load agents'));
      }
    );
    return () => {
      canceled = true;
    };
  }, [threadId, rosterKey, reloadN]);

  const openAgent = useCallback(
    (list: AgentEntry[], agentId: string | null, nextView: AgentPopoverView) => {
      const target = list.find((e) => e.participant.agentId === agentId) ?? list[0];
      if (!target) return;
      setOpenId(target.participant.agentId);
      setView(nextView);
    },
    []
  );

  // A memory or summary link may name no agent: it opens on the first one.
  const focusKey =
    focusAgentId || focusMemoryId || focusSummaryId
      ? [threadId, focusAgentId, focusMemoryId, focusSummaryId].join('|')
      : null;
  const appliedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (focusKey === null) {
      appliedFocus.current = null;
      return;
    }
    if (!entries || appliedFocus.current === focusKey) return;
    appliedFocus.current = focusKey;
    openAgent(
      entries,
      focusAgentId,
      focusSummaryId ? 'summaries' : focusMemoryId ? 'memories' : null
    );
  }, [focusKey, entries, focusAgentId, focusMemoryId, focusSummaryId, openAgent]);

  const noticeN = memoryNoticeRequest?.n ?? null;
  const noticeAgentId = memoryNoticeRequest?.agentId ?? null;
  const handledNoticeN = useRef<number | null>(null);
  useEffect(() => {
    if (noticeN === null) {
      handledNoticeN.current = null;
      return;
    }
    if (!entries || handledNoticeN.current === noticeN) return;
    handledNoticeN.current = noticeN;
    openAgent(entries, noticeAgentId, 'memories');
  }, [noticeN, noticeAgentId, entries, openAgent]);

  const toggleAgent = useCallback((agentId: string) => {
    setView(null);
    setOpenId((current) => (current === agentId ? null : agentId));
  }, []);

  const close = useCallback(() => setOpenId(null), []);

  const handleParticipantUpdated = useCallback((updated: ThreadParticipant) => {
    setEntries((prev) =>
      prev
        ? prev.map((e) =>
            e.participant.agentId === updated.agentId ? { ...e, participant: updated } : e
          )
        : prev
    );
  }, []);

  // The removed avatar took focus with it; the row's first control gets it.
  const focusRowNext = useRef(false);
  const handleParticipantRemoved = useCallback(
    (agentId: string) => {
      setEntries((prev) => (prev ? prev.filter((e) => e.participant.agentId !== agentId) : prev));
      setOpenId(null);
      focusRowNext.current = true;
      onAgentRemoved?.();
    },
    [onAgentRemoved]
  );
  useEffect(() => {
    if (!focusRowNext.current) return;
    focusRowNext.current = false;
    rowRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, [entries]);

  const handleAdded = useCallback(() => {
    setReloadN((n) => n + 1);
    onAgentAdded?.();
  }, [onAgentAdded]);

  const openEntry =
    openId !== null && openId !== ADD_MENU
      ? (entries?.find((e) => e.participant.agentId === openId) ?? null)
      : null;
  // Set when the avatar mounted, which is before anything can open its popover.
  const openAnchor = openEntry
    ? (avatarButtons.current.get(openEntry.participant.agentId) ?? null)
    : null;

  if (!canAdd && entries !== null && entries.length === 0 && !error) return null;

  return (
    <div ref={rowRef} className={styles.row} role="group" aria-label="Agents in this thread">
      {error && (
        <span className={styles.rowError} role="alert">
          {error}
        </span>
      )}
      {(entries ?? []).map((entry) => (
        <AgentAvatarButton
          key={entry.participant.agentId}
          threadId={threadId}
          entry={entry}
          compacting={agentStatuses?.get(entry.participant.agentId) === 'compacting'}
          open={openId === entry.participant.agentId}
          onToggle={toggleAgent}
          anchorRef={setAvatarButton}
        />
      ))}
      {canAdd && entries !== null && (
        <button
          ref={addChipRef}
          type="button"
          className={styles.addChip}
          aria-label="Add an agent"
          aria-haspopup="dialog"
          aria-expanded={openId === ADD_MENU}
          title="Add an agent to this thread"
          onClick={() => setOpenId((current) => (current === ADD_MENU ? null : ADD_MENU))}
        >
          +
        </button>
      )}
      {openEntry && openAnchor && (
        // One instance per thread and agent: a save that settles after a
        // switch lands in the popover it started from, which is gone,
        // instead of writing its text into the next agent's.
        <AgentPopover
          key={`${threadId}:${openEntry.participant.agentId}`}
          anchor={openAnchor}
          threadId={threadId}
          entry={openEntry}
          view={view}
          onViewChange={setView}
          compacting={agentStatuses?.get(openEntry.participant.agentId) === 'compacting'}
          canRemove={canRemove}
          focusMemoryId={focusMemoryId}
          focusSummaryId={focusSummaryId}
          memoryNoticeN={noticeN}
          onParticipantUpdated={handleParticipantUpdated}
          onParticipantRemoved={handleParticipantRemoved}
          onClose={close}
        />
      )}
      {openId === ADD_MENU && addChipRef.current && entries && (
        <AddAgentMenu
          anchor={addChipRef.current}
          threadId={threadId}
          existingAgentIds={entries.map((e) => e.participant.agentId)}
          onAdded={handleAdded}
          onClose={close}
        />
      )}
    </div>
  );
};
