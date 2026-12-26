import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'bun:test';
import {
  checkToolExecuteBefore,
  clearSessionRole,
  normalizeTownRole,
  parseRoleDirective,
  readSessionRole,
  resolveSessionId,
  resolveSessionRole,
  writeSessionRole,
} from '../../scripts/lib/guardrails-core.js';

const tempDirs: string[] = [];

async function mkRoot(): Promise<string> {
  const dir = `${Bun.env.TEMP ?? Bun.env.TMPDIR ?? '/tmp'}/ai-town-role-${crypto.randomUUID()}`;
  await Bun.write(`${dir}/.keep`, '');
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await Bun.file(`${dir}/temp/guard/session-roles.json`).delete();
    await Bun.file(`${dir}/.keep`).delete();
  }
});

describe('runtime session role state', () => {
  it('normalizes only valid town roles', () => {
    assert.equal(normalizeTownRole('  MASTER '), 'master');
    assert.equal(normalizeTownRole('co-lead'), 'co-lead');
    assert.equal(normalizeTownRole('wizard'), '');
    assert.equal(normalizeTownRole(''), '');
  });

  it('resolves session ID with OpenCode > Herdr > generic precedence', () => {
    assert.equal(resolveSessionId({ OPENCODE_SESSION_ID: 'ses_1', HC_TERMINAL_ID: 't7' }), 'ses_1');
    assert.equal(resolveSessionId({ HC_TERMINAL_ID: 't7', AI_TOWN_SESSION_ID: 's1' }), 't7');
    assert.equal(resolveSessionId({}, 'explicit'), 'explicit');
    assert.equal(resolveSessionId({}), '');
  });

  it('grants, reads, and clears roles scoped to each session', async () => {
    const root = await mkRoot();
    assert.equal(readSessionRole(root, 'ses_a'), '');
    assert.equal(writeSessionRole(root, 'ses_a', 'Builder'), 'builder');
    assert.equal(readSessionRole(root, 'ses_a'), 'builder');
    assert.equal(readSessionRole(root, 'ses_b'), '');

    writeSessionRole(root, 'ses_b', 'scout');
    assert.equal(readSessionRole(root, 'ses_a'), 'builder');
    assert.equal(readSessionRole(root, 'ses_b'), 'scout');

    assert.throws(() => writeSessionRole(root, 'ses_a', 'wizard'), /Invalid role "wizard"/);
    clearSessionRole(root, 'ses_a');
    assert.equal(readSessionRole(root, 'ses_a'), '');
    assert.equal(readSessionRole(root, 'ses_b'), 'scout');
  });

  it('resolves explicit > session state > spawn env > roleless', async () => {
    const root = await mkRoot();
    const env = { AI_TOWN_ROOT: root, AI_TOWN_ROLE: 'ops' };
    assert.equal(resolveSessionRole({ rootDir: root, env, sessionId: 's1' }), 'ops');
    writeSessionRole(root, 's1', 'master');
    assert.equal(resolveSessionRole({ rootDir: root, env, sessionId: 's1' }), 'master');
    assert.equal(resolveSessionRole({ rootDir: root, env, sessionId: 's1', explicitRole: 'reviewer' }), 'reviewer');
    assert.equal(resolveSessionRole({ rootDir: root, env: {}, sessionId: 's2' }), '');
  });

  it('bypasses all town guardrails when roleless and enforces them after a grant', async () => {
    const root = await mkRoot();
    const env: NodeJS.ProcessEnv = { AI_TOWN_ROOT: root, OPENCODE_SESSION_ID: 's1' };
    const secret = `${root}/.env`;
    const input = { tool: 'read', args: { file_path: secret } };

    assert.deepEqual(checkToolExecuteBefore({ ...input, env, rootDir: root }), { allowed: true });

    writeSessionRole(root, 's1', 'builder');
    assert.throws(() => checkToolExecuteBefore({ ...input, env, rootDir: root }), /\.env secret file/);
  });

  it('parses chat role grants and clears using the last directive', () => {
    assert.deepEqual(parseRoleDirective('you are the master'), { role: 'master' });
    assert.deepEqual(parseRoleDirective('act as builder'), { role: 'builder' });
    assert.deepEqual(parseRoleDirective('switch my role to co-lead'), { role: 'co-lead' });
    assert.deepEqual(parseRoleDirective('/role scout'), { role: 'scout' });
    assert.deepEqual(parseRoleDirective('/role clear'), { role: '' });
    assert.deepEqual(parseRoleDirective('you are master, then /role clear'), { role: '' });
    assert.equal(parseRoleDirective('fix the login bug'), null);
  });
});
