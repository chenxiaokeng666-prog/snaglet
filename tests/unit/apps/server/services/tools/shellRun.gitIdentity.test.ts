/**
 * Commits from an agent's shell use the machine user's own git identity
 * (their `git config`), not the agent's name: Snaglet adds no GIT_AUTHOR_* or
 * GIT_COMMITTER_* variables.
 */
import { mkdtemp, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { describe, expect, it } from '@jest/globals';

import shellRun from '@server/services/ToolService/tools/shell/shellRun';

const UNTIL_EXIT_MS = 30_000;
const COMMIT =
  'git init -q . && git config user.name "Repo Owner" && git config user.email owner@example.com && ' +
  'git -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --allow-empty -m test && ' +
  'git log -1 --format="%an <%ae> | %cn <%ce>"';

describe('shell tool git identity', () => {
  it("commits from an agent run as the repo's configured user, not the agent", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'snaglet-git-id-'));
    try {
      const out = String(
        await shellRun(
          { cmd: COMMIT, cwd: dir, yield_time_ms: UNTIL_EXIT_MS, max_output_tokens: 200 },
          {},
          { agentId: 'test-agent-a', runtime: { agentName: 'Test Agent A' } }
        )
      );
      expect(out).toContain('Repo Owner <owner@example.com> | Repo Owner <owner@example.com>');
      expect(out).not.toContain('Test Agent A');
      expect(out).not.toContain('Snaglet agent');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('adds no identity variables to an agent shell', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'snaglet-git-id-'));
    try {
      const out = await shellRun(
        {
          cmd: 'echo "[$GIT_AUTHOR_NAME|$GIT_COMMITTER_NAME|$GIT_AUTHOR_EMAIL]"',
          cwd: dir,
          yield_time_ms: UNTIL_EXIT_MS,
          max_output_tokens: 100,
        },
        {},
        { agentId: 'test-agent-a', runtime: { agentName: 'Test Agent A' } }
      );
      expect(String(out)).toContain('[||]');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
