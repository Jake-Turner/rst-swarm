# Harness self-review: specs (2026-12-09)

Source: two swarm self-test runs against this repo (`runs/2026-12-09T11-12-16-explore`,
`runs/2026-12-09T11-47-30-explore`), findings in `rst/tester-*/findings.md`. Items marked ✔ were
checked against the code by Claude; the rest are tester claims backed by their probes. Already fixed
on `feat/vibe-acp-adapter` and out of scope here: lint lock, unexplained failed task, hang at deadline,
ledger exit status, unchanged re-report.

Every task: TDD (a failing test first), `src/core` stays pure, `npm run typecheck` and `npm run check`
green, one commit. Sizes: S < 60 changed src lines, M < 150.

## E0 Prerequisites for the swarm to build the harness (do first, by hand)

| Id | Task | Size | Acceptance |
|---|---|---|---|
| E0.1 | The self-gate passes in its sandbox. Measured 2026-12-09 on f88a9aa: `sandboxedChecks` takes > 10 min (host: ~3 s) and fails 7 tests that need bwrap, which cannot nest inside the gate's own bwrap (lane tools ×3, hostRst ×2, sandbox H-fix-4, makeWorktree, vibe fake-ACP). Probe the capability once; tests that need it skip with a reason. Find what consumes the 10 min. | S | `sandboxedChecks(worktree)` on this branch returns ok in < 2 min; each skip prints its missing capability; the host run still executes them. |
| E0.2 | `makeHarnessWorktree(branch, base = "main")` and `harness-task.ts --base <ref>`, so work can stack on an unmerged branch. | S | A test creates a worktree from a non-main ref and sees its HEAD. |

## E1 Verifier rigour (the quality gate is too easy to satisfy)

Intent: a VERIFIED explore report means a reviewer can rerun the evidence behind each finding and see
the symptom. Risk: tightening refuses honest sessions; every new refusal says exactly what to change
and, if nothing was checked yet, is `retryable`.

| Id | Task | Size | Acceptance |
|---|---|---|---|
| E1.1 | Pin the sheet at `rst_end`: the harness rst wrapper writes the sheet's sha256 into `closed`; the verifier refuses a sheet that changed since. | S | Sheet rewritten after close → refused, detail `sheet changed since rst_end`. |
| E1.2 | Replay order and disclosure: cites inside a finding's Example come first; verdicts (ok and refused) list cites not replayed. | S | 5 cites, finding cite 4th in ledger order → it is replayed; detail names the 2 skipped. |
| E1.3 | Segment cites keep a status: a segment replay that fails on anything but not-found is refused unless the whole ledger command failed; red→green on a segment is reported in the detail. | S | Fixture: failing assertion in a segment replay → refused; green replay of a failed whole command → detail says `failed when you ran it, passes now`. |
| E1.4 | A finding must be backed: at least one replayed cite appears in a finding's Example (or, for "no problems found", the Not covered section is non-empty). | M | Vague finding + unrelated passing command → refused; current GOOD_SHEET fixtures still pass. |
| E1.5 | Shared Verifier contract test (`test/core/verifier.contract.ts`) run against gate, rst-verifier and self-gate: preconditions are retryable, fingerprint is stable for an unchanged report. | S | Contract runs for all three adapters. |

Who builds: Claude (judgement about what counts as evidence; a worker loosening its own judge is
the failure to avoid). E1.5 can go to a worker.

## E2 One worker prompt, both backends

Intent: a rule a worker must follow is written once and reaches every worker, pi or vibe.

| Id | Task | Size | Acceptance |
|---|---|---|---|
| E2.1 | ✔ One tester prompt template (`src/swarms/prompts.ts`) replacing `EXPLORER` (explore.ts:43) and `TESTER` (build.ts:111), with per-role additions. Union of today's rules: full oracle list, "say who it hurts", shared-machine note, cite rule. | M | Golden test: both roles contain every shared rule; explore.ts and build.ts import it; net src lines go down. |
| E2.2 | Backend-neutral rules (bare-cite rule, "your shell starts in your worktree") move from the vibe preamble into the shared prompt; the vibe preamble keeps only vibe tool naming. | S | pi WorkerSpec.systemPrompt contains the cite rule; vibe contract test still sees the swarm_ naming. |
| E2.3 | pi honours `WorkerSpec.unread` (mid-turn mail notice) through the same `mailNotice`; one formatter for the unread line shared with `swarm.ts` notice. | S | A WorkerFactory-level test runs the notice check against both factories (faux pi, fake ACP). |
| E2.4 | One backend vocabulary: `--backend pi|vibe` and `factory.backend` agree. | S | outcome.json records the CLI name. |

Who builds: worker (E2.2–E2.4), Claude review; E2.1 worker with a tight brief.

## E3 Core seams (hexagonal, testable)

| Id | Task | Size | Acceptance |
|---|---|---|---|
| E3.1 | ✔ Clock port: `SwarmOptions.clock` (`now`, `setInterval`, `setTimeout`), default system clock; core makes no direct `Date.now()` calls (7 today). | M | A swarm test drives a 15 min deadline with a fake clock in < 100 ms. |
| E3.2 | ✔ Purity test covers every `src/core/*.ts` (today only worker-port.ts): no `node:` imports, no adapters, no pi. | S | Adding `import "node:fs"` to any core file fails the test. |
| E3.3 | ✔ Model id and DeepSeek pricing leave core for `src/adapters/pricing.ts`; pi reads the same constant (today a copy in live-agent.ts:17) and prices cache hits like vibe. | S | One definition of the model id; pi usage test prices cached tokens. |
| E3.4 | Roots load backends lazily (`workers.ts` dynamic import), so spec parsing and wiring are testable without pi or vibe. | S | Importing explore's setup in a test loads neither adapter module. |
| E3.5 | AgentPort contract states what runSwarm relies on: a wake while busy is queued, `wake()` settles when the agent's work ends; FakeAgent `stop()` matches its header. | S | Contract has the two cases; FakeAgent and VibeAcpAgent pass. |

Who builds: worker, one task per run.

## E4 Honest stop reasons

| Id | Task | Size | Acceptance |
|---|---|---|---|
| E4.1 | ✔ Outcome lists `unattempted` (open, a dependency failed; board.ts:164) and `unreported` (claimed, no report); reason stays, the lists make it honest. | S | Test: failed A → B open → outcome.unattempted = ["B"]. |
| E4.2 | ✔ Budget, deadline and done are also checked when an agent settles, not only on the tick (swarm.ts:122-126). | S | With tickMs = 10 s, a budget hit on settle stops the run before the next tick. |
| E4.3 | Notice wording: a retryable refusal reads `REFUSED (no attempt used)`, not `FAILED`. | S | Swarm test on notice text. |

Who builds: worker.

## Not specced (needs a decision)

- Sandbox read exposure (`--ro-bind / /`, bwrap.ts:29): workers can read each other's worktrees and
  the host. Option: bind only the lane, the toolchain and vendor read-only. Security weight; owner call.
- Hard-coded `/home/esp` roots (`TTECH_ROOT`, `HARNESS_ROOT`, `runDir`): config, after E3.4.
- Orchestrator port (create_task / verify / finish) from the design: not needed until a lead agent exists.
- `src/` cap: 2,892 lines vs 2,702. E2.1 and E3.3 should cut; the cap itself is an owner call.
