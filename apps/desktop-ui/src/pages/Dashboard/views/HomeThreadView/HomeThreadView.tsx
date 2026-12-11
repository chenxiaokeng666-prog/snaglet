import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import type { SnagletAgent } from '@snaglet/shared/types';
import { Button, EmptyState } from '@desktop/components';
import { PartyAvatar, PartyName } from '@desktop/features/home-thread';
import { agentsApi, threadsApi, type ThreadMessage } from '@desktop/utils/api';
import { useUserProfile } from '@desktop/features/user-profile/userProfile';
import { onLibraryEvent } from '@desktop/utils/workspaceEvents';
import { getErrorMessage } from '@snaglet/shared/utils';
import { MessageList } from '../ChatView/MessageList/MessageList';
import type { MessageAuthor } from '../ChatView/MessageRow/MessageRow';
import { Composer } from '../ChatView/Composer/Composer';
import { ClarificationPrompt } from '../ChatView/ClarificationPrompt';
import { ToolConfirmationPrompt } from '../ChatView/ToolConfirmationPrompt';
import { CursorApprovalPrompts } from '../ChatView/CursorApprovalPrompt';
import { ClearThreadModal } from '../ChatView/ClearThreadModal/ClearThreadModal';
import { ClearThreadButton } from '../ChatView/ThreadTopBar';
import { ForkThreadModal } from './ForkThreadModal';
import { showToast } from '@desktop/utils/toast';
import { requestOpenThread } from '@desktop/utils/openThread';
import { useDashboardNavigation } from '@desktop/pages/Dashboard/selection/DashboardNavigationContext';
import { ThreadAvatars } from '../ChatView/ThreadAvatars/ThreadAvatars';
import { useChatStream } from '../ChatView/hooks/useChatStream';
import type { RunActivity } from '../ChatView/hooks/types';
import styles from './HomeThreadView.module.scss';

interface HomeThreadViewProps {
  threadId: string;
  /** Pane title cache, shown until the agent loads. */
  title?: string | null;
  /** Close the pane this view renders in (its agent, and with it the thread, was deleted). */
  onClosePane?: () => void;
}

/** Newest message the server has stored (not an optimistic or streaming row). */
function newestStoredId(messages: readonly ThreadMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message && !message.pending && !message.id.startsWith('streaming:')) return message.id;
  }
  return null;
}

function agentAuthor(agentId: string, agent: SnagletAgent | null): MessageAuthor {
  return {
    name: agent?.name ?? 'agent',
    avatar: (
      <PartyAvatar
        party={{
          agentId,
          cursorSpec: agent?.cursorSpec ?? null,
          avatarUrl: agent?.avatarUrl ?? null,
        }}
      />
    ),
  };
}

/**
 * An agent's home thread: the user's standing conversation with one agent,
 * read like a chat app (each bubble shows its author's avatar and name) on top
 * of the ordinary thread transcript, stream and composer. Sending goes through
 * the normal chat path, so the agent answers; its avatar above the composer
 * opens its settings for this thread, with no way to add or remove an agent.
 *
 * The open pane keeps the thread marked read. A home thread lives exactly as
 * long as its agent: it offers Clear (permanently deletes the messages) and
 * Fork (copies the history into a workspace thread), never Delete. The pane
 * closes when the agent is deleted.
 */
export const HomeThreadView: FC<HomeThreadViewProps> = ({
  threadId,
  title = null,
  onClosePane,
}) => {
  const {
    messages,
    activities,
    memoryExtractions,
    ready,
    loading,
    historyError,
    retryHistory,
    working,
    participantAgentIds: agentIds,
    sendMessage,
    stopGeneration,
    pendingClarification,
    respondToClarification,
    pendingToolConfirmations,
    respondToToolConfirmation,
    hasMoreOlder,
    hasMoreNewer,
    paginating,
    pageError,
    loadOlder,
    loadNewer,
    lastSendError,
    clearSendError,
    agentStatuses,
  } = useChatStream(threadId);

  const [agents, setAgents] = useState<ReadonlyMap<string, SnagletAgent>>(() => new Map());
  const { profile } = useUserProfile();
  const userName = profile?.name.trim() || 'You';

  useEffect(() => {
    let canceled = false;
    // Archived agents too: their home threads still name and draw them.
    agentsApi.list({ includeArchived: true }).then(
      (rows) => {
        if (!canceled) setAgents(new Map(rows.map((agent) => [agent.id, agent])));
      },
      (err: unknown) => console.error('HomeThreadView: failed to load agents', getErrorMessage(err))
    );
    return () => {
      canceled = true;
    };
  }, []);

  const agentNameById = useMemo(
    () => new Map([...agents.values()].map((agent) => [agent.id, agent.name])),
    [agents]
  );

  // One stable author object per party: message rows are memoized on it.
  const userAuthor = useMemo<MessageAuthor>(
    () => ({ name: userName, label: <PartyName name={userName} isYou /> }),
    [userName]
  );
  const knownAuthors = useMemo(
    () => new Map([...agents.values()].map((agent) => [agent.id, agentAuthor(agent.id, agent)])),
    [agents]
  );
  // Authors no roster lists (a deleted agent's messages, shown as the ghost's).
  const otherAuthors = useRef(new Map<string, MessageAuthor>());
  const authorFor = useCallback(
    (row: { message?: ThreadMessage; activity?: RunActivity }): MessageAuthor | null => {
      if (row.message?.role === 'user') return userAuthor;
      const agentId = row.activity?.agentId ?? row.message?.agentId ?? null;
      if (!agentId) return null;
      const known = knownAuthors.get(agentId);
      if (known) return known;
      let other = otherAuthors.current.get(agentId);
      if (!other) {
        other = agentAuthor(agentId, null);
        otherAuthors.current.set(agentId, other);
      }
      return other;
    },
    [knownAuthors, userAuthor]
  );

  // Read once the history is in, then once per newly stored message, so a
  // re-render or a history reload with nothing new stored sends nothing.
  const newestId = newestStoredId(messages);
  const markedThrough = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (loading) return;
    if (markedThrough.current === newestId) return;
    markedThrough.current = newestId;
    threadsApi.markRead(threadId).catch((err: unknown) => {
      console.error('HomeThreadView: failed to mark the thread read', getErrorMessage(err));
    });
  }, [threadId, newestId, loading]);

  // Deleted here or elsewhere: the pane goes, once.
  const [gone, setGone] = useState(false);
  const closedRef = useRef(false);
  const close = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    setGone(true);
    onClosePane?.();
  }, [onClosePane]);
  useEffect(
    () =>
      onLibraryEvent((event) => {
        if (event.type === 'deleted' && event.kind === 'thread' && event.id === threadId) close();
      }),
    [threadId, close]
  );

  // Prefer the app's own pane navigation when HomeThreadView is mounted inside the
  // Dashboard; fall back to the global open-thread bus otherwise (e.g. an
  // isolated test render with no provider).
  const nav = useDashboardNavigation();
  const openThreadInPane = useCallback(
    (id: string, titleHint?: string | null) => {
      if (nav?.openThread) nav.openThread(id, titleHint);
      else requestOpenThread(id, titleHint);
    },
    [nav]
  );

  const [showClear, setShowClear] = useState(false);
  const [showFork, setShowFork] = useState(false);
  // Fork needs history to copy. The server refuses an empty thread too; this
  // just keeps the button honest while the page is loaded.
  const hasMessages = !loading && messages.length > 0;

  if (gone) {
    return (
      <div className={styles.shell}>
        <EmptyState
          title="Home thread deleted"
          body="Its agent was deleted, and its home thread with it."
        />
      </div>
    );
  }

  const agentNames = agentIds.map((id) => agentNameById.get(id) ?? 'agent');
  const homeThreadTitle = `${agentNames.join(', ')} · Home thread`;
  // Prefilled fork title, e.g. "Sprout · Home thread · Nov 6".
  const forkDefaultTitle = `${homeThreadTitle} · ${new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })}`;
  const replyTo = agentIds[0] ? (agentNameById.get(agentIds[0]) ?? 'the agent') : 'the agent';
  const placeholder = loading
    ? 'Loading…'
    : historyError
      ? 'Couldn’t load this conversation'
      : !ready
        ? 'Connecting…'
        : `Message ${replyTo}`;

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.parties} aria-hidden>
          {agentIds.map((id) => {
            const agent = agents.get(id);
            return (
              <PartyAvatar
                key={id}
                size={24}
                party={{
                  agentId: id,
                  cursorSpec: agent?.cursorSpec ?? null,
                  avatarUrl: agent?.avatarUrl ?? null,
                }}
              />
            );
          })}
        </span>
        <h2 className={styles.title}>
          {agentNames.length > 0 && agents.size > 0 ? homeThreadTitle : title || 'Home thread'}
        </h2>
        <span className={styles.actions}>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Fork thread to workspace"
            disabled={!hasMessages || working}
            title={
              working
                ? 'The agent is replying — wait for it to finish, then fork'
                : hasMessages
                  ? 'Copy this conversation’s history into a new workspace thread'
                  : 'Nothing to fork — this thread has no messages yet'
            }
            onClick={() => setShowFork(true)}
          >
            <span className={styles.forkLabelLong}>Fork thread to workspace</span>
            <span className={styles.forkLabelShort} aria-hidden>
              Fork
            </span>
          </Button>
          <ClearThreadButton onClear={() => setShowClear(true)} />
        </span>
      </header>

      <div className={styles.chat}>
        <MessageList
          messages={messages}
          activities={activities}
          agentNameById={agentNameById}
          loading={loading}
          failed={historyError !== null}
          renderMode="md"
          hasMoreOlder={hasMoreOlder}
          hasMoreNewer={hasMoreNewer}
          paginating={paginating}
          pageError={pageError}
          onLoadOlder={loadOlder}
          onLoadNewer={loadNewer}
          memoryExtractions={memoryExtractions}
          authorFor={authorFor}
        />
        {!loading && historyError && (
          <EmptyState
            layout="inline"
            role="alert"
            title="Couldn’t load this conversation"
            body={historyError}
            action={
              <Button variant="neutral" size="sm" onClick={retryHistory}>
                Retry
              </Button>
            }
          />
        )}
        {pendingClarification && (
          <ClarificationPrompt
            key={pendingClarification.callId}
            request={pendingClarification}
            onRespond={respondToClarification}
          />
        )}
        {pendingToolConfirmations.map((request) => (
          <ToolConfirmationPrompt
            key={request.callId}
            request={request}
            agentName={request.agentId ? agentNameById.get(request.agentId) : undefined}
            onRespond={respondToToolConfirmation}
          />
        ))}
        <CursorApprovalPrompts />
        <ThreadAvatars
          threadId={threadId}
          participantAgentIds={agentIds}
          agentStatuses={agentStatuses}
          canAdd={false}
          canRemove={false}
        />
        <Composer
          placeholder={placeholder}
          threadId={threadId}
          onSubmit={ready ? sendMessage : undefined}
          working={working}
          onStop={stopGeneration}
          restoreText={lastSendError?.text ?? null}
          onRestored={clearSendError}
        />
      </div>

      {showFork && (
        <ForkThreadModal
          threadId={threadId}
          defaultTitle={forkDefaultTitle}
          onClose={() => setShowFork(false)}
          onForked={(thread) => {
            // The tree already learns about the new thread from the server's
            // realtime create event; the toast gives a one-click way in.
            showToast('Forked to workspace', {
              action: {
                label: 'Open thread',
                run: () => openThreadInPane(thread.id, thread.title),
              },
            });
          }}
        />
      )}
      {showClear && (
        <ClearThreadModal
          threadId={threadId}
          threadTitle={homeThreadTitle}
          onClose={() => setShowClear(false)}
        />
      )}
    </div>
  );
};
