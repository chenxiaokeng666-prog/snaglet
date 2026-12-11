import { useEffect, useRef, type FC } from 'react';
import { Button } from '@desktop/components';
import { ExportButton } from '@desktop/components/ExportButton';
import type { ThreadParticipant } from '@desktop/utils/api';
import { AgentThreadMemoriesPanel } from '../settings/AgentThreadMemoriesPanel';
import type { AgentEntry } from '../settings/settings-types';
import { agentEntryRole } from '../settings/threadAgents';
import { useProposedMemories } from '../settings/useProposedMemories';
import { AgentSettingsPage } from './AgentSettingsPage';
import { AvatarSurface } from './AvatarSurface';
import { RemoveFromThread } from './RemoveFromThread';
import { SummaryTimeline } from './SummaryTimeline';
import styles from './ThreadAvatars.module.scss';

const DRAG_SOURCE = '[draggable="true"]';

/** Which list fills the body, or null for the agent's settings form. */
export type AgentPopoverView = 'memories' | 'summaries' | null;

export function agentEntryName({ agent, participant }: AgentEntry): string {
  return agent ? agent.name || 'Untitled agent' : participant.agentId.slice(0, 8);
}

interface AgentPopoverProps {
  anchor: HTMLElement;
  threadId: string;
  entry: AgentEntry;
  view: AgentPopoverView;
  onViewChange: (view: AgentPopoverView) => void;
  compacting: boolean;
  /** False hides "Remove from thread" (a home thread's membership is fixed). */
  canRemove: boolean;
  focusMemoryId: string | null;
  focusSummaryId: string | null;
  /** Changes when a memory notice is clicked: the proposals are read again. */
  memoryNoticeN: number | null;
  onParticipantUpdated: (next: ThreadParticipant) => void;
  onParticipantRemoved: (agentId: string) => void;
  onClose: () => void;
}

/** One agent's settings, memories and summaries in this thread, above its avatar. */
export const AgentPopover: FC<AgentPopoverProps> = ({
  anchor,
  threadId,
  entry,
  view,
  onViewChange,
  compacting,
  canRemove,
  focusMemoryId,
  focusSummaryId,
  memoryNoticeN,
  onParticipantUpdated,
  onParticipantRemoved,
  onClose,
}) => {
  const { participant, agent } = entry;
  const name = agentEntryName(entry);
  const role = agentEntryRole(entry);

  // Proposals recorded in this thread belong to the person, not to one agent:
  // every agent's Memories list shows them first.
  const { proposed, proposedError, loadProposed, resolveProposed } = useProposedMemories(threadId);
  const seenNoticeN = useRef(memoryNoticeN);
  useEffect(() => {
    if (seenNoticeN.current === memoryNoticeN) return;
    seenNoticeN.current = memoryNoticeN;
    if (memoryNoticeN !== null) loadProposed();
  }, [memoryNoticeN, loadProposed]);

  // A press on something draggable may start a drag into the instructions, so
  // it does not close the popover the way other outside presses do. A press
  // that ends as a plain click closes it here instead.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-floating-layer]')) return;
      if (event.target.closest(DRAG_SOURCE)) onClose();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [onClose]);

  return (
    <AvatarSurface
      anchor={anchor}
      label={`${name} in this thread`}
      width={460}
      keepOpenSelector={DRAG_SOURCE}
      onDismiss={onClose}
    >
      <header className={styles.popoverHeader}>
        <div className={styles.popoverHeading}>
          <h3 className={styles.popoverName}>{name}</h3>
          {role && <span className={styles.popoverRole}>{role}</span>}
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label="Close" onClick={onClose}>
          ×
        </Button>
      </header>
      <div className={styles.viewNav} role="group" aria-label="Agent settings sections">
        <Button
          variant="ghost"
          size="sm"
          className={styles.viewNavBtn}
          aria-pressed={view === null}
          title="Context use, model and the rest of this agent's thread settings"
          onClick={() => onViewChange(null)}
        >
          Settings
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={styles.viewNavBtn}
          aria-pressed={view === 'memories'}
          aria-label={proposed.length > 0 ? `Memories, ${proposed.length} proposed` : undefined}
          title={
            proposed.length > 0
              ? `Show this agent's memories in this thread, and ${proposed.length} proposed for your approval`
              : "Show this agent's memories in this thread"
          }
          onClick={() => {
            onViewChange('memories');
            loadProposed();
          }}
        >
          Memories
          {proposed.length > 0 && (
            <span className={styles.viewNavCount} aria-hidden>
              {proposed.length}
            </span>
          )}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={styles.viewNavBtn}
          aria-pressed={view === 'summaries'}
          title="Show this agent's thread summaries"
          onClick={() => onViewChange('summaries')}
        >
          Summaries
        </Button>
      </div>
      {/* Exports every memory the agent holds, not only this thread's. */}
      {view === 'memories' && (
        <div className={styles.exportRow}>
          <ExportButton
            kind="agent_memories"
            id={participant.agentId}
            suggestedName={`${agent?.name ?? 'agent'} memories.md`}
            label="Export all memories"
          />
        </div>
      )}
      <div className={styles.popoverBody}>
        {view === null && (
          <div className={styles.detail}>
            <AgentSettingsPage
              threadId={threadId}
              entry={entry}
              compacting={compacting}
              onParticipantUpdated={onParticipantUpdated}
            />
          </div>
        )}
        {view === 'memories' && (
          <AgentThreadMemoriesPanel
            agentId={participant.agentId}
            agentName={agent?.name ?? null}
            threadId={threadId}
            focusMemoryId={focusMemoryId}
            proposed={proposed}
            proposedError={proposedError}
            onResolveProposed={resolveProposed}
          />
        )}
        {view === 'summaries' && (
          <SummaryTimeline
            threadId={threadId}
            agentId={participant.agentId}
            agentName={name}
            focusSummaryId={focusSummaryId}
          />
        )}
      </div>
      {/* A subagent helper lives in its own hidden thread and goes with it once
          its orchestrator is done; taking it out by hand would orphan it. */}
      {canRemove && !agent?.parentAgentId && (
        <RemoveFromThread
          threadId={threadId}
          agentId={participant.agentId}
          agentName={name}
          onRemoved={onParticipantRemoved}
        />
      )}
    </AvatarSurface>
  );
};
