import { describe, expect, it } from '@jest/globals';
import {
  blockedToolMessage,
  gatewayMissMessage,
  threadBlockedToolMessage,
  unknownToolMessage,
} from '@server/services/ToolService/lib/toolMissMessages';

const SEARCH_FRAGMENT = "tool({op: 'search'";

describe('unknownToolMessage', () => {
  it('offers custom_tool when the agent can create tools', () => {
    expect(unknownToolMessage('frobnicate', { canCreate: true })).toContain('custom_tool');
  });

  it('does not mention custom_tool when the agent cannot create tools', () => {
    expect(unknownToolMessage('frobnicate', { canCreate: false })).not.toContain('custom_tool');
  });

  it('includes the tool name and tells the model to search', () => {
    for (const canCreate of [true, false]) {
      const message = unknownToolMessage('frobnicate', { canCreate });
      expect(message).toContain("'frobnicate'");
      expect(message).toContain(SEARCH_FRAGMENT);
    }
  });
});

describe('blockedToolMessage', () => {
  it('names the tool and the agent', () => {
    const message = blockedToolMessage('shell', 'Atlas');
    expect(message).toContain("'shell'");
    expect(message).toContain('Atlas');
    expect(message).not.toContain('your agent');
  });

  it('trims the agent name', () => {
    expect(blockedToolMessage('shell', '  Atlas  ')).toContain('Agents → Atlas → Capabilities');
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty', ''],
    ['whitespace', '   \t\n'],
  ])('falls back to "your agent" for a %s name', (_label, agentName) => {
    expect(blockedToolMessage('shell', agentName)).toContain('Agents → your agent → Capabilities');
  });

  it('says the tool is blocked, not that access was lost', () => {
    const message = blockedToolMessage('shell', 'Atlas');
    expect(message).toContain('blocks it');
    expect(message).toContain('you did not lose access');
  });
});

describe('threadBlockedToolMessage', () => {
  it('includes the tool id and says the tool still exists', () => {
    const message = threadBlockedToolMessage('shell');
    expect(message).toContain("'shell'");
    expect(message).toContain('not allowed in this thread');
    expect(message).toContain('still exists');
  });
});

describe('gatewayMissMessage', () => {
  it('includes the tool name and tells the model to search', () => {
    const message = gatewayMissMessage('frobnicate');
    expect(message).toContain("'frobnicate'");
    expect(message).toContain(SEARCH_FRAGMENT);
  });
});
