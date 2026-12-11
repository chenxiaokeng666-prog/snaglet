import { activeRunTracker } from '@server/services/ActiveRunTracker';
import type { RunAgentTurnDeps, RunAgentTurnSharedState } from '../handlers/chatPhases/types';

/**
 * Wake an idle participant in a running dispatch: add it to the dispatch set,
 * clear its pass, and, in a parallel wave, start it now. Shared by @mentions
 * and by a completed helper's result reaching its idle orchestrator.
 */
export function wakeIdleAgent(
  deps: RunAgentTurnDeps,
  shared: RunAgentTurnSharedState,
  agentId: string
): void {
  deps.dispatchSet.add(agentId);
  shared.passedAgents.delete(agentId);
  deps.wokenByMention.add(agentId);
  if ((shared.agentDispatchCount.get(agentId) ?? 0) >= deps.softDispatchThreshold) {
    shared.agentSoftThresholdNotified.add(agentId);
  }
  activeRunTracker.reserveHandoff(deps.session.threadId, 'mention-handoff');
  if (deps.effectiveParallelDispatch) deps.startAgent(agentId);
}
