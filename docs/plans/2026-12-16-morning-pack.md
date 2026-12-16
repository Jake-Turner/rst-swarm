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

1. **Decided 10:05: £49 pilot only for dental leads.** Build `pm11-dental-pricing-pilot-only` queued held (first out when the build hold lifts), informed by explore `pm11-dental-pilot-convert-explore`. Was: **Dental pricing.** A dental lead sees both the £49 pilot (home page, `/onboard`) and the £349 dental plan (`/onboard?plan=dental`, dental demo). One offer or both?
2. **Dispatcher (TTech engine change), now on the goal.** (a) The engine ran every build before any explore, starving the mission explores until they were re-queued at P0; it should dispatch in `next_moves` order. (b) Its load throttle uses absolute load (>10 gives 1 slot, >16 gives none) on a 20-core machine, so gate bursts drop it to one or zero workers; it should scale with core count. **Update 09:31:** (b) is cosmetic on this machine (16 and 10 on 20 cores are 0.8 and 0.5 per core), so it becomes a portability fix inside the same patch. (a) is cs18 (`docs/plans/control-surface/cs18-dispatch-order.json`, queued after cs17): a pure order function plus a CLI in the harness, and `cs18-engine-patch.md`, a diff you apply to `queue-runner.ts` in TTech-project (this session cannot touch that repo). The rule: your P0 first, then `next_moves` order, then unranked items, so none is dropped (`next_moves` ranked only 8 of 16 waiting items). Open question: its score put a P2 above the P0 mission explores, so the weights ignore your priorities.
3. **rst wording gate (upstream `vendor/rst`).** It rejects a charter report without naming the word it matched; three charters burned all attempts on it. Proposed: an upstream fix, pinned in `RST_PIN`.
4. **Merge `worktree-orchestrate-mcp` into `main` (approved 2026-12-16; needs your paste, since this session cannot run git in the main checkout).** It holds cs1–cs10 (each verified by the self-gate, merged with check and typecheck green) plus the plans. `main` is an ancestor, so it fast-forwards. Swarm work is merged by a human (AGENTS.md).

5. **1Password desktop app is not running (08:37).** Only `1password-mcp` is up, so the SSH agent socket is stale: signed commits and SSH pushes fail. cs11 is verified but cannot merge until 1Password is open again. Signing is your setting, so the loop waits rather than committing unsigned.
6. **Decided 10:05: land A and B; C waits for a look.** Landing is cs21 (land many onto a new worktree, full check once) driven from the cs17 review lane; one-off scripts dropped ("scripts === bad, reusable fixes to the harness == good"). Was: **28 verified TTech builds have no verdict, so none has reached TTech** (including this morning's lockfile and journey testability fixes). One-line answer wanted on `2026-12-16-ttech-review-sheet.md`: land A (testability) and B (no false claims), plus any of C after a look.
7. **Where should a patient's booking confirmation live?** Proven 2026-12-16 (explore `2026-12-16T08-54-56-explore-fc8175`): the dental request confirmation is component state only, with no URL and no storage, so a reload or Back loses the patient's reference. Options: a reference in the URL, an emailed copy, local storage, or accept it. A product call, so no build is queued.

8. **Decided 10:05: hold all TTech builds (3 held, plus the pricing build), cs19 after cs17.** Held by appended inbox rows until cs22 gives the harness hold/release. Build order now cs20, cs21, cs17, cs19, cs23, cs22, cs18, cs13, cs14, cs15. Was: **Fewer checks, chosen by risk, and builds paused until you judge (10:00).** Measured on 85 TTech build traces since 12-14: of 82 failed gate verdicts, about 13 caught a real defect in the change, 33 were the environment (offline lockfile check, terraform not installed, a missing Python module), and 42 were re-reports. Every attempt re-runs the full chain: whole-repo typecheck and lint, and an Astro build plus the WCAG browser suite on any template change. Three of those at once push load past 16, which stops the dispatcher. Spend since 12-14: builds $35.70 and 15.6 h; explores $24.10 and 8.5 h; 62 builds verified, none landed. Proposed: (a) hold new TTech builds and give the slots to mission explores until the review sheet has a verdict; (b) a harness change: each build runs the oracle for the risk it names plus targeted tests, and the full chain runs once, on the integration branch; a missing tool reads "not run", not failed.

9. **Decided 10:55 by the PM (founder: "you decide you're the pm"): released `pm12-alert-has-patient-contact` and `pm12-notifier-config-fails-closed` ahead of the hold;** the other 8 held builds still wait for lanes A+B to land. Was: **Release two Deliver fixes ahead of the build hold? (10:50)** Explore `2026-12-16T10-33-12-explore-feda84` (verified) proved the core promise breaks: the practice's alert email carries no patient contact details, and a tenant-kind lookup fault silently swaps in a mock notifier, so a config error stops every alert. Also proven: an enquiry counts as secured (green panel, 24-hour promise) when the practice was never told; double submits send two alerts. Fixes are queued held (`pm12-*`, 6 items including the portal enquiry fixture and an email sink). Recommend: release `pm12-alert-has-patient-contact` and `pm12-notifier-config-fails-closed` now; the rest wait for lanes A+B to land. The convert explore was lost to the replay bug (cs20) and is re-queued once cs20 merges; its unverified leads: £349 rides on a query parameter and resume drops to £49, /preview names 'Your Business Name' as data controller, cancel terms stated three ways.

## What the night left unfinished

- cs10 (ledger accuracy) was verified at 08:20 but the driver stopped: the merge commit failed because the 1Password signer was locked after wake (`failed to fill whole buffer`), reported as "merge conflict". Merged and pushed by hand on 2026-12-16 (`336cc05`); 613 tests pass, typecheck clean.
- cs11 (browser replay tolerance) and the third charter run (regression check after cs9–cs11) never started; restarted 2026-12-16.
- Two mission explores failed on browser replay (`pm2-audit-report-explore`, `pm3-site-journey-explore`); re-queue them once cs11 lands.
- `pm2-scanclaims-in-gate` failed 4 attempts and r2 failed again: it edited `package.json` (then reported it had not), which runs the networked lockfile check in the offline sandbox. Re-queued as r3 at P0 with a gate fix, `pm7-lockfile-check-only-on-deps` (wave 7).

## Lessons for the loop

- A suspended laptop pauses everything; run overnight sessions under `systemd-inhibit --what=handle-lid-switch:sleep`.
- A merge step must report git's own error, and wait out a signer outage (now: retry every 60s for up to an hour) rather than stop the chain; it stopped twice on 1Password this morning.
- Anything addressed to you must land in a file in the same step, not only in chat: this pack existed only in the conversation.
- Memory: 39 leaked DynamoDB Local test containers (about 6 GB, from `with-dynamodb-local.mjs` runs killed by a signal) drove the OOM killer to kill 1Password at 08:37. Stopped by you at about 08:53; the fix is queued as `pm8-dynamodb-local-no-leak` (P0).
- The TTech dispatcher died at 08:51 with the session that had started it; restarted detached (`setsid`). It should become a user systemd service, and a run killed by its parent should read "interrupted", not "failed".
