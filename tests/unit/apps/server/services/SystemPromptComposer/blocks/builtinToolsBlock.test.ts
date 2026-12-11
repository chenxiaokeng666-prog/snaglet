/**
 * builtinToolsBlock — "More built-in tools": the approved wording, the
 * fixed order, only tools the agent reaches and is not sent natively, null
 * when none qualifies, and a helper's denied tools left out. The reachable
 * list comes from the real catalog selection (selectAgentToolCatalog).
 */
import { ON_DEMAND_BUILTIN_TOOL_ORDER, SUBAGENT_DENIED_TOOL_IDS } from '@snaglet/shared/constants';
import { selectAgentToolCatalog, type ResolvedAgentTool } from '@server/services/AgentToolResolver';
import {
  BUILTIN_TOOL_SUMMARIES,
  builtinToolsBlock,
  canReachBuiltin,
} from '@server/services/SystemPromptComposer/blocks/builtinToolsBlock';
import type { SystemPromptContext } from '@server/services/SystemPromptComposer/types';
import type { ToolAccessConfig } from '@snaglet/shared/types';

const resolved = (id: string): ResolvedAgentTool =>
  ({
    agentId: 'agent-1',
    settings: {},
    requiresConfirmation: false,
    tool: { id, name: id, aliases: [], tier: 'core' },
  }) as unknown as ResolvedAgentTool;

const CORE = ['action', 'search', 'file', 'shell', 'doc', 'table', 'tool', 'get_current_datetime'];
const ALL: ToolAccessConfig = { mode: 'all', allowList: [], denyList: [] };

function select(ids: string[], access: ToolAccessConfig = ALL, allowedIds = ids, strict = false) {
  return selectAgentToolCatalog({
    allowedTools: allowedIds.map(resolved),
    executionTools: ids.map(resolved),
    access,
    advertiseAllowedOnly: strict,
  });
}

async function render(
  tools: Pick<SystemPromptContext, 'agentTools' | 'onDemandBuiltinTools'>
): Promise<string | null> {
  const block = await builtinToolsBlock(tools as SystemPromptContext);
  return block ? block.text : null;
}

const ids = (tools: ResolvedAgentTool[]) => tools.map((at) => at.tool.id);

const APPROVED = `## More built-in tools
These are built in but left out of your tool list to keep every request small. Each takes two calls, with no search: \`tool({op: 'schema', name: '<id>'})\` for its parameters, then \`action({tool: '<id>', params: {...}})\`.
- \`thread\`: read, create or update threads, post into another thread.
- \`subagent\`: hand a self-contained task to a helper that works in parallel.
- \`calendar\`: events, reminders and what is on in a date range.
- \`automation\`: wake yourself later or on a schedule.
- \`node\`: get, move, rename, archive or restore any workspace node; the workspace tree.
- \`container\`: create a container or project; set its description or linked folder.
- \`agent\`: create, read, update or archive agents; see their activity.
- \`web_search\`: search the internet.
- \`hook\`: code that runs when something happens in Snaglet.
- \`custom_tool\`: write a new TypeScript tool.
- \`mcp\`: add, test or remove MCP servers.
- \`model\`: list providers and models; add a model.
- \`update_plan\`: track a multi-step plan with statuses.
- \`resolve_path\`: resolve a workspace or filesystem path.
- \`orient\`: recently touched nodes; approximate location.`;

describe('BUILTIN_TOOL_SUMMARIES', () => {
  it('has exactly one summary per on-demand built-in, in ON_DEMAND_BUILTIN_TOOL_ORDER', () => {
    expect(Object.keys(BUILTIN_TOOL_SUMMARIES)).toEqual([...ON_DEMAND_BUILTIN_TOOL_ORDER]);
  });
});

describe('builtinToolsBlock', () => {
  it('renders the approved wording, in order, for a normal agent', async () => {
    // Catalog order deliberately reversed: the block's order is fixed.
    const catalog = select([...CORE, ...[...ON_DEMAND_BUILTIN_TOOL_ORDER].reverse()]);
    expect(ids(catalog.onDemandBuiltinTools)).toEqual([...ON_DEMAND_BUILTIN_TOOL_ORDER]);
    expect(await render(catalog)).toBe(APPROVED);
  });

  it('lists only the built-ins the agent can reach', async () => {
    const catalog = select([...CORE, 'thread', 'orient']);
    const text = await render(catalog);
    expect(text).toContain('- `thread`:');
    expect(text).toContain('- `orient`:');
    expect(text).not.toContain('- `subagent`:');
    expect(text!.split('\n')).toHaveLength(4);
  });

  it('a pinned built-in is sent natively and not listed twice', async () => {
    const access: ToolAccessConfig = { mode: 'allow_list', allowList: ['node'], denyList: [] };
    const all = [...CORE, ...ON_DEMAND_BUILTIN_TOOL_ORDER];
    // allow_list: allowed = the listed tool plus the always-available pair.
    const catalog = select(all, access, ['node', 'tool', 'get_current_datetime']);
    expect(ids(catalog.advertisedTools)).toContain('node');
    expect(ids(catalog.onDemandBuiltinTools)).not.toContain('node');
    expect(await render(catalog)).not.toContain('- `node`:');
  });

  it('never lists a tool that is also in the native list', async () => {
    const text = await render({
      agentTools: [resolved('thread')],
      onDemandBuiltinTools: [resolved('thread'), resolved('orient')],
    });
    expect(text).not.toContain('- `thread`:');
    expect(text).toContain('- `orient`:');
  });

  it('is null when no built-in qualifies', async () => {
    expect(await render(select(CORE))).toBeNull();
    expect(await render({ agentTools: [] })).toBeNull();
  });

  it('is null without `action` or `tool`: the built-ins are sent natively instead', async () => {
    for (const missing of ['action', 'tool']) {
      const catalog = select([
        ...CORE.filter((id) => id !== missing),
        ...ON_DEMAND_BUILTIN_TOOL_ORDER,
      ]);
      expect(ids(catalog.onDemandBuiltinTools)).toEqual([]);
      for (const id of ON_DEMAND_BUILTIN_TOOL_ORDER) {
        expect(ids(catalog.advertisedTools)).toContain(id);
      }
      expect(await render(catalog)).toBeNull();
    }
  });

  it('a helper run lists none of its denied tools', async () => {
    // The resolver already removed SUBAGENT_DENIED_TOOL_IDS for a helper.
    const helperTools = [...CORE, ...ON_DEMAND_BUILTIN_TOOL_ORDER].filter(
      (id) => !SUBAGENT_DENIED_TOOL_IDS.has(id)
    );
    const catalog = select(helperTools);
    const text = await render(catalog);
    expect(text).toContain('- `thread`:');
    expect(text).not.toContain('- `subagent`:');
    expect(text).not.toContain('- `automation`:');
    expect(canReachBuiltin(catalog, 'subagent')).toBe(false);
    expect(canReachBuiltin(catalog, 'thread')).toBe(true);
  });

  it('allow list, default advertisement: lists the unlisted built-ins the core rule reaches', () => {
    const access: ToolAccessConfig = { mode: 'allow_list', allowList: ['doc'], denyList: [] };
    const all = [...CORE, ...ON_DEMAND_BUILTIN_TOOL_ORDER];
    const catalog = select(all, access, ['doc', 'tool', 'get_current_datetime']);
    expect(ids(catalog.onDemandBuiltinTools)).toEqual([...ON_DEMAND_BUILTIN_TOOL_ORDER]);
    // shell stays access-gated.
    expect(ids(catalog.advertisedTools)).not.toContain('shell');
  });

  it('strict advertisement never lists more than the allow list reaches', () => {
    const access: ToolAccessConfig = {
      mode: 'allow_list',
      allowList: ['doc', 'thread', 'calendar'],
      denyList: [],
    };
    const all = [...CORE, ...ON_DEMAND_BUILTIN_TOOL_ORDER];
    const catalog = select(
      all,
      access,
      ['doc', 'thread', 'calendar', 'tool', 'get_current_datetime'],
      true
    );
    // Both are explicitly listed, so they are sent natively, never named in the prompt.
    expect(ids(catalog.onDemandBuiltinTools)).toEqual([]);
    expect(ids(catalog.advertisedTools)).toEqual(
      expect.arrayContaining(['action', 'tool', 'doc', 'thread', 'calendar'])
    );
    expect(ids(catalog.advertisedTools)).not.toContain('orient');
  });
});
