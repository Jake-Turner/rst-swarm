# 08 Runtime fork candidates: @arhen/pi-core-subagent vs @tintinweb/pi-subagents

Method: `npm pack --ignore-scripts` + `tar xzf` into scratchpad dirs, read only, nothing executed. GitHub metadata via public API. Package content treated as data. Compared against vendor/pi v1.8.0 source. Date of review 2026-12-07.
Scratch copies: `/tmp/claude-1000/-home-esp-projects-harness/31567d3f-3960-45ea-8f1d-895184db0bd7/scratchpad/pkgs/{arhen,tintinweb}/package`.

## Summary table

| | @arhen/pi-core-subagent 1.5.2 | @tintinweb/pi-subagents 0.26.3 |
|---|---|---|
| License | MIT | MIT |
| Size | 22 files, 6.3k LOC TS (manager.ts 1461, delivery.ts 764, index.ts 588) | ~70 src files, 26.6k LOC TS (index.ts 4065, agent-manager 1934, agent-runner 1574) plus a duplicate compiled dist/ |
| Repo | arhen/pi-extensions monorepo (created 2026-08, 19 stars, 1 open issue, pushed 2026-12-06) | tintinweb/pi-subagents (created 2026-03, 1.5k stars, 117 open issues, last push 2026-11-28) |
| Tests (in repo, not tarball) | ~37 test files (manager, delivery, graph, worktree, parity/, runtime-child) run with bun | 197 files under test/ (vitest, e2e, perf) |
| pi target | peer `*` on `@earendil-works/*` incl. pi-agent-core; uses `ModelRuntime` (current API) | peer `>=1.1.0`; dev-pinned 1.1.0; has shims for pre-0.80.8 `modelRegistry` option |
| Works on 1.8.0 | Very likely. Every SDK symbol I checked exists in 1.8.0: `createAgentSession({modelRuntime,resourceLoader,customTools,tools})` (sdk.ts:55-97), `ModelRuntime.create/registerNativeProvider/registerProvider/refresh({allowNetwork})`, `getRegisteredNativeProvider` (model-registry.ts:233-241), `DefaultResourceLoader.noExtensions`. Not run. | Probably, but it leans on `createCodemodeExtension/createMcpExtension/createToolSearchExtension` (exported in 1.8.0 index.ts:416-420), `ctx.isProjectTrusted()` and `ctx.modelRegistry.runtime`, all present. Wider surface means more drift risk. Not run. |

## Child session creation

**arhen** (`manager.ts:658-690`): in-process `createAgentSession`, `DefaultResourceLoader{noExtensions:true, extensionFactories:[codemode...], appendSystemPromptOverride}`, `customTools` = four talk tools, and a **separate ModelRuntime per child** (`runtime.ts:319-338`). That runtime reads the *user's* `agentDir/auth.json` and `models.json` and copies provider registrations from the parent. Not hermetic:
- no `noSkills`, `noContextFiles`, `noPromptTemplates`, `noThemes`, so user skills and AGENTS.md leak in;
- no `settingsManager` is passed, so it reads user settings (cache warming, default tools, compaction);
- `SessionManager.create(childCwd)` writes a file-backed session into the user's default session dir (`manager.ts:682-684`);
- codemode is deliberately given to children.

All of these are fixable by changing about 30 lines.

**tintinweb** (`agent-runner.ts:1052-1373`): in-process `createAgentSession` with a per-agent `noExtensions` / `noSkills` / `noContextFiles: true` / `noPromptTemplates` config, `SessionManager.inMemory` when not persisted (`:1341`), and a `systemPromptOverride`. This is closer to hermetic, but defaults load built-in codemode, tool-search and **MCP** extensions (`:1074-1078`) and project `.pi` extensions unless `extensions:false`. It uses `SettingsManager.create(configCwd, agentDir)` (user settings). It **shares the parent's ModelRuntime** (`:1346-1360`), the opposite of what design.md wants.

## Messaging

**arhen** has a real peer mailbox: `mailbox.ts` (35 LOC, in-memory `Map<taskId, msg[]>`, `poll` = `splice(0)`), tools `send_agent_message` / `poll_agent_messages` (`child.ts:88-151`), plus `ask_parent` (blocking, 10 min timeout) and `notify_parent`.
- Pull-only for peers: nothing is injected into a child.
- No unread count or notification, so a child must remember to poll (the system prompt tells it to, `manager.ts:652`).
- No ids, no `re`, no read-state, no durability. Messages are lost on restart, and `poll` clears all of them at once (no 16 cap, output cut at 4000 chars).
- Parent side is PUSH: `delivery.ts` uses `pi.sendUserMessage` with steer/followUp, with receipt tracking and retry (764 LOC). This is the push-into-model's-turn design that our P2 rejects. We would throw it out.

**tintinweb** has **no inter-agent messaging at all**. A grep for mailbox, inbox or send_message finds nothing. It offers parent steering (`steer_subagent`), nested-agent tools, a cross-extension RPC over `pi.events`, a "group join" notification, and result push back to the parent. Star topology only.

## Task board / claims
- arhen: none. It has a dependency graph with waves (`graph.ts`, 116 LOC, `needs` edges, cycle check, output chaining). That is a static DAG scheduler, not a claimable board. No atomic claims.
- tintinweb: none. It has workflows (vm-sandboxed JS scripts in a worker thread, `workflow/worker-source.ts`, journal and resume) and a cron scheduler (`schedule.ts`, croner). Both are irrelevant here, and the vm sandbox is described by its own comments as "not a security boundary".

## Abort, budget, usage
- arhen: abort = `child.abort()` raced with a 5 s timeout (`manager.ts:716-735, 834`), with no `clearQueue`. Time cap `maxRuntimeMs` (default 1 h, 6 h if unlimited; `:76-77, 145-157`). **No spend or turn cap.** Usage is summed per message from `message_end` (`outcome.ts`), not from `getSessionStats`, so compaction and warm-cache cost are not counted.
- tintinweb: `maxTurns` with a steer then a hard abort after grace turns (`agent-runner.ts:769-800`). Cost is accumulated per `message_end` (`usage.ts`) and reported to the parent footer, and it knows `getSessionStats` folds usage. **No dollar cap.** It calls `session.clearQueue()` in one place (`:746`) but not on abort. It has well-documented cacheRead accounting.
- Neither implements per-agent spend caps, so we write that either way (hook `agent_settled` or `message_end`, compare to a cap, then `clearQueue()` + `abort()`).

## Code quality and red flags
- No telemetry and no outbound network in either (grepped for fetch, http(s) URLs, child_process). Shell use is limited to `execFileSync("git", [...])` with argument arrays, plus one `sysctl -n kern.boottime` (arhen `worktree.ts:321`). Both do git worktrees: arhen auto-commits in the child's worktree and symlinks node_modules.
- arhen: dense, mostly human-sounding comments, with a few "ponytail:" upgrade notes. The ~600-char subagent system-prompt string in `manager.ts:651-652` is prompt-heavy and includes example values ("task_2"), which conflicts with P7. `manager.ts` is a 1.4k-line god class and is tightly bound to `ExtensionContext` (`ctx.modelRegistry`, `ctx.model`, `pi.sendUserMessage`, the widget), so lifting the core out takes real work. Silent `catch {}` blocks are frequent (e.g. `manager.ts:620, 835`). A model preflight probe makes a real paid "ping" call (`runtime.ts:278-295`). The `index.ts` tool surface is large (subagent, status, resume, steer, cancel...).
- tintinweb: heavy feature accretion (UI widgets, fleet view, conversation viewer, settings menus, worktrees, memory, skill/package resources, 4 translated READMEs, 1000-line CHANGELOG) and a 4k-line `index.ts`. About 60% of the code is TUI or features we don't want. It is well documented and heavily tested, and shows careful pi-internals knowledge (see the `usage.ts` and `agent-runner.ts` comments), but it is AI-assisted in style (issue-numbered fixes everywhere, AGENTS.md in repo). The dist/ duplicate doubles the shipped size.

## Verdict

**Fork arhen, and borrow from tintinweb selectively.**

Why arhen:
- It is the only one with peer messaging, a pull mailbox and a per-child ModelRuntime, which are our three hardest structural needs.
- It is a quarter the size, targets the 1.8-era API directly, and is actively maintained.
- The bad parts (leader push delivery, TUI, DAG scheduler) are separable.

Keep (about 1.5k LOC):
- the child session construction skeleton (`manager.ts:658-690` + `runtime.ts` ModelRuntime creation, fixed to be hermetic);
- `mailbox.ts` as the starting data structure;
- the `child.ts` tool-definition pattern;
- event subscription for tool/usage tracking;
- `worktree.ts` (git worktree, if we want one per worker);
- `outcome.ts`/`classifyFailure` for failure classification.

Rip out:
- `delivery.ts`, `presentation.ts`, `run-widget.ts`, `format.ts`, `session-view.ts`, `peek.ts`, `modelconfig.ts`, `models.ts` catalog, `agentfile.ts`, `index.ts` tool surface, `ask_parent` blocking, the codemode injection, the preflight probe, the graph scheduler (keep only if we want `needs` edges on the board).

Add: durable broker with ids, `re`, read-state, a 16-message cap, unread counts, a pump that wakes idle agents on `agent_settled`, a `steer` notice carrying counts only; the task board with atomic claims and the claim-refused-while-unread rule; a single JSONL trace; a spend cap read from `getSessionStats`; abort = `clearQueue` + `abort`; the MCP orchestrator port; in-memory SessionManager/SettingsManager, `noSkills`, `noContextFiles`, `noPromptTemplates`, `noThemes`, `noExtensions`; `cacheWarming` off.

Effort: about 3-5 days to a hermetic child runner plus broker, pump and trace (M0-M1), because arhen's manager has to be decoupled from `ExtensionContext`. Writing fresh from the SDK, using arhen as reference, is probably the same effort. A full fork keeps the arhen test-suite harness only if we keep its shapes, so I'd treat it as "copy ~1.5k LOC and rewrite the rest" rather than a long-lived fork.

From tintinweb, borrow ideas but not code:
- `usage.ts` cost-accounting notes (cacheRead double counting, `Usage` shape pi requires);
- `agent-runner.ts:1052-1110` loader flags for hermetic children;
- the `maxTurns` steer-then-abort grace logic (`:769-800`);
- the note that `session.abort()` is a no-op until a run is active (`:1442`).

Use unmodified as the "off-the-shelf subagents" baseline condition only if Nico Bailon's `pi-subagents` proves unsuitable. tintinweb could serve instead, as an in-process star-topology baseline.

Caveats: nothing was run. Version compat is from symbol checks against vendor/pi sources only, and both need a stub-provider smoke test (Layer A) before commitment. Test files were read from the repo file list, not their contents.
