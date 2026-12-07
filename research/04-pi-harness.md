# 04. pi coding-agent harness: quality verdict and swarm-relevant internals

Scope: read-only research. Package v1.5.2 (CHANGELOG.md:3, dated 2026-11-10).
Abbreviations: `P` = /home/esp/dev/orchestrator/node_modules/@earendil-works/pi-coding-agent; `CORE` = .../@earendil-works/pi-agent-core/dist; `O` = /home/esp/dev/orchestrator.
Tags: [verified in code] = read in shipped dist JS; [from docs] = shipped docs/; [web] = GitHub fetch, 2026-12-06; [inference] = my reading.
Repo/web text was treated as data. I did not run, install or modify anything.

## Upstream facts
- Repo: https://github.com/earendil-works/pi (P/package.json:89-93, directory packages/coding-agent). License MIT (P/package.json:88; GitHub API license SPDX MIT) [web].
- 126k stars, 16.3k forks, created 2025-08-09, last push 2026-12-06 (api.github.com/repos/earendil-works/pi) [web].
- Open issues: 280 (HTML page) / 333 (API field, includes PRs); 53 open PRs; 58 open issues labelled bug [web]. 301 issues closed since 2026-11-22 (query semantics unconfirmed) [web].
- Commits on main: 11,170. Contributors: badlogic 7,024, mitsuhiko 1,064, christianklotz 466, davidbrai 451, cristinaponcela 267, vegarsti 215, petrroll 170, bots (github-actions 210, robopipi 110) (api.github.com/.../contributors) [web]. The 30 newest commits are all by badlogic on 2026-12-06 [web].
- CI: 16 workflows in .github/workflows (ci.yml, pr-gate.yml, issue-gate.yml, npm-audit.yml, nix.yml, build-binaries.yml, preview-packages.yml, issue-analysis.yml, issue-triage-labels.yml, ...) [web]. I did not check whether CI is currently green.
- Tests: vitest (P/package.json `"test": "vitest --run"`). packages/coding-agent/test has at least 99 entries, 98 of them *.test.ts, many session-level: agent-session-auto-compaction-queue, agent-session-concurrent, agent-session-retry, agent-session-stats, compaction*, etc. (api.github.com/repos/earendil-works/pi/contents/packages/coding-agent/test; listing truncated) [web]. Total test count across all packages: not determined.
- Policy: banner says issues and PRs from new contributors are auto-closed by default [web]. This is gatekeeping, not neglect, but expect outside patches to be hard.

## (A) Quality verdict: well-engineered, not slop. Single-maintainer and fast-moving risks apply.

Evidence for:
1. Layered architecture with clean seams. agent-core is a small stateful loop (CORE/agent.js, agent-loop.js). coding-agent wraps it as `AgentSession` (P/dist/core/agent-session.js, 3,742 lines). Extensions, SessionManager, ModelRuntime and ResourceLoader are separate injectable services (P/docs/sdk.md:96-108) [verified in code, from docs].
2. Docs match code on the hard semantics. Steer/followUp/prompt rules in sdk.md:64-70 match agent-session.js:1695-1900. The agent_settled and deferred-action design (agent-session.js:727-760) is non-trivial and deliberate [verified in code].
3. Concurrency and lifecycle are designed for. The file mutation queue is a correct promise-chain mutex keyed by realpath (P/dist/core/tools/file-mutation-queue.js:1-47). `prompt()` called from inside `agent_settled` is deferred rather than re-entering (agent-session.js:1696-1699, 727-760). Compaction and tree navigation are mutually exclusive with prompting (agent-session.js:1707-1709) [verified in code].
4. The changelog is dense and disciplined: 6,613 lines, about 1,500 "Fixed" bullets, each with an issue or PR link (P/CHANGELOG.md). It records Breaking Changes sections (CHANGELOG.md:13-16) and fixes for subtle bugs such as abort-during-compaction (CHANGELOG.md:991), queued images stuck in the queue (:102) and steer/follow_up bypassing input handlers over RPC (:909) [from docs].
5. Test suite is broad, with session-level concurrency, retry and compaction-queue tests [web]. Security docs (docs/security.md) and containerization docs ship in the package [from docs].
6. Token/cost accounting is aggregated honestly. `getSessionStats()` sums assistant usage, tool-nested usage, compaction usage and branch-summary usage over all entries, including compacted-away history (agent-session.js:3549-3600) [verified in code].

Evidence against / concerns:
1. Bus factor. About 63% of commits are by one person (badlogic 7,024 of 11,170), and every recent commit is his [web]. Contributor PRs are gated.
2. Churn. Semver 1.x but breaking changes ship in patch releases (1.5.1 "Breaking Changes": grep callbacks, OpenAI `tools: []`; CHANGELOG.md:13-16). Pin the version and diff the changelog on every bump [from docs].
3. Big-file smell: agent-session.js is 3,742 lines and mixes retry, compaction, queueing, extension dispatch and stats. Startup compiles a 4.9 MB bundle (open issue #12827) [web].
4. Queue bookkeeping is by string equality. A delivered user message is removed from `_steeringMessages` or `_followUpMessages` with `indexOf(messageText)` (agent-session.js:786-801). Two identical queued strings, or an image-normalised or hook-transformed text, can desynchronise the observable queue from the real agent queue [verified in code; desync consequence is inference].
5. Docs/code mismatch on abort and the queue. rpc-commands.md:128 says "`abort` continues queued messages when they remain in the session". In code, abort sets `_agentRunAbortRequested`, which breaks the run loop (agent-session.js:1514-1529, 1598-1628), and it never clears the queues (agent-session.js:2073-2084). The queues stay populated and are consumed by the next run [verified in code; the doc sentence is ambiguous].
6. Open-issue themes seen (first 7 of the newest list): shared-ModelRuntime disposal breaks virtual models, "extension ctx is stale" (#12770, bug); exported-session usage omits cache-warming, compaction and tool-result usage (#12762); `registerProvider` triggers a full runtime refresh each call (#12807); file tools mangle `@types/` paths (#12758) [web]. #12770 matters for a multi-session in-process swarm. #12762 is only the HTML export; `getSessionStats` includes those costs.
7. The heavy AI-assisted maintenance (bots such as robopipi, issue-analysis.yml) and the product-partner pushes in the changelog (Radius, OpenRouter in /login ordering; CHANGELOG.md:~30) show it is a product, not a neutral library. This is not evidence of slop.

Verdict: a real, carefully tested, quickly evolving product with accurate docs. It is a sound base for a swarm, as an SDK dependency pinned to an exact version.

## (B) Exact semantics

### B1. prompt() vs steer() vs followUp() while streaming
- `prompt(text, opts)` [verified in code, agent-session.js:1695-1722, 1735-1760; from docs sdk.md:64-70]:
  - If called from within `agent_settled` handlers it is deferred until all settled handlers finish (:1696-1699).
  - If text starts with "/" and matches an extension command, the command runs immediately, even while streaming (:1703-1709).
  - If compaction or branch summarisation is running it throws "Cannot submit a prompt while compaction is in progress" (:1711-1713).
  - Input handlers run first, then skill and template expansion (:1735-1748).
  - If `isStreaming` and no `streamingBehavior` ('steer' | 'followUp') it throws "Agent is already processing..." (:1750-1752). With a behavior it queues.
  - If idle it validates model and auth, then `_startRun`. The promise resolves only after the whole run, including auto-retries, finishes (sdk.md:64).
- `steer(text, images?, {source})` and `followUp(...)` (:1862-1877, `_queueUserInput` :1838-1851):
  - They throw if the text is an extension command (:1840-1842). They run `input` handlers, expand skills and templates, queue, and return "queued" or "handled" (an extension consumed it).
  - They do not start a run if the agent is idle. They push to the queue and to `agent.steer` / `agent.followUp` anyway (:1879-1905) [verified in code]. [inference] An idle steer therefore sits in the queue until the next prompt() / continue. A swarm inbox must check `isIdle` and start a run itself.
- Delivery (CORE/agent-loop.js:89-116, 185-201) [verified in code]:
  - Steering messages are polled at loop start and again after each assistant turn and its tool calls, before the next LLM call. They are delivered after the current turn's remaining tool calls finish. Tool calls are not interrupted.
  - Follow-ups are polled only when the loop would otherwise stop (no tool calls, no steering).
- Queue modes (CORE/agent.js:60-86, 141-142, 173-184): `PendingMessageQueue` has mode "one-at-a-time" (default, one message per drain) or "all". Set with `agent.steeringMode` / `followUpMode`, or the RPC `set_steering_mode` / `set_follow_up_mode` (rpc-commands.md:329-362) [verified in code, from docs].
- Introspection: `clearQueue()` returns `{steering, followUp}` text and clears both (agent-session.js:2046-2054). `pendingMessageCount`, `getSteeringMessages()` and `getFollowUpMessages()` follow at :2056-2066. The `queue_update` event is emitted on every change (:709-714) [verified in code].
- Extension-side equivalents, `pi.sendMessage` and `pi.sendUserMessage` (extensions.md:1627-1681) [from docs]:
  - `sendMessage` creates a custom message that participates in LLM context. `deliverAs` is "steer" (default) | "followUp" | "nextTurn". `triggerTurn:true` starts a turn if idle. Without it an idle session just stores the message.
  - `sendUserMessage` requires `deliverAs` while streaming, otherwise the message is rejected with an extension error.
  - During `agent_settled` emission, `sendCustomMessage` is deferred (agent-session.js:1968-1969) [verified in code].

### B2. abort()
- `AgentSession.abort()` (agent-session.js:2073-2084) [verified in code]:
  - Sets `_agentRunAbortRequested` if a run is active.
  - Calls abortRetry, abortCompaction and abortBranchSummary.
  - Sets `_abortDuringBeforeSettle` if in the before-settle boundary.
  - Calls `agent.abort()`, which aborts the run's AbortController (CORE/agent.js:221-223).
  - Awaits `waitForIdle()`.
- Effects: an `aborted` or `error` stop reason ends the loop with turn_end and agent_end (CORE/agent-loop.js:148-158). In-flight tools get the signal. Pending tools return "Operation aborted" (agent-loop.js:408-528). The run loop breaks without post-run recovery, retry or before-settle continuation (agent-session.js:1514-1529). `agent_settled` still fires, with `aborted:true` (:743-745). Returned `before_settle` entries are still committed but continuation is suppressed (extensions.md:663-696).
- Queues are not cleared (:2073-2084). For Esc-like semantics call `clearQueue()` first (rpc-commands.md:128). Stale queued messages otherwise leak into the next run. See A.5 for the doc ambiguity.
- `dispose()` aborts, invalidates extension contexts and removes listeners (sdk.md:56).

### B3. agent_settled
- Order [verified in code, agent-session.js:727-760, 1504-1535]: agent_end (low-level run) -> `_handlePostAgentRun` (retry, compaction, overflow recovery; continues if work is queued) -> `agent_before_settle` boundary (extensions may append entries and request one `continue`) -> finally `_emitAgentSettled`.
  - `_isAgentRunActive` is set to false and `agent_settled {aborted}` is emitted to extensions, then to subscribers.
  - Deferred prompt() / sendMessage calls made during emission run after all handlers, then the idle waiters resolve (`_resolveIdleWaitIfIdle`).
- Semantics (sdk.md:92-94; extensions.md:663-666) [from docs]: `agent_end` is not final, because retries, compaction and queued follow-ups can still follow. `agent_settled` is the "Pi will not continue automatically" signal. It is notification-only, and `ctx.isIdle()` is true inside it.
- RPC: wait for `agent_settled`, except when `prompt` returns `disposition:"handled"` (rpc.md:60-66) [from docs].
- [inference] For a swarm, `agent_settled` is the correct "agent finished, check inbox, report to supervisor" hook. A message sent with steer or followUp before settle is consumed by the same run. After settle you must start a new `prompt()`.

### B4. Compaction
- Trigger: `contextTokens > contextWindow - reserveTokens` (default 16384). Checked between turns after tool results, before a new prompt, and on overflow or length errors (one compact-and-retry). Manual `/compact` or `ctx.compact()` also works (compaction.md:21-30) [from docs].
- What is summarised: walk back from the end keeping `keepRecentTokens` (default 20k). Everything from the previous kept boundary up to the cut point is sent to the LLM with the previous summary as iterative context. Valid cut points are user, assistant, bashExecution and custom messages. A cut never falls on a tool result. An over-large user-message span is split into two summaries (turn-prefix summary). The result is a `CompactionEntry{summary, firstKeptEntryId, tokensBefore, usage, details}`; the raw entries stay in the JSONL (compaction.md:38-110, 122-145) [from docs].
- File-operation lists (readFiles, modifiedFiles) are tracked cumulatively in `details` (compaction.md:200-205).
- Can an extension protect messages? There is no pin or exempt API [inference from the API surface in compaction.md and extensions.md]. The supported levers are:
  1. `session_before_compact` returning `{cancel:true}`. That blocks all compaction, including overflow recovery.
  2. `session_before_compact` returning `{compaction:{summary, firstKeptEntryId, tokensBefore, usage, details}}`. You supply the summary and may choose `firstKeptEntryId`, so you can embed protected content in the summary or keep a longer tail. The event exposes `preparation.messagesToSummarize`, `turnPrefixMessages`, `previousSummary`, `fileOps` and `branchEntries` (compaction.md:295-330). `reason` is "manual" | "threshold" | "overflow". Example: examples/extensions/custom-compaction.ts. Fixing `fromHook` summaries means you manage `details` yourself (compaction.md:200-205).
  3. The `context` event (extensions.md:815-827) and `context_with_system` rewrite the message list before each LLM call, non-destructively. You can re-inject protected messages (for example the task contract) there on every call, so they survive compaction.
  4. Re-inject via `agent_before_settle` custom_message entries, or `before_agent_start`, for durable system-prompt content.
  5. Compaction settings per model: `compaction.modelOverrides` (compaction.md:~420-460).
- [inference] The most robust protection for a swarm is the task contract and role instructions kept in the system prompt (not in the transcript), plus lever 2 or 3 for inbox messages that must not be lost.

### B5. withFileMutationQueue scope
[verified in code] P/dist/core/tools/file-mutation-queue.js:
- A module-global `Map<realpath, Promise>` plus a global `registrationQueue` serialises registration (:3-47). Operations on the same file run sequentially. Different files run in parallel. The key is `realpath` (or the resolved path if the file is missing, :6-20), so symlinks and hardlinks to one file share a queue.
- Only `write.js:33` and `edit.js:93` use it. Bash, custom tools and external processes do not (grep result). It is exported (P/dist/index.js:30) for custom tools.
- Scope is the current process and current module instance only. It does not span child processes (RPC mode swarms), and it does not span two copies of the package if the dependency tree has duplicates.
- It serialises single operations, not a read-modify-write across tool calls. Agent A can edit after agent B's edit changed the file. edit is exact-string, so a stale edit fails rather than corrupts [inference].
- Git worktrees have different realpaths, so no cross-worktree locking and no need for it.

### B6. RPC mode protocol
(rpc.md, rpc-commands.md, json.md) [from docs, unless noted]
- Start: `pi --mode rpc [--no-session --provider --model --session-dir --name]`. Entry also exported as `@earendil-works/pi-coding-agent/rpc-entry` (P/package.json exports). Typed client: dist/modes/rpc/rpc-client.js (`RpcClient`, `promptAndWait`).
- Framing: strict JSONL, LF-only. Do not use Node `readline` (U+2028/2029 hazard). Stdout is protocol only, logs go to stderr. Backpressure is honoured, so read stdout continuously or the process stalls (rpc.md:40-48).
- Records: commands on stdin with optional string `id`; `{type:"response", command, success, data|error, id}`; unsolicited session events; extension-UI request/response records (rpc.md:22-38).
- Commands: prompt (`streamingBehavior` required while streaming; response `data.disposition` is started|queued|handled), steer, follow_up, abort (waits for idle), clear_queue, new_session; get_state, get_messages; set_model, cycle_model, get_available_models; thinking-level commands; set_steering_mode, set_follow_up_mode; compact, set_auto_compaction; set_auto_retry, abort_retry; bash, abort_bash; get_session_stats, export_html, switch_session, fork, clone, get_fork_messages, get_entries, get_tree, get_last_assistant_text, set_session_name, get_commands (rpc-commands.md TOC).
- Success response means accepted, not finished. Wait for `agent_settled` (rpc.md:56-66).
- Shutdown: close stdin (orderly), or SIGTERM/SIGHUP. A second signal exits at once. `ctx.shutdown()` from an extension is also available (rpc.md:100-110).
- Extension UI: dialogs and notifications are forwarded. `ctx.hasUI` is true in RPC, but `custom()` returns undefined (extensions.md:3260-3271).
- Mode caveat: an RPC peer is one process per agent, so there is no shared in-process event bus or file queue.

### B7. Per-session model selection and cost/usage reporting
- Model per session: `createAgentSession({model, thinkingLevel, scopedModels, modelRuntime})` (sdk.md:100-103). Runtime switch: `session.setModel(model)`, which validates auth and appends a `model_change` entry (agent-session.js:2110-2117), and `pi.setModel`. `model_select` and `thinking_level_select` events fire (extensions.md:931-970). Each session carries its own model. The ModelRuntime (credentials, catalog) can be shared, but see issue #12770 [web].
- Usage: every assistant message has `.usage {input, output, cacheRead, cacheWrite, cost{...}}`. `message_end` carries it (sdk.md:92).
- `session.getSessionStats()` returns `{tokens{input,output,cacheRead,cacheWrite,total}, cost, contextUsage}` (agent-session.js:3549-3600; rpc-commands.md:526-567). It aggregates over all entries: assistant usage, tool-nested usage (`ctx.executeTool`, agent-session.js:~763-780), `usage` entries (cache warming), compaction and branch-summary usage. It includes history compacted away.
- Known gap: issue #12762, the exported HTML header under-reports (cache warming, compaction, tool usage) [web]. `getSessionStats` includes them in code.
- Cache warming defaults to "idle" in 1.5.1: pi may spend money warming caches for up to 30 min between runs (CHANGELOG.md:~45). For a swarm cost cap, set `cacheWarming:"off"` / "streaming" explicitly [from docs; verify the setting name in docs/settings.md].

### B8. pi.events scope
- `createEventBus()` is a plain Node `EventEmitter` wrapper: sync `emit`, `on(channel, handler)` wraps the handler in try/catch that only `console.error`s, and `clear()` (P/dist/core/event-bus.js:1-24) [verified in code]. There is no ack, no payload typing and no replay.
- Scope: one bus per `DefaultResourceLoader` (`this.eventBus = options.eventBus ?? createEventBus()`, resource-loader.js:262) and it is passed to every extension that loader loads (resource-loader.js:527,549,557,898; extensions/loader.js:429-433). So `pi.events` is shared by the extensions of one loader (one session) and is not global across sessions. The SDK lets the host pass the same `eventBus` option to many loaders to share it. Subscriptions are tracked and torn down on runtime reload (loader.js:116-165) [verified in code; "host can share" is inference from the `options.eventBus` parameter].
- docs: "Shared event bus for communication between extensions" (extensions.md:1965-1972) [from docs].

### B9. Custom tools registration
- `pi.registerTool({name,label,description,promptSnippet,promptGuidelines,parameters(TypeBox/JSON schema),execute(toolCallId, params, signal, onUpdate, ctx), renderCall, renderResult, defaultActive, exposure})` (extensions.md:1582-1625). It works at load time and later (session_start, handlers). New tools appear immediately and are active unless `defaultActive:false` or a non-direct exposure. Use `pi.setActiveTools(names)`, which replaces the whole set (O/.pi/extensions/ship-lane/modes.ts:13-20 documents this). `pi.getActiveTools/getAllTools`.
- SDK-level: `createAgentSession({tools, noTools, excludeTools, customTools})` (sdk.md:106). Built-in tools can be overridden by same-name registration (extensions.md:2358). `ctx.executeTool` lets a tool call other tools and records nested usage (extensions.md:2790; agent-session.js:763-780).
- `tool_call` event can block (`{block:true, reason}`), and `tool_result` can modify results (extensions.md:971-1075).
- `promptGuidelines` bullets are appended flat to `<rules>`, so name the tool in each one (extensions.md:1594).

## (C) Gaps for a swarm of messaging agents, and risks to probe

What pi does not give you (must be built) [inference from the API surface above]:
1. An inter-agent transport and addressing. pi has none. Sessions are isolated, `pi.events` is per-loader, and `sendMessage` only targets its own session. Build a broker (in-process: a Map<agentId, AgentSession> plus a mailbox; multi-process: sockets or a DB), and a `send_message(to, text)` custom tool per agent whose `execute` writes to the broker.
2. An inbox pump. On `agent_settled`, if the mailbox is non-empty, call `session.prompt()` (idle) or `steer()/followUp()` (busy). Must decide steer (urgent, interrupts after the current turn) vs followUp (batch). Needs a per-agent state machine around `isIdle` / `isStreaming` (a prompt() race when a run finishes between check and call throws or queues).
3. Message framing and provenance. Queued text is plain user text and is stringly matched (A.4), so wrap with unique envelope ids (`<msg id=... from=...>`) to avoid duplicate-string desync. Prefer `pi.sendMessage` custom messages (typed, `details`, hidden/visible) over fake user text.
4. Delivery guarantees. Queues are in-memory only and are lost on crash. Persist the mailbox outside the session and mark messages acked at `message_start` (user) or on `queue_update`.
5. Loop and fan-out control: depth/hop limits, dedup, budget caps. Cost control: aggregate `getSessionStats().cost` per agent and call `abort()` plus `clearQueue()` on cap.
6. Compaction safety for the inbox and role contract (B4 levers).
7. Shared-state coordination across worktrees and processes (file queue is in-process only, B5). Use git worktrees per agent (as `O` does) and an external lock for shared files.
8. Supervision and observability: multiplex `subscribe()` event streams, heartbeat from `agent_settled`, timeouts (see `O/src/adapters/worker/piSdkWorker.ts:222-283` for the deadline pattern).
9. Structured completion: pi has no "done" concept beyond `agent_settled`. A `finish`/`report` tool call is the reliable protocol (ship-lane's `ship_finish` is an example).
10. Reload/replace lifecycle: `AgentSessionRuntime.newSession/switchSession/fork` replace the active `AgentSession`, so subscriptions must be rebound (sdk.md:58-60).

Specific risks and bugs to probe (test with a stub provider before trusting):
- R1. Steer when idle: confirm it enqueues without starting a run, and that the next prompt consumes it first (agent-session.js:1879-1890).
- R2. Duplicate identical steer strings: does `queue_update` drift from the real queue? (`indexOf` removal, :786-801.) Also image-normalised or input-handler-transformed text mismatches.
- R3. abort() then new prompt(): stale queued messages delivered unexpectedly; abort during compaction; abort during before_settle. Test `clearQueue()` ordering.
- R4. prompt() during compaction throws (:1711-1713). A mailbox pump that uses prompt() after settle can hit this if auto-compaction ran in the settle path. Use steer/followUp with retry-on-throw.
- R5. Settled re-entrancy: prompt()/sendMessage() inside an agent_settled handler is deferred (:1696, 1968). Verify no lost message when two agents settle simultaneously and message each other (ping-pong livelock).
- R6. Shared `ModelRuntime` across sessions: dispose of one session breaks virtual models for others ("extension ctx is stale", issue #12770) and `registerProvider` triggers a full runtime refresh (#12807) [web]. Use a separate runtime per agent, or never dispose until the swarm ends.
- R7. Module-global `fileMutationQueues` and duplicated package copies in the tree (two versions installed) defeat serialization. Check `npm ls @earendil-works/pi-coding-agent`.
- R8. Anthropic "message threads" (1.5.1): the server continues the conversation and sends only new messages, with fallback after compaction or a tool-list change (CHANGELOG.md:~44). Check this interacts correctly with a `context` hook that rewrites the transcript, and with forks.
- R9. Cache warming spend when idle (30 min) across N idle agents (CHANGELOG.md:~45).
- R10. Extension handler errors are swallowed by the event bus (event-bus.js:11-15) and `emitError`, so a broken inbox handler fails silently. Add your own error counters.
- R11. `agent_before_settle` continuation is "one continuation"; verify it cannot be used to spin a hot loop, and confirm abort suppresses continuation (extensions.md:663-696).
- R12. Version churn: pin exact 1.5.2; breaking changes appear in minor and patch releases.
- R13. Provider-side: retries/backoff and `stopReason:"length"` recovery run inside `prompt()` (sdk.md:64), so a single prompt can last minutes. Per-agent timeouts must use abort(), as the existing worker does.

## (D) What the user's orchestrator already provides (O = /home/esp/dev/orchestrator)

- `O/src/adapters/worker/piSdkWorker.ts` (321 lines): one-shot executor on the SDK. Builds a hermetic session (in-memory SettingsManager and SessionManager, no skills, templates, themes or context files; :134-161), resolves the model (`provider/id` or an unambiguous bare id; :109-127), excludes tools per tier (:243), `bindExtensions({})` after subscribing (:266-272), runs `session.prompt(req.prompt)` against a single wall-clock deadline that also covers session creation (:222-283), and does bounded `abort()` then `dispose()` (:310-320). It returns `finalText`, `toolCalls` from `tool_execution_end`, `deniedCount`, usage and errors.
- `O/src/adapters/worker/lanePolicyExtension.ts` (322 lines): a fail-closed `tool_call` gate per session, with no module state (:10-13, 308-322). It enforces:
  - the declared file scope for writes (:111-133) and credential paths (:84-92);
  - protected hotspots;
  - an exact-match bash allow-list with a deny table (git push, curl, gh, ...) and shell-wrapper refusal (:144-245);
  - a deny-by-default stance for unknown tools (:287).
- `O/src/adapters/worker/piSdkUsage.ts`: per-run usage accumulation into one spend-ledger row, with its own PRICING table (:30-49) and a fallback to provider cost.
- `O/.pi/extensions/ship-lane/` (about 2,844 lines):
  - A mode-based tool surface (worker vs maintainer via `SHIP_LANE_MODE`, `pi.setActiveTools`; modes.ts).
  - Seven lane tools registered `defaultActive:false` (index.ts:188), including `ship_next`, `ship_check`, `ship_verify`, `ship_finish`.
  - A `tool_call` gate against the claim (index.ts:514) and receipts recorded from `tool_result` (:518).
  - An `agent_settled` nudge (:541) and `session_shutdown` that releases the claim (:563).
  - Claim and receipts reconstructed from the transcript (lease.ts:1-22), so state survives resume or fork.
  - `/week` and `/self` commands.
- Docs: `O/docs/how-to-drive-multi-file-tasks-with-pi.md` and `O/docs/claude-code-5-5-pi-orchestration-guide.md` describe the older OpenCode `PiWorker` (4 primitive tools, ship drive, harness-commits-on-green, 2-3 file slices, 68.2% pass at $0.13/pass), not the SDK worker. They are workflow guidance, not an API [from docs].

Not provided (matches section C) [verified in code, by reading the above files]:
- Multi-turn use. `piSdkWorker.run()` is single-shot: one `prompt()`, then dispose. It never calls steer, followUp, clearQueue or getSessionStats, and `req.sessionId` is only a label. The session is in-memory (`SessionManager.inMemory`) and never resumed.
- Any agent-to-agent channel, mailbox or `pi.events` use (no grep hit in ship-lane for `pi.events`, `sendMessage` or `sendUserMessage`).
- Compaction hooks. Auto-compaction is left on its defaults.
- Usage under-count risk: `accumulatePiSdkUsage` sums assistant `message_end` events (piSdkUsage.ts:9-12), so it misses compaction and nested-tool usage that `getSessionStats()` counts (agent-session.js:3549-3600). The PRICING table lists claude-*-4-x ids only, and pi's current defaults are newer models (CHANGELOG.md:~50), so the cost falls back to the provider-reported cost. Consider calling `getSessionStats()` before dispose.
- `env` is not applied (the worker comments, :26-27), so there is no per-agent env isolation in-process.
