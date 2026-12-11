/**
 * HomeThreadService — every agent's one home thread.
 *
 * A home thread is an ordinary thread of kind 'home' that belongs to one
 * agent (`threads.home_agent_id`, unique). It is created with the agent, in
 * the same transaction, and deleted only with it. Its participants are the
 * agent and every local user; each one's read cursor is its
 * `thread_participants.last_read_at`. Subagent helpers, the ghost agent and
 * deleted agents have none.
 *
 * It is flat (never in a project), takes no slot in any thread list, and is
 * left out of lists, search and embedding (`threads/visibility.ts`): it is
 * reached through its agent's page.
 */

import type { DbQueryable } from '@snaglet/db/db';
import { ThreadParticipants } from '@snaglet/db/tables/thread_participants';
import { Threads, type ThreadRow } from '@snaglet/db/tables/threads';
import { Users } from '@snaglet/db/tables/users';
import { generateId } from '@snaglet/shared/utils';

/**
 * Create the agent's home thread inside the caller's transaction (agent
 * create), titled with the agent's name, with the agent and every local user
 * as participants.
 */
async function createForAgent(
  agent: { id: string; name: string },
  tx: DbQueryable
): Promise<ThreadRow> {
  const thread = await Threads.create(
    {
      id: generateId('thread'),
      title: agent.name,
      kind: 'home',
      homeAgentId: agent.id,
      dispatchMode: 'mentioned',
    },
    tx
  );
  await ThreadParticipants.addParticipant({ threadId: thread.id, agentId: agent.id }, tx);
  for (const userId of await Users.listIds(tx)) {
    await ThreadParticipants.addUserParticipant({ threadId: thread.id, userId }, tx);
  }
  return thread;
}

export const HomeThreadService = { createForAgent } as const;
