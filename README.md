# rst-swarm

## Why did I build this?

I've practised context-driven testing for over 10 years, and I've always based my tooling in the fact that testing can't be automated, but checks can—and there are many ways to use checks as tools.

AI has developers rocketing through production, and testing needs to somehow keep pace by embracing large-scale delivery of cheap exploration through checks.

The question I care about: *what is the risk I'm exposed to if I ship this right now?*

`rst-swarm` is a one-day experiment to see whether a small swarm of cheap agents primed with context-driven accountability behaviours—test chartering, sessions, tracking time, naming oracles, and telling the testing story—can find valuable problems that automated checks miss. I act as the orchestrator with help from a smart frontier model, and the agents communicate as a swarm to try and find valuable problems.

### What I found

Chartered testers found defects that the quality gate missed. The system is capable of exploring and communicating about that exploration, and finding problems cheaply when steered towards risks.

When asked to find risks associated with my approach to utilising MSW to explore the API-to-component state boundary, it took **9 minutes and $0.80** for **5 tester agents** to report **46 finding entries**, with **23 messages** between testers. It found issues like unmocked API routes, mock drift, broken UI on bad state from stormy conditions, error handling mistakes, and security-shaped gaps in test coverage of user sessions.

---

An experimental **Rapid Software Testing (RST)** multi-agent harness on the [pi](https://github.com/earendil-works/pi) SDK. A small team of LLM testers works through charter-driven exploration, a pull-only mailbox, and a shared task board: an orchestrator on an expensive model, and two to four workers—either pi workers on DeepSeek V4.1 Flash (metered API) or Mistral `vibe-acp` workers (Vibe subscription). The spike asks one question: **does a prompted RST swarm find higher-value defects and beat cheaper, simpler alternatives (one worker alone, or best-of-N) on the same budget?**

- Design: [`docs/design.md`](docs/design.md) (principles P1–P8, the experiment, the build limits in §7a)
- Organisational & UI principles: [`docs/harness-design-principles.md`](docs/harness-design-principles.md) (P9–P14: closed-loop value stream, persistent office memory, lab-as-code preflight, WIP backpressure, factory observability, and every-tab visual gates)
- Research behind it: [`research/`](research/) (`01`–`08`, cited in the design as [01]…)
- Ideas not yet scheduled: [`docs/ideas.md`](docs/ideas.md)
- The build/test loop: [`docs/loop/`](docs/loop/) (`backlog.md`, `journal.md`, day reports, the M3 orchestrator trial)

## Setup

Needs Node 24+, and `bwrap` (bubblewrap) for the sandboxed gates.

    npm run build:pi   # clone and build pi at the pinned tag (see PI_PIN) into vendor/pi
    npm install
    npm run check      # format check + Layer A tests: pi semantics on the faux provider (no network, no spend)
    npm run typecheck

`vendor/` and `runs/` are gitignored. pi is rebuilt from source by `scripts/build-pi.sh`; the rst testing tool is pinned in `RST_PIN` and lives in `vendor/rst`.

Live pi runs use DeepSeek through your own pi credentials (`~/.pi/agent/auth.json`, read by pi's auth storage); vibe runs need `vibe-acp` on the PATH and your Vibe login. The harness never reads or prints either.

## Running a swarm

Each run writes a trace, outcome and cost to `runs/<timestamp>-<kind>/`. Explore and build take `--backend pi|vibe` (or `HARNESS_BACKEND`; default pi), and `outcome.json` records the backend and how it was billed.

| Command | What it does |
|---|---|
| `node src/swarms/explore.ts [--backend pi\|vibe] [--prune] <charters.json> [budgetUsd] [minutes]` | **RST exploration + PROOF debrief:** up to five `rst` testers probing any target repository in parallel, recording FEW HICCUPS oracles, visual evidence (`$EVIDENCE_DIR/manifest.json`), and an automatic post-session **PROOF Debrief & Coaching** pass (`debrief.md`, `debrief.json`, `runs/coaching-log.jsonl`; skip with `--no-debrief`) |
| `node src/swarms/debrief.ts <runDir>` | **Standalone RST PROOF Debrief & Coaching:** computes SBTM T/B/S telemetry, skeptically challenges findings (`proven` / `code-read-only` / `weak-oracle` / `duplicate`), surfaces *"What did you learn?"*, records testability obstacles & concrete tool requests, and proposes `[SFDPOT · HICCUPS]` next charters |
| `node src/swarms/build.ts [--backend pi\|vibe] [--root <path>] [--gate <cmd> \| --lab <lab.json>] [--prune] <tasks.json> <swarm\|solo\|bestof> [budgetUsd] [N]` | **Multi-repo Build & RST test:** targets any git repo and custom gate command; per task a builder plus an `rst` tester in its own worktree (`swarm`), one worker alone (`solo`), or N isolated attempts (`bestof`) |
| `node src/swarms/sweep.ts --repo <repoDir> [--older-than-hours 24] [--prune]` | **P9 sweep:** captures every stale linked worktree's uncommitted work into the run's `captures/` and checks the capture; removes a worktree only with `--prune` and only after its capture passed |
| `node src/swarms/lab-check.ts <labs/project.json>` | **P11 preflight, $0:** runs a Lab Contract's probes in the gate sandbox and spawns nothing (exit 0 ok, 2 broken) |
| `node src/swarms/harness-task.ts [--backend pi\|vibe] [--base <ref>] <task.json> [budgetUsd]` | Self-hosts changes to this harness on `loop/<id>-<stamp>` (from `main`, or `--base` to stack on an unmerged branch); only the sandboxed self-gate (typecheck + full `node:test` suite) can close it |
| `npm run pace -- [--spent <eur>] [--min-explore <0..1>]` | **Hexagonal Budget & RST Pace Planner:** turns monthly subscription/API budgets (`harness.config.json`) into a daily wave tilted toward RST discipline (Bolton's Four Frames + Bach's Round-Earth spheres) across multiple projects |
| `node src/swarms/repeat.ts <tasks.json> <swarm\|solo> <N> <budgetPerRun> <label>` | Repetitions, one at a time; `--report` writes `runs/comparisons/<label>/` |
| `npm run ui [port]` | **Cockpit UI:** three-tab operational cockpit (default port 4710) — **Territory & Attention** (Round Earth Mind Map with SFDIPOT fog petals + 3-line colour-coded Attention Cards + slide-over Detail Drawer), **Vault Memory** (Knotted Deferrals, Oracle Calibrations, Testability Seam Backlog), and **Pace & Wave** (Budget Burn Bar, Discipline Mix SVG donut, value-first wave cards) |
| `npm run mcp` | **Hexagonal Stdio MCP Server (`rst-swarm`):** exposes `view_territory_map`, `view_notice_board`, `render_view`, `steer_decision`, `ship_lane`, and `swarm_pulse` over JSON-RPC 2.0 stdio |

Live runs spend real money. Every run takes a budget cap; keep it.

To drive the swarm from Claude Code, register the MCP server once (absolute paths, so it works from any directory; a new session picks it up):

    claude mcp add -s user -e RUNS_DIR=$PWD/runs -- rst-swarm node $PWD/src/adapters/mcp/server.ts

`swarm_pulse` leads with process health, then what is in flight: the TTech engine's dispatcher (`ENGINE_QUEUE_STATE_FILE`, default `~/dev/TTech-project/engine/queue-state.json`) and every run in `runs/` without an outcome, with active minutes net of suspends. The Cockpit header pill shows the same. Both entry points default `RUNS_DIR` to this checkout's `runs/`; a linked worktree has none, so set it there.

## How an RST swarm behaves

1. **Charters, board, and claims.** Exploration charters and tasks sit on a shared board. A tester must claim a charter before investigating; the claim is atomic, and the harness refuses a claim while the worker has unread mail.
2. **Pull-only mail for sharing leads.** Testers see only an unread count in their turn and fetch message bodies with `read_messages`, so nobody is interrupted or steered mid-investigation by pushed text.
3. **RST testers at the centre.** Exploration swarms run `rst` testers only—one per charter—investigating risks, writing structured session sheets, and mailing leads to peers. When pairing with builders (`build.ts`), each builder works in its own worktree and branch while an `rst` tester explores the change to catch defects the automated gate misses.
4. **Claims are hypotheses.** "Done" closes nothing. A deterministic verifier does: the `rst` verifier for exploration (the session sheet must close clean, pin its SHA, and every cited command must replay), the target repository's own gate (pre-commit, lint and tests, sandboxed) for builds, or the self-gate for harness changes. A run ends when every item is verified *and* no agent is mid-turn, or when the budget or suspend-safe active-time deadline runs out.
5. **PROOF Debrief, FEW HICCUPS & Coaching.** Every explore run classifies its findings across the 11 **FEW HICCUPS** oracle lenses (`outcome.json`) and runs a fast 1-turn **PROOF Debrief & Coaching** pass that computes SBTM T/B/S telemetry, challenges weak or code-read-only findings, captures *"What did you learn?"* and concrete testability tool requests into `runs/coaching-log.jsonl`, and proposes next charters for blind spots.
6. **Isolation, resources, and cost.** Worker shells run in `bwrap` with no network and an empty environment; a vibe worker gets only the harness's own tools over a loopback MCP bridge, with OIDC subscription auth preserved and zero API keys in the child env. Pure-core resource classification, TTL lease brokering, and SHA-keyed result caching (`src/core/resource-classifier.ts`, `lease-broker.ts`, `result-cache.ts`, `runtime-pool.ts`) coordinate shared builds and runtimes cleanly. Every event goes to one append-only trace, and spend is capped per run.

## Evidence it works, and its limits

The design's question is still only partly answered; read these before relying on the swarm.

| Claim | Evidence | Caveat |
|---|---|---|
| Testers are where the value is | [`docs/loop/day-2026-12-07.md`](docs/loop/day-2026-12-07.md): exploration found 13 defects in a target codebase for $1.77, about $0.13 each, each reproduced by Claude | About 1 in 3 tester claims had a wrong detail, so human reproduction stays mandatory. The cheaper "solo build plus one tester review" is untested |
| Swarm vs solo vs best-of-3 (M2, 5 runs each, pre-registered rule) | [`docs/loop/m2-decision.md`](docs/loop/m2-decision.md): all three verified 5/5; the swarm became default because its `rst` testers found a real defect the gate missed in 4 of 5 runs, at 1.75× best-of's cost per verified build | The builders' fixes for those findings were lost when runs ended (fixed later as H-fix-1/1b). Defects were latent edge cases. n = 5. The value was information, not better code |
| The harness runs end to end and the repo's own gate verifies swarm builds | [`docs/overnight-report.md`](docs/overnight-report.md): scout swarm found ADR-backed gaps for $0.35; build swarm round 2 verified B1, B2, X1, X2 on the first gate attempt | Round 1 failed on a harness bug, since fixed |
| Who can orchestrate the loop (M3) | [`docs/loop/m3-orchestrator.md`](docs/loop/m3-orchestrator.md), audits in [`docs/loop/m3/`](docs/loop/m3/) | Sonnet arm failed on one rule break in 3 cycles; other arms not run |

### The evidence package

[`docs/evidence/`](docs/evidence/) compiles every invocation on disk (83 runs: explore, build swarm, solo, best-of, scout and harness changes) with scripts that recompute each figure from the traces. Start at [`EVIDENCE.md`](docs/evidence/EVIDENCE.md). Each claim there is tagged **COMPUTED** (derived from `trace.jsonl` and `outcome.json`), **DOCUMENTED** (a person or Claude wrote it down) or **AGENT-REPORTED** (an agent claimed it and nobody replayed it).

| What the traces show (COMPUTED) | Figure |
|---|---|
| Runs with traces | 83, and 338 tester and builder messages across them |
| Exploration runs | 19; 18 had two or more testers, and 14 of those had tester-to-tester mail (median 6.5 messages) |
| Exploration tasks closed by the verifier | 53 tasks: 17 verified, 17 failed, 19 left claimed. Several failures are documented verifier bugs, not wrong findings |
| Metered API spend (pi) | 9 runs labelled pi cost $3.25, and 64 early runs with no recorded backend cost $9.60 (pi inferred). Vibe runs ($16.59) are priced as a shadow cost, not spent |
| Recent MSW exploration | 5 testers, 46 finding entries, 23 messages, $0.80, 9 minutes; 3 of 5 tasks verified |

What the package cannot show yet:
- **Swarm against one tester at equal budget.** No such run exists.
- **Mail against no mail.** Nothing on disk turns mail off, so the effect of communication on findings is unmeasured, though the traces show testers handing over leads and avoiding duplicate reports.
- **Reproduction rate.** Of the 559 finding entries parsed from tester sheets, 37 are documented as reproduced, 81 partly, 1 not, and 440 have no document either way. "Finding entries" are not distinct defects.
- **Independent replication.** Reproduction was done by Claude or by the author, never by an unrelated party.
- **Clock gaps.** Three runs were aborted by a laptop suspend (wall-clock deadline), and five runs have no `outcome.json`.

Raw traces and comparisons (`runs/comparisons/h5/comparison.md` and each run's `trace.jsonl` and `outcome.json`) are local only, since `runs/` is gitignored. The raw finding text and message bodies quote private target repositories, so `findings.csv` and `messages.csv` stay local too.

## Layout

Hexagonal: a pure core behind ports, adapters at the edge, each port with a contract test.

```
src/core/       pure: agent and worker ports, board, mailbox, swarm loop, suspend-safe clock, trace, metrics,
                FEW HICCUPS oracle classifier, RST PROOF debrief & SBTM telemetry, budget/pace planner,
                resource classifier, lease broker, SHA result cache, runtime pool, review queue
src/adapters/   pi (live, hermetic and faux agents, swarm tools, rst extension), vibe (vibe-acp over ACP, MCP bridge),
                tools (backend-neutral worker tools), fs (JSONL trace, run reader, billing config, SHA result cache),
                sandbox (bwrap), target-repo gate and rst verifier, harness (self-gate), pricing.ts
src/swarms/     entry points (explore, debrief, build, harness-task, pace, repeat, ui, land)
test/           node:test suites (255+ tests); *.contract.ts are shared port contracts run against fakes and real adapters
```
