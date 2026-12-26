import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import {
  applyMasterSelection,
  findMasterAgent,
  findMasterAgents,
  hasRole,
  isMasterRole,
  normalizeRoles,
  normalizeRoleValue,
} from '../../scripts/lib/common.js';
import { checkToolExecuteBefore, isWorktreeRequired } from '../../scripts/lib/guardrails-core.js';
import { assertLearningRole } from '../../scripts/lib/learning.js';

describe('multi-role helpers', () => {
  test('normalizeRoles handles string, array, comma-separated, dedupe, and invalid values', () => {
    expect(normalizeRoles('master')).toEqual(['master']);
    expect(normalizeRoles('Master, Builder, master')).toEqual(['master', 'builder']);
    expect(normalizeRoles(['ops', 'Master', 'ops'])).toEqual(['ops', 'master']);
    expect(normalizeRoles(['', '  ', 123 as any])).toEqual([]);
    expect(normalizeRoles(null)).toEqual([]);
    expect(normalizeRoles(undefined)).toEqual([]);
  });

  test('hasRole is case-insensitive and alias-aware', () => {
    expect(hasRole(['ops', 'Coordinator'], 'master')).toBe(true);
    expect(hasRole('builder,scout', 'SCOUT')).toBe(true);
    expect(hasRole('builder', 'ops')).toBe(false);
  });

  test('normalizeRoleValue returns compact string, array, or null', () => {
    expect(normalizeRoleValue('master')).toBe('master');
    expect(normalizeRoleValue(['master', 'builder'])).toEqual(['master', 'builder']);
    expect(normalizeRoleValue('  ')).toBeNull();
  });

  test('isMasterRole and findMasterAgents support multiple masters and multi-role arrays', () => {
    const roles = {
      agy: ['ops', 'master'],
      claude: 'master',
      pi: ['scout', 'ops'],
    };
    expect(isMasterRole(['ops', 'master'])).toBe(true);
    expect(isMasterRole(roles.claude)).toBe(true);
    expect(isMasterRole(roles.pi)).toBe(false);
    expect(findMasterAgents(roles)).toEqual(['agy', 'claude']);
    expect(findMasterAgent(roles)).toBe('agy');
  });
});

describe('multi-role guardrails and learning', () => {
  test('isWorktreeRequired handles multi-role strings and arrays', () => {
    // Worktree isolation is opt-in since the guard removal; explicit env enables it.
    const required = { AI_TOWN_WORKTREE_REQUIRED: '1' };
    expect(isWorktreeRequired('scout,builder', required)).toBe(true);
    expect(isWorktreeRequired(['master', 'builder'], required)).toBe(true);
    expect(isWorktreeRequired('scout,ops', required)).toBe(false);
    expect(isWorktreeRequired('scout,builder', {})).toBe(false);
  });

  test('memory write-gate allows master/ops and blocks builder/scout', () => {
    const rootDir = path.resolve('C:/fake-ai-town');
    const memoryTarget = path.join(rootDir, 'memory', 'town', 'LEARNINGS.md');

    expect(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: memoryTarget },
        rootDir,
        role: 'ops',
      }),
    ).not.toThrow();

    expect(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: memoryTarget },
        rootDir,
        role: 'builder',
      }),
    ).toThrow(/Memory Write-Gate/);
  });

  test('assertLearningRole accepts multi-role values with master or ops and rejects others', () => {
    expect(assertLearningRole('master,builder')).toBe('master,builder');
    expect(assertLearningRole(['scout', 'ops'])).toBe('scout,ops');
    expect(() => assertLearningRole('builder,scout')).toThrow(/cannot write memory/);
  });
});

describe('doctor multi-master detection', () => {
  test('findMasterAgents surfaces multiple masters for doctor warn state', () => {
    const masters = findMasterAgents({ agy: ['master', 'builder'], opencode: 'master' });
    expect(masters).toEqual(['agy', 'opencode']);
    expect(masters.length > 1).toBe(true);
  });
});

describe('bootstrap --master selection', () => {
  test('moves the master role and preserves other roles', () => {
    const roles = { opencode: ['master', 'ops'], agy: 'builder', pi: 'scout' };
    expect(applyMasterSelection(roles, ['agy'])).toEqual({
      agy: ['master', 'builder'],
      opencode: 'ops',
      pi: 'scout',
    });
  });

  test('keeps every listed master and drops the others', () => {
    const roles = { opencode: 'master', agy: 'builder', pi: 'master' };
    expect(applyMasterSelection(roles, ['agy', 'pi'])).toEqual({
      agy: ['master', 'builder'],
      pi: 'master',
    });
  });

  test('adds a master that had no roles and leaves config untouched with an empty selection', () => {
    expect(applyMasterSelection({ opencode: 'master' }, ['claude'])).toEqual({ claude: 'master' });
    expect(applyMasterSelection({ opencode: 'master' }, [])).toEqual({ opencode: 'master' });
  });
});
