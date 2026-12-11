import { describe, expect, it } from 'vitest';
import { formatElapsed } from './formatElapsed';

describe('formatElapsed', () => {
  const now = Date.parse('2026-07-29T12:00:00.000Z');
  const at = (msAgo: number) => new Date(now - msAgo).toISOString();

  it('formats seconds, minutes, and hours', () => {
    expect(formatElapsed(at(0), now)).toBe('0s');
    expect(formatElapsed(at(42_000), now)).toBe('42s');
    expect(formatElapsed(at(3 * 60_000 + 7_000), now)).toBe('3m 07s');
    expect(formatElapsed(at(60 * 60_000 + 4 * 60_000), now)).toBe('1h 04m');
  });

  it('clamps clock skew (startedAt in the future) to zero', () => {
    expect(formatElapsed(at(-3_000), now)).toBe('0s');
  });

  it('degrades an unparseable timestamp to zero', () => {
    expect(formatElapsed('not-a-date', now)).toBe('0s');
  });
});
