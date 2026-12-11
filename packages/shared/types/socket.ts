/**
 * Socket relay message types — typed WS contracts for agent chat.
 *
 * Client → server messages allow the Snaglet UI (or any consumer) to
 * create a chat session with a specific agent.
 *
 * Server → client messages deliver session confirmations, message edits,
 * agent status, completion signals, error reports, and memory-extraction
 * results.
 */

/** Create a new chat session bound to an agent. */
export interface SocketSessionCreateMsg {
  type: 'socket:session:create';
  payload: {
    agentId: string;
    label?: string;
    /** Optional pane ids, echoed back on a rejection so the client can route it. */
    threadId?: string;
    sessionId?: string;
  };
}

/** Confirms session creation with the assigned session ID. */
export interface SocketSessionCreatedMsg {
  type: 'socket:session:created';
  payload: {
    sessionId: string;
    agentId: string;
    threadId: string;
    title: string | null;
    participantAgentIds?: string[];
    /** Agent IDs the thread shows a status for right now (running, starting or queued). */
    activeAgentIds?: string[];
    /** Each of those agents' status, keyed by agent ID. */
    activeAgentStatuses?: Record<string, AgentShownStatus>;
    /** If the session was interrupted, the last partial message to restore in the UI. */
    interruptedMessage?: string;
  };
}

/**
 * A persisted message's content was edited through
 * PATCH /threads/:threadId/messages/:messageId (e.g. a checkbox toggle).
 * Broadcast to the thread's room only after the update succeeds, to every
 * viewer including the editor. Clients replace the content of the message
 * with this id and ignore an id they do not hold.
 */
export interface SocketChatMessageUpdatedMsg {
  type: 'socket:chat:message_updated';
  payload: {
    threadId: string;
    id: string;
    content: string;
    /** When the edit was saved, ISO 8601 UTC. */
    updatedAt: string;
  };
}

/**
 * Why an agent's run failed. `no_model` means the agent has no usable model
 * and never started a run: the fix is on the agent's page, not in the thread.
 * `output_limit` means the reply stopped at the model's output limit, so it
 * is missing or ends mid-way.
 */
export type RunErrorKind =
  | 'timeout'
  | 'model_failure'
  | 'rate_limit'
  | 'runtime'
  | 'aborted'
  | 'no_model'
  | 'output_limit';

/** Structured shape carried on a `socket:chat:message_created` for run failures. */
export interface ChatRunErrorPayload {
  kind: RunErrorKind;
  summary: string;
  provider?: string | null;
  model_id?: string | null;
  agent_name?: string | null;
}

/**
 * Token usage for one run, summed across every provider call the run made.
 *
 * A run is not a single provider call: the turn loop calls the provider once
 * per tool cycle and re-sends the whole prompt each time, so the prompt is
 * billed again on every cycle. `billedInputTokens` is therefore the honest
 * cost figure (Σ per-call input), while `inputTokens` on `SocketDoneMsg.usage`
 * remains the last call's prompt size — the context-window proxy the
 * compaction detector in MessageList compares across messages. The two mean
 * different things and must not be conflated.
 */
export interface RunTokenUsagePayload {
  /** Σ over provider calls of that call's input (fresh + cache read + cache creation). */
  billedInputTokens: number;
  /** Σ over provider calls of output tokens. */
  outputTokens: number;
  /** Σ over provider calls of cache-read input tokens (billed at ~10% of fresh). */
  cacheReadTokens: number;
  /**
   * Σ over provider calls of cache-CREATION input tokens (billed at ~125% of
   * fresh). Already included inside `billedInputTokens` — this is a breakdown
   * figure for display, not an addend. Anthropic is the only provider that
   * reports it today; elsewhere it stays 0.
   */
  cacheCreationTokens: number;
  /** Provider calls this run has started. */
  providerCalls: number;
}

/** Signals that the agent has finished responding. */
export interface SocketDoneMsg {
  type: 'socket:done';
  payload: {
    sessionId: string;
    reply: string;
    durationMs: number;
    agentId?: string;
    runId?: string;
    usage?: {
      /**
       * The last provider call's prompt size. A context-window proxy, not a
       * billed total — MessageList reads it to detect compaction by watching
       * this shrink between an agent's messages.
       */
      inputTokens?: number;
      /** Σ output tokens across the run's provider calls. */
      outputTokens?: number;
      contextWindowTokens?: number;
      /** Σ input tokens across the run's provider calls — the billed figure. */
      billedInputTokens?: number;
      /** Σ cache-read input tokens across the run's provider calls. */
      cacheReadTokens?: number;
      /** Provider calls the run made. */
      providerCalls?: number;
      /** Times the run compacted its own context mid-run; absent when it never did. */
      runCompactions?: number;
    };
    messageType?: 'question' | 'message';
    responseOptions?: ResponseOption[] | null;
    passed?: boolean;
  };
}

export interface ResponseOption {
  label: string;
  value: string;
}

/**
 * What an agent's status bubble shows: a run phase, or `queued` when the
 * dispatch will run the agent again for a message sent during its last run.
 */
type AgentShownStatus = 'thinking' | 'typing' | 'tool_running' | 'queued';

/** Agent runtime status changed for the session. */
export interface SocketAgentStatusMsg {
  type: 'socket:agent:status';
  payload: {
    sessionId: string;
    agentId: string;
    status: 'idle' | AgentShownStatus;
  };
}

/** Error response for any failed socket operation. */
export interface SocketErrorMsg {
  type: 'socket:error';
  payload: {
    sessionId?: string;
    threadId?: string;
    agentId?: string;
    runId?: string | null;
    /** Set when the error ends an agent's turn and its kind is known. */
    kind?: RunErrorKind;
    message: string;
  };
}

/** Why a compaction ran: a turn about to overflow, or the Compact button. */
export type CompactionReason = 'auto' | 'manual';

/** An agent's history is being folded (compaction service); `compacted` always follows. */
export interface SocketThreadCompactingMsg {
  type: 'socket:thread:compacting';
  payload: { threadId: string; agentId: string; reason: CompactionReason };
}

/** A compaction ended; `foldedUnits` is 0 when nothing was folded. */
export interface SocketThreadCompactedMsg {
  type: 'socket:thread:compacted';
  payload: { threadId: string; agentId: string; reason: CompactionReason; foldedUnits: number };
}

/**
 * Compaction-time memory extraction wrote something for one agent: the deltas
 * the UI can surface ("N memories saved, M proposed"). Emitted best-effort
 * after a fold (extraction is fire-and-forget), and
 * only when saved or proposed is non-zero. `proposed` counts member-scoped
 * facts stored inert, awaiting explicit human approval; `duplicates` counts
 * writes that refreshed an existing key instead of adding a row; `dropped`
 * counts candidates discarded (invalid, ambiguous owner, or failed save).
 */
export interface SocketThreadMemoryExtractionMsg {
  type: 'socket:thread:memory-extraction';
  payload: {
    threadId: string;
    agentId: string;
    saved: number;
    proposed: number;
    duplicates?: number;
    dropped: number;
  };
}
