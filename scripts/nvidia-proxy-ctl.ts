import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dir, "..");
const PROXY_SCRIPT = path.join(ROOT, "scripts", "nvidia-proxy.ts");
const PORT = Number(process.env.NVIDIA_PROXY_PORT || 4000);
const MODEL = process.env.NVIDIA_DEFAULT_MODEL || "nvidia/nemotron-3.5-super-vl-120b-a12b";

const CODEX_CONFIG = path.join(os.homedir(), ".codex", "config.toml");
const CODEX_BACKUP = `${CODEX_CONFIG}.ai-town-bak`;
const CLAUDE_SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const CLAUDE_BACKUP = `${CLAUDE_SETTINGS}.ai-town-bak`;

function run(cmd: string, args: string[]) {
  return spawnSync(cmd, args, { stdio: "inherit", shell: false });
}

function startProxy() {
  const hcCheck = spawnSync("hc", ["--version"], { stdio: "ignore" });
  if (hcCheck.status === 0) {
    console.log("Starting nvidia-proxy in a separate Herdr panel...");
    const res = run("hc", ["run", "--bg", "--title", "nvidia-proxy", "--", "bun", PROXY_SCRIPT]);
    if (res.status === 0) return;
  }
  console.log("Herdr unavailable; starting nvidia-proxy directly...");
  run("bun", [PROXY_SCRIPT]);
}

function enableCodex() {
  fs.mkdirSync(path.dirname(CODEX_CONFIG), { recursive: true });
  if (fs.existsSync(CODEX_CONFIG) && !fs.existsSync(CODEX_BACKUP)) {
    fs.copyFileSync(CODEX_CONFIG, CODEX_BACKUP);
  }
  const toml = [
    `model = "${MODEL}"`,
    `model_provider = "nvidia"`,
    ``,
    `[model_providers.nvidia]`,
    `name = "NVIDIA via gateway"`,
    `base_url = "http://127.0.0.1:${PORT}/v1"`,
    `wire_api = "responses"`,
    `requires_openai_auth = false`,
    ``,
  ].join("\n");
  fs.writeFileSync(CODEX_CONFIG, toml, "utf8");
  console.log(`Enabled Codex proxy in ${CODEX_CONFIG} (backup: ${CODEX_BACKUP})`);
}

function disableCodex() {
  if (fs.existsSync(CODEX_BACKUP)) {
    fs.copyFileSync(CODEX_BACKUP, CODEX_CONFIG);
    fs.unlinkSync(CODEX_BACKUP);
    console.log(`Restored Codex config from ${CODEX_BACKUP}`);
  } else if (fs.existsSync(CODEX_CONFIG)) {
    fs.unlinkSync(CODEX_CONFIG);
    console.log(`Removed ${CODEX_CONFIG} (no prior backup)`);
  } else {
    console.log("Codex config already clean.");
  }
}

function enableClaude() {
  fs.mkdirSync(path.dirname(CLAUDE_SETTINGS), { recursive: true });
  if (fs.existsSync(CLAUDE_SETTINGS) && !fs.existsSync(CLAUDE_BACKUP)) {
    fs.copyFileSync(CLAUDE_SETTINGS, CLAUDE_BACKUP);
  }
  const current = fs.existsSync(CLAUDE_SETTINGS)
    ? JSON.parse(fs.readFileSync(CLAUDE_SETTINGS, "utf8"))
    : {};
  current.env = {
    ...(current.env || {}),
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`,
    ANTHROPIC_AUTH_TOKEN: current.env?.ANTHROPIC_AUTH_TOKEN || "local-gateway-key",
  };
  delete current.env.ANTHROPIC_API_KEY;
  fs.writeFileSync(CLAUDE_SETTINGS, JSON.stringify(current, null, 2) + "\n", "utf8");
  console.log(`Enabled Claude Code proxy in ${CLAUDE_SETTINGS} (backup: ${CLAUDE_BACKUP})`);
}

function disableClaude() {
  if (fs.existsSync(CLAUDE_BACKUP)) {
    fs.copyFileSync(CLAUDE_BACKUP, CLAUDE_SETTINGS);
    fs.unlinkSync(CLAUDE_BACKUP);
    console.log(`Restored Claude Code settings from ${CLAUDE_BACKUP}`);
  } else if (fs.existsSync(CLAUDE_SETTINGS)) {
    const current = JSON.parse(fs.readFileSync(CLAUDE_SETTINGS, "utf8"));
    if (current.env) {
      delete current.env.ANTHROPIC_BASE_URL;
      if (current.env.ANTHROPIC_AUTH_TOKEN === "local-gateway-key") {
        delete current.env.ANTHROPIC_AUTH_TOKEN;
      }
    }
    fs.writeFileSync(CLAUDE_SETTINGS, JSON.stringify(current, null, 2) + "\n", "utf8");
    console.log(`Removed proxy env overrides from ${CLAUDE_SETTINGS}`);
  } else {
    console.log("Claude Code settings already clean.");
  }
}

function status() {
  console.log(`Codex config: ${fs.existsSync(CODEX_CONFIG) ? "present" : "missing"} (backup: ${fs.existsSync(CODEX_BACKUP) ? "yes" : "no"})`);
  console.log(`Claude settings: ${fs.existsSync(CLAUDE_SETTINGS) ? "present" : "missing"} (backup: ${fs.existsSync(CLAUDE_BACKUP) ? "yes" : "no"})`);
}

const [cmd, target = "all"] = process.argv.slice(2);
if (cmd === "start") {
  startProxy();
} else if (cmd === "enable") {
  if (target === "codex" || target === "all") enableCodex();
  if (target === "claude" || target === "all") enableClaude();
} else if (cmd === "disable") {
  if (target === "codex" || target === "all") disableCodex();
  if (target === "claude" || target === "all") disableClaude();
} else if (cmd === "status") {
  status();
} else {
  console.log("Usage: bun scripts/nvidia-proxy-ctl.ts <start|enable|disable|status> [codex|claude|all]");
}
