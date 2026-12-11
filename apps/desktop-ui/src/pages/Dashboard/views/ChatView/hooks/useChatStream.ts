import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  WsMessage,
  ClarificationRequestPayload,
  ClarificationAnswer,
  ClarificationStatus,
  ToolConfirmationDecision,
  ToolConfirmationRequestPayload,
} from '@snaglet/shared/types';
import { useWs } from '@desktop/ws/useWs';
import { showToast } from '@desktop/utils/toast';
import { registerViewedThread } from '@desktop/components/AgentPopups/viewedThreads';
import { publishClarification } from '@desktop/components/AgentCursorOverlay/clarificationStore';
import type { ThreadMessage } from '@desktop/utils/api';
import {
  applyStreamingBatch,
  applyThinkingBatch,
  streamingToThreadMessage,
  type PendingStreamChunk,
} from './chatStreamHelpers';
import { useChatSocketSession } from './useChatSocketSession';
import { useThreadHistory } from './useThreadHistory';
import { useToolCallCorrelation } from './useToolCallCorrelation';
import type { FrameHandlerCtx, PendingSend } from './chatStreamFrameContext';
import {
  handleDone,
  handleMessageCreated,
  handleMessageUpdated,
  handleAbortedOrError,
  handleThreadCleared,
  handleThreadTrimmed,
} from './chatStreamTranscriptHandlers';
import {
  handleAgentStatus,
  handleClarificationRequest,
  handleClarificationTimeout,
  handleCompacted,
  handleCompacting,
  handleDelta,
  handleDispatchHint,
  handleMemoryExtraction,
  handleModelFallback,
  handleSessionCreated,
  handleStreamRetry,
  handleThinkingChunk,
  handleToolCall,
  handleToolConfirmationRequest,
  handleToolConfirmationTimeout,
  handleToolResult,
  type StreamChunkBuffer,
} from './chatStreamRunHandlers';
import type {
  AgentStatus,
  MemoryExtractionNotice,
  StreamingMessage,
  UseChatStreamResult,
} from './types';
import { isoNow } from '@snaglet/shared/utils';
import { byCreatedAt } from '@desktop/utils/chronology';

/**
 * useChatStream: the realtime contract for one thread. Composes
 * `useThreadHistory` (REST history and participants), `useChatSocketSession`
 * (subscribe and resume) and `useToolCallCorrelation`, and owns the local
 * streaming, status and optimistic state plus the send actions. Per-frame
 * bodies live in `chatStreamTranscriptHandlers` / `chatStreamRunHandlers`.
 * A frame that arrives before the REST fetch resolves is kept, because
 * `useThreadHistory` merges by id.
 */

/** Batch window (ms) for high-frequency delta and thinking-chunk frames. */
export const STREAM_THROTTLE_MS = 60;

interface UseChatStreamOpts {
  /**
   * When set, the message history loads a window centered on this id
   * instead of the most recent page. Forwarded to `useThreadHistory`.
   */
  focusMessageId?: string | null;
  /** Changes per message-focus navigation so a same-thread hit seeks again. */
  focusRequestId?: number | null;
}

export function useChatStream(threadId: string, opts: UseChatStreamOpts = {}): UseChatStreamResult {
  const { send, addMessageListener } = useWs();
  const {
    messages,
    setMessages,
    activities,
    setActivities,
    participantAgentIds,
    loading,
    refetchParticipants,
    hasMoreOlder,
    hasMoreNewer,
    paginating,
    pageError,
    loadOlder,
    loadNewer,
    initialFocusMessageId,
    initialFocusRequestId,
    initialFocusIsNavigation,
    reload: reloadHistory,
    refreshLatest,
    error: historyError,
    retry: retryHistory,
  } = useThreadHistory(threadId, {
    focusMessageId: opts.focusMessageId ?? null,
    focusRequestId: opts.focusRequestId ?? null,
  });
  const { sessionId, sessionIdRef, setSessionId } = useChatSocketSession(
    threadId,
    participantAgentIds.length,
    refetchParticipants
  );
  const correlation = useToolCallCorrelation(threadId);

  const [streaming, setStreaming] = useState<Map<string, StreamingMessage>>(new Map());
  const [agentStatuses, setAgentStatuses] = useState<Map<string, AgentStatus>>(new Map());
  // Optimistic user messages — added immediately on send so the input
  // doesn't appear to stall while we wait for the server's echo. Each
  // is dropped when the matching server-side message_created arrives
  // (matched FIFO by content).
  const [optimistic, setOptimistic] = useState<ThreadMessage[]>([]);
  const [pendingClarification, setPendingClarification] =
    useState<ClarificationRequestPayload | null>(null);
  const [pendingToolConfirmations, setPendingToolConfirmations] = useState<
    ToolConfirmationRequestPayload[]
  >([]);
  // Transient hint shown when the user sends a message in a group thread
  // without @mentioning any agent.
  const [dispatchHint, setDispatchHint] = useState<string | null>(null);
  // Ephemeral memory-extraction notices ("N memories saved · M proposed").
  // Pane-local by design: not persisted, gone on reload.
  const [memoryExtractions, setMemoryExtractions] = useState<MemoryExtractionNotice[]>([]);
  // Live wave number during a multi-wave dispatch (from socket:agent:continuing,
  // which only fires from wave 2 on). Null outside multi-wave runs.
  const [currentWave, setCurrentWave] = useState<number | null>(null);
  // The most recent send that failed at the send stage (server rejected
  // it before any run started, so it arrives as a socket:error with no
  // agentId). Surfaced to ChatView so the composer can restore the typed
  // text — the send never became a persisted message, so the text would
  // otherwise be lost. Cleared once ChatView has restored it.
  const [lastSendError, setLastSendError] = useState<{ text: string; message: string } | null>(
    null
  );

  // Mirror streaming state in a ref synchronously on every write so
  // flushPendingStreamChunks() + handleDone() in the same tick never read a
  // stale Map before React commits.
  const streamingRef = useRef<Map<string, StreamingMessage>>(streaming);
  const setStreamingSynced = useCallback<
    React.Dispatch<React.SetStateAction<Map<string, StreamingMessage>>>
  >((action) => {
    const next =
      typeof action === 'function'
        ? (action as (p: Map<string, StreamingMessage>) => Map<string, StreamingMessage>)(
            streamingRef.current
          )
        : action;
    streamingRef.current = next;
    setStreaming(next);
  }, []);

  // The last unconfirmed send, kept so a send-stage rejection (socket:error
  // with no agentId) can restore the typed text and fire one silent retry
  // for "Session not found". One slot is enough: a send is confirmed or has
  // failed before the user sends again.
  const pendingSendRef = useRef<PendingSend | null>(null);
  // Session ids the server issued this pane for the current thread; see
  // FrameHandlerCtx.ownSessionIdsRef.
  const ownSessionIdsRef = useRef<Set<string>>(new Set());
  // Bounds the auto-retry: if session:resume yields no session:created
  // (e.g. server down), still surface the failure instead of hanging.
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  // Throttle buffer for high-frequency delta and thinking-chunk frames. Held in
  // refs scoped to `threadId` + unmount so listener re-subscriptions (e.g.
  // participant updates) never discard buffered chunks.
  const pendingChunksRef = useRef<Map<string, PendingStreamChunk>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushPendingChunks = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = pendingChunksRef.current;
    if (pending.size === 0) return;
    const batch = Array.from(pending.values());
    pending.clear();
    setStreamingSynced((prev) => applyStreamingBatch(prev, batch));
    if (batch.some((chunk) => chunk.thinkingText.length > 0)) {
      setActivities((prev) => applyThinkingBatch(prev, batch));
    }
  }, [setStreamingSynced, setActivities]);

  const discardPendingChunks = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingChunksRef.current.clear();
  }, []);

  const streamBuffer = useMemo<StreamChunkBuffer>(
    () => ({
      enqueueDelta: (tid, agentId, runId, text) => {
        const key = `${agentId}:${runId}`;
        const existing = pendingChunksRef.current.get(key);
        if (existing) {
          existing.deltaText += text;
        } else {
          pendingChunksRef.current.set(key, {
            threadId: tid,
            agentId,
            runId,
            deltaText: text,
            thinkingText: '',
          });
        }
        if (flushTimerRef.current === null) {
          flushTimerRef.current = setTimeout(flushPendingChunks, STREAM_THROTTLE_MS);
        }
      },
      enqueueThinking: (tid, agentId, runId, text) => {
        const key = `${agentId}:${runId}`;
        const existing = pendingChunksRef.current.get(key);
        if (existing) {
          existing.thinkingText += text;
        } else {
          pendingChunksRef.current.set(key, {
            threadId: tid,
            agentId,
            runId,
            deltaText: '',
            thinkingText: text,
          });
        }
        if (flushTimerRef.current === null) {
          flushTimerRef.current = setTimeout(flushPendingChunks, STREAM_THROTTLE_MS);
        }
      },
    }),
    [flushPendingChunks]
  );

  // Reset transient state on threadId change and clear any pending flush timer
  // on thread switch or unmount. The REST + correlation resets are owned by
  // their respective hooks.
  useEffect(() => {
    discardPendingChunks();
    setStreamingSynced(new Map());
    setAgentStatuses(new Map());
    setOptimistic([]);
    setPendingClarification(null);
    setPendingToolConfirmations([]);
    setMemoryExtractions([]);
    setDispatchHint(null);
    setCurrentWave(null);
    pendingSendRef.current = null;
    ownSessionIdsRef.current = new Set();
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setLastSendError(null);
    return () => {
      discardPendingChunks();
    };
  }, [threadId, setStreamingSynced, discardPendingChunks]);

  // Catch up on history missed while the socket was down. The re-fetched
  // page can hold user rows whose `message_created` never arrived; each
  // retires one matching optimistic echo (FIFO by content, as the live frame
  // does) so a send that did land is neither shown twice nor left pending.
  const resyncHistory = useCallback(() => {
    void refreshLatest().then((added) => {
      const persistedTexts = added.filter((m) => m.role === 'user').map((m) => m.content);
      if (persistedTexts.length === 0) return;
      setOptimistic((prev) => {
        const remaining = [...prev];
        for (const text of persistedTexts) {
          const idx = remaining.findIndex((m) => m.content === text);
          if (idx >= 0) remaining.splice(idx, 1);
        }
        return remaining.length === prev.length ? prev : remaining;
      });
      const pending = pendingSendRef.current;
      if (pending && persistedTexts.includes(pending.text)) {
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        pendingSendRef.current = null;
      }
    });
  }, [refreshLatest]);

  // Finalize a failed send: toast the reason, drop the dead optimistic
  // bubble, and hand the typed text back to the composer (via
  // lastSendError) so it's never lost. Clears the pending slot + retry
  // timer so a later successful send can't re-trigger any of this.
  const failSend = useCallback(
    (optimisticId: string, text: string, reason: string) => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      pendingSendRef.current = null;
      setOptimistic((prev) => prev.filter((m) => m.id !== optimisticId));
      showToast(reason, { durationMs: 6000 });
      setLastSendError({ text, message: reason });
    },
    [setOptimistic]
  );

  // One listener handles every frame type. The WS provider is app-wide, so
  // every open chat sees every frame: drop any whose `channel` isn't this
  // thread, so side-by-side chats sharing an agent don't render each other's
  // stream. Direct sends leave `channel` undefined and are scoped by the
  // payload's `threadId`. `ctx` hands the handlers this hook's setters and
  // refs, and is rebuilt only when a dependency (threadId) changes.
  useEffect(() => {
    const ctx: FrameHandlerCtx = {
      threadId,
      send,
      failSend,
      correlation,
      streamingRef,
      pendingSendRef,
      retryTimerRef,
      ownSessionIdsRef,
      setMessages,
      setActivities,
      setSessionId,
      setStreaming: setStreamingSynced,
      setAgentStatuses,
      setOptimistic,
      setPendingClarification,
      setPendingToolConfirmations,
      setDispatchHint,
      setMemoryExtractions,
      setLastSendError,
      reloadHistory,
      resyncHistory,
    };
    const handle = (raw: WsMessage) => {
      if (raw.channel != null && raw.channel !== threadId) return;
      const payload = raw.payload as { threadId?: string } | undefined;
      if (payload?.threadId && payload.threadId !== threadId) return;
      switch (raw.type) {
        case 'socket:session:created':
          flushPendingChunks();
          handleSessionCreated(raw, ctx);
          break;
        case 'socket:chat:message_created':
          flushPendingChunks();
          handleMessageCreated(raw, ctx);
          break;
        case 'socket:chat:message_updated':
          handleMessageUpdated(raw, ctx);
          break;
        case 'socket:delta':
          handleDelta(raw, ctx, streamBuffer);
          break;
        case 'socket:agent:stream:retry':
          flushPendingChunks();
          handleStreamRetry(raw, ctx);
          break;
        case 'socket:thinking:chunk':
          handleThinkingChunk(raw, ctx, streamBuffer);
          break;
        case 'socket:tool:call':
          flushPendingChunks();
          handleToolCall(raw, ctx);
          break;
        case 'socket:tool:result':
          flushPendingChunks();
          handleToolResult(raw, ctx);
          break;
        case 'socket:done':
          flushPendingChunks();
          handleDone(raw, ctx);
          break;
        case 'socket:chat:aborted':
        case 'socket:error':
          flushPendingChunks();
          handleAbortedOrError(raw, ctx);
          break;
        // Mid-run queue ack: the server parked the send for the active run.
        // Not a "sent" signal: the optimistic bubble stays pending until the
        // persisted socket:chat:message_created lands.
        case 'socket:chat:queued':
          break;
        case 'socket:chat:dispatch_hint':
          handleDispatchHint(raw, ctx);
          break;
        case 'socket:agent:model:fallback':
          flushPendingChunks();
          handleModelFallback(raw, ctx);
          break;
        case 'socket:agent:status':
          handleAgentStatus(raw, ctx);
          break;
        case 'socket:agent:continuing': {
          // Live wave indicator: the server stamps the 1-indexed wave on the
          // continuing frame. Monotonic per run (mid-wave joiners re-announce
          // earlier waves; keep the max).
          const wave = (raw.payload as { wave?: number } | undefined)?.wave;
          if (typeof wave === 'number') {
            setCurrentWave((prev) => (prev === null || wave > prev ? wave : prev));
          }
          break;
        }
        case 'socket:thread:compacting':
          handleCompacting(raw, ctx);
          break;
        case 'socket:thread:compacted':
          handleCompacted(raw, ctx);
          break;
        case 'socket:thread:memory-extraction':
          handleMemoryExtraction(raw, ctx);
          break;
        case 'socket:thread:cleared':
          discardPendingChunks();
          handleThreadCleared(ctx);
          break;
        case 'socket:thread:trimmed':
          discardPendingChunks();
          handleThreadTrimmed(raw, ctx);
          break;
        case 'socket:clarification:request':
          handleClarificationRequest(raw, ctx);
          break;
        case 'socket:clarification:timeout':
          handleClarificationTimeout(raw, ctx);
          break;
        case 'socket:tool:confirmation_request':
          handleToolConfirmationRequest(raw, ctx);
          break;
        case 'socket:tool:confirmation_timeout':
          handleToolConfirmationTimeout(raw, ctx);
          break;
      }
    };
    return addMessageListener(handle);
  }, [
    addMessageListener,
    threadId,
    correlation,
    setActivities,
    setMessages,
    setSessionId,
    setStreamingSynced,
    streamBuffer,
    flushPendingChunks,
    discardPendingChunks,
    failSend,
    send,
    reloadHistory,
    resyncHistory,
  ]);

  const sendMessage = useCallback(
    (text: string) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      setDispatchHint(null);
      // A fresh send supersedes any prior surfaced failure.
      setLastSendError(null);
      // Optimistic — the user's bubble appears instantly. The matching
      // server `socket:chat:message_created` will replace it (or rather
      // append the real row and remove this one) within a round-trip.
      const optimisticId = `optimistic:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
      const optimisticMsg: ThreadMessage = {
        id: optimisticId,
        threadId: threadId,
        role: 'user',
        agentId: null,
        content: text,
        createdAt: isoNow(),
        // Pending until the server's persisted ack (socket:chat:message_created)
        // lands. A socket:chat:queued response is not "sent": a queued message
        // can still be lost if its persist failed.
        pending: true,
      };
      setOptimistic((prev) => [...prev, optimisticMsg]);
      // Track this send so a send-stage rejection (socket:error, no agentId)
      // can restore the text and — for "Session not found" — retry once.
      pendingSendRef.current = { optimisticId, text, retriedOnce: false, resent: false };

      send({
        type: 'socket:chat:send',
        payload: { sessionId: sid, message: text },
      });
    },
    [send, threadId, sessionIdRef]
  );

  const stopGeneration = useCallback(() => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    send({ type: 'socket:chat:abort', payload: { sessionId: sid } });
  }, [send, sessionIdRef]);

  const stopAgentGeneration = useCallback(
    (agentId: string) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      send({ type: 'socket:chat:abort', payload: { sessionId: sid, agent_id: agentId } });
    },
    [send, sessionIdRef]
  );

  const respondToClarification = useCallback(
    (callId: string, status: ClarificationStatus, answers: Record<string, ClarificationAnswer>) => {
      const sid = sessionIdRef.current;
      if (sid) {
        send({
          type: 'socket:clarification:response',
          payload: { sessionId: sid, callId, status, answers },
        });
      }
      setPendingClarification((prev) => (prev?.callId === callId ? null : prev));
    },
    [send, sessionIdRef]
  );

  // Offer the pending Ask to the cursor overlay, which may show it as a card
  // beside the asking agent's flower (the composer panel then stands down).
  useEffect(() => {
    if (!pendingClarification) return undefined;
    return publishClarification({
      request: pendingClarification,
      respond: respondToClarification,
    });
  }, [pendingClarification, respondToClarification]);

  // This thread's chat is on screen: its asks belong to the composer, not the popup stack.
  useEffect(() => registerViewedThread(threadId), [threadId]);

  const clearDispatchHint = useCallback(() => setDispatchHint(null), []);
  const clearSendError = useCallback(() => setLastSendError(null), []);

  const respondToToolConfirmation = useCallback(
    (callId: string, decision: ToolConfirmationDecision): void => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      send({
        type: 'socket:tool:confirm',
        payload: { sessionId: sid, callId, decision },
      });
      setPendingToolConfirmations((prev) => prev.filter((request) => request.callId !== callId));
    },
    [send, sessionIdRef]
  );

  // Keep persisted + optimistic messages sorted independently of streaming
  // chunks so deltas only merge into the tail without re-sorting the whole list.
  const sortedBase = useMemo(() => {
    const base = optimistic.length === 0 ? messages : [...messages, ...optimistic];
    for (let i = 1; i < base.length; i++) {
      const prevMsg = base[i - 1];
      const currMsg = base[i];
      if (prevMsg && currMsg && byCreatedAt(prevMsg, currMsg) > 0) {
        return [...base].sort(byCreatedAt);
      }
    }
    return base;
  }, [messages, optimistic]);

  // Combined display list. Sorting by ISO created_at keeps user/agent
  // bubbles interleaved correctly when multiple agents run in parallel.
  // Streaming projections with empty content (an accumulator that was
  // just finalized by its utterance's message_created, or reset at a tool
  // boundary) are filtered out — the gray transient preview should
  // disappear until the next iteration starts producing deltas.
  const combined = useMemo(() => {
    const streamingRows: ThreadMessage[] = [];
    for (const s of streaming.values()) {
      if (s.content.length === 0) continue;
      streamingRows.push(streamingToThreadMessage(s));
    }
    if (streamingRows.length === 0) return sortedBase;
    if (streamingRows.length > 1) streamingRows.sort(byCreatedAt);
    const firstStream = streamingRows[0];
    const lastBase = sortedBase[sortedBase.length - 1];
    if (!firstStream || !lastBase) return streamingRows;
    if (byCreatedAt(lastBase, firstStream) <= 0) {
      return [...sortedBase, ...streamingRows];
    }
    // Streaming entry precedes the tail of sortedBase (e.g. parallel agents):
    // merge only from the first base row newer than firstStream.
    let split = sortedBase.length - 1;
    while (split > 0) {
      const candidate = sortedBase[split - 1];
      if (!candidate || byCreatedAt(candidate, firstStream) <= 0) break;
      split -= 1;
    }
    const tail = [...sortedBase.slice(split), ...streamingRows].sort(byCreatedAt);
    return [...sortedBase.slice(0, split), ...tail];
  }, [sortedBase, streaming]);

  // Working = any agent has a non-idle status OR we're holding any
  // streaming entries. The status map alone misses the window between
  // socket:done (which clears the status) and the next message_created;
  // the streaming map alone misses tool-only iterations where status
  // updates but no streaming entry exists yet.
  const working = agentStatuses.size > 0 || streaming.size > 0;

  // The wave indicator only means something while a run is live. Clearing is
  // debounced: between waves `working` flickers false, and an instant reset
  // would lose the wave number. A real ending stays idle past the delay.
  useEffect(() => {
    if (working) return;
    const timer = window.setTimeout(() => setCurrentWave(null), 2500);
    return () => window.clearTimeout(timer);
  }, [working]);

  return {
    messages: combined,
    activities,
    agentStatuses,
    memoryExtractions,
    ready: sessionId !== null,
    loading,
    historyError,
    retryHistory,
    working,
    participantCount: participantAgentIds.length,
    participantAgentIds,
    refetchParticipants,
    sendMessage,
    stopGeneration,
    stopAgentGeneration,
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
    initialFocusMessageId,
    initialFocusRequestId,
    initialFocusIsNavigation,
    dispatchHint,
    currentWave,
    clearDispatchHint,
    lastSendError,
    clearSendError,
  };
}
