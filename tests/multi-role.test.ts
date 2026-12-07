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
} from '../scripts/common.js';
import { checkToolExecuteBefore, isWorktreeRequired } from '../scripts/lib/guardrails-core.js';
import { assertLearningRole } from '../scripts/lib/learning.js';
import { applyKiloRole, applyOpenCodeRole } from '../scripts/sync-configs.js';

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

describe('multi-role sync-configs permission union', () => {
  test('applyOpenCodeRole with master+scout keeps master grants and does not deny projects/**', () => {
    const rootDir = path.resolve('C:/fake-ai-town');
    const projectsDir = path.resolve('C:/fake-projects');
    const cfg: any = {
      permissions: [
        { action: 'edit', resource: path.join(rootDir, 'memory', '**'), effect: 'deny' },
        { action: 'edit', resource: path.join(projectsDir, '**'), effect: 'allow' },
      ],
    };

    applyOpenCodeRole(cfg, ['master', 'scout'], rootDir, projectsDir);

    const projRule = cfg.permissions.find(
      (r: any) => r.action === 'edit' && r.resource === path.join(projectsDir, '**'),
    );
    expect(projRule?.effect).toBe('allow');
    expect(
      cfg.permissions.some(
        (r: any) => r.action === 'edit' && r.resource === path.join(rootDir, '**') && r.effect === 'allow',
      ),
    ).toBe(true);
    expect(
      cfg.permissions.some(
        (r: any) =>
          r.action === 'edit' &&
          r.resource === path.join(projectsDir, '**', 'graphify-out', '**') &&
          r.effect === 'allow',
      ),
    ).toBe(true);
  });

  test('applyKiloRole with master+scout preserves master edit and bash grants', () => {
    const rootDir = path.resolve('C:/fake-ai-town');
    const projectsDir = path.resolve('C:/fake-projects');
    const cfg: any = { permission: { edit: {}, bash: {} } };

    applyKiloRole(cfg, ['master', 'scout'], rootDir, projectsDir);

    expect(cfg.permission.edit[path.join(rootDir, '**')]).toBe('allow');
    expect(cfg.permission.edit[path.join(projectsDir, '**')]).toBe('allow');
    expect(cfg.permission.edit[path.join(projectsDir, '**', 'graphify-out', '**')]).toBe('allow');
    expect(cfg.permission.bash['*']).toBe('allow');
  });

  test('applyOpenCodeRole and applyKiloRole grant memory/ and skills/ edit access for ops role', () => {
    const rootDir = path.resolve('C:/fake-ai-town');
    const projectsDir = path.resolve('C:/fake-projects');
    const ocCfg: any = {
      permissions: [
        { action: 'edit', resource: path.join(rootDir, 'memory', '**'), effect: 'deny' },
        { action: 'edit', resource: path.join(projectsDir, '**'), effect: 'allow' },
      ],
    };
    applyOpenCodeRole(ocCfg, 'ops', rootDir, projectsDir);
    expect(
      ocCfg.permissions.some(
        (r: any) => r.action === 'edit' && r.resource === path.join(rootDir, 'memory', '**') && r.effect === 'deny',
      ),
    ).toBe(false);
    expect(
      ocCfg.permissions.some(
        (r: any) => r.action === 'edit' && r.resource === path.join(rootDir, 'memory', '**') && r.effect === 'allow',
      ),
    ).toBe(true);
    expect(
      ocCfg.permissions.some(
        (r: any) => r.action === 'edit' && r.resource === path.join(rootDir, 'skills', '**') && r.effect === 'allow',
      ),
    ).toBe(true);

    const kiloCfg: any = { permission: { edit: { '*': 'deny' }, bash: {} } };
    applyKiloRole(kiloCfg, 'ops', rootDir, projectsDir);
    expect(kiloCfg.permission.edit[path.join(rootDir, 'memory', '**')]).toBe('allow');
    expect(kiloCfg.permission.edit[path.join(rootDir, 'skills', '**')]).toBe('allow');
    const keys = Object.keys(kiloCfg.permission.edit);
    expect(keys[keys.length - 1]).toBe('*');
  });
});

describe('multi-role guardrails and learning', () => {
  test('isWorktreeRequired handles multi-role strings and arrays', () => {
    expect(isWorktreeRequired('scout,builder', {})).toBe(true);
    expect(isWorktreeRequired(['master', 'builder'], {})).toBe(true);
    expect(isWorktreeRequired('scout,ops', {})).toBe(false);
  });

  test('memory write-gate allows multi-role values containing ops or master', () => {
    const rootDir = path.resolve('C:/fake-ai-town');
    const memoryTarget = path.join(rootDir, 'memory', 'town', 'LEARNINGS.md');

    expect(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: memoryTarget },
        rootDir,
        role: ['builder', 'ops'],
      }),
    ).not.toThrow();

    expect(() =>
      checkToolExecuteBefore({
        tool: 'write',
        args: { filePath: memoryTarget },
        rootDir,
        role: 'builder,scout',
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
