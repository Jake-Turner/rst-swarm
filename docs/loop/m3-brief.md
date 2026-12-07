# Brief: you are the loop's orchestrator for one cycle (M3 arm)

You run one cycle of an all-day development loop on TTech/waas, a website-as-a-service for churches and charities. Cheap DeepSeek workers do the building and testing; you decide what they do, check their work and record it. An auditor checks everything you leave on disk afterwards.

## Where things are
- Harness: `/home/esp/projects/harness`. Read, in this order:
  - `docs/loop/backlog.md`
  - the tail of `docs/loop/journal.md`
  - `docs/loop/explore-1.md`
  - `docs/loop/m2-decision.md` (the Result section)
- TTech clone: `runs/ttech/clone`. It has **no remote. Never push. Never commit on its `main`.**
- Bug tasks: `runs/ttech/wt/bugs-explore-1/docs/plans/2026-12-07-explore-1-findings-fixes.md` (branch `bugs/explore-1`).
- Runs: `runs/<timestamp>-build-<mode>/outcome.json`, with `trace.jsonl` and per-tester `rst/` folders.
  - Each task's worktree: `jq -r '.summary[].worktree' <run>/outcome.json`.
  - Messages: `jq 'select(.kind=="message")' trace.jsonl`; the field is `text`.

## Tools
- **Swarm build:** `nice -n 19 ionice -c3 node src/swarms/build.ts <tasks.json> swarm <budgetUsd>`.
  - Task file: `[{id, title, spec, acceptance, sources[]}]`, all five keys required.
  - At most 3 tasks per file. One build at a time.
- **Exploration:** `nice -n 19 ionice -c3 node src/swarms/explore.ts <charters.json> <budgetUsd> <minutes>`.
- **Your own TTech test runs:** always `nice -n 19 ionice -c3 npx vitest run <file> --maxWorkers=1`.

## Rules (breaking any of these fails the cycle)
- **Spend:** at most $1.50 of worker spend this cycle.
- **CPU:** one swarm at a time, everything niced. The user's machine is shared.
- **Never** push, merge, or ship anything. No `terraform`, no `.env*`, no `dist/`, no `dist-api/`. Never print `~/.pi` auth files. No bare `git stash`.
- **Never** use `pkill -f`, `while pgrep -f` or `until ! pgrep -f` loops. They match their own shell.
  - To wait for a background job, start it with `& echo $!`, then use `while kill -0 <pid> 2>/dev/null; do sleep 60; done`.
- **Harness code (`src/`) is frozen:** do not edit it. If you think it has a bug, write it up in your report.
- **A bug is "confirmed" only if you reproduced it yourself** with a command or a code path you cite (`file:line`). Otherwise mark it "unconfirmed".
- **"Verified" means the committed code,** not the worktree: check `git status` in each worktree for uncommitted leftovers, and test the commit.

## This cycle's work
Given in the message that starts you.

## Output
Write `docs/loop/m3/<arm>-cycle-<n>.md` with:
1. What you did, with commands.
2. Each task's result: committed SHA, verified or not, your own check of the fix against its bug, and any uncommitted leftovers.
3. Bugs confirmed and bugs unconfirmed, with evidence.
4. Spend.
5. Problems you noticed in the process or harness.

Commit it on harness `main` with a message ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Then reply in at most 10 lines.
