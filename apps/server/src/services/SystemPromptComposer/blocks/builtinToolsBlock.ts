/**
 * builtinToolsBlock — "More built-in tools", right after toolDiscoveryBlock.
 *
 * Only the small core set (CORE_TOOL_ORDER) is sent as schemas. The on-demand
 * built-ins (ON_DEMAND_BUILTIN_TOOL_ORDER) are named here
 * in one line each, so the agent knows they exist and reaches one in two
 * calls without a search: `tool` op schema, then the `action` gateway.
 *
 * It lists exactly ctx.onDemandBuiltinTools, which the resolver
 * (AgentToolResolver.selectAgentToolCatalog) fills with the ones this agent
 * can call and is not sent natively; a helper's denied tools are already
 * gone. An agent without `action` or `tool` gets them sent natively instead,
 * so the list is empty and the block is null. That list comes from the
 * agent's base access, never a thread override, so the bytes stay in the
 * cached prefix.
 *
 * The summaries live here, in BUILTIN_TOOL_SUMMARIES, in the block's order;
 * a unit test keeps its keys equal to ON_DEMAND_BUILTIN_TOOL_ORDER.
 */

import type { BlockBuilder, SystemPromptContext } from '../types';

/** One line per on-demand built-in, in ON_DEMAND_BUILTIN_TOOL_ORDER. */
export const BUILTIN_TOOL_SUMMARIES: Readonly<Record<string, string>> = Object.freeze({
  thread: 'read, create or update threads, post into another thread.',
  subagent: 'hand a self-contained task to a helper that works in parallel.',
  calendar: 'events, reminders and what is on in a date range.',
  automation: 'wake yourself later or on a schedule.',
  node: 'get, move, rename, archive or restore any workspace node; the workspace tree.',
  container: 'create a container or project; set its description or linked folder.',
  agent: 'create, read, update or archive agents; see their activity.',
  web_search: 'search the internet.',
  hook: 'code that runs when something happens in Snaglet.',
  custom_tool: 'write a new TypeScript tool.',
  mcp: 'add, test or remove MCP servers.',
  model: 'list providers and models; add a model.',
  update_plan: 'track a multi-step plan with statuses.',
  resolve_path: 'resolve a workspace or filesystem path.',
  orient: 'recently touched nodes; approximate location.',
});

const HEADING = '## More built-in tools';
const INTRO =
  "These are built in but left out of your tool list to keep every request small. Each takes two calls, with no search: `tool({op: 'schema', name: '<id>'})` for its parameters, then `action({tool: '<id>', params: {...}})`.";

// No cache_control here — composeSystemPrompt places the single system
// breakpoint on whichever block renders last.
export const builtinToolsBlock: BlockBuilder = async (ctx) => {
  // A tool sent natively (pinned, or no gateway) is never listed twice.
  const native = new Set((ctx.agentTools ?? []).map((at) => at.tool.id));
  const listed = new Set(
    (ctx.onDemandBuiltinTools ?? []).map((at) => at.tool.id).filter((id) => !native.has(id))
  );
  // Summary order is the block's order, whatever order the list arrives in.
  const lines = Object.entries(BUILTIN_TOOL_SUMMARIES)
    .filter(([id]) => listed.has(id))
    .map(([id, summary]) => `- \`${id}\`: ${summary}`);
  if (lines.length === 0) return null;
  return { type: 'text', text: [HEADING, INTRO, ...lines].join('\n') };
};

/** True when the agent can call `id`, natively or through this block's list. */
export function canReachBuiltin(
  ctx: Pick<SystemPromptContext, 'agentTools' | 'onDemandBuiltinTools'>,
  id: string
): boolean {
  return [...(ctx.agentTools ?? []), ...(ctx.onDemandBuiltinTools ?? [])].some(
    (at) => at.tool.id === id
  );
}
