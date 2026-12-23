import fs from 'node:fs';
import path from 'node:path';
import { fail, CliOptions, countRejects } from './shared.js';
import { readMarkdownDoc, TaskFrontmatter } from '../task-model.js';
import { loadConfig, suggestHarness, RegistryAgent } from '../../cli/model-router.js';

export function cmdSuggest(root: string, idOrPath: string | undefined, options: CliOptions): void {
  if (!idOrPath) fail('task suggest requires <id>');
  const registryPath = path.join(root, 'town', 'agents.json');
  if (!fs.existsSync(registryPath)) fail(`task suggest: ${registryPath} not found (capability registry missing)`);
  const agents = (JSON.parse(fs.readFileSync(registryPath, 'utf8')).agents ?? {}) as Record<string, RegistryAgent>;
  const taskPath = path.join(root, 'work', idOrPath, 'task.md');
  const fm = readMarkdownDoc<TaskFrontmatter>(taskPath).frontmatter;
  const owner = typeof fm.owner === 'string' ? fm.owner.split('@')[0]! : '';
  const rejects = countRejects(path.dirname(taskPath));
  let minPassRate: number | undefined;
  try { minPassRate = loadConfig().routing?.minPassRate; } catch { /* default threshold */ }
  const s = suggestHarness(agents, {
    role: String(fm.role), kind: String(fm.kind), rejects, minPassRate,
    currentTier: agents[owner]?.tier ?? fm.budget?.tier,
  });
  if (!s) fail(`task suggest: no harness in town/agents.json has role ${fm.role}`);
  if (options.json) console.log(JSON.stringify({ id: fm.id, rejects, ...s }, null, 2));
  else console.log(`${fm.id} -> ${s.harness} (${s.tier}) ${s.reason}`);
}
