/**
 * The thread tool against an agent's home thread, on a real database: the
 * agent running in its own home thread reads and replies there, while any
 * other agent is refused by every op, and update, add_agents and delete are
 * refused even to the agent itself.
 */
import { beforeAll, describe, expect, it, jest } from '@jest/globals';

jest.mock('@server/services/WebSocketService', () => ({
  wsService: { sendToClient: jest.fn(), broadcastToChannel: jest.fn(), registerHandler: jest.fn() },
  addChannelObserver: jest.fn(),
}));

import { getDb } from '@snaglet/db';
import { Agents } from '@snaglet/db/tables/agents';
import { Messages } from '@snaglet/db/tables/messages';
import { Threads } from '@snaglet/db/tables/threads';
import { agentService } from '@server/services/AgentService';
import { toolRegistry } from '@server/services/ToolService/ToolRegistry';
import threadTool from '@server/services/ToolService/tools/threads/thread/tool';

const A = 'test-agent-a';
const B = 'test-agent-b';
const MESSAGE = 'message-1111111111111-aaaaaaaaa';

let home: string;

const elsewhere = (agentId: string) => ({ agentId, threadId: 'thread-x' });
const inHome = (agentId: string) => ({ agentId, threadId: home });
const call = (input: Record<string, unknown>, context: { agentId: string; threadId: string }) =>
  threadTool(input, {}, context);

async function homeMessages(): Promise<number> {
  const { rows } = await getDb().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM public.messages WHERE thread_id = $1`,
    [home]
  );
  return Number(rows[0]?.n ?? 0);
}

beforeAll(async () => {
  await toolRegistry.load();
  for (const [id, name] of [
    [A, 'Test Agent A'],
    [B, 'Test Agent B'],
  ] as const) {
    if (await Agents.findById(id)) await agentService.purge(id);
    await agentService.create({ name } as Parameters<typeof agentService.create>[0]);
  }
  home = (await Threads.findHomeThread(A))!.id;
  await Messages.create({
    id: MESSAGE,
    threadId: home,
    role: 'assistant',
    agentId: A,
    content: 'Notes for later.',
  });
});

describe("another agent and an agent's home thread", () => {
  it('read refuses it, both modes', async () => {
    await expect(call({ op: 'read', thread_id: home }, elsewhere(B))).rejects.toThrow(
      /home thread, private to its agent and the user/
    );
    await expect(
      call({ op: 'read', mode: 'message_context', message_id: MESSAGE }, elsewhere(B))
    ).rejects.toThrow(/home thread/);
  });

  it('send refuses it and posts nothing', async () => {
    const before = await homeMessages();
    await expect(call({ op: 'send', thread_id: home, content: 'x' }, elsewhere(B))).rejects.toThrow(
      /home thread/
    );
    expect(await homeMessages()).toBe(before);
  });

  it('the owning agent is refused too when it is not running there', async () => {
    await expect(call({ op: 'read', thread_id: home }, elsewhere(A))).rejects.toThrow(
      /home thread/
    );
  });
});

describe('the agent in its own home thread', () => {
  it('reads it, both modes', async () => {
    const own = JSON.parse(String(await call({ op: 'read', thread_id: home }, inHome(A))));
    expect(own.messages).toHaveLength(1);
    const ownCtx = JSON.parse(
      String(await call({ op: 'read', mode: 'message_context', message_id: MESSAGE }, inHome(A)))
    );
    expect(ownCtx.messages).toHaveLength(1);
  });

  it('is refused update, add_agents, leave and delete', async () => {
    await expect(
      call({ op: 'update', thread_id: home, thread: { title: 'x' } }, inHome(A))
    ).rejects.toThrow(/home thread/);
    await expect(
      call({ op: 'add_agents', thread_id: home, agent_ids: [B] }, inHome(A))
    ).rejects.toThrow(/home thread/);
    await expect(call({ op: 'leave' }, inHome(A))).rejects.toThrow(/home thread/);
    await expect(
      threadTool({ op: 'delete', thread_id: home, confirm: true }, {}, inHome(A))
    ).rejects.toThrow(/home thread can't be deleted/);
    const after = await Threads.findById(home);
    expect(after).toMatchObject({ kind: 'home', homeAgentId: A, title: 'Test Agent A' });
  });
});
