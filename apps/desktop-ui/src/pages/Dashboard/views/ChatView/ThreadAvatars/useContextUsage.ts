import { useCallback, useEffect, useRef, useState } from 'react';
import type { WsMessage } from '@snaglet/shared/types';
import { threadsApi, type ThreadContextUsage } from '@desktop/utils/api';
import { useWs } from '@desktop/ws/useWs';

/** At this share of the context window the ring and the bar turn to the warning color. */
export const CONTEXT_WARNING_PERCENT = 80;

// A fold, a clear or a trim changes what the agent's next turn sends.
const THREAD_EVENTS: ReadonlySet<string> = new Set([
  'socket:thread:compacted',
  'socket:thread:cleared',
  'socket:thread:trimmed',
]);

/**
 * An agent's context-window use in a thread, or null while unknown.
 * `modelKey` is its effective model: another model has another window.
 */
export function useContextUsage(
  threadId: string,
  agentId: string,
  modelKey: string
): ThreadContextUsage | null {
  const { addMessageListener } = useWs();
  const [usage, setUsage] = useState<ThreadContextUsage | null>(null);
  const request = useRef(0);

  const load = useCallback(() => {
    const n = ++request.current;
    threadsApi.getContextUsage(threadId, agentId).then(
      (next) => {
        if (n === request.current) setUsage(next);
      },
      // A failed refresh keeps the last known figures.
      () => undefined
    );
  }, [threadId, agentId]);

  useEffect(() => {
    setUsage(null);
    load();
    return () => {
      request.current += 1;
    };
  }, [load, modelKey]);

  useEffect(
    () =>
      addMessageListener((raw: WsMessage) => {
        const payload = raw.payload as { threadId?: string; agentId?: string | null } | undefined;
        const forThread =
          raw.type === 'socket:done'
            ? raw.channel === threadId
            : THREAD_EVENTS.has(raw.type) && payload?.threadId === threadId;
        if (!forThread) return;
        if (payload?.agentId != null && payload.agentId !== agentId) return;
        load();
      }),
    [addMessageListener, threadId, agentId, load]
  );

  return usage;
}
