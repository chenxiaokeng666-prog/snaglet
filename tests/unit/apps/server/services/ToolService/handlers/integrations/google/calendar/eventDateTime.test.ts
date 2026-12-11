import {
  buildEndpoint,
  isDateOnly,
  isParsable,
} from '@server/services/ToolService/handlers/integrations/google/calendar/eventDateTime';

describe('google calendar eventDateTime helpers', () => {
  it('recognizes date-only strings with surrounding whitespace', () => {
    expect(isDateOnly('2026-12-07')).toBe(true);
    expect(isDateOnly('  2026-12-07  ')).toBe(true);
    expect(isDateOnly('2026-12-07T10:00:00Z')).toBe(false);
  });

  it('validates parsable and invalid date strings', () => {
    expect(isParsable('2026-12-07')).toBe(true);
    expect(isParsable('2026-12-07T10:00:00Z')).toBe(true);
    expect(isParsable('not-a-date')).toBe(false);
    expect(isParsable('')).toBe(false);
  });

  it('builds date-only endpoints trimmed without timeZone', () => {
    expect(buildEndpoint('  2026-12-07  ', 'America/New_York')).toEqual({
      date: '2026-12-07',
    });
  });

  it('builds date-time endpoints with optional timeZone', () => {
    expect(buildEndpoint('2026-12-07T10:00:00Z')).toEqual({
      dateTime: '2026-12-07T10:00:00.000Z',
    });
    expect(buildEndpoint('2026-12-07T10:00:00Z', 'America/New_York')).toEqual({
      dateTime: '2026-12-07T10:00:00.000Z',
      timeZone: 'America/New_York',
    });
  });
});
