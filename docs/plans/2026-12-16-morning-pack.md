# Morning pack, 2026-12-16

Recovered from the night of 2026-12-15 (the session was `/clear`ed after the laptop suspended at 00:04 and woke at 08:15). Facts below come from the transcript, the dispatch log and git; decisions are yours (P8).

## Your standing asks (verbatim, 2026-12-15)

- "start orchestrating the harness via mcp while I watch" and "take notes of how long this is taking, how easy it is to use, how clear the mission is".
- "concentrate on fixing the harness, the way to orchestrate it, and how to most efficiently manage this agentic system with myself having a live dashbaord".
- Priorities: TTech is the business, the harness is the value deliverer, other projects are novelties (memory `portfolio-priorities`).
- "act like the project manager", "review the risks we're exploring, the risks we know, and chose where to build/explore next".
- "expand on that list of values for ttech, do your own assessment of where the value is" (done: memory `ttech-value-chain`, Vault knot).
- "take what you've learnt and put it in the vault for next time" (done: six knots/refutes in the shared Vault).
- Goal: "keep going for 7 hours, and don't stop refining, queuing the integration branch, and exploring/building the harness and ttech".
- North star: see `2026-12-16-harness-vision-gap-map.md`.

## Decisions only you can make

1. **Dental pricing.** A dental lead sees both the £49 pilot (home page, `/onboard`) and the £349 dental plan (`/onboard?plan=dental`, dental demo). One offer or both?
2. **Dispatcher (TTech engine change), now on the goal.** (a) The engine ran every build before any explore, starving the mission explores until they were re-queued at P0; it should dispatch in `next_moves` order. (b) Its load throttle uses absolute load (>10 gives 1 slot, >16 gives none) on a 20-core machine, so gate bursts drop it to one or zero workers; it should scale with core count.
3. **rst wording gate (upstream `vendor/rst`).** It rejects a charter report without naming the word it matched; three charters burned all attempts on it. Proposed: an upstream fix, pinned in `RST_PIN`.
4. **Merge `worktree-orchestrate-mcp` into `main` (approved 2026-12-16; needs your paste, since this session cannot run git in the main checkout).** It holds cs1–cs10 (each verified by the self-gate, merged with check and typecheck green) plus the plans. `main` is an ancestor, so it fast-forwards. Swarm work is merged by a human (AGENTS.md).

## What the night left unfinished

- cs10 (ledger accuracy) was verified at 08:20 but the driver stopped: the merge commit failed because the 1Password signer was locked after wake (`failed to fill whole buffer`), reported as "merge conflict". Merged and pushed by hand on 2026-12-16 (`336cc05`); 613 tests pass, typecheck clean.
- cs11 (browser replay tolerance) and the third charter run (regression check after cs9–cs11) never started; restarted 2026-12-16.
- Two mission explores failed on browser replay (`pm2-audit-report-explore`, `pm3-site-journey-explore`); re-queue them once cs11 lands.
- `pm2-scanclaims-in-gate` failed 4 attempts and r2 failed again: it edited `package.json` (then reported it had not), which runs the networked lockfile check in the offline sandbox. Re-queued as r3 at P0 with a gate fix, `pm7-lockfile-check-only-on-deps` (wave 7).

## Lessons for the loop

- A suspended laptop pauses everything; run overnight sessions under `systemd-inhibit --what=handle-lid-switch:sleep`.
- A merge step must report git's own error, and should retry once after a signer failure, rather than stopping the chain.
- Anything addressed to you must land in a file in the same step, not only in chat: this pack existed only in the conversation.
