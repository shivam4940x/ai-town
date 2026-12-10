# NVIDIA NIM Local Proxy (`scripts/nvidia-proxy.ts`)

Routes multiple AI coding harnesses through one local gateway (`http://127.0.0.1:4000/v1`) backed by your NVIDIA NIM API key.

## Quick Start (1-Command Setup & Reset)

1. Put `NVIDIA_API_KEY=nvapi-...` in `<AI_TOWN_ROOT>/.env` (git-ignored).
2. Start the proxy in a separate Herdr panel:
   ```bash
   bun scripts/nvidia-proxy-ctl.ts start
   ```
3. Enable proxy for Codex & Claude Code (automatically backs up your existing configs):
   ```bash
   bun scripts/nvidia-proxy-ctl.ts enable all      # or: codex | claude
   ```
4. **Reset back to your old subscription / provider anytime:**
   ```bash
   bun scripts/nvidia-proxy-ctl.ts disable all     # restores your .ai-town-bak backup
   ```
5. Check status:
   ```bash
   bun scripts/nvidia-proxy-ctl.ts status
   ```

## 1. Town Setup (Inside `<AI_TOWN_ROOT>`)

1. Add your key to `<AI_TOWN_ROOT>/.env` (git-ignored):
   ```dotenv
   NVIDIA_API_KEY=nvapi-...
   ```
   *(Fallback: `~/.config/nvidia/agent.env` or `NVIDIA_API_KEY` env var.)*

2. Start the proxy:
   ```bash
   bun scripts/nvidia-proxy.ts
   ```
   Optional env overrides:
   - `NVIDIA_PROXY_PORT` (default `4000`)
   - `NVIDIA_DEFAULT_MODEL` (default `nvidia/nemotron-3.5-super-vl-120b-a12b`)

## 2. Harness Setup (Outside Town — User Home Configs)

### Codex (`~/.codex/config.toml`)
```toml
model = "nvidia/nemotron-3.5-super-vl-120b-a12b"
model_provider = "nvidia"

[model_providers.nvidia]
name = "NVIDIA via gateway"
base_url = "http://127.0.0.1:4000/v1"
wire_api = "responses"
requires_openai_auth = false
```
*(Uses `requires_openai_auth = false` so detached Windows Codex tasks do not fail on missing `env_key`.)*

### Claude Code (`~/.claude/settings.json`)
Set `ANTHROPIC_BASE_URL` inside `env` (note: `~/.claude/settings.json` overrides shell env vars):
```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:4000",
    "ANTHROPIC_AUTH_TOKEN": "local-gateway-key"
  }
}
```
*(Do not set both `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_API_KEY`.)*

### OpenAI-Compatible Harnesses (`opencode`, `kilo`, `cline`, `codewhale`, `pi`)
Point any OpenAI-compatible provider `base_url` to:
```text
http://127.0.0.1:4000/v1
```
Endpoints exposed:
- `POST /v1/responses` (Codex Responses API + SSE)
- `POST /v1/messages` (Claude Code Anthropic Messages API + SSE)
- `POST /v1/chat/completions` & `GET /v1/models` (OpenAI-compatible passthrough)
