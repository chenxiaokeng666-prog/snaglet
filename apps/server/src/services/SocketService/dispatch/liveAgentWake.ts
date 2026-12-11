/** A targeted wake joins the current dispatch instead of starting a second wave loop. */
type WakeHandler = (agentId: string, beforeWake: () => void) => boolean;
const handlers = new Map<string, WakeHandler>();

export function registerLiveAgentWake(threadId: string, handler: WakeHandler): () => void {
  handlers.set(threadId, handler);
  return () => {
    // An abandoned dispatch must not remove its replacement's handler.
    if (handlers.get(threadId) === handler) handlers.delete(threadId);
  };
}

export function wakeLiveAgent(
  threadId: string,
  agentId: string,
  beforeWake: () => void = () => undefined
): boolean {
  return handlers.get(threadId)?.(agentId, beforeWake) ?? false;
}
