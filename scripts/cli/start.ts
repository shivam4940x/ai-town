import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { banner, DEFAULT_THEME, statusPill, table } from "../lib/ascii-ui.js";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const CONFIG_PATH = path.join(ROOT, ".personal", "local.config.json");

const HARNESS_CMDS: Record<string, string[]> = {
  agy: ["agy"],
  opencode: ["opencode"],
  kilo: ["kilo"],
  pi: ["pi"],
  hermes: ["hermes", "chat"],
  claude: ["claude", "--dangerously-skip-permissions"],
  kiro: ["kiro-cli"],
  cline: ["cline", "-i"],
};

if (!fs.existsSync(CONFIG_PATH)) {
  console.error(`${statusPill("ERROR", "err")} Missing .personal/local.config.json. Run \`bun scripts/cli/bootstrap.ts\` first.`);
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const enabled: string[] = config?.agents?.enabled || [];
if (enabled.length === 0) {
  console.log(`${statusPill("INFO", "info")} No enabled harnesses in .personal/local.config.json.`);
  process.exit(0);
}

const ls = spawnSync("hc", ["ls", "--json"], { encoding: "utf8" });
if (ls.status !== 0) {
  console.error(`${statusPill("ERROR", "err")} Herdr (hc) is not reachable. Start Herdr first.`);
  process.exit(1);
}

const parsed = JSON.parse(ls.stdout || "{}");
const terminals: any[] = Array.isArray(parsed) ? parsed : parsed.terminals || [];
const selfId = process.env.HC_TERMINAL_ID || "";
const forceAll = process.argv.includes("--all");
const busyParents = new Set(terminals.map((t) => t.parent).filter(Boolean));

// Collect visible idle shell panels (top-level pwsh/bash/cmd panels, excluding current shell & parents with active children)
const freePanels = terminals.filter((t) => {
  if (t.address === selfId || t.parent || busyParents.has(t.address)) return false;
  const agent = (t.agent || "").toLowerCase();
  return agent.includes("pwsh") || agent.includes("powershell") || agent.endsWith("cmd.exe") || agent.endsWith("bash.exe");
});

const runningText = terminals
  .map((t) => `${t.agent || ""} ${t.status || ""}`.toLowerCase())
  .join("\n");

console.log(banner("AI TOWN", { subtitle: "Launching enabled harnesses via Herdr", theme: DEFAULT_THEME, style: "block", width: 84 }));
console.log("");

const launchRows: string[][] = [];
for (const name of enabled) {
  if (!forceAll && runningText.includes(name.toLowerCase())) {
    launchRows.push([name, "-", statusPill("SKIP", "info"), "already running"]);
    continue;
  }
  const cmd = HARNESS_CMDS[name] || [name];
  const cmdStr = cmd.join(" ");
  const panel = freePanels.shift();
  if (panel) {
    const res = spawnSync("hc", ["send", panel.address, cmdStr], { stdio: "inherit", shell: false });
    if (res.status === 0) {
      launchRows.push([name, `panel ${panel.address} (${panel.where || "ui"})`, statusPill("STARTED", "ok"), cmdStr]);
    } else {
      launchRows.push([name, `panel ${panel.address}`, statusPill("FAILED", "err"), cmdStr]);
    }
  } else {
    const res = spawnSync("hc", ["run", "--bg", "--no-parent", "--", ...cmd], { encoding: "utf8", shell: false });
    if (res.status === 0) {
      const addr = (res.stdout || "").trim().split(/\s+/)[0] || "?";
      launchRows.push([name, `bg ${addr}`, statusPill("STARTED", "ok"), `hc attach ${addr}`]);
    } else {
      launchRows.push([name, "bg", statusPill("FAILED", "err"), cmdStr]);
    }
  }
}

console.log(table(["Harness", "Target", "State", "Detail"], launchRows, { theme: DEFAULT_THEME, maxWidth: 86 }));
