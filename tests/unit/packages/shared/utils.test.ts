import {
  asTrimmedString,
  escapeMarkdownLinkLabel,
  formatBytes,
  formatClockTime,
  formatRelativeTime,
  formatShortDate,
  formatTimestamp,
  formatUptime,
  findAndReplace,
  sleep,
  generateId,
  getInitial,
  normalizeWhitespace,
  plural,
  readTrimmedString,
  safeJsonParse,
  snippet,
  snakeToCamel,
  vectorLiteral,
} from '@snaglet/shared/utils';

describe('Shared Utilities', () => {
  describe('plural', () => {
    it('should add an s for a default plural', () => {
      expect(plural(0, 'row')).toBe('0 rows');
      expect(plural(1, 'row')).toBe('1 row');
      expect(plural(2, 'row')).toBe('2 rows');
    });

    it('should use the given plural form', () => {
      expect(plural(1, 'entry', 'entries')).toBe('1 entry');
      expect(plural(2, 'entry', 'entries')).toBe('2 entries');
    });
  });

  describe('formatTimestamp', () => {
    it('should return ISO 8601 formatted string', () => {
      const date = new Date('2024-12-08T14:30:00.000Z');
      expect(formatTimestamp(date)).toBe('2024-12-08T14:30:00.000Z');
    });

    it('should include milliseconds', () => {
      const date = new Date('2024-01-15T10:30:45.123Z');
      expect(formatTimestamp(date)).toBe('2024-01-15T10:30:45.123Z');
    });

    it('should handle current date', () => {
      const now = new Date();
      const result = formatTimestamp(now);
      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('should always return UTC timezone (Z suffix)', () => {
      const date = new Date('2024-06-15T12:00:00.000Z');
      const result = formatTimestamp(date);
      expect(result.endsWith('Z')).toBe(true);
    });
  });

  describe('formatShortDate', () => {
    it('should format date as a short en-US date', () => {
      const date = new Date('2024-01-15T10:30:00Z');
      expect(formatShortDate(date)).toBe('Jan 15, 2024');
    });

    it('should handle current date', () => {
      const now = new Date();
      const result = formatShortDate(now);
      expect(result).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    });
  });

  describe('safeJsonParse', () => {
    it('should parse valid JSON', () => {
      expect(safeJsonParse('{"a":1}')).toEqual({ a: 1 });
    });

    it('should return fallback on invalid JSON', () => {
      expect(safeJsonParse('not json', [])).toEqual([]);
    });

    it('should return undefined without fallback on invalid JSON', () => {
      expect(safeJsonParse('not json')).toBeUndefined();
    });

    it('should parse arrays', () => {
      expect(safeJsonParse<string[]>('["a","b"]', [])).toEqual(['a', 'b']);
    });

    it('should handle empty string', () => {
      expect(safeJsonParse('', {})).toEqual({});
    });
  });

  describe('generateId', () => {
    it('should generate id with default prefix', () => {
      const id = generateId();
      expect(id).toMatch(/^id-\d+-[a-z0-9]{9}$/);
    });

    it('should generate id with custom prefix', () => {
      const id = generateId('error');
      expect(id.startsWith('error-')).toBe(true);
    });

    it('should generate unique ids', () => {
      const ids = new Set(Array.from({ length: 100 }, () => generateId()));
      expect(ids.size).toBe(100);
    });
  });

  describe('normalizeWhitespace', () => {
    it('should collapse multiple spaces', () => {
      expect(normalizeWhitespace('a  b   c')).toBe('a b c');
    });

    it('should collapse tabs and newlines', () => {
      expect(normalizeWhitespace('a\t\nb\n\nc')).toBe('a b c');
    });

    it('should trim leading and trailing whitespace', () => {
      expect(normalizeWhitespace('  hello  ')).toBe('hello');
    });

    it('should handle empty string', () => {
      expect(normalizeWhitespace('')).toBe('');
    });

    it('should handle single-space strings', () => {
      expect(normalizeWhitespace('already clean')).toBe('already clean');
    });
  });

  describe('findAndReplace', () => {
    it('replaces exactly one occurrence by default', () => {
      const result = findAndReplace('alpha beta gamma', 'beta', 'BETA');
      expect(result).toEqual({ updated: 'alpha BETA gamma', occurrences: 1 });
    });

    it('throws when old_text is not found', () => {
      expect(() => findAndReplace('alpha beta', 'missing', 'x')).toThrow(
        'old_text not found in content'
      );
    });

    it('throws when old_text appears multiple times', () => {
      expect(() => findAndReplace('x y x', 'x', 'z')).toThrow('Found 2 matches');
    });

    it('throws when old_text and new_text are identical', () => {
      expect(() => findAndReplace('alpha', 'alpha', 'alpha')).toThrow(
        'old_text and new_text must be different'
      );
    });

    it('supports replacing special characters and newlines', () => {
      const result = findAndReplace('line1\\nline2 [x]', 'line2 [x]', 'line2 [ok]');
      expect(result.updated).toBe('line1\\nline2 [ok]');
      expect(result.occurrences).toBe(1);
    });
  });

  describe('trim/string-array helpers', () => {
    it('should return trimmed strings for non-empty input', () => {
      expect(asTrimmedString('  hello  ')).toBe('hello');
      expect(asTrimmedString('   ')).toBeUndefined();
      expect(asTrimmedString(123)).toBeUndefined();
    });

    it('should read trimmed strings with empty-string fallback', () => {
      expect(readTrimmedString('  hello  ')).toBe('hello');
      expect(readTrimmedString(null)).toBe('');
    });
  });

  describe('string helpers', () => {
    it('should convert between snake_case and camelCase', () => {
      expect(snakeToCamel('container_tree')).toBe('containerTree');
    });

    it('should extract initials from names', () => {
      expect(getInitial(' Ada ')).toBe('A');
      expect(getInitial('', '!')).toBe('!');
    });
  });

  describe('formatUptime', () => {
    it('should format zero seconds', () => {
      expect(formatUptime(0)).toBe('0s');
    });

    it('should format seconds only', () => {
      expect(formatUptime(45)).toBe('45s');
    });

    it('should format minutes and seconds', () => {
      expect(formatUptime(125)).toBe('2m 5s');
    });

    it('should format hours, minutes, seconds', () => {
      expect(formatUptime(3661)).toBe('1h 1m 1s');
    });

    it('should format days', () => {
      expect(formatUptime(90061)).toBe('1d 1h 1m 1s');
    });

    it('should omit zero components', () => {
      expect(formatUptime(3600)).toBe('1h');
      expect(formatUptime(86400)).toBe('1d');
    });
  });

  describe('formatBytes', () => {
    it('should format zero bytes', () => {
      expect(formatBytes(0)).toBe('0 Bytes');
    });

    it('should format bytes', () => {
      expect(formatBytes(500)).toBe('500 Bytes');
    });

    it('should format kilobytes', () => {
      expect(formatBytes(1024)).toBe('1 KB');
    });

    it('should format megabytes', () => {
      expect(formatBytes(1048576)).toBe('1 MB');
    });

    it('should format gigabytes', () => {
      expect(formatBytes(1073741824)).toBe('1 GB');
    });

    it('should format with decimal precision', () => {
      expect(formatBytes(1536)).toBe('1.5 KB');
    });
  });

  describe('snippet', () => {
    it('should return empty string for nullish input', () => {
      expect(snippet(null)).toBe('');
      expect(snippet(undefined)).toBe('');
    });

    it('should return short text as-is', () => {
      expect(snippet('hello world')).toBe('hello world');
    });

    it('should truncate at word boundary', () => {
      const long = 'word '.repeat(100);
      const result = snippet(long, 30);
      expect(result.length).toBeLessThanOrEqual(35); // maxLen + ellipsis char
      expect(result.endsWith('…')).toBe(true);
    });

    it('should normalize whitespace', () => {
      expect(snippet('a  b\n\nc')).toBe('a b c');
    });

    it('should respect custom maxLen', () => {
      const text = 'a '.repeat(200);
      expect(snippet(text, 10).length).toBeLessThanOrEqual(15);
    });
  });

  describe('vectorLiteral', () => {
    it('should format numeric array as vector literal', () => {
      expect(vectorLiteral([0.1, 0.2, 0.3])).toBe('[0.1,0.2,0.3]');
    });

    it('should handle empty array', () => {
      expect(vectorLiteral([])).toBe('[]');
    });

    it('should handle single element', () => {
      expect(vectorLiteral([1.5])).toBe('[1.5]');
    });
  });

  // Date/time utilities

  describe('formatRelativeTime', () => {
    it('should handle ISO string input', () => {
      const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString();
      const result = formatRelativeTime(fiveMinAgo);
      expect(result).toBe('5m ago');
    });

    it('should handle epoch ms input', () => {
      const twoHoursAgo = Date.now() - 2 * 3600_000;
      const result = formatRelativeTime(twoHoursAgo);
      expect(result).toBe('2h ago');
    });

    it('should return "just now" for recent times', () => {
      const justNow = new Date().toISOString();
      const result = formatRelativeTime(justNow);
      expect(result).toBe('just now');
    });

    it('should handle days ago', () => {
      const threeDaysAgo = new Date(Date.now() - 3 * 86400_000).toISOString();
      const result = formatRelativeTime(threeDaysAgo);
      expect(result).toBe('3d ago');
    });
  });

  describe('formatClockTime', () => {
    it('should format time in 12-hour format from ISO string', () => {
      const result = formatClockTime('2024-12-08T14:30:00Z');
      // Should contain hours and minutes
      expect(result).toMatch(/\d{1,2}:\d{2}/);
    });

    it('should format time from epoch ms', () => {
      const result = formatClockTime(Date.now());
      expect(result).toMatch(/\d{1,2}:\d{2}/);
    });

    it('should include AM/PM indicator', () => {
      const amResult = formatClockTime('2024-12-08T09:15:00Z');
      const pmResult = formatClockTime('2024-12-08T14:30:00Z');
      expect(amResult + pmResult).toMatch(/[AaPp][Mm]/);
    });

    it('writes the hour without a leading zero', () => {
      expect(formatClockTime(new Date(2024, 11, 8, 20, 33))).toMatch(/^8:33\sPM$/);
      expect(formatClockTime(new Date(2024, 11, 8, 9, 5))).toMatch(/^9:05\sAM$/);
    });
  });

  describe('sleep', () => {
    it('should resolve after the specified delay', async () => {
      const start = Date.now();
      await sleep(50);
      const elapsed = Date.now() - start;
      expect(elapsed).toBeGreaterThanOrEqual(40); // allow 10ms jitter
    });

    it('should resolve with undefined', async () => {
      const result = await sleep(1);
      expect(result).toBeUndefined();
    });
  });

  describe('escapeMarkdownLinkLabel', () => {
    it('leaves plain text unchanged', () => {
      expect(escapeMarkdownLinkLabel('Launch brief')).toBe('Launch brief');
    });

    it('escapes backslashes and square brackets', () => {
      expect(escapeMarkdownLinkLabel('Budget [draft] \\ v2')).toBe('Budget \\[draft\\] \\\\ v2');
    });

    it('collapses newlines into spaces', () => {
      expect(escapeMarkdownLinkLabel('[Draft]\r\nnotes\nnext')).toBe('\\[Draft\\] notes next');
    });
  });
});
