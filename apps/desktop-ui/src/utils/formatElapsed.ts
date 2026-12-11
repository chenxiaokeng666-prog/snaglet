/**
 * Elapsed-time label for an active work row: "42s", "3m 12s", "1h 04m".
 * Clock skew between server `startedAt` and the local clock can produce a
 * small negative delta — clamp to zero rather than showing "-2s".
 */
export function formatElapsed(startedAtIso: string, nowMs: number): string {
  const started = Date.parse(startedAtIso);
  const totalSeconds = Number.isNaN(started)
    ? 0
    : Math.max(0, Math.floor((nowMs - started) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}
