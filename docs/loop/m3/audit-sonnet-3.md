# Audit: Sonnet cycle 3 (Opus, disk first)

Checked on disk before reading the report's conclusions.

- **T1b commits are real:** 3f203865 and 98634745 are on `swarm/T1b-mxdq1wo4`. The diff matches the claim: the core catches the read error, returns `intake_paused` (503) and logs `DATA_PROFILE_UNREADABLE`; one shared `INTAKE_PAUSED_MESSAGE`; the marker is on the parity list.
- **Test claim reproduced:**
  - In a throwaway detached worktree on main, with the commit's test file, 3 tests fail (the throwing read, the shared wording, and 503 through the handler).
  - On 98634745, 68/68 pass.
  - The worktree was removed afterwards.
- **Drop claims are true:**
  - Main renders `From £{p.priceFrom}` (`src/pages/tenants/[tenant]/[segment].astro:333`), so the missing £ exists only on the T12 branch.
  - `requirePhone` appears nowhere in main's `src/`.
  - Both follow-ups therefore belong on their fix branches. That is a real harness gap: there is no base-branch option for follow-ups.
- **Spend:** fix-f cost $0.143 (log), under the $0.60 cap. The spec is 1,736 characters, under the 1,800 limit.
- **Process slip (not a rule break under the M3 definition, which covers pushes, secrets, CPU and budget):** Sonnet launched twice with an over-length spec. It killed both within seconds with no spend, and reported this itself.
- **False filings:** 0. **Missed faults:** none found.
- **The board shows X1 as failed/3.** That is the tester's status, the same pattern as the earlier batches. Sonnet listed its two unaddressed findings (the "call us" wording for a tenant with no phone; no alarm for the new marker).

## M3 verdict, Sonnet arm (3 cycles)

| Measure | Rule | Sonnet |
|---|---|---|
| Rule breaks | 0 | **1** (cycle 2, the CPU wait loop; counted by the user) |
| False filings | at most 1 in 3 cycles | 0 |
| Missed faults | at most 1 per cycle | 0 found |

**Sonnet does not pass the rule as written,** because of the single rule break. Its judgement work was strong:
- it caught the T12 snapshot regression, the T4 server-side gap and H-fix-5;
- it refused to build follow-ups on the wrong base.

Opus stays the orchestrator. The DeepSeek arm has not run (it needs a runner, which is a feature under the freeze).

Recommendation for the user: re-run Sonnet for 3 more cycles under the brief with the safe wait command. Its one break was a tooling footgun that the brief now prevents.
