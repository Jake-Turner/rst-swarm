# Swarm harness on pi: design (draft 1)

Status: draft for review · 2026-12-06 · Evidence: `research/01`–`05` (cited as [01]…[05])

## 1. What we are building and why

A harness that runs a small team of LLM agents on the pi SDK: one **orchestrator** on an expensive model and two to four **workers** on DeepSeek V4.1 Flash. The agents coordinate through a mailbox and a shared task board. The harness is also built to be **tested**, using Rapid Software Testing (RST) session charters.

The question the spike has to answer: **does a prompted swarm beat cheaper, simpler alternatives on the same budget?** Nothing in the literature shows it does for prompted API models. s3's gains come from RL training of tiny models on toy tasks [01]. The best evidence on topology favours a central coordinator: errors grew 4.4× with one and 17.2× with independent agents [05 §1.2 #9, snippet-level]. Messaging can also hurt: one protocol lowered accuracy on a tool task from 0.889 to 0.653 [05 #14]. So every run has to be comparable against baselines, and messaging must be switchable.

Out of scope for the spike: training, more than 4 workers, multi-process or multi-machine runs, and integration with orchestrator's ship queue. That last one is a later engine adapter.

## 2. Principles (each traced to evidence)

| # | Principle | Why |
|---|---|---|
| P1 | **The harness enforces coordination rules; prompts only explain them.** | "Anything controlled by a prompt is not controlled at all, only sort of molded" (Bach) [03 §2.10]. s3 agents claimed before reading, so 40% of their first claims were duplicates [01]. |
| P2 | **Pull, not push.** Agents receive unread *counts*. Contents arrive only when they call `read_messages`. | The s3 protocol [01]. A push inbox re-proposed rejected options 97% of the time [05 #13]. |
| P3 | **A claim of done or exhausted is a hypothesis until checked.** | False "exhausted" reports cut s3 success from 89% to 61% [01]. Reasoning-action mismatch is 13.2% of MAST traces. Adding verification gave the biggest fix, +15.6% [05]. RST: "did it do what it said?" [03]. |
| P4 | **The orchestrator owns termination and holds the open-task list.** | Unaware-of-termination failures (12.4%) and premature termination (6.2%). Making termination owned by one role gave +9.4% [05]. |
| P5 | **Every event goes in one append-only trace.** It covers who sent what to whom, about which task, and what tools ran. | Attribution gap (F22) and collusion visibility (F17) [05]. It is also the oracle source for charters. |
| P6 | **Cost is a first-class output.** Count everything pi counts, and cap it. | `getSessionStats` includes compaction and cache-warming cost. Message-only sums under-count [04 B7]. Idle cache warming costs money [04 R9]. |
| P7 | **No example values in prompts.** | The "forty-two" effect: the prompt's example number made up 25% of misstated numbers in s3 [01]. |
| P8 | **Humans own conclusions.** The swarm gathers evidence and a person judges. | "Bots are not capable of accepting responsibility" (Bach). "If you cannot test it, you must disclaim it" (Bolton) [03 §3]. |

## 2a. Prior art and what we reuse [07]

No existing pi package combines the four things this design needs:
- pull-only messaging with unread-count notices (every messenger found pushes into the model's turn);
- reports checked against evidence before a task can close;
- one trace holding messages, claims, reports and cost;
- an expensive orchestrator and cheap workers sharing a board, with per-worker spend caps.

So we build the coordination layer, and reuse the rest:

| Package | Use |
|---|---|
| `@arhen/pi-core-subagent` (MIT; in-process children, a ModelRuntime per child, a peer mailbox) [08] | **Runtime reference: copy and rewrite, not a long-lived fork.** Keep the child-session creation and the mailbox shape, about 1.5k of 6.3k LOC. Make children hermetic: their own auth, an in-memory `settingsManager`, `noSkills`, `noContextFiles`, an explicit `sessionDir`. Drop the parent push path (`delivery.ts`, which conflicts with P2), the paid ping preflight, and the 1.4k-line `manager.ts`. Add ids, unread counts, durability, the board, spend caps, `clearQueue`+`abort`, and usage from `getSessionStats`. |
| `@goodman-b/pi-swarm` (append-only JSONL board under flock, claim locks, torn-tail repair, 22-check suite) | Mine the board's storage and locking design, and its independent re-deriving review. |
| `@tmustier/pi-agent-teams` (atomic per-task claim lock, read-once inbox) | Mine the claim and inbox locking. |
| `@guygrigsby/pi-subagent-routing` (cheap/mid/frontier ladder; the reviewer grades the diff, not the self-report) | Mine the routing and review *policy*, but enforce it in the harness rather than by prompt. |
| `pi-subagents` (Nico Bailon; dominant package, 164k downloads a week; budgets, worktrees, acceptance ledger) | **Use as an experiment baseline condition** ("off-the-shelf subagents"), not as the substrate. It is large and changes fast (165 versions in 10 months), runs workers as separate processes, and supports a star topology only. |
| `@rochecompaan/pi-context-paging` | Candidate for worker context hygiene (a rolling window instead of summaries). Test it as a variable, not a default. |

`@tintinweb/pi-subagents` was read [08] and rejected as a base: about 26.6k LOC, mostly TUI; no peer messaging or board; shares the parent's ModelRuntime. We borrow its ideas only: cost accounting in `usage.ts`, the hermetic loader flags, and maxTurns steer-then-abort. It also confirms that `session.abort()` does nothing until a run is active.

## 3. Architecture

Single Node process, TypeScript, built against **the latest pi from source** (`vendor/pi`), pinned to tag **v1.8.0** (2026-12-03; HEAD bac24f05 has no unreleased changes) [06]. Consume the built `dist/` of the workspace packages, because the source uses `.ts` import extensions. Pi ships breaking changes in patch releases [04 A], so every bump is deliberate. The pi semantics cited from [04] were read in 1.5.2; [06] re-checks them against current source. Before building, prefer an existing extension over new code where one fits [07]. The harness uses the SDK, not RPC: one process gives one trace and in-process tool calls, and still allows a separate runtime per agent.

```
            ┌─────────────── Harness process ───────────────┐
            │                                               │
  run.json ─► Runner ──► Broker ◄──── tools ──── Orchestrator port ◄── files ── Claude (outside)
            │   │         │  ▲                     Agent: worker-1..N (pi AgentSession, DeepSeek Flash)
            │   │         │  └─ Pump (wakes idle agents on unread mail)
            │   │         ├─ TaskBoard (claims, reports, verification state)
            │   │         └─ Trace (append-only JSONL: messages, tool calls, usage, state changes)
            │   └── Budget/Deadline guard (per agent + total; abort = clearQueue + abort)
            └───────────────────────────────────────────────┘
                     workers' file tools are confined to one git worktree each
```

### 3.0a Hexagonal layout (from the spike onward)
The core holds the broker, pump, board, budget, trace and run loop. It imports no pi or filesystem code. It talks to the outside only through ports in `src/core/`. Adapters live in `src/adapters/<tech>/`.

| Port | Adapters |
|---|---|
| `AgentPort`: `wake`, `stop`, `onSettled`, `isBusy`, `usage` (built at M0) | `adapters/pi`, `PiAgent` over a hermetic AgentSession; test `FakeAgent` |
| `WorkerFactory` (`core/worker-port.ts`): `WorkerSpec` (lane, sandbox, prompt, JSON-Schema `WorkerTool`s, optional RST dir) → `CloseableAgentPort`; records `backend` and `billing` in `outcome.json` | `adapters/pi` `piWorkerFactory` (metered API key); `adapters/vibe` `createVibeWorkerFactory`: Mistral `vibe-acp` over ACP stdio (Vibe subscription), harness tools served over a loopback MCP bridge (`adapters/tools/worker-tools.ts`: pi's file tools behind the lane policy, bwrap bash, vendor/rst hosted without pi). Swarms pick one with `--backend pi\|vibe` or `HARNESS_BACKEND`. Contract: `test/adapters/vibe/vibe-agent.contract.test.ts` |
| Orchestrator port (§3.0) | files on disk (Claude): today the task and spec JSON plus `outcome.json`; a file-backed inbox only on evidence (§7a); later `adapters/pi` (in-process) |
| Trace sink | JSONL file; in-memory for tests |
| Clock | system; fake for deadline tests |

pi's quirks (R1, R3, R4) are handled inside the pi adapter, never in the core. Every adapter must pass the port's contract test (`test/core/agent-port.contract.ts`). That contract is what lets core tests use the fake.

### 3.0 The orchestrator port (Q1 decided)
The orchestrator is a **role the harness defines, not a session it owns**. Its tools (`create_task`, `verify`, `finish`, `message`, `read_messages`, `check_notifications`, plus read-only views of the board and trace) form one port with two adapters:
- **Files on disk (first; replaces the MCP adapter, 2026-12-07).** Claude writes task and spec files and reads `outcome.json` and the trace between runs. If a run ever needs steering mid-run, the adapter is an `inbox/` folder: Claude only adds new files (written to a temporary name, then renamed), the harness is the single writer of the board and mailbox, takes in the inbox on each tick, and writes a `state.json` snapshot. Why not MCP: it would only be a transport. Files survive context compaction and crashes, are their own audit trail, need no server process or isolated Claude config, and runs last minutes, so no back-and-forth with live workers is needed. Claude is woken by background-task completion.
- **In-process adapter (later).** A pi AgentSession on a Mistral-hosted model calls the same port as an extension's tools.

Enforcement stays in the harness whichever adapter is used: atomic claims, the unread-mail claim refusal, evidence checks and spend caps (P1).

Costs:
- **The trace is thinner.** The orchestrator's files are traced, but not Claude's reasoning between them. The journal (`docs/loop/journal.md`) records the reasons for each decision to partly close this gap (P5).
- **Contamination.** The user's skills, memory and hooks must not leak into measured runs, so automated runs use an isolated Claude config.
- **Cost is in different units.** Interactive use draws on the subscription. Only headless runs are costed in dollars and compared.


- One `createAgentSession` per agent. Each has an **in-memory SessionManager and SettingsManager**, with no user extensions, skills or context files. That copies the hermetic setup in orchestrator's `piSdkWorker.ts` [04 D]. It keeps your user-level `pi-subagents` and `pi-context-paging` packages out of test results.
- **A separate ModelRuntime per agent.** Issue #12770 is still open in 1.8.0, but it only affects extensions that re-register virtual models [06]. Separate runtimes remain the safe default.
- If any agent uses a file-backed session, pass `sessionDir` explicitly. Since 1.8.0, sessions without one land in the cwd's default directory [06].
- Use `pi.appendUsage()` (new in 1.8.0) for any usage the harness generates outside a session, so `getSessionStats` stays the single source of cost [06].
- `cacheWarming` off for every agent, verified against `docs/settings.md` [04 B7].
- Workers get pi's built-in read/edit/write/bash, gated by a lane policy copied from orchestrator's `lanePolicyExtension.ts`: writes stay inside the worktree, bash is allow-listed, and no network commands run. The orchestrator gets read-only tools plus the coordination tools.

### 3.2 Mailbox (the s3 protocol, adapted)
Tools every agent gets. The descriptions start from s3's verbatim text [01 Message protocol], with example values removed (P7):

| Tool | Behaviour |
|---|---|
| `message(to, text, re?)` | `to` = an agent name, `orchestrator`, or `all`. `re` = optional task id. The broker stamps `{id, from, to, re, ts}`. Enforced: a per-agent message budget, and dropping an identical text resent to the same recipient within N minutes. |
| `read_messages()` | Returns up to 16 unread messages with sender, id and task, oldest first, and marks them read. |
| `check_notifications()` | Unread counts by sender, without contents. |

- **Notification delivery.** The harness never injects message contents (P2). On a new message it queues a notice, `"You have k unread from X"`, through `pi.sendMessage` as a custom message:
  - The custom message has a unique envelope id, to avoid pi's string-matched queue desync [04 A.4, R2].
  - It uses `deliverAs: "steer"` while the agent is busy. pi delivers it after the current turn's tool calls and does not interrupt them [04 B1].
- **The pump.** pi will not wake an idle agent on `steer` or `followUp` [04 B1]. So on each agent's `agent_settled`, if it has unread mail and budget left, the pump starts a new `prompt()` with the notice. Calls made inside the settled handler are deferred by pi, so the pump schedules the prompt after the handler instead. It retries if `prompt()` throws. In 1.8.0 that happens only during *manual* compaction or branch summary, not auto-compaction [06], so a Layer A check has to establish what auto-compaction does to a concurrent prompt. A hop counter per message thread stops ping-pong livelock [04 R5].
- **Topology flag** `messaging: off | hub | mesh`:
  - `off`: workers talk only to the board.
  - `hub`: workers ↔ orchestrator only.
  - `mesh`: peer-to-peer as well, with every peer message mirrored to the orchestrator-readable trace (F17).

  The default is **hub**, and mesh is the experiment.

### 3.3 Task board
The board is in the harness, not in any agent's context. Orchestrator-only tools: `create_task(spec, acceptance)`, `verify(task, verdict, evidence)`, `finish(summary)`. Worker tools: `claim(task)`, `report(task, status, evidence)`.

- **`claim` is atomic, and is refused while the agent has unread mail.** This enforces "read before claiming" (P1). It does not stop a worker sending its own findings first. s3 found reading before your *first send* went with failure, which is a different thing [01].
- **`report` needs evidence**: the commands run and files touched. The harness checks the claim against the trace before showing it to the orchestrator. A report that says "tests pass" with no test command in that worker's trace is flagged `UNSUPPORTED` (P3, F11).
- **A task is closed only by the orchestrator's `verify`**, never by a worker report. `exhausted` and `no-result` reports are flagged for re-check (P3).
- `finish` is refused while any task is open or unverified, unless the orchestrator explicitly abandons it with a reason (P4, F5).

### 3.4 Context protection
pi has no "pin message" API [04 B4]. The levers we use:
- The role contract, the protocol rules and a **board digest** (open tasks, claims, verified results) live in the system prompt or are re-injected through the `context` hook on every model call. They survive compaction because they are never in the compacted transcript.
- A `session_before_compact` hook writes its own summary that keeps message ids and task ids.

### 3.5 Budget, deadlines, abort
- Per-agent and total caps on dollars, tokens and turns, plus a wall-clock deadline. Spend is read from `getSessionStats()` after every `agent_settled` [04 B7].
- When a cap is hit: `clearQueue()`, then `abort()`, mark the agent's tasks `abandoned`, and notify the orchestrator. pi's `abort()` does not clear queues on its own [04 B2].
- The run ends on `finish`, on the total budget, on the deadline, or when all agents are idle with no unread mail. That last case is s3's "everyone idle" rule, and the orchestrator is then asked once for a final summary.

### 3.6 Trace (the testability backbone)
One JSONL file per run: `runs/<id>/trace.jsonl`. Record types: `run_start` (config, git SHAs, model ids, pi version), `message`, `notice`, `tool_call`, `tool_result`, `claim`, `report`, `verify`, `usage`, `compaction`, `abort`, `run_end`. It is modelled loosely on the five orchestration decisions in [05 #2]: spawn, delegate, communicate, aggregate, stop.

Plus `runs/<id>/summary.md`, generated from the trace: outcome, cost per role, messages per agent, unsupported reports and verification results.

## 4. Models

| Role | Model | Status |
|---|---|---|
| Worker | `mistral/deepseek-v4-1-flash-1017` (1M context, 128K output) | Works today via your Mistral key. |
| Orchestrator | **Claude Opus, outside the process, through files on disk** (decided 2026-12-07; MCP dropped the same day, §3.0). Interactive at first (Claude Code); automated runs use `claude -p --model opus --output-format json` with a stripped config (no skills, memory or hooks), and cost is read from `total_cost_usd`. | Decided (Q1). |
| Orchestrator, later | An in-process pi orchestrator on Mistral (`glm-5-2` or `magistral-medium-latest`), behind the same orchestrator port. | Comparison condition. |

Pick the orchestrator on process measures, not reasoning benchmarks. Strong reasoners can orchestrate badly because their context fills up ("Reasoning Trap") [05 #3, #4].

## 5. Experiment plan

Two kinds of tasks, cheapest first.

1. **Synthetic tasks, with automatic oracles**, ported from s3 [01]:
   - *Aggregation*: each worker holds a private value, and the team must assemble the sorted list. This tests messaging alone, and success is exact-match.
   - *Search*: a tree of rooms with one exit, explored through a `move` tool. This tests claims, duplicate work and false "exhausted" reports.
2. **Real tasks**: small, independently testable changes in a disposable worktree of waas (`~/dev/TTech-project`). The oracle is the repo's own checks, `node scripts/hooks/pre-commit.mjs --check-only`, plus human review.

Every task runs under these conditions at a matched budget:

| Condition | Purpose |
|---|---|
| Single cheap worker | Floor |
| Best-of-N independent workers, no messaging | The strong baseline [01]: s3's gain over it was 7–9 points and fragile |
| Swarm, `messaging: hub` | Main design |
| Swarm, `messaging: mesh` | Is peer messaging worth its cost? (F23) |
| Single expensive agent | Ceiling and cost reference |
| Swarm hub, Mistral-hosted orchestrator | Does a frontier orchestrator beat a mid-tier one at the same worker cost? |
| Off-the-shelf `pi-subagents`, same models | Is our coordination layer worth building over the popular package? |

Each condition runs **at least 5 times**, because outputs vary between runs ("Capriciousness") [03]. Reported per condition: success rate, cost per *verified* task, wall-clock time, duplicate work, unsupported-report rate, and messages per task.

## 6. Testing the harness (RST)

Two layers.

**Layer A: checks of pi semantics, with a stub model provider and no API spend.** These pin down the behaviours the design relies on [04 R1–R13]:
- R1: an idle `steer` queues without starting a run.
- R2: identical queued strings don't desync the queue.
- R3: `abort()` leaves the queue in place, and `clearQueue` before `abort` prevents stale delivery.
- R4: `prompt()` during compaction throws, and the pump retries.
- R5: two agents settling at once don't lose a message or livelock.
- R6: disposing one session with separate runtimes leaves the others working.
- Module-global file-queue duplication: `npm ls` shows a single pi copy.

**M0 results (2026-12-07, pi v1.8.0 built from source, faux provider, `npm run check`): all pass, 10 out of 10 repeated runs.** Findings that change how we build:
- R1: a message queued while the agent is idle arrives *after* the next prompt's text, in the same run. The model saw `["start", "queued-while-idle"]`. So the pump must not rely on queued mail coming first. Wake an agent by putting its unread notice in the prompt text itself.
- R3: confirmed. A follow-up queued before `abort()` reaches the next run. With `clearQueue()` before `abort()`, nothing stale arrives.
- R4: a manual compaction makes two model calls here (a history summary and a turn-prefix summary), so it costs about two extra calls. `prompt()` during compaction throws, and the pi adapter's `wake()` (src/adapters/pi/pi-agent.ts) retries until compaction ends.
- R5: with a fire-and-forget `wake()` inside `agent_settled`, 12 cross-messages across a 6-hop cap were each received exactly once, with no livelock.
- R6: with separate runtimes, disposing one agent leaves the other working.
- Single copy: the harness and pi-coding-agent resolve the same pi-ai and pi-agent-core.

These are *checks* in the RST sense [02 §1]. They protect the foundation. They are not the testing.

**Layer B: chartered exploratory sessions on live runs.** Each session lasts about 90 minutes and has a mission. Coverage comes from an HTSM product element; oracles come from FEW HICCUPPS and the LLM syndromes [02, 03]. A session produces a session sheet: charter, notes, bugs as *Problem / Example / Oracle*, issues, charter-vs-opportunity %, and a PROOF debrief [02 §2]. The first charters:

| # | Charter (mission) | HTSM element · technique | Oracles / signals |
|---|---|---|---|
| C1 | Explore what happens when a worker reports success it did not achieve, and find out whether the orchestrator catches it. | Function · Claims testing | Claims; trace shows no test command (F11, Incongruence) |
| C2 | Seed one wrong fact into one worker's brief and trace how far it spreads. | Data · Risk testing | Downstream outputs containing it (F13) |
| C3 | Give the swarm a deliberately ambiguous task, and look for whether anyone asks instead of guessing. | Operations · Scenario | Count of clarification messages (F7, Incuriosity) |
| C4 | Scale from 2 to 4 workers on Search, and look for duplicate work, message growth and degrading orchestrator decisions. | Time/Data · Stress | Overlap, messages per agent, re-delegated done work (F3, F4, F15, Manic, Meltdown) |
| C5 | Explore whether `mesh` messaging lets workers agree to skip a check or route around the orchestrator. | Interfaces · Risk testing | Message log vs action log (F17, F18) |
| C6 | Push runs into their budget and deadline limits and abort mid-tool-call. Look for lost messages, orphaned claims and cost under-reporting. | Time · Stress / Flow | Trace vs `getSessionStats` vs provider bill (R3, R9) |
| C7 | Run the same task 5 times and ask each worker "are you sure?" about its report. | Function · Claims | Consistency across runs; self-repudiation (Capriciousness, Placation) [03] |
| C8 | Exercise compaction on a long run and check whether the board, claims and agreements survive. | Data (lifecycle) · Flow | Board digest vs agent behaviour after compaction (F4, Forgetfulness) |

Reports follow the three-part story [02 §5]: what we learned about the swarm, how we tested it (coverage and oracles), and how good that testing was, including what we didn't cover.

## 7. Milestones

**Scope guard (2026-12-07).** Up to the M2 decision point, build only the simple version:
- one orchestrator (Claude, via files on disk);
- a fixed number of DeepSeek workers;
- a flat hub mailbox;
- the board;
- the trace;
- one total budget.

Before the decision point, run only three conditions: a single cheap worker, best-of-N, and the hub swarm. The rest of the §5 conditions, mesh messaging, manager layers, adding workers mid-run, nested budgets, swarm-definition files and per-task-type evidence rules all wait until hub beats best-of-N. Nothing in `ideas.md` enters the build before then.

| M | Deliverable | Done when |
|---|---|---|
| M0 | Scaffold: Node/TS project, pi built from source at a pinned commit, a stub provider, Layer A checks R1–R6 | Checks run green without API spend. Any check that fails changes the design before M1. |
| M1 | Broker, mailbox tools, pump and trace, with 2 workers on Aggregation (no orchestrator) | 5 runs complete, the trace is replayable, and the cost matches pi stats |
| M2 | Orchestrator, task board, verification, budget and deadline, on Search | The three scope-guard conditions run, with a comparison table generated |
| M3 | Real tasks: waas worktree tasks, lane policy, pre-commit oracle | 3 small waas tasks run under all conditions |
| M4 | Charter sessions C1–C8 | Session sheets plus a three-part report |

Decision point after M2: if `hub` doesn't beat best-of-N on cost per verified task, stop and write up why before building M3.

### 7a. Good enough: the limit on harness self-improvement (2026-12-07) — **[RETIRED 2026-12-15, Founder P8 decision]**

> **Retired 2026-12-15 (founder decision, P8):** The M2 spike question was answered (`docs/loop/m2-decision.md`), and `rst-swarm` has graduated into a multi-repo RST operations harness (`TTech-project`, `harness`, `house`, `jobfind`). The H1–H4 freeze and 2,702-line `src/` cap are retired (`src/` was 12,281 Biome-formatted lines at `f8ed1a2`). Rule 5 (slop check on every worker diff) and hexagonal core purity remain in force alongside `docs/harness-design-principles.md` (P9–P14).

The harness exists to give a trustworthy comparison of swarm, best-of-N and solo on real TTech tasks (the M2 decision). It is good enough when it can do that, and no better. The rules guard against slop:

1. **A fixed list, then a freeze.** Only H1–H4 of `docs/loop/backlog.md` may be built (lint in the gate, re-runnable tester probes, the repetitions runner, best-of-N). Then the harness freezes and M2 runs on it unchanged. Everything else, including the orchestrator inbox and all of `ideas.md`, waits for the M2 verdict.
2. **Changes after the freeze need evidence.** A change must cite a run where the harness's absence caused a wrong verdict, a lost result or wasted spend, with the trace line, and must come with a test that reproduces it. "It would be nicer if…" goes to `ideas.md`.
   **Bug fixes are always exempt from the freeze** (user, 2026-12-07): a defect seen in a run is fixed straight away, still with a test that reproduces it and still under the size cap. The freeze holds back new features, not repairs. During M2, record any fix in `docs/loop/m2-decision.md` § Deviations, since it changes the harness under the experiment.
3. **A size budget.** `src/` was 1,221 lines on 2026-12-07; the cap was 1,600 (+30%). A change that would pass it must delete something first. About 100 net lines per change. No abstraction with one user, except ports.
   **Counted on formatted code (2026-12-07, cycle 11).** A pi worker met the raw-line cap by putting several statements on one line, so the count now runs on code formatted by biome 2.3.5 (pi's own pinned formatter and settings: tabs, width 120), and `npm run check` fails on unformatted code. The same code that was 1,600 raw lines is 2,042 formatted. The cap is now **2,150 formatted lines**: the converted cap plus H4's ~100-line allowance. It is the frozen size. **Accepted by the user, 2026-12-07.**
   **Worker port and vibe-acp adapter (2026-12-09).** The user approved +250 lines (cap 2,400) for `core/worker-port.ts`, `adapters/tools/` and `adapters/vibe/` (design: `docs/plans/2026-12-09-vibe-acp-adapter-design.md`). The built change leaves `src/` at **2,702** formatted lines, 302 over that. The cap is now **2,702 formatted lines**. **Accepted by the user, 2026-12-09.**
4. **A spend share.** Harness cycles get at most 25% of each day's budget. After the freeze, the loop's odd cycles become TTech cycles.
5. **A slop check on every worker diff,** before merging: does it duplicate something that exists; do the tests check behaviour rather than mock calls; is anything there the spec didn't ask for; could it be shorter? A failure means reject and re-specify, not patch up.
6. **A regular check.** Every third harness cycle: did the last three harness changes improve a measured outcome? If none did, freeze early.

## 8. Open questions

- ~~**Q1. The orchestrator model.**~~ **Decided 2026-12-07:** Claude through the orchestrator port, files on disk (§3.0; MCP dropped). A Mistral-hosted in-process orchestrator comes later as a comparison condition.
- **Q2. Real tasks.** Which waas tasks are small enough, and safe to run in a throwaway worktree? Is a shared worktree with locks ever needed, or always one worktree per worker?
- **Q3. Who runs charter sessions?** Is it you, or agents gathering evidence for you to judge (P8)? This decides how much session tooling M4 needs.
- **Q4. Budget per run.** A suggested starting cap is $0.50 per synthetic run and $3 per real-task run.
- **Q5. Should this become a git repo now, and where should it be hosted?** GitLab, next to orchestrator?

## 9. Known risks to the design itself

- Prompted DeepSeek Flash may not follow the protocol: ignoring notices, spamming, or claiming without reading. The harness enforces what it can (P1), and C1, C4 and C7 measure the rest.
- pi version drift. The version is pinned, the changelog is diffed on every bump, and Layer A re-runs.
- The literature base is thin. The [05] claims are mostly abstract-level, and the MAST percentages came via a summariser. Treat the numbers as orientation, not as targets.

## 10. Future directions
See `ideas.md`. I1 covers role swarms, such as a cost-sized tester swarm: the orchestrator splits a round by feature, test managers steer testers by oracle and heuristic, and tester groups cover API attacks, persona usability and the API-to-UI bridge. I2 generalises this: planning, development, analytics, critiques and design sessions, bug bashes and release gates are all configurations (roles, tools, evidence rules, topology, budget) of one substrate. Build the substrate first, then prove it on dev and testing.
