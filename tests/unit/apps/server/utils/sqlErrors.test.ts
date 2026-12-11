import { describe, expect, it } from '@jest/globals';
import { rethrowIfProgrammerError } from '@server/utils/sqlErrors';

describe('rethrowIfProgrammerError', () => {
  it.each(['42703', '42P01', '42601', '42883', '42704', '42P02', '42846', '42P18'])(
    'rethrows the same error object for SQLSTATE %s',
    (code) => {
      const err = Object.assign(new Error(`pg error ${code}`), { code });
      let caught: unknown;
      try {
        rethrowIfProgrammerError(err);
      } catch (e) {
        caught = e;
      }

      expect(caught).toBe(err);
    }
  );

  it('returns without throwing for a SQLSTATE that is not a programmer bug', () => {
    const err = Object.assign(new Error('query_canceled'), { code: '57014' });

    expect(() => rethrowIfProgrammerError(err)).not.toThrow();
    expect(rethrowIfProgrammerError(err)).toBeUndefined();
  });

  it.each([
    ['null', null],
    ['a string', '42703'],
    ['an object without a code', {}],
    ['an object with a numeric code', { code: 42703 }],
  ])('returns without throwing for %s', (_label, value) => {
    expect(() => rethrowIfProgrammerError(value)).not.toThrow();
    expect(rethrowIfProgrammerError(value)).toBeUndefined();
  });
});
