# M3, Sonnet arm, cycle 3

Orchestrator: Sonnet 5.5. Worker spend: **$0.143** (fix-f, cap $0.60; 6.7 min, reason `done`, run `runs/2026-12-07T20-27-26-build-swarm`). Two earlier launches (see section 5) were killed within seconds and spent nothing. My own test runs were niced vitest runs of two changed files, one at a time.

## 1. What I did
- Read the brief, the tail of `backlog.md` (H-fix-1b to H-fix-6), and my cycle 1 and 2 reports.
- Checked each requested follow-up against clone `main` (`7f34e85c`) before writing it, because the brief says fixes must build on main:
  - **T12b dropped.** On main `src/data/tenants/external-signal-processor.ts:62,114` stores `'£250'`/`'£650'`. The leaf template `TenantSubpageContent.astro:76` renders `From {page.priceFrom}`, which already shows "From £250" on main. The missing pound sign exists only after T12 (b93fd655) strips the sign from the data. Adding `£` on main would give "From ££250". It only makes sense on the T12 branch.
  - **T4b dropped.** `requirePhone`, `tenantFormPolicy` and `BundledTenantFormPolicyAdapter` exist only on `swarm/T4-mxdbammf`. On main the phone is always required by the schema, so there is no server-side gap to fix.
  - **T1b kept, rewritten against main.** On main `submit-inquiry.use-case.ts:78` calls `getProfile` with no try/catch, and the use case already owns the paused wording (lines 83, 91), so the fix is testable without the composition wiring.
- Task file `runs/loop/fix-f.json` (one task, spec 1736 chars; gitignored, stays on disk).
- Checked `pgrep -af "swarms/build.ts"`: none running. Launched `nice -n 19 ionice -c3 node src/swarms/build.ts runs/loop/fix-f.json swarm 0.6 > runs/loop/fix-f.log 2>&1 & echo $!` and waited with `kill -0 <pid>` loops.
- Check: throwaway detached worktrees of clone `main` and of the commit (`/tmp/m3c3main`, `/tmp/m3c3commit`, `node_modules` symlinked), the commit's two changed test files copied into the main one and run, then both removed (`git worktree list` shows none left).

## 2. Task result
| Task | Worktree | Committed SHAs (HEAD last) | Fails on main | Passes on commit | Uncommitted leftovers |
|---|---|---|---|---|---|
| T1b | `swarm/T1b-mxdq1wo4` | 3f203865, **98634745** | 3 failed (data-protection.schema.test.ts) | 68/68 (2 files) | none (`drift`: verifiedSha == headSha, 0 dirty; my `git status` agrees apart from ignored `tests/probes/`) |

Failures on main: "fails closed on a throwing profile read" (no `DATA_PROFILE_UNREADABLE`), "uses INTAKE_PAUSED_MESSAGE for every paused result" (got 'Intake is temporarily paused...'), and "answers 503 (not 500) through the lambda handler" (`expected 500 to be 503`).

My check of the diff against the bug:
- `submit-inquiry.use-case.ts`: `getProfile` is in try/catch. A throw logs `DATA_PROFILE_UNREADABLE tenant=<id>` with no error object, and returns `intake_paused`. Nothing is saved, notified or recorded.
- `INTAKE_PAUSED_MESSAGE` moved into core; all three paused results use it. The entrypoint now imports and re-exports it, so its 503 text is unchanged and cannot drift. (The import sits mid-file under a comment, a small style point.)
- `lambda-inquiry.handler.ts:46` already maps `intake_paused` to 503; the new handler-level test proves a throwing read now gives 503 rather than 500.
- `log-marker-alarm-parity.test.ts` got a `KNOWN_UNALARMED` entry for the new marker.

Tester findings (tester-1; 3 findings, the only tester with any):
- Addressed: the 503-not-500 promise was asserted only at use-case level (the handler-level test was added).
- **Unaddressed:** the one paused sentence says "Please call us instead", but Ark Community Church (`ark-community.ts:452` cio; `contact` at 488-493 has no phone) publishes no phone number. Source read by me via the finding's cited lines only, so **unconfirmed**. It is a wording-choice problem in the spec's own text (I told the builder to keep the entrypoint's text).
- **Unaddressed, documented:** `DATA_PROFILE_UNREADABLE` has no metric filter or alarm (parity list says slice 6 owns alarms). It needs `infra/`, which was out of scope.

## 3. Bugs
Confirmed by me:
- T1b: a throwing `getProfile` gave 500 and a different wording on main (3 tests fail on main, pass on the commit).
- Follow-up premises for T12b and T4b are **not bugs on main** (section 1), confirmed by reading main's data, template and absence of the policy adapter.

Unconfirmed: the church has no phone for "call us instead"; no alarm for the new marker.

## 4. Spend
Worker spend $0.143 (one builder task verified in 2 attempts; tester-1 raised 3 findings; X1 reported `failed/3`). Total this cycle $0.143 against the $1.50 cap and the $0.60 task cap.

## 5. Problems noticed
1. **My mistake, twice:** I launched the swarm in the same command as a Python step that was meant to gate it. The first time the spec was 2369 characters (over the 1,800 limit) and I only saw the printed length after launch. The second time my shortened spec was 1943, the `assert` failed, but `&&`-less chaining still launched with the old file. I killed both PIDs within seconds; each left an empty run directory (`runs/2026-12-07T20-26-55-build-swarm`, `...20-27-13-build-swarm`, only `trace.jsonl` and `rst`) and cost nothing. The third launch used a 1736-char spec, with the launch chained on the script's success.
2. **Follow-ups written against a branch need a base.** Two of three follow-ups (T12b, T4b) cannot be built from main. Either swarm tasks should accept a base branch, or follow-ups should be queued only after their fix branch merges. Harness `src/` untouched.
3. **A tester's finding about the spec's own wording** (no phone for the church) is a spec mistake, not a builder one; the loop has no path to send it back to the orchestrator before the run ends.
4. `outcome.json` summaries still name tasks by `spec`, not `id` (as in cycle 2).
5. The harness reported tester task `X1` as `failed/3` although it produced three findings and a probe; the board status reads as a failure for a successful exploration.
