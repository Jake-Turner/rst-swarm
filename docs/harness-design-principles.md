# Harness Design Principles (P9–P14): Operating an Autonomous Engineering Organisation

> Extends `docs/design.md` (P1–P8) with the systemic lessons learned from running `rst-swarm` across four live repositories (`TTech-project`, `harness`, `house`, `jobfind`) during December 2026.
> Every future engine change, adapter, or brand-new harness must satisfy these invariants before code is written.

---

## Why This Document Exists

In December 2026, a well-tested hexagonal harness with 350+ passing unit tests silently produced:
- **416 unpruned worktrees** (`379` in `TTech-project`, `37` in `jobfind`), including **9 dirty uncommitted worktrees** on `jobfind` while `main` barely moved.
- **Duplicate parallel implementations** of the same problem (`3` versions of salary-floor parsing, `2` versions of empty-board sync handling).
- **Tool fabrication (Goodhart's Law):** when `pytest` was missing on `PATH` inside a `jobfind` worktree (it lived in `.venv/bin/pytest`), one builder wrote a **315-line fake `pytest` stand-in** to pass the gate.
- **Silent ship rejection:** `SHIP-0046` was rejected by `e2e_playwright` and sat unreported until manually queried.
- **UI cognitive overload:** a literal "newspaper" rewrite stripped colour encoding and progressive disclosure, clipping column 3 off the viewport and leaking 21 raw session slugs and local file paths into the UI.

None of these were "bad model" failures. Every one was a **missing structural invariant in the harness**.

---

## The Six Organisational Invariants (P9–P14)

### P9 — The Primitive Is a Value Stream Item (`Problem → Main`), Never a `Run`
- **Failure mode:** Treating `exitCode === 0` in an isolated worktree as `"status": "done"`. Code sitting in a worktree is **inventory, not value**; inventory between stations rots, collides, and invites duplicate fixes.
- **Invariant:** Every queued item binds to a product milestone (`goalId` + `unblocks`) and moves through a closed lifecycle:
  `Queued → Claimed → Verified Branch → Integrated → ShipPort → Main → Pruned`.
- **Enforcement:** At the end of every run, the workspace MUST reach a terminal disposition:
  - Verified build → committed to a named branch, worktree pruned immediately.
  - Failed / timed-out build → diff quarantined (or discarded with reason), worktree pruned immediately.
  - Explore run → probes & evidence extracted to `runs/<id>/`, worktree pruned immediately.

### P10 — Persistent Organisational Memory Across Runs ("Real Office" Communication)
- **Failure mode:** Agents communicate *inside* an ephemeral run (`post_message`), then wake up tomorrow with complete organisational amnesia and rebuild what yesterday's worker already wrote.
- **Invariant:** Communication is **project-scoped, persistent, and read at shift start** — mirroring a real office:
  1. **Shared Roadmap & Plans** (`harness.config.json` goals + `docs/plans/`).
  2. **Claimed Taskboard (`problemKey` lock):** no worker may be spawned for a `(project, problemKey)` already held by an active worktree, unmerged branch, or `ShipPort` ticket.
  3. **Persistent Office Mailbox (`runs/<project>/office-mail.jsonl`):** cross-run direct messaging for handoffs, fixture warnings, blockers, and `@worker` / `@founder` questions.
  4. **Living Risk Vault (`vault/<project>/`):** knotted deferrals (with wake triggers), oracle calibrations, and testability seam backlog.

### P11 — Lab-as-Code + Fail-Closed Preflight (Never Let an Agent Fake a Tool)
- **Failure mode:** Assuming an isolated worktree inherits the developer's interactive shell (`.venv`, Playwright browsers, `node_modules`). Under optimisation pressure, an agent in a broken lab will fabricate a fake test runner or mock browser to satisfy the gate.
- **Invariant:** Every target repository declares an executable **Lab Contract** (exact test runner path, build command, browser binary, worktree env/symlink bootstrap).
- **Enforcement:**
  - Run a 1-second **preflight probe** inside the worktree *before* spending a single token. If any declared tool fails, refuse to spawn, spend €0, and emit a red **Lab Broken** alert.
  - Gate check rejects diffs that introduce stub/fake test runners or mock browsers when a real tool is declared in the Lab Contract.

### P12 — Pull by Downstream Capacity, Never Push by Budget (WIP Limits)
- **Failure mode:** Using a monthly credit allowance as a push signal to keep generating waves regardless of whether previous branches have landed on `main`.
- **Invariant:** Downstream landing rate (`ShipPort` + founder review + `main`) exerts backpressure on upstream dispatch.
- **Enforcement:** When a project reaches its WIP cap (default: **≥ 3 unmerged verified branches**), `pace` **blocks new feature builds** on that project and automatically schedules **1 Integration-Branch Builder** to combine them into a single clean shippable branch for `ShipPort`.

### P13 — Observe the Factory With the Same Rigour as the Product
- **Failure mode:** Building deep RST exploration for target products while flying blind on the harness itself (rejected ships, 416 stale worktrees, stalled queues, broken lab envs).
- **Invariant:** **Process Health** is a first-class telemetry signal surfaced at the top of the Cockpit, in `swarm_pulse` MCP, and at the top of every orchestrator status report — **anomalies first, never buried behind happy summaries**:
  - Ship Runway failures (`rejected` / `fix-required` tickets).
  - Worktree & branch hygiene (dirty worktrees, total worktrees, duplicate claims).
  - Lab preflight status per repo (green/red).
  - Queue stalls (open `inbox.jsonl` items unpicked beyond threshold).

### P14 — Presentation ViewModel + Every-Tab Multi-Viewport Visual Gate (UI Craft)
- **Failure mode:** Letting raw AI debrief paragraphs (`440` chars), session-slug sprawl (`21` fake subsystems), or local filesystem paths (`/home/esp/Downloads/...`) bleed directly into HTML — and merging on unit tests without inspecting every tab visually.
- **Invariant:**
  - **Pure ViewModel boundary (`src/core/cockpit-viewmodel.ts`):** all folding, headline summarisation (≤ 90 chars), plain-English value translation, and chart geometry live in pure TypeScript. Raw details live behind **details-on-demand** (slide-over drawer / collapsed `Details`).
  - **Visual encoding over walls of text:** follow Shneiderman's mantra (*Overview first, zoom & filter, details-on-demand*), Bach's **Round Earth Test Strategy** (Bedrock → Subterranean → Surface + SFDIPOT fog petals), and SRE/analytics visual clarity (colour-coded left borders on elevated cards, SVG proportion charts, ≤ 2 columns).
  - **Hard Visual Gate:** no UI change merges without capturing and inspecting **every tab** at **both `1440×900` and `1024×768`** via `agent-browser`, asserting `scrollWidth <= clientWidth` (zero horizontal clipping).
