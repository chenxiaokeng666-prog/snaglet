import { describe, expect, it } from '@jest/globals';
import {
  helperThreadContentExclusionSql,
  helperThreadExclusionSql,
  hiddenThreadRowSql,
  visibleThreadRowSql,
} from '@snaglet/db/tables/threads/visibility';

describe('thread visibility SQL', () => {
  it('visibleThreadRowSql excludes helper and home threads', () => {
    expect(visibleThreadRowSql('t')).toBe(
      "t.parent_thread_id IS NULL AND t.kind IS DISTINCT FROM 'home'"
    );
  });

  it('helperThreadExclusionSql excludes home threads as well as helpers', () => {
    const sql = helperThreadExclusionSql('n.id');
    expect(sql).toContain('snaglet_ht.parent_thread_id IS NOT NULL');
    expect(sql).toContain("snaglet_ht.kind = 'home'");
  });

  it('hiddenThreadRowSql is the one helper-or-home predicate the exclusion fragments use', () => {
    expect(hiddenThreadRowSql('t')).toBe("(t.parent_thread_id IS NOT NULL OR t.kind = 'home')");
    expect(helperThreadExclusionSql('n.id')).toContain(hiddenThreadRowSql('snaglet_ht'));
  });

  it('helperThreadContentExclusionSql inherits the home-thread exclusion', () => {
    expect(helperThreadContentExclusionSql('n.id')).toContain("snaglet_ht.kind = 'home'");
  });
});
