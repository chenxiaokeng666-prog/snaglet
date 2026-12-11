import type { calendar_v3 } from 'googleapis';
import { isoStamp } from '@snaglet/shared/utils';

export function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export function isParsable(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

export function buildEndpoint(value: string, timeZone?: string): calendar_v3.Schema$EventDateTime {
  if (isDateOnly(value)) {
    return { date: value.trim() };
  }
  const point: calendar_v3.Schema$EventDateTime = { dateTime: isoStamp(value) };
  if (timeZone) point.timeZone = timeZone;
  return point;
}
