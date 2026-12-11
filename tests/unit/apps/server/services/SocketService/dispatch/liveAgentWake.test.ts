import { describe, expect, it, jest } from '@jest/globals';
import {
  registerLiveAgentWake,
  wakeLiveAgent,
} from '@server/services/SocketService/dispatch/liveAgentWake';

describe('live agent wakes', () => {
  it('targets only the registered thread and reports declined or unavailable wakes', () => {
    const wake = jest.fn((agentId: string) => agentId === 'test-agent-a');
    const remove = registerLiveAgentWake('thread-a', wake);
    try {
      expect(wakeLiveAgent('thread-b', 'test-agent-a')).toBe(false);
      expect(wakeLiveAgent('thread-a', 'test-agent-b')).toBe(false);
      expect(wakeLiveAgent('thread-a', 'test-agent-a')).toBe(true);
      expect(wake.mock.calls).toEqual([
        ['test-agent-b', expect.any(Function)],
        ['test-agent-a', expect.any(Function)],
      ]);
    } finally {
      remove();
    }
    expect(wakeLiveAgent('thread-a', 'test-agent-a')).toBe(false);
  });

  it('keeps a replacement handler when an abandoned dispatch releases its own handler', () => {
    const removeOld = registerLiveAgentWake('thread-a', () => false);
    const removeNew = registerLiveAgentWake('thread-a', () => true);
    removeOld();
    try {
      expect(wakeLiveAgent('thread-a', 'test-agent-a')).toBe(true);
    } finally {
      removeNew();
    }
    expect(wakeLiveAgent('thread-a', 'test-agent-a')).toBe(false);
  });
});
