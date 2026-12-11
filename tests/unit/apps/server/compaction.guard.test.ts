/**
 * Guard: Snaglet has one compaction, the fold. Only services/compaction/ writes thread
 * summaries, and the removed digest (its service, its forced usage estimate, its socket event)
 * does not come back. Names are built from parts so this guard does not itself contain them.
 */

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import path from 'path';

const REPO_ROOT = path.join(__dirname, '../../../..');
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|md)$/;
const join = (...parts: string[]) => parts.join('');

function trackedFiles(...roots: string[]): string[] {
  return execFileSync('git', ['ls-files', '--', ...roots], { cwd: REPO_ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((file) => SOURCE.test(file))
    .filter((file) => !file.startsWith('packages/db/migrations/'));
}

const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8');

describe('one compaction', () => {
  it('only services/compaction/ writes thread summaries', () => {
    const writers = [join('insert', 'NewVersion('), join('save', 'Compaction(')];
    const offenders = trackedFiles('apps/server/src')
      .filter((file) => !file.startsWith('apps/server/src/services/compaction/'))
      .filter((file) => writers.some((writer) => read(file).includes(writer)));
    // contextAssembly persists the newcomer cut that replay plans; it is a cut, not a summary.
    expect(offenders).toEqual([
      'apps/server/src/services/SocketService/handlers/chatPhases/contextAssembly.ts',
    ]);
  });

  it('the digest does not come back', () => {
    const removed = [
      join('Summary', 'Service'),
      join('generate', 'Summary'),
      join('apply', 'Summary', "'"),
      join('apply', 'Summary', 'Unconditionally'),
      join('apply', 'Summary='),
      join('socket:thread:', 'summary'),
      join('thread', 'SummaryLabel'),
      join('label', 'ThreadSummary'),
    ];
    const hits = trackedFiles('apps', 'packages', 'docs', 'tests').flatMap((file) => {
      const text = read(file);
      return removed.filter((name) => text.includes(name)).map((name) => `${file}: ${name}`);
    });
    expect(hits).toEqual([]);
  });
});
