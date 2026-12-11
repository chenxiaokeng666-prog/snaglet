/**
 * The recent-colors store behind the calendar color popover: persisted
 * best-effort to localStorage in a versioned envelope, normalized through
 * the shared `normalizeHexColor` so every spelling of a color dedupes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRecentColors, reloadRecentColors, rememberRecentColor } from './colorSwatches';

const STORAGE_KEY = 'snaglet.calendar.recentColors';

function storeColors(colors: unknown[], version = 1) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version, colors }));
  reloadRecentColors();
}

describe('recent color store', () => {
  beforeEach(() => {
    window.localStorage.clear();
    reloadRecentColors();
  });

  afterEach(() => {
    window.localStorage.clear();
    reloadRecentColors();
  });

  describe('rememberRecentColor', () => {
    it('normalizes shorthand, uppercase and surrounding whitespace', () => {
      rememberRecentColor(' #AbC ');
      expect(getRecentColors()).toEqual(['#aabbcc']);
    });

    it('only accepts hex: palette names and theme tokens are ignored', () => {
      rememberRecentColor('blue');
      rememberRecentColor('theme:detail');
      rememberRecentColor('');
      expect(getRecentColors()).toEqual([]);
    });

    it('dedupes equivalent spellings after normalization', () => {
      rememberRecentColor('#AbC');
      rememberRecentColor('#aabbcc');
      expect(getRecentColors()).toEqual(['#aabbcc']);
    });

    it('keeps the most recently remembered color first', () => {
      rememberRecentColor('#111111');
      rememberRecentColor('#222222');
      rememberRecentColor('#111111');
      expect(getRecentColors()).toEqual(['#111111', '#222222']);
    });

    it('keeps at most eight colors', () => {
      for (let i = 1; i <= 10; i += 1) {
        rememberRecentColor(`#${i.toString(16).padStart(6, '0')}`);
      }
      expect(getRecentColors()).toHaveLength(8);
      expect(getRecentColors()[0]).toBe('#00000a');
      expect(getRecentColors()[7]).toBe('#000003');
    });
  });

  describe('loading persisted recent colors', () => {
    it('normalizes and dedupes stored spellings', () => {
      storeColors([' #AbC ', '#aabbcc', 'blue', 'theme:detail']);
      expect(getRecentColors()).toEqual(['#aabbcc']);
    });

    it('persists remembered colors in the versioned envelope', () => {
      rememberRecentColor('#aabbcc');
      const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '');
      expect(stored).toEqual({ version: 1, colors: ['#aabbcc'] });
    });

    it('degrades to an empty list on malformed storage', () => {
      window.localStorage.setItem(STORAGE_KEY, '{not json');
      reloadRecentColors();
      expect(getRecentColors()).toEqual([]);
    });

    it('degrades to an empty list on a version mismatch', () => {
      storeColors(['#aabbcc'], 2);
      expect(getRecentColors()).toEqual([]);
    });
  });
});
