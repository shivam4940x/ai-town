import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { loadEnvFile, DEFAULT_MODEL, PORT } from "../nvidia/nvidia-proxy-common.js";

const ROOT = path.resolve(import.meta.dir, "..", "..");
const LOCAL_CFG_PATH = path.join(ROOT, ".personal", "local.config.json");
const MODELS_PATH = path.join(ROOT, "configs", "nvidia-models.json");
const PROXY_SCRIPT = path.join(ROOT, "scripts", "nvidia", "nvidia-proxy.ts");

const MODEL = DEFAULT_MODEL;

const CODEX_CONFIG = path.join(os.homedir(), ".codex", "config.toml");
const CODEX_BACKUP = `${CODEX_CONFIG}.ai-town-bak`;
const CLAUDE_SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const CLAUDE_BACKUP = `${CLAUDE_SETTINGS}.ai-town-bak`;

function startProxy(extraEnv: Record<string, string> = {}) {
  console.log(`Starting nvidia-proxy in current terminal (model: ${extraEnv.NVIDIA_DEFAULT_MODEL || MODEL}, port: ${extraEnv.NVIDIA_PROXY_PORT || PORT})...`);
  spawnSync("bun", [PROXY_SCRIPT], {
    stdio: "inherit",
    shell: false,
    env: { ...process.env, ...extraEnv },
  });
}

function loadModels(): Array<{ alias: string; id: string; note: string }> {
  if (!fs.existsSync(MODELS_PATH)) return [];
  return JSON.parse(fs.readFileSync(MODELS_PATH, "utf8")).models || [];
}

function resolveModelArg(input: string): string {
  const match = loadModels().find((m) => m.alias === input || m.id === input);
  return match ? match.id : input;
}

async function listModelsInteractive() {
  const models = loadModels();
  if (!process.stdin.isTTY || models.length === 0) {
    console.log(`Active model: ${MODEL}\n`);
    for (const m of models) {
      const mark = m.id === MODEL ? "*" : " ";
      console.log(` ${mark} ${m.alias.padEnd(15)} ${m.id.padEnd(44)} ${m.note}`);
    }
    return;
  }

  let idx = Math.max(0, models.findIndex((m) => m.id === MODEL));
  const render = (first = false) => {
    if (!first) process.stdout.write(`\x1b[${models.length + 2}A`);
    console.log("Select NVIDIA proxy model (↑/↓ to move, Enter to save, q/Esc to cancel):");
    models.forEach((m, i) => {
      const cursor = i === idx ? ">" : " ";
      const active = m.id === MODEL ? "*" : " ";
      console.log(`\x1b[2K ${cursor} ${active} ${m.alias.padEnd(15)} ${m.id.padEnd(44)} ${m.note}`);
    });
    console.log("");
  };

  render(true);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  await new Promise<void>((resolve) => {
    const onData = (buf: Buffer) => {
      const key = buf.toString();
      if (key === "\x1b[A" || key === "k") {
        idx = (idx - 1 + models.length) % models.length;
        render();
      } else if (key === "\x1b[B" || key === "j") {
        idx = (idx + 1) % models.length;
        render();
      } else if (key === "\r" || key === "\n") {
        cleanup();
        setModel(models[idx]!.id);
        resolve();
      } else if (key === "\x03" || key === "q" || key === "\x1b") {
        cleanup();
        console.log("Cancelled.");
        resolve();
      }
    };
    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener("data", onData);
    };
    process.stdin.on("data", onData);
  });
}

function setModel(input: string) {
  const newModel = resolveModelArg(input);
  fs.mkdirSync(path.dirname(LOCAL_CFG_PATH), { recursive: true });
  const cfg = fs.existsSync(LOCAL_CFG_PATH)
    ? JSON.parse(fs.readFileSync(LOCAL_CFG_PATH, "utf8"))
    : {};
  cfg.personalization = { ...(cfg.personalization || {}), nvidiaModel: newModel };
  fs.writeFileSync(LOCAL_CFG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  console.log(`Saved user preference personalization.nvidiaModel=${newModel} in ${LOCAL_CFG_PATH}`);

  if (fs.existsSync(CODEX_CONFIG)) {
    const toml = fs.readFileSync(CODEX_CONFIG, "utf8").replace(
      /^model\s*=\s*"[^"]*"/m,
      `model = "${newModel}"`
    );
    fs.writeFileSync(CODEX_CONFIG, toml, "utf8");
    console.log(`Updated model in ${CODEX_CONFIG}`);
  }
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
  console.log(`Default model: ${MODEL} (port: ${PORT})`);
  console.log(`Codex config: ${fs.existsSync(CODEX_CONFIG) ? "present" : "missing"} (backup: ${fs.existsSync(CODEX_BACKUP) ? "yes" : "no"})`);
  console.log(`Claude settings: ${fs.existsSync(CLAUDE_SETTINGS) ? "present" : "missing"} (backup: ${fs.existsSync(CLAUDE_BACKUP) ? "yes" : "no"})`);
}

const args = process.argv.slice(2);
const cmd = args[0] || "start";
const arg1 = args[1];

if (cmd === "start") {
  const extraEnv: Record<string, string> = {};
  const modelIdx = args.indexOf("--model");
  if (modelIdx !== -1 && args[modelIdx + 1]) extraEnv.NVIDIA_DEFAULT_MODEL = resolveModelArg(args[modelIdx + 1]!);
  const portIdx = args.indexOf("--port");
  if (portIdx !== -1 && args[portIdx + 1]) extraEnv.NVIDIA_PROXY_PORT = args[portIdx + 1]!;
  startProxy(extraEnv);
} else if (cmd === "models") {
  await listModelsInteractive();
} else if (cmd === "model") {
  if (!arg1) {
    console.log(`Current model: ${MODEL}`);
  } else {
    setModel(arg1);
  }
} else if (cmd === "enable") {
  const target = arg1 || "all";
  if (target === "codex" || target === "all") enableCodex();
  if (target === "claude" || target === "all") enableClaude();
} else if (cmd === "disable") {
  const target = arg1 || "all";
  if (target === "codex" || target === "all") disableCodex();
  if (target === "claude" || target === "all") disableClaude();
} else if (cmd === "status") {
  status();
} else {
  console.log("Usage: bun run proxy [start [--model ID] [--port N]|models|model [ID|alias]|enable|disable|status] [codex|claude|all]");
}
