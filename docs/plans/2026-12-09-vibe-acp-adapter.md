# Hexagonal Worker Port & `vibe-acp` Adapter Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` (or `@executing-plans` / `@single-flow-task-execution`) to execute this plan in single-flow mode.

**Goal:** Introduce a pure hexagonal `WorkerFactory` port in `src/core/worker-port.ts` and implement a sanctioned `vibe-acp` (`Mistral Vibe` Agent Client Protocol) worker adapter alongside the existing `pi` adapter, pinned initially to `deepseek-v4-1-flash-1017` while preserving `bwrap` sandboxing, lane restrictions, RST ledger recording, and the shared `AgentPort` contract.

**Architecture:** `src/core/worker-port.ts` defines pure TypeScript `WorkerTool`, `WorkerSpec`, and `WorkerFactory` types (no `pi`, `fs`, `process`, or network imports). A shared `src/adapters/tools/` layer builds backend-neutral `WorkerTool[]` (board, mailbox, `bwrap` `bash`, lane-checked file tools, and `vendor/rst` via an `ExtensionAPI` host shim), consumed identically by `PiWorkerFactory` (`src/adapters/pi/`) and `VibeAcpWorkerFactory` (`src/adapters/vibe/`), where `VibeAcpWorkerFactory` serves those tools in-process over a loopback HTTP JSON-RPC MCP endpoint passed to `vibe-acp`'s `session/new.mcpServers` inside a hermetic `VIBE_HOME` with `MISTRAL_API_KEY` stripped.

**Tech Stack:** Node.js 24+ TypeScript (`type: "module"`), `node:test`, `node:http` (loopback MCP JSON-RPC 2.0), `node:child_process` (`vibe-acp` stdio JSON-RPC 2.0), `bwrap` (`src/adapters/sandbox/bwrap.ts`), `vendor/pi` v1.8.0, `vendor/rst`.

---

### Task 1: Define Pure Hexagonal `WorkerFactory` Port in `src/core/`

**Files:**
- Modify: `src/core/agent-port.ts`
- Create: `src/core/worker-port.ts`
- Test: `test/core/worker-port.test.ts`

**Step 1: Write the failing test**

Create `test/core/worker-port.test.ts`:
```ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CloseableAgentPort } from "../../src/core/agent-port.ts";
import { DEEPSEEK_FLASH_MODEL, estimateDeepSeekFlashUsd, type WorkerFactory } from "../../src/core/worker-port.ts";

test("worker-port: pure core module has no node/pi/adapter imports and computes DeepSeek Flash shadow cost", () => {
	const src = readFileSync("src/core/worker-port.ts", "utf8");
	assert.doesNotMatch(src, /from\s+["'](?:node:|@earendil|\.\.\/adapters)/);
	assert.equal(DEEPSEEK_FLASH_MODEL, "deepseek-v4-1-flash-1017");
	// 1M input ($0.30) + 500k output ($0.60) = $0.90
	assert.equal(estimateDeepSeekFlashUsd(1_000_000, 500_000), 0.9);
	const checkType: WorkerFactory | null = null;
	const checkClose: CloseableAgentPort | null = null;
	assert.equal(checkType, null);
	assert.equal(checkClose, null);
});
```

**Step 2: Run test to verify it fails**

Run: `node --test test/core/worker-port.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/core/worker-port.ts`.

**Step 3: Write minimal implementation**

Add `CloseableAgentPort` to `src/core/agent-port.ts`:
```ts
export interface CloseableAgentPort extends AgentPort {
	/** Flush session extensions (e.g. RST summary.json) and release resources asynchronously. */
	close(): Promise<void>;
}
```

Create `src/core/worker-port.ts`:
```ts
/**
 * Hexagonal port for constructing a sandboxed worker agent on any runtime
 * (pi SDK or Mistral Vibe ACP). Pure TypeScript: no node, pi or adapter imports.
 */
import type { CloseableAgentPort } from "./agent-port.ts";
import type { TraceSink } from "./trace.ts";

export const DEEPSEEK_FLASH_MODEL = "deepseek-v4-1-flash-1017" as const;

/** Catalog rates for mistral/deepseek-v4-1-flash-1017 ($0.30/M input, $1.20/M output). */
export function estimateDeepSeekFlashUsd(inputTokens: number, outputTokens: number): number {
	return (inputTokens * 0.3 + outputTokens * 1.2) / 1_000_000;
}

export interface WorkerTool {
	name: string;
	label?: string;
	description: string;
	parameters: Record<string, unknown>;
	execute(args: Record<string, unknown>): Promise<string> | string;
}

export interface WorkerSandbox {
	rw: string[];
	ro?: string[];
	cwd: string;
}

export interface WorkerSpec {
	name: string;
	cwd: string;
	systemPrompt: string;
	profile: "read" | "build";
	sandbox: WorkerSandbox;
	readRoots: string[];
	writeRoots: string[];
	swarmTools: WorkerTool[];
	rst?: { dir: string; toolbox?: string };
	trace: TraceSink;
	thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
}

export interface WorkerFactory {
	readonly backend: "pi" | "vibe-acp";
	readonly billing: "metered-api" | "vibe-subscription";
	create(spec: WorkerSpec): Promise<CloseableAgentPort>;
}
```

**Step 4: Run test to verify it passes**

Run: `node --test test/core/worker-port.test.ts && npm run typecheck`
Expected: PASS (`1 pass, 0 fail`).

---

### Task 2: Extract Backend-Neutral Swarm, Lane (`bwrap`), and RST `WorkerTool` Builders

**Files:**
- Create: `src/adapters/tools/worker-tools.ts`
- Modify: `src/adapters/pi/swarm-tools.ts`
- Test: `test/adapters/tools/worker-tools.test.ts`

**Step 1: Write the failing test**

Create `test/adapters/tools/worker-tools.test.ts` verifying:
1. `laneFileAndBashTools` executes `bash` inside `bwrap` (`--clearenv`, no host env leakage), blocks `write` outside `writeRoots`, blocks `.env` reads, and traces `tool` + `tool_result` + `blocked` events to `MemoryTrace`.
2. `hostRstSession` wraps `createRstTester` (`vendor/rst/index.ts`) without a `pi` session: records `rst_mode`, `bash` tool timings, `rst_finding`, `rst_end` (`sheet.md` + `closed`), and writes `summary.json` on `close()`.

**Step 2: Run test to verify it fails**

Run: `node --test test/adapters/tools/worker-tools.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/adapters/tools/worker-tools.ts`.

**Step 3: Write minimal implementation**

Create `src/adapters/tools/worker-tools.ts`:
- `workerMailTools(me, mailbox, peers): WorkerTool[]` and `workerBoardTools(me, board): WorkerTool[]` using plain JSON Schema objects (keeping `src/adapters/pi/swarm-tools.ts` as a 15-line `defineTool` adapter over them so existing imports stay intact).
- `laneFileAndBashTools(spec)`: builds `read`, `ls`, `find`, `grep`, and (when `profile === "build"`) `write`, `edit`, plus `bash` executing `sandboxCommand({ ...spec.sandbox, cwd: spec.cwd }, cmd)` via `execFile`/`spawn`, enforcing `inside(abs, roots)` and `!/^\.env/.test(basename(abs))` before execution, and writing `{ kind: "tool" }`, `{ kind: "tool_result" }`, and `{ kind: "blocked" }` to `spec.trace`.
- `hostRstSession(opts: { dir: string; toolbox?: string })`: passes a lightweight `ExtensionAPI` proxy into `createRstTester(opts)` (`vendor/rst/index.ts`) that captures the 8 `RST_TOOLS` as `WorkerTool[]`, fires `session_start` immediately, wraps a `WorkerTool[]` array so every tool call fires `tool_execution_start` / `tool_execution_end` on the RST ledger, and fires `session_shutdown` on `close()`.

**Step 4: Run test to verify it passes**

Run: `node --test test/adapters/tools/worker-tools.test.ts && npm run check`
Expected: PASS (all existing 74 tests + new tool tests green).

---

### Task 3: Build In-Process Loopback MCP Server Bridge (`src/adapters/vibe/mcp-bridge.ts`)

**Files:**
- Create: `src/adapters/vibe/mcp-bridge.ts`
- Test: `test/adapters/vibe/mcp-bridge.test.ts`

**Step 1: Write the failing test**

Create `test/adapters/vibe/mcp-bridge.test.ts` starting `startWorkerMcpBridge(tools)` on `127.0.0.1:0`, connecting `@earendil-works/pi-mcp`'s `McpClient` + `StreamableHttpTransport` to `bridge.url`, asserting `listTools()` returns the exact tool names/schemas and `callTool()` executes the `WorkerTool` in-process and returns its text output (and rejects requests without the per-session bearer token).

**Step 2: Run test to verify it fails**

Run: `node --test test/adapters/vibe/mcp-bridge.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/adapters/vibe/mcp-bridge.ts`.

**Step 3: Write minimal implementation**

Create `src/adapters/vibe/mcp-bridge.ts` (~75 lines):
- Starts `node:http` listening on `127.0.0.1:0` with a random per-worker URL path `/mcp/<nonce>` (loopback-only + unguessable capability path).
- Handles MCP JSON-RPC 2.0 `POST` requests:
  - `initialize` → `{ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "swarm-harness", version: "1.0.0" } }`
  - `notifications/initialized` → `202 Accepted`
  - `tools/list` → `{ tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters })) }`
  - `tools/call` → looks up `params.name`, awaits `tool.execute(params.arguments ?? {})`, returns `{ content: [{ type: "text", text }], isError: false }` (or `isError: true` on thrown error).
- Returns `{ url, close: () => Promise<void> }`.

**Step 4: Run test to verify it passes**

Run: `node --test test/adapters/vibe/mcp-bridge.test.ts`
Expected: PASS.

---

### Task 4: Implement `AcpClient` & `VibeAcpAgent` Passing `agentPortContract`

**Files:**
- Create: `src/adapters/vibe/acp-client.ts`
- Create: `src/adapters/vibe/vibe-agent.ts`
- Create: `test/adapters/vibe/fake-acp-server.ts`
- Test: `test/adapters/vibe/vibe-agent.contract.test.ts`

**Step 1: Write the failing contract & security tests**

Create `test/adapters/vibe/fake-acp-server.ts` (a deterministic Node stdio JSON-RPC ACP responder supporting `initialize`, `session/new`, `session/prompt` with controllable `hold` / MCP tool calls / token usage, and `session/cancel`) and `test/adapters/vibe/vibe-agent.contract.test.ts` running:
1. `agentPortContract("VibeAcpAgent (fake ACP)", ...)` from `test/core/agent-port.contract.ts` (all 4 contract invariants: idle `"ran"`, busy `"queued"` & sequential drain, `stop()` queue discard without stale leak, monotonic `usage()`).
2. Env & hermeticity test: verifies `buildVibeSpawnEnv` strips `MISTRAL_API_KEY` while preserving `DBUS_SESSION_BUS_ADDRESS` and `XDG_RUNTIME_DIR`, and `writeHermeticVibeHome` writes `config.toml` pinning `active_model = "deepseek-v4-1-flash-1017"` and `disabled_tools = [".*"]` (or built-in host tools) while refusing any `session/request_permission` for non-MCP tools.
3. End-to-end fake-ACP → real `mcp-bridge` → real `bwrap` `bash` + `rst_*` round-trip producing a closed `sheet.md` + `summary.json` that passes `rstVerifier`.

**Step 2: Run test to verify it fails**

Run: `node --test test/adapters/vibe/vibe-agent.contract.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/adapters/vibe/vibe-agent.ts`.

**Step 3: Write minimal implementation**

1. `src/adapters/vibe/acp-client.ts` (~75 lines): newline-delimited JSON-RPC 2.0 client over child `stdin`/`stdout`, handling client→agent requests (`initialize`, `session/new`, `session/prompt`, `session/cancel`), agent→client notifications (`session/update` for assistant text and token usage), and agent→client requests (`session/request_permission`: allows only tools from our `swarm-harness` MCP server, denies all native host tools).
2. `src/adapters/vibe/vibe-agent.ts` (~110 lines):
   - `VibeAcpAgent` implementing `CloseableAgentPort`:
     - Internal state: `busy: boolean`, `queue: string[]`, `cancelling: boolean`, `tokens: { input, output }`, `firstTurn = true`.
     - `wake(text)`: if `busy`, `queue.push(text); return "queued"`. Otherwise runs prompt loop (`firstTurn` prepends `systemPrompt` before `text`), looping while `queue.length > 0 && !cancelling`, then marks `busy = false`, fires `settled` listeners, and returns `"ran"`.
     - `stop()`: `const discarded = queue.splice(0); cancelling = true;` if `busy`, sends `session/cancel` and awaits active turn end; returns `{ discarded }`.
     - `usage()`: `{ inputTokens, outputTokens, costUsd: estimateDeepSeekFlashUsd(inputTokens, outputTokens) }`.
     - `close()` / `dispose()`: closes RST session, MCP bridge, and kills child process.
   - `createVibeWorkerFactory(opts?: { command?: string; args?: string[]; vibeRootDir?: string }): WorkerFactory` (`backend: "vibe-acp"`, `billing: "vibe-subscription"`).

**Step 4: Run test to verify it passes**

Run: `node --test test/adapters/vibe/vibe-agent.contract.test.ts`
Expected: PASS (all 4 `agentPortContract` tests + hermetic/env/MCP/RST integration tests pass).

---

### Task 5: Wire `PiWorkerFactory` & `--backend vibe|pi` Selector Into Swarms + Update §7a Docs

**Files:**
- Modify: `src/adapters/pi/live-agent.ts`
- Create: `src/swarms/workers.ts`
- Modify: `src/swarms/explore.ts`
- Modify: `src/swarms/build.ts`
- Modify: `docs/design.md`
- Test: `test/swarms/workers.test.ts`

**Step 1: Write the failing test**

Create `test/swarms/workers.test.ts` testing `selectWorkerFactory` (`"pi"` vs `"vibe"`, env `HARNESS_BACKEND`, CLI `--backend vibe|pi` flag stripping so positional args stay backwards-compatible, and rejecting unknown backend names).

**Step 2: Run test to verify it fails**

Run: `node --test test/swarms/workers.test.ts`
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/swarms/workers.ts`.

**Step 3: Write minimal implementation**

- Add `createPiWorkerFactory(): WorkerFactory` (`backend: "pi"`, `billing: "metered-api"`) in `src/adapters/pi/live-agent.ts` (adapting `WorkerSpec` onto existing `createLiveAgent` so zero existing `pi` behaviour changes).
- Create `src/swarms/workers.ts` (~30 lines): parses optional `--backend <pi|vibe>` (or `HARNESS_BACKEND`, defaulting to `"pi"` unless specified or `"vibe"` when `--backend vibe` is passed) and returns the selected `WorkerFactory`.
- Update `src/swarms/explore.ts` and `src/swarms/build.ts` to build `WorkerSpec` via `WorkerFactory` and record `{ backend: factory.backend, billing: factory.billing }` in `writeOutcome`.
- Update `docs/design.md` §3.0a and §7a to document `WorkerFactory`, `src/adapters/vibe/`, and the approved `2,400` formatted-line cap.

**Step 4: Run full format, typecheck, Layer A suite, and line-cap check**

Run: `npm run format && npm run typecheck && npm run check && wc -l $(find src -name '*.ts') | tail -n 1`
Expected: PASS (all ~84 Layer A + contract tests pass; `src/` formatted lines `<= 2,400`).

---

### Task 6: Optional Live `vibe-acp` Smoke Check (Only When `vibe-acp` Binary Is Installed)

**Files:**
- None committed (writes trace under gitignored `runs/`)

**Step 1: Check if `vibe-acp` is installed and authenticated**

Run: `which vibe-acp && vibe-acp --version`
- If absent: report clearly how to install (`uv tool install mistral-vibe`) and sign in once (`vibe` → browser login) so OS keyring OAuth is populated.
- If present: run a 1-charter, `$0.05` shadow-cap, 3-minute smoke run via `node src/swarms/explore.ts --backend vibe <1-charter.json> 0.05 3` and verify `trace.jsonl` + `outcome.json` (`backend: "vibe-acp"`, `billing: "vibe-subscription"`, `bwrap` tool execution confirmed).
