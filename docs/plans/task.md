| Task | Title | Status | Commit | Verification |
|---|---|---|---|---|
| 1 | Pure hexagonal `WorkerFactory` port in `src/core/` | done | 67db41f | `test/core/worker-port.test.ts` 1/1; typecheck clean |
| 2 | Backend-neutral lane (`bwrap`), trace and hosted-RST `WorkerTool`s; `live-agent.ts` shares the lane check | done | 5f84aea | `test/adapters/tools/worker-tools.test.ts` 5/5 |
| 3 | Loopback MCP bridge (Streamable HTTP, bearer token, live tool list) | done | 2a89185 | `test/adapters/vibe/mcp-bridge.test.ts` 2/2 against pi's `McpClient` |
| 4 | `AcpClient` + `VibeAcpAgent` passing `agentPortContract` | done | 27d9629 | `test/adapters/vibe/vibe-agent.contract.test.ts` 8/8 (4 contract + env, home, permission refusal, e2e fake ACP → MCP → bwrap + rst) |
| 5 | `piWorkerFactory`, `--backend pi\|vibe` in explore/build, design §3.0a/§7a, backlog H7 | done | a03d0d3 | `npm run check` 95/95, typecheck clean |
| 6 | Live `vibe-acp` smoke check | done, with one defect (budget) | f07cbcd (config fix found by the run's handshake) | `runs/2026-12-09T09-46-10-explore`: 65 harness tool calls via `mcp_swarm.*` (bash in bwrap, 1 out-of-lane write blocked); one hallucinated native `bash` denied by vibe (`tool_denied`, enabled_tools allowlist); rst sheet closed + summary.json; outcome `vibe-acp`/`vibe-subscription`. **Defect:** ended on budget at $0.394 shadow vs $0.05 cap: one ACP turn ran ~65 tool calls and usage only updates at turn end, so the cap cannot bind mid-turn. Fix candidate: count `usage_update` notifications as they arrive. |

Deviations from the plan:
- Swarm tools stay pi `ToolDefinition`s and are wrapped (`asWorkerTools`) rather than rewritten, to save lines.
- `writeVibeHome` uses `enabled_tools = ["*swarm*"]` (allowlist), and every `session/request_permission` is refused; the plan allowed harness MCP tools through permission, which would mean trusting a model-controlled tool title.
- vibe-acp's env is an allowlist (PATH, HOME, USER, LANG, D-Bus, XDG_RUNTIME_DIR, VIBE_HOME), not the host env minus `MISTRAL_API_KEY`.
- The system prompt goes in `VIBE_HOME/prompts/harness.md` (`system_prompt_id`): `session/new` has no system-prompt field.
- The e2e test checks `closed` + `summary.json` like `rst-extension.test.ts`, not `rstVerifier` (that replays commands in a TTech worktree).
- `src/` is 2,702 formatted lines vs the approved 2,400; the user accepted 2,702 as the new cap on 2026-12-09 (design §7a).
