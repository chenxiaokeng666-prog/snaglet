/**
 * validEventRepeat (the repeat rule sent with a calendar event): no repeat
 * is null, a malformed body or a rule more often than daily is a 400, and
 * a daily or weekly rule is accepted for timed and all-day events.
 */
import { describe, expect, it } from '@jest/globals';

import { validEventRepeat } from '@server/domains/calendar/eventRepeat';
import { ErrorCode, type CalendarEventTime } from '@snaglet/shared/types';
import { AppError } from '@snaglet/shared/utils';

const TIMED: CalendarEventTime = {
  kind: 'timed',
  startAt: '2026-01-05T15:00:00.000Z',
  timeZone: 'UTC',
};
const ALL_DAY: CalendarEventTime = { kind: 'all_day', startDate: '2026-01-05', timeZone: 'UTC' };

/** The error `validEventRepeat` throws for `value`, so a test can check its status. */
function thrownFor(value: unknown, time: CalendarEventTime): unknown {
  try {
    validEventRepeat(value, time);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe.each([
  ['timed', TIMED, 'An event can repeat daily or less often.'],
  // The table engine refuses a sub-daily rule on a date-only anchor before the daily check.
  ['all-day', ALL_DAY, 'An interval repeat needs a date with a time (turn on Include time).'],
])('validEventRepeat (%s event)', (_name, time, hourlyMessage) => {
  it('returns null for null and undefined (no repeat)', () => {
    expect(validEventRepeat(null, time)).toBeNull();
    expect(validEventRepeat(undefined, time)).toBeNull();
  });

  it.each([
    ['a string', 'FREQ=DAILY'],
    ['a number', 5],
    ['an array', [{ rrule: 'FREQ=DAILY' }]],
    ['an empty object', {}],
    ['a non-string rrule', { rrule: 5 }],
  ])('rejects %s', (_label, value) => {
    expect(() => validEventRepeat(value, time)).toThrow('repeat must be { rrule } or null.');
    const error = thrownFor(value, time);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: ErrorCode.VALIDATION_ERROR, statusCode: 400 });
  });

  it.each(['FREQ=DAILY', 'FREQ=WEEKLY'])('accepts %s', (rrule) => {
    expect(validEventRepeat({ rrule }, time)).toEqual({ rrule });
  });

  it('rejects a rule more often than daily', () => {
    expect(() => validEventRepeat({ rrule: 'FREQ=HOURLY' }, time)).toThrow(hourlyMessage);
    expect(thrownFor({ rrule: 'FREQ=HOURLY' }, time)).toMatchObject({
      code: ErrorCode.VALIDATION_ERROR,
      statusCode: 400,
    });
  });
});
