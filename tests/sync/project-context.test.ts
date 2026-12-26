import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, it } from 'bun:test';
import {
  formatProjectContextMarkdown,
  ProjectContextError,
  readProjectContext,
  validateProjectName,
} from '../../scripts/lib/project-context.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tempDirs: string[] = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-projctx-'));
  tempDirs.push(dir);
  return dir;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function writeProjectFile(root: string, project: string, file: string, content: string) {
  const dir = path.join(root, 'memory', 'projects', project);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), content, 'utf8');
}

function freshFrontmatter(days = 30) {
  return `---\nupdated: ${today()}\nstale_after_days: ${days}\n---\n`;
}

afterAll(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('project context projection', () => {
  it('includes only the requested project and exact Tier 3 project-tag instructions', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\nunique-alpha-readme\n`);
    writeProjectFile(root, 'alpha', 'notes.md', `${freshFrontmatter()}# Alpha notes\nunique-alpha-notes\n`);
    writeProjectFile(root, 'beta', 'notes.md', `${freshFrontmatter()}# Beta\nunique-beta-content\n`);

    const prefsDir = path.join(root, 'personal', 'preferences');
    fs.mkdirSync(prefsDir, { recursive: true });
    fs.writeFileSync(path.join(prefsDir, 'IDENTITY.md'), 'unique-personal-secret\n', 'utf8');

    const ctx = readProjectContext(root, 'alpha');
    assert.equal(ctx.exists, true);
    assert.deepEqual(ctx.memoryTags, ['project:alpha']);

    const markdown = formatProjectContextMarkdown(ctx);
    assert.match(markdown, /unique-alpha-readme/);
    assert.match(markdown, /unique-alpha-notes/);
    assert.match(markdown, /tags: `\["project:alpha"\]`/);
    assert.doesNotMatch(markdown, /unique-beta-content/);
    assert.doesNotMatch(markdown, /unique-personal-secret/);
    assert.doesNotMatch(JSON.stringify(ctx), /unique-beta-content|unique-personal-secret/);
  });

  it('rejects invalid project names before touching the filesystem', () => {
    const invalid = ['', '.', '..', 'a/b', 'a\\b', 'C:\\temp', '../alpha', 'CON', ' leading', 'alpha.', 'a..', null, 42];
    for (const name of invalid) {
      assert.throws(
        () => validateProjectName(name),
        (err: unknown) => err instanceof ProjectContextError && err.code === 'invalid-project-name',
        `expected rejection for ${JSON.stringify(name)}`,
      );
    }
  });

  it('returns a graceful empty projection for a missing project', () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'memory', 'projects'), { recursive: true });

    const ctx = readProjectContext(root, 'ghost');
    assert.equal(ctx.exists, false);
    assert.deepEqual(ctx.files, []);
    const markdown = formatProjectContextMarkdown(ctx);
    assert.match(markdown, /No memory found/);
  });

  it('handles a missing notes.md gracefully', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\n`);

    const ctx = readProjectContext(root, 'alpha');
    const markdown = formatProjectContextMarkdown(ctx);
    assert.match(markdown, /## notes\.md\n_Not found\._/);
    assert.deepEqual(ctx.warnings, []);
  });

  it('flags stale and invalid freshness metadata', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', '---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Alpha\n');
    writeProjectFile(root, 'alpha', 'notes.md', '---\nupdated: not-a-date\nstale_after_days: 30\n---\n# Notes\n');

    const ctx = readProjectContext(root, 'alpha');
    assert.equal(ctx.warnings.some((warning) => warning.code === 'stale'), true);
    assert.equal(ctx.warnings.some((warning) => warning.code === 'invalid-freshness'), true);

    const markdown = formatProjectContextMarkdown(ctx);
    assert.match(markdown, /WARNING: README\.md is stale/);
    assert.match(markdown, /WARNING: notes\.md has invalid freshness metadata/);
  });

  it('warns when freshness metadata is absent', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'notes.md', '# No frontmatter\n');

    const ctx = readProjectContext(root, 'alpha');
    assert.equal(ctx.warnings.some((warning) => warning.code === 'missing-freshness'), true);
    assert.match(formatProjectContextMarkdown(ctx), /has no 'updated:' freshness metadata/);
  });

  it('strict freshness omits missing and invalid freshness files', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', '# No frontmatter\nmissing-freshness-secret\n');
    writeProjectFile(root, 'alpha', 'notes.md', '---\nupdated: not-a-date\nstale_after_days: 30\n---\n# Notes\ninvalid-freshness-secret\n');

    const normal = readProjectContext(root, 'alpha');
    assert.match(normal.files.find((file) => file.name === 'README.md')?.content ?? '', /missing-freshness-secret/);

    const strict = readProjectContext(root, 'alpha', { strictFreshness: true });
    for (const file of strict.files) {
      assert.equal(file.exists, true);
      assert.equal(file.omitted, true);
      assert.equal(file.content, null);
    }
    const markdown = formatProjectContextMarkdown(strict);
    assert.doesNotMatch(markdown, /missing-freshness-secret|invalid-freshness-secret/);
    assert.equal(markdown.match(/_Omitted in strict mode/g)?.length, 2);
  });

  it('rejects a project directory that resolves outside memory/projects', () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    fs.writeFileSync(path.join(outside, 'notes.md'), 'outside-secret\n', 'utf8');
    const projectsRoot = path.join(root, 'memory', 'projects');
    fs.mkdirSync(projectsRoot, { recursive: true });

    try {
      fs.symlinkSync(outside, path.join(projectsRoot, 'escape'), 'junction');
    } catch {
      return; // Environment cannot create junctions; containment is still covered by file test.
    }

    assert.throws(
      () => readProjectContext(root, 'escape'),
      (err: unknown) => err instanceof ProjectContextError && err.code === 'path-escape',
    );
  });

  it('rejects a memory file symlink that resolves outside the project directory', () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    const outsideFile = path.join(outside, 'notes.md');
    fs.writeFileSync(outsideFile, 'outside-secret\n', 'utf8');
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\n`);

    try {
      fs.symlinkSync(outsideFile, path.join(root, 'memory', 'projects', 'alpha', 'notes.md'), 'file');
    } catch {
      return; // Symlink creation needs privileges on some Windows setups.
    }

    assert.throws(
      () => readProjectContext(root, 'alpha'),
      (err: unknown) => err instanceof ProjectContextError && err.code === 'path-escape',
    );
  });

  it('drops an oversized section whole instead of slicing it', () => {
    const root = makeTempDir();
    const oversized = 'x'.repeat(20_000);
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\n`);
    writeProjectFile(root, 'alpha', 'notes.md', `${freshFrontmatter()}# Notes\n${oversized}\n`);

    const markdown = formatProjectContextMarkdown(readProjectContext(root, 'alpha'), { maxChars: 500 });
    assert.ok(markdown.length <= 500, `expected <= 500 chars, got ${markdown.length}`);
    assert.doesNotMatch(markdown, /x{20,}/);
    assert.match(markdown, /\[truncated\]/);
  });

  it('bounds rendered output at maxChars even below the truncation suffix length', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'notes.md', `${freshFrontmatter()}\n${'x'.repeat(50_000)}\n`);

    for (const maxChars of [1, 5, 10, 17, 400]) {
      const markdown = formatProjectContextMarkdown(readProjectContext(root, 'alpha'), { maxChars });
      assert.ok(markdown.length <= maxChars, `expected ${maxChars}-char bound, got ${markdown.length}`);
    }
    const normal = formatProjectContextMarkdown(readProjectContext(root, 'alpha'), { maxChars: 400 });
    assert.match(normal, /\[truncated\]/);
  });

  it('rejects memory/projects itself redirecting outside AI Town', () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    fs.mkdirSync(path.join(outside, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'alpha', 'notes.md'), 'outside-secret\n', 'utf8');
    fs.mkdirSync(path.join(root, 'memory'), { recursive: true });

    try {
      fs.symlinkSync(outside, path.join(root, 'memory', 'projects'), 'junction');
    } catch {
      return; // Environment cannot create junctions; project/file containment tests still apply.
    }

    assert.throws(
      () => readProjectContext(root, 'alpha'),
      (err: unknown) => err instanceof ProjectContextError && err.code === 'path-escape',
    );
  });
});

describe('project-context CLI', () => {
  const cli = path.join(REPO_ROOT, 'scripts', 'cli', 'project-context.ts');

  it('prints the projection, handles a missing project gracefully, and fails closed for invalid names', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\ncli-alpha-content\n`);

    const ok = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root', root], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(ok.status, 0);
    assert.match(ok.stdout, /cli-alpha-content/);
    assert.match(ok.stdout, /project:alpha/);

    const missing = spawnSync(process.execPath, [cli, '--project', 'ghost', '--root', root], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(missing.status, 0);
    assert.match(missing.stdout, /No memory found/);
    assert.match(missing.stdout, /project:ghost/);
    assert.equal(missing.stderr, '');

    const invalid = spawnSync(process.execPath, [cli, '--project', '..', '--root', root], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /invalid-project-name/);
  });

  it('rejects non-positive or malformed numeric options', () => {
    const root = makeTempDir();
    const cases: Array<[string, string]> = [
      ['--max-chars', '-5'],
      ['--max-chars', '0'],
      ['--max-chars', '2.5'],
      ['--max-chars', 'abc'],
      ['--stale-after-days', '0'],
      ['--stale-after-days', '-1'],
    ];
    for (const [flag, value] of cases) {
      const result = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root', root, flag, value], {
        encoding: 'utf8',
        cwd: REPO_ROOT,
      });
      assert.equal(result.status, 1, `${flag} ${value} should be rejected`);
      assert.match(result.stderr, /positive integer/);
    }
  });

  it('keeps actual CLI stdout within --max-chars', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}\n${'x'.repeat(5_000)}\n`);

    for (const maxChars of [1, 5]) {
      const result = spawnSync(
        process.execPath,
        [cli, '--project', 'alpha', '--root', root, '--max-chars', String(maxChars)],
        { encoding: 'utf8', cwd: REPO_ROOT },
      );
      assert.equal(result.status, 0);
      assert.ok(result.stdout.length <= maxChars, `expected stdout <= ${maxChars}, got ${result.stdout.length}`);
    }
  });

  it('rejects a present --root without a value', () => {
    const result = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root'], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--root requires a value/);
    assert.equal(result.stdout, '');
  });

  it('strict freshness omits stale content and exits 2', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', '---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Alpha\nstale-secret-content\n');
    writeProjectFile(root, 'alpha', 'notes.md', `${freshFrontmatter()}# Notes\nfresh-notes-content\n`);

    const result = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--strict-freshness'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(result.status, 2);
    assert.match(result.stdout, /omitted/i);
    assert.doesNotMatch(result.stdout, /stale-secret-content/);
    assert.match(result.stdout, /fresh-notes-content/);

    const defaultMode = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root', root], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(defaultMode.status, 0);
    assert.match(defaultMode.stdout, /stale-secret-content/);

    const json = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--strict-freshness', '--json'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(json.status, 2);
    const parsed = JSON.parse(json.stdout) as { files: Array<{ name: string; content: string | null; omitted: boolean }> };
    const readme = parsed.files.find((file) => file.name === 'README.md');
    const notes = parsed.files.find((file) => file.name === 'notes.md');
    assert.equal(readme?.omitted, true);
    assert.equal(readme?.content, null);
    assert.equal(notes?.omitted, false);
    assert.match(notes?.content ?? '', /fresh-notes-content/);
    assert.doesNotMatch(json.stdout, /stale-secret-content/);

    const bounded = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--strict-freshness', '--max-chars', '1'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(bounded.status, 2);
    assert.ok(bounded.stdout.length <= 1);
  });

  it('strict freshness exits 0 for fresh context, missing projects, and missing files', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\nfresh-readme\n`);

    const fresh = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--strict-freshness'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(fresh.status, 0);
    assert.match(fresh.stdout, /fresh-readme/);

    const missingProject = spawnSync(
      process.execPath,
      [cli, '--project', 'ghost', '--root', root, '--strict-freshness'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(missingProject.status, 0);
    assert.match(missingProject.stdout, /No memory found/);

    const invalid = spawnSync(
      process.execPath,
      [cli, '--project', '..', '--root', root, '--strict-freshness'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /invalid-project-name/);
  });

  it('emits freshness warnings once, on stdout only', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'notes.md', '---\nupdated: 2020-01-01\nstale_after_days: 30\n---\n# Notes\n');

    const markdown = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root', root], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(markdown.status, 0);
    assert.match(markdown.stdout, /WARNING: notes\.md is stale/);
    assert.equal(markdown.stderr, '');

    const json = spawnSync(process.execPath, [cli, '--project', 'alpha', '--root', root, '--json'], {
      encoding: 'utf8',
      cwd: REPO_ROOT,
    });
    assert.equal(json.status, 0);
    assert.equal(json.stderr, '');
    const parsed = JSON.parse(json.stdout) as { warnings: Array<{ code: string }> };
    assert.equal(parsed.warnings.some((warning) => warning.code === 'stale'), true);
  });

  it('dedupes unchanged files across --dedupe-task calls and truncates section-aware', () => {
    const root = makeTempDir();
    writeProjectFile(root, 'alpha', 'README.md', `${freshFrontmatter()}# Alpha\n${'word '.repeat(250)}\n`);
    writeProjectFile(root, 'alpha', 'notes.md', `${freshFrontmatter()}# Notes\nStable note.\n`);

    const first = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--dedupe-task', '099'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(first.status, 0);
    assert.match(first.stdout, /Stable note\./);

    const second = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--dedupe-task', '099'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(second.status, 0);
    assert.match(second.stdout, /Unchanged since previous injection/);
    assert.doesNotMatch(second.stdout, /Stable note\./);

    const bounded = spawnSync(
      process.execPath,
      [cli, '--project', 'alpha', '--root', root, '--max-chars', '800'],
      { encoding: 'utf8', cwd: REPO_ROOT },
    );
    assert.equal(bounded.status, 0);
    assert.ok(bounded.stdout.length <= 800);
    assert.match(bounded.stdout, /## Memory Lookup/);
  });
});
