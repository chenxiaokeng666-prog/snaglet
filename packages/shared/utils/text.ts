/**
 * Shared text utilities used by both frontend and backend
 */

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** `plural(1, 'row')` → `"1 row"`; `plural(2, 'entry', 'entries')` → `"2 entries"`. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Extract the first character of a name as an uppercase initial, with fallback. */
export function getInitial(name: string, fallback = '?'): string {
  return (name.trim()[0] ?? fallback).toUpperCase();
}

/**
 * Escape a string for safe inclusion in XML/SVG content.
 * Handles the 5 XML predefined nodes.
 */
export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface FindReplaceResult {
  updated: string;
  occurrences: number;
}

export interface FindReplaceOptions {
  /** Throw when no match exists (default: true). */
  requireMatch?: boolean;
  /** Throw when more than one match exists (default: true). */
  requireSingleMatch?: boolean;
  /** Custom message when no match exists. */
  noMatchMessage?: string;
  /** Custom message when multiple matches exist. */
  multipleMatchMessage?: string;
}

/**
 * Perform an exact text find/replace with optional safety checks.
 *
 * Examples:
 * - `findAndReplace('hello world', 'world', 'team')`
 * - `findAndReplace('a a', 'a', 'b', { requireSingleMatch: false })`
 */
export function findAndReplace(
  content: string,
  oldText: string,
  newText: string,
  options: FindReplaceOptions = {}
): FindReplaceResult {
  const {
    requireMatch = true,
    requireSingleMatch = true,
    noMatchMessage = 'old_text not found in content',
    multipleMatchMessage = 'old_text appears multiple times. Provide more specific context to match exactly once.',
  } = options;

  if (!oldText) {
    throw new Error('old_text is required');
  }
  if (oldText === newText) {
    throw new Error('old_text and new_text must be different');
  }

  const occurrences = content.split(oldText).length - 1;
  if (occurrences === 0 && requireMatch) {
    throw new Error(noMatchMessage);
  }
  if (occurrences > 1 && requireSingleMatch) {
    throw new Error(`${multipleMatchMessage} Found ${occurrences} matches.`);
  }

  return {
    updated: content.replace(oldText, newText),
    occurrences,
  };
}
