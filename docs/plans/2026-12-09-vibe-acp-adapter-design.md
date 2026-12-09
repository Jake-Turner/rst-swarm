# Design: Hexagonal `WorkerFactory` Port & `vibe-acp` Adapter (`deepseek-v4-1-flash-1017`)

Date: 2026-12-09 · Status: Approved by user · Refs: `docs/design.md` (§3.0a, §7a, P1–P8), `src/core/agent-port.ts`, `test/core/agent-port.contract.ts`

## 1. Context & Goal

Mistral splits subscription plans into two separate monthly quotas (`docs.mistral.ai/admin/billing-usage/`):
- **API Allowance (~€25/mo + optional PAYG):** Used by direct `MISTRAL_API_KEY` SDK callers (`vendor/pi`).
- **Vibe & Studio Allowance (~€250/mo value):** Used by Mistral's first-party **Mistral Vibe** tools (`vibe` CLI and its official headless Agent Client Protocol server, `vibe-acp`), authenticated via OS keyring OAuth (`ai.mistral.vibe`).

Because `swarm-harness` is hexagonal around `AgentPort` (`src/core/agent-port.ts`), we can support `vibe-acp` as a sanctioned second worker adapter without touching the core swarm loop (`Board`, `Mailbox`, `runSwarm`, `TraceSink`), while keeping all worker shell execution inside `bwrap --unshare-net --clearenv` and initially targeting **`deepseek-v4-1-flash-1017`** only.

Per user approval (2026-12-09), both `pi` and `vibe-acp` remain selectable (`--backend vibe|pi` / `HARNESS_BACKEND=vibe|pi`), and `docs/design.md` §7a's formatted `src/` line cap increases by `+250` lines (`2,150` → `2,400`) specifically to accommodate the new hexagonal worker port and `src/adapters/vibe/` adapter.

## 2. Hexagonal Boundary (`src/core/worker-port.ts`)

`src/core/` stays pure TypeScript (no `pi`, `fs`, `process`, or network imports):
- `AgentPort` (`src/core/agent-port.ts`) is unchanged (`isBusy`, `wake`, `stop`, `onSettled`, `usage`, `dispose`), plus an optional `close?: () => Promise<void>` (or `CloseableAgentPort` extending `AgentPort`) so callers awaiting clean shutdown (`summary.json` flush + subprocess teardown) do not reach past the port into concrete `PiAgent` / `VibeAcpAgent` classes.
- `src/core/worker-port.ts` defines backend-neutral worker specifications:
  - `WorkerTool`: `{ name: string; label?: string; description: string; parameters: Record<string, unknown>; execute: (args: Record<string, unknown>, signal?: AbortSignal) => Promise<string> | string }`
  - `WorkerSandboxSpec`: `{ ro?: string[]; rw: string[]; cwd: string }`
  - `WorkerSpec`: `{ name: string; cwd: string; systemPrompt: string; profile: "read" | "build"; sandbox: WorkerSandboxSpec; readRoots: string[]; writeRoots: string[]; tools: WorkerTool[]; rst?: { dir: string; toolbox?: string } }`
  - `WorkerFactory`: `{ readonly backend: "pi" | "vibe-acp"; readonly billing: "metered-api" | "vibe-subscription"; create(spec: WorkerSpec): Promise<CloseableAgentPort> }`

## 3. Architecture & Data Flow

```
src/core/ (pure TS)
  ├── agent-port.ts       AgentPort / CloseableAgentPort
  ├── worker-port.ts      WorkerTool, WorkerSpec, WorkerFactory
  └── board / mailbox / swarm / trace / metrics

src/adapters/
  ├── tools/              Backend-neutral WorkerTool builders:
  │     ├── swarm-tools.ts    board, claim, report, message, read_messages
  │     ├── lane-tools.ts     bwrap bash + readRoots/writeRoots file tools (read/write/edit/grep/find/ls)
  │     └── rst-tools.ts      standalone RstSession over vendor/rst Ledger + tester-tools
  ├── pi/                 PiWorkerFactory (wraps WorkerSpec -> hermetic pi AgentSession -> PiAgent)
  └── vibe/               VibeAcpWorkerFactory:
        ├── acp-client.ts     JSON-RPC 2.0 stdio framing (initialize, session/new, session/prompt, session/cancel)
        ├── mcp-bridge.ts     In-process local MCP server exposing WorkerSpec's exact WorkerTool[] to vibe-acp
        └── vibe-agent.ts     VibeAcpAgent implementing CloseableAgentPort + FIFO queue + R3 stop() semantics
```

### 3.1 `VibeAcpAgent` Lifecycle & Contract Compliance
`VibeAcpAgent` passes `test/core/agent-port.contract.ts`:
- **Startup:** Writes hermetic `VIBE_HOME/config.toml` under `runs/<run>/vibe/<worker>/` pinning `deepseek-v4-1-flash-1017` and disabling Vibe's unsandboxed built-in host tools (`disabled_tools`), starts the in-process local MCP bridge for this worker's `WorkerTool[]`, spawns `vibe-acp` with `MISTRAL_API_KEY` deleted from `env` (preserving D-Bus/keyring env vars so OS keyring OAuth is used), and runs `initialize` → `session/new({ cwd, mcpServers })`.
- **`wake(text)`:**
  - When idle: marks busy, sends `session/prompt` (injecting `systemPrompt` on the first turn if `vibe-acp` `session/new` has no system-prompt field, or via `VIBE_HOME` system prompt config), drains any queued follow-ups sequentially on turn end, marks idle, emits `onSettled({ aborted })`, and returns `"ran"`.
  - When busy: pushes `text` onto an internal FIFO queue and resolves `"queued"` immediately (avoiding `vibe-acp`'s overlapping-turn `RuntimeError`).
- **`stop()`:** Synchronous clear of the internal FIFO queue (capturing `discarded`), sends `session/cancel` to `vibe-acp`, awaits active turn settlement, and returns `{ discarded }`. Nothing cleared can leak into a later `wake()`.
- **`close()` / `dispose()`:** Flushes `RstSession` (`end` event + `summary.json`), closes the local MCP endpoint, and terminates the `vibe-acp` subprocess cleanly.

### 3.2 Security & Hermeticity Invariants
1. **No host shell escape:** Vibe's built-in Python `bash` / `write_file` tools are disabled via `VIBE_HOME/config.toml` (`disabled_tools`) and refused if `session/request_permission` is ever emitted for an unknown non-MCP tool. The model's only shell/file tools are the harness's MCP tools, which execute inside `bwrap --unshare-net --clearenv` and enforce `readRoots` / `writeRoots` + `.env*` denial identically to `pi`.
2. **No credential touch or metered-key leak:** The harness never reads `~/.pi/agent/auth.json`, `~/.vibe`, or OS keyring secrets. Stripping `MISTRAL_API_KEY` from the `vibe-acp` child environment prevents `vibe-acp` from silently overriding the OS keyring Vibe subscription with a metered Console API key.
3. **Single trace (`P5`):** Every MCP tool call and `tool_result`, assistant `say` update from `session/update`, and `model_error` writes to the same `TraceSink` schema as `live-agent.ts`.

### 3.3 Cost Accounting (`P6`)
- `VibeAcpAgent.usage()` tracks cumulative `inputTokens` and `outputTokens` reported by `vibe-acp` (falling back to character/4 token estimation only if an ACP event omits token counts, flagged in trace) and computes shadow list-price `costUsd` at `deepseek-v4-1-flash-1017` catalog rates (`$0.30 / 1M` input, `$1.20 / 1M` output) so `runSwarm`'s `budgetUsd` guard still bounds runaway sessions.
- `outcome.json` records `{ backend: factory.backend, billing: factory.billing }` so subscription runs are never confused with metered API spend in comparison reports.

## 4. Verification Plan

1. **Layer A (offline, zero spend):**
   - `test/adapters/vibe/vibe-agent.contract.test.ts`: Spawns a deterministic Node `fake-acp-server.ts` over `stdio` and runs the shared `agentPortContract` suite (idle wake, busy queue drain, `stop()` queue discard without stale leak, monotonic `usage()`).
   - `test/adapters/vibe/vibe-tools.test.ts`: Verifies over the fake ACP + real MCP bridge that (a) `MISTRAL_API_KEY` is stripped from child env while `VIBE_HOME` config pins `deepseek-v4-1-flash-1017` and disables built-in tools, (b) `bash` runs inside `bwrap` (`--clearenv`, no network), (c) out-of-lane writes and `.env` reads are blocked and traced, and (d) `rst_*` + `bash` calls produce `ledger.jsonl`, `sheet.md`, `closed`, and `summary.json` verifiable by `rstVerifier`.
2. **Existing suite regression:** `npm run typecheck` and `npm run check` pass 100% with `src/` formatted line count `<= 2,400`.
3. **Optional live smoke (only when `vibe-acp` is installed and authenticated):** One single-turn `$0.02`-equivalent smoke check confirming `vibe-acp` connects to the local MCP bridge and executes one sandboxed read/bash call on `deepseek-v4-1-flash-1017`.
