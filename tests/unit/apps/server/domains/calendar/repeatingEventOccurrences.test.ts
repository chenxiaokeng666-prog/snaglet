/**
 * repeatingEventOccurrences: a repeating timed event keeps its length in
 * wall-clock time in its own zone, so an occurrence spanning a DST change
 * still ends at the same local time (as repeating rows do).
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@snaglet/db/db', () => ({
  getDb: () => ({ query: jest.fn() }),
  transaction: jest.fn(),
}));

import type { CalendarEventRow } from '@snaglet/db/tables/calendar_events';
import type { CalendarEventTime } from '@snaglet/shared/types';
import { repeatingEventOccurrences } from '@server/domains/calendar/occurrences';

const TZ = 'America/New_York';

function event(time: CalendarEventTime, rrule: string): CalendarEventRow {
  return {
    id: 'calendar_event-1111111111111-aaaaaaaaa',
    calendarId: 'calendar-1111111111111-aaaaaaaaa',
    title: 'Shift',
    description: '',
    location: '',
    time,
    repeat: { rrule },
    revision: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    archived: false,
  };
}

/** A window from `from` to `to` (exclusive dates) in New York. */
function window(from: string, to: string, fromInstant: string, toInstant: string) {
  return { from, to, tz: TZ, fromInstant, toInstant };
}

function spans(row: CalendarEventRow, w: ReturnType<typeof window>): [string, string][] {
  return repeatingEventOccurrences(row, w).map((occurrence) => {
    if (occurrence.time.kind !== 'timed') throw new Error('expected a timed occurrence');
    return [occurrence.time.start, occurrence.time.end];
  });
}

const MARCH_2027 = window(
  '2027-03-01',
  '2027-04-01',
  '2027-03-01T05:00:00.000Z',
  '2027-04-01T04:00:00.000Z'
);
const NOVEMBER_2027 = window(
  '2027-11-01',
  '2027-12-01',
  '2027-11-01T04:00:00.000Z',
  '2027-12-01T05:00:00.000Z'
);

describe('repeatingEventOccurrences', () => {
  it('ends a weekly Fri 09:00 – Mon 17:00 event at Mon 17:00 across spring forward', () => {
    const row = event(
      {
        kind: 'timed',
        // Fri 2027-03-05 09:00 EST – Mon 2027-03-08 17:00 EST.
        startAt: '2027-03-05T14:00:00.000Z',
        endAt: '2027-03-08T22:00:00.000Z',
        timeZone: TZ,
      },
      'FREQ=WEEKLY;COUNT=3'
    );
    expect(spans(row, MARCH_2027)).toEqual([
      ['2027-03-05T14:00:00.000Z', '2027-03-08T22:00:00.000Z'],
      // Fri 09:00 EST – Mon 17:00 EDT (clocks change Sun 2027-03-14).
      ['2027-03-12T14:00:00.000Z', '2027-03-15T21:00:00.000Z'],
      ['2027-03-19T13:00:00.000Z', '2027-03-22T21:00:00.000Z'],
    ]);
  });

  it('ends an overnight daily 22:00 – 06:00 event at 06:00 on the spring-forward night', () => {
    const row = event(
      {
        kind: 'timed',
        // Fri 2027-03-12 22:00 EST – Sat 06:00 EST.
        startAt: '2027-03-13T03:00:00.000Z',
        endAt: '2027-03-13T11:00:00.000Z',
        timeZone: TZ,
      },
      'FREQ=DAILY;COUNT=3'
    );
    expect(spans(row, MARCH_2027)).toEqual([
      ['2027-03-13T03:00:00.000Z', '2027-03-13T11:00:00.000Z'],
      // Sat 22:00 EST – Sun 06:00 EDT: seven hours on the clock-change night.
      ['2027-03-14T03:00:00.000Z', '2027-03-14T10:00:00.000Z'],
      ['2027-03-15T02:00:00.000Z', '2027-03-15T10:00:00.000Z'],
    ]);
  });

  it('ends an overnight daily 22:00 – 06:00 event at 06:00 on the fall-back night', () => {
    const row = event(
      {
        kind: 'timed',
        // Fri 2027-11-05 22:00 EDT – Sat 06:00 EDT.
        startAt: '2027-11-06T02:00:00.000Z',
        endAt: '2027-11-06T10:00:00.000Z',
        timeZone: TZ,
      },
      'FREQ=DAILY;COUNT=3'
    );
    expect(spans(row, NOVEMBER_2027)).toEqual([
      ['2027-11-06T02:00:00.000Z', '2027-11-06T10:00:00.000Z'],
      // Sat 22:00 EDT – Sun 06:00 EST: nine hours on the clock-change night.
      ['2027-11-07T02:00:00.000Z', '2027-11-07T11:00:00.000Z'],
      ['2027-11-08T03:00:00.000Z', '2027-11-08T11:00:00.000Z'],
    ]);
  });

  it('keeps the real length when the wall end is not after the wall start', () => {
    const row = event(
      {
        kind: 'timed',
        // Sun 2027-11-07 01:30 EDT – 01:15 EST: 45 minutes, but the wall end is before the start
        // (the anchor wall 01:30 is ambiguous, so only the lengths are checked).
        startAt: '2027-11-07T05:30:00.000Z',
        endAt: '2027-11-07T06:15:00.000Z',
        timeZone: TZ,
      },
      'FREQ=WEEKLY;COUNT=2'
    );
    const lengths = spans(row, NOVEMBER_2027).map(
      ([start, end]) => Date.parse(end) - Date.parse(start)
    );
    expect(lengths).toEqual([45 * 60_000, 45 * 60_000]);
  });

  it('leaves all-day repeating events in whole days', () => {
    const row = event(
      { kind: 'all_day', startDate: '2027-03-12', endDate: '2027-03-15', timeZone: TZ },
      'FREQ=WEEKLY;COUNT=2'
    );
    expect(repeatingEventOccurrences(row, MARCH_2027).map((occurrence) => occurrence.time)).toEqual(
      [
        { kind: 'all_day', startDate: '2027-03-12', endDate: '2027-03-15' },
        { kind: 'all_day', startDate: '2027-03-19', endDate: '2027-03-22' },
      ]
    );
  });
});
