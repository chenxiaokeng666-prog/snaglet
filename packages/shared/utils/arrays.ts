/**
 * Shared array utilities
 */

/**
 * Return an array containing only the unique values from `arr`,
 * preserving first-occurrence order. Uses `Set` equality (===).
 */
export function unique<T>(arr: Iterable<T>): T[] {
  return Array.from(new Set(arr));
}

/**
 * Locale-aware, case-insensitive name order (`"alpha" < "Beta" < "gamma"`),
 * the one rule every name-sorted list in Snaglet uses.
 */
export function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

/** `compareNames` over records with a `name`, for `Array.prototype.sort`. */
export function compareByName(a: { name: string }, b: { name: string }): number {
  return compareNames(a.name, b.name);
}
