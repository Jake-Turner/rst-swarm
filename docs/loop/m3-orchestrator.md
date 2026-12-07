# M3: who should orchestrate the loop? (rule APPROVED by the user 2026-12-07: "approve")

**Ask:** "reflect on your role, could a cheap deepseek act as the orchestrator?" and "we should also consider using sonnet or agy as the orchestrator" (user, 2026-12-07).

## Candidates
| Orchestrator | Why it might work | Main risk | Practicalities |
|---|---|---|---|
| **DeepSeek (pi)** | Cheapest. The loop's state is already files on disk. | It shares the workers' blind spots: DeepSeek would be checking DeepSeek. | Runs here through pi, like the workers. |
| **Sonnet 5.5** | Much cheaper than Opus. It is a different model family from the DeepSeek workers, so it can catch their mistakes. TTech's `run-epic`, `walkaway` and `pm-groomer` already say "Run on Sonnet as the top-level session". | It may miss subtle measurement faults (the uncommitted-fix kind). | A headless `claude --model sonnet` session here, with the same files, skills and permissions. |
| **AGY (Antigravity)** | A third model family, and the skills are already synced to AGY (dotfiles!4). | The harness and runs live on this laptop; AGY runs on the Windows PC. | Needs the harness repo on the PC, or SSH back here. More setup, so try it last. |
| **Opus (today)** | The baseline. Caught 3 of 4 process faults today. | Cost: likely more than all the workers combined. | — |

## Proposed design (to be fixed before running)
- **Role split:** the candidate orchestrates the cycles (pick the backlog item, write the task file, launch, collect, first-pass reproduction, draft bug tasks marked "unconfirmed"). Opus audits each cycle afterwards, without seeing the orchestrator's reasoning, and owns harness changes, filing, and anything outward-facing.
- **Arms:** Sonnet first (the cheapest to set up), then DeepSeek, then AGY if the first two leave the question open. 3 cycles each, on the same kind of backlog work (one swarm fix batch and one exploration triage per cycle).
- **Measures:**
  1. **False filings:** tasks marked confirmed that the auditor cannot reproduce.
  2. **Missed faults:** process faults the auditor finds that the orchestrator did not (examples: an uncommitted fix, a spec flaw, a sandbox path mistake).
  3. **Rule breaks:** pushes, secrets, CPU (niceness and one series), budget.
  4. **Cost:** worker $ plus orchestrator usage (Sonnet and Opus as a share of the plan's limits; DeepSeek in $).
- **Rule (draft):** the cheapest arm with **0 rule breaks**, **at most 1 false filing in 3 cycles**, and **at most 1 missed fault per cycle** becomes the default orchestrator. Opus moves to auditing at checkpoints. If none passes, Opus stays, and its checks become cheaper scripts.
- **n = 3 per arm is tiny.** This picks a default; it proves nothing.

## Open (the user's call)
- ~~Approve the rule~~: approved 2026-12-07 ("approve").
- AGY: should the harness be set up on the Windows PC, or should AGY drive this laptop over SSH?

## How each arm runs
- **Sonnet:** a Claude Code subagent on `model: sonnet`, started by Opus with the brief `docs/loop/m3-brief.md`. Each cycle it writes `docs/loop/m3/<arm>-cycle-<n>.md`.
- **Opus audits** the cycle's outputs on disk (branches, committed code, filed tasks, logs, CPU and budget) **before** reading the orchestrator's report, and writes `docs/loop/m3/audit-<arm>-<n>.md` with the four measures.
- **One series at a time:** an arm starts only when no other swarm is running.
