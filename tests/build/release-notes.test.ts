import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  changeType,
  draftReleaseNotes,
  latestReleaseTag,
  pullRequestNumbers,
  readReleaseNote,
  releaseNoteProblem,
} from '../../scripts/release/release-notes.mjs';

const template = readFileSync(
  new URL('../../.github/PULL_REQUEST_TEMPLATE.md', import.meta.url),
  'utf8'
);

function body(note: string): string {
  return `## Summary\n\nFixes a thing.\n\n## Release note\n\n${note}\n\n## Changes\n\n- one\n`;
}

test('the untouched pull request template fails the check', () => {
  assert.equal(readReleaseNote(template).status, 'empty');
  assert.match(String(releaseNoteProblem(template)), /is empty/);
});

test('a body without the section fails the check', () => {
  assert.equal(readReleaseNote('## Summary\n\nStuff').status, 'missing');
  assert.equal(readReleaseNote(null).status, 'missing');
  assert.match(String(releaseNoteProblem('## Summary')), /no "## Release note" section/);
});

test('None passes and is left out of the draft', () => {
  for (const none of [
    'None',
    'none',
    'None.',
    '- None',
    'None (internal only)',
    'N/A',
    'n/a',
    'NA',
  ])
    assert.deepEqual(readReleaseNote(body(none)), { status: 'none', text: '' });
  assert.equal(releaseNoteProblem(body('None')), null);
});

test('a written note passes, without the comment, bullet or the next section', () => {
  const filled = template.replace(
    /## Release note\n/,
    '## Release note\n\n- Code blocks have a Copy button.\n'
  );
  assert.deepEqual(readReleaseNote(filled), {
    status: 'note',
    text: 'Code blocks have a Copy button.',
  });
  assert.equal(releaseNoteProblem(filled), null);
});

test('Windows line endings are fine', () => {
  assert.deepEqual(
    readReleaseNote('## Release note\r\n\r\nArchive says 2 memories.\r\n## Changes\r\n'),
    {
      status: 'note',
      text: 'Archive says 2 memories.',
    }
  );
});

test('words that only start like None are real notes', () => {
  for (const note of [
    'Nonexistent files are skipped.',
    'NAS drives show in Files.',
    'None of the error toasts repeat now.',
    'N/A values sort last in tables.',
  ])
    assert.deepEqual(readReleaseNote(body(note)), { status: 'note', text: note });
});

test('more than one line fails the check', () => {
  const two = body('- Fixed a thing\n- And another');
  assert.deepEqual(readReleaseNote(two), {
    status: 'multiple',
    text: 'Fixed a thing\nAnd another',
  });
  assert.match(String(releaseNoteProblem(two)), /more than one line/);
});

test('changeType groups Conventional Commit types', () => {
  assert.equal(changeType('feat(markdown): add copy buttons'), 'Added');
  assert.equal(changeType('feat!: drop the old API'), 'Added');
  assert.equal(changeType('fix(desktop-ui): align class names'), 'Fixed');
  assert.equal(changeType('refactor(shared): extract a helper'), 'Changed');
  assert.equal(changeType('Make onboarding conversational'), 'Changed');
});

test('pullRequestNumbers reads squash and merge commits, oldest first', () => {
  assert.deepEqual(
    pullRequestNumbers([
      'test(server): cover rethrowIfProgrammerError (#179)',
      'Merge pull request #150 from someone/refactor/db-like-literal',
      'chore(release): set version to 1.0.3',
      'refactor(desktop-ui): move formatElapsed (gh #142) (#156)',
      'feat(markdown): add copy buttons (#85)',
      'feat(markdown): add copy buttons (#85)',
    ]),
    [85, 156, 150, 179]
  );
});

test('draftReleaseNotes groups notes, links each pull request and lists missing ones', () => {
  const url = (n: number) => `https://github.com/snaglet-org/snaglet/pull/${n}`;
  const draft = draftReleaseNotes([
    {
      number: 85,
      title: 'feat(markdown): copy',
      body: body('Code blocks have a Copy button.'),
      url: url(85),
    },
    {
      number: 182,
      title: 'fix(desktop-ui): styles',
      body: body('The error screen is styled.'),
      url: url(182),
    },
    {
      number: 163,
      title: 'refactor(desktop-ui): cn',
      body: body('None (internal only)'),
      url: url(163),
    },
    {
      number: 99,
      title: 'fix(chat): two',
      body: body('- First fix.\n- Second fix.'),
      url: url(99),
    },
    { number: 19, title: 'Make onboarding conversational', body: '## Summary', url: url(19) },
  ]);
  assert.equal(
    draft,
    [
      '### Added',
      '',
      `- Code blocks have a Copy button. ([#85](${url(85)}))`,
      '',
      '### Fixed',
      '',
      `- The error screen is styled. ([#182](${url(182)}))`,
      `- First fix. ([#99](${url(99)}))`,
      `- Second fix. ([#99](${url(99)}))`,
      '',
      '### Needs a note',
      '',
      'Merged without a release note. Write a line or drop each one.',
      '',
      `- Make onboarding conversational ([#19](${url(19)}))`,
      '',
    ].join('\n')
  );
});

test('latestReleaseTag picks the highest release version and skips pre-releases', () => {
  assert.equal(
    latestReleaseTag(['v1.0.0', 'v1.0.10', 'v1.0.2', 'v1.0.3-beta.17', 'v0.9.9', 'other']),
    'v1.0.10'
  );
  assert.equal(latestReleaseTag(['v1.0.3-beta.1', '']), null);
});

test('draftReleaseNotes says so when nothing is user-facing', () => {
  assert.equal(
    draftReleaseNotes([{ number: 1, title: 'test: x', body: body('None'), url: 'u' }]),
    'No user-facing changes.\n'
  );
});
