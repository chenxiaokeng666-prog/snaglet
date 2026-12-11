/**
 * utilityConcurrency — a GLOBAL slot (concurrency 1) for utility text generation on LOCAL
 * providers, so background summarization never hammers ollama / LM Studio / the Apple shim while
 * the user is actively chatting with it: every utility call on a local model queues behind the
 * previous one, process-wide.
 */

let localTail: Promise<void> = Promise.resolve();

/** Serialize `run` behind every other in-flight local-provider call. */
export function withLocalProviderSlot<T>(run: () => Promise<T>): Promise<T> {
  const result = localTail.then(run, run);
  localTail = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}
