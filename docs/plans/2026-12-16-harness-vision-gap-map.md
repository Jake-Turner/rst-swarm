# Harness vision: where the night of 2026-12-15 leaves us (gap map)

**North star (founder, 2026-12-16):** "a harness we can be proud of, powered by rapid software testing to produce a risk aware, informed descision making machine that understands the true state of the product as we have modeled, knwos the goal, and can tell the testing story both visually and agentically".

That breaks into five properties. For each one: what exists, what the night proved missing, and the next slice. Every gap below was observed on 2026-12-15. None is speculation.

## 1. Understands the true state of the product

- **Have:**
  - the Vault (area notes, open risks, testing depth, obstacles), written automatically by the gardener;
  - the Territory Map's fog of war;
  - the work ledger, which tracks each item's state, run, cost and verdict.
- **Proved missing:**
  - **Risks carry no evidence grade and go stale.** 2 of 10 fix builds found nothing to fix. Photo consent had already shipped (refuted with a commit). Palette was not reproduced, by code reading only.
  - Debriefs grade every finding (proven, code-read-only, weak-oracle, testability), but that grade never reaches the Vault. A risk read from code looks as solid as one proven by a probe.
  - **The model had no area for the mission's own deliverable** (hosted audit report, outreach pack) or for the yes-to-live path. Value-critical fog was invisible.
  - `canonicalSubsystemId` folds unrelated notes together. "Fabricated claims" lands in `portal-and-editor`.
- **Next slice: an evidence-graded Vault.**
  - Each risk records `{status, evidence: proven|observed|code-read|weak-oracle|refuted, lastCheckedRun, lastCheckedAt}`.
  - The gardener copies the debrief's grade.
  - Fog depth is derived from evidence, not from what the tester claims.
  - A risk not re-checked within N runs of its area decays to "stale".
  - Areas are declared in config per project (including mission deliverables), so the fold has fixed targets.

## 2. Knows the goal

- **Have:**
  - portfolio weights, spend shares and mission steps (`harness.config.json` `portfolio`);
  - `value` and `unlocks` on work items;
  - the value chain (memory `ttech-value-chain`).
- **Proved missing:**
  - The mission steps are coarse, and the value chain lives in prose, not data. `next_moves` can't tell "convert" from "retain".
  - The pace planner had run out of goals (it suggested only house work). Waves were hand-written by the PM.
- **Next slice:**
  - Put the value chain in the portfolio config (links, each with its areas and oracles).
  - Score moves by the weakest link's evidence.
  - Derive suggested explores and builds from evidence-graded risks and empty value-chain links, not a static goal list.

## 3. Makes risk-aware, informed decisions

- **Have:**
  - `next_moves`, ranked by weight × value × risk × unlock ÷ cost, with a reason per move;
  - real spend per share;
  - `queue_work`, with refusals enforced in core (cs9).
- **Proved missing:**
  - **The dispatcher ignores the ranking.** It ran every build before any explore, so mission exploration starved until the PM re-queued it at P0. The fix is in the TTech engine: dispatch in `next_moves` order.
  - The ledger got cost and identity wrong in several proven ways (being fixed in cs10).
  - There is no learning from outcomes. Accept rate by kind and frame is computed but feeds nothing.
- **Next slice:**
  - The dispatcher consumes `next_moves`.
  - Reproduce-then-fix becomes the default build template.
  - Outcome rates adjust `value` (the first feedback loop).

## 4. Powered by rapid software testing

- **Have:** charters, Problem / Example / Oracle reports, SBTM split, skeptical debriefs with evidence grades, and P1 enforcement in the verifier.
- **Proved missing:**
  - **The verifier cost us findings.** 3 charters ended failed/4 because the wording gate never names the word it rejects (upstream `vendor/rst`). 2 of 4 mission explores were lost to exact-exit replay of browser commands (cs11 fixes this).
  - **Setup drag of 50–56%.** Testers hand-wire use cases and mocks before they can make one observation. The fix is testability seams in the products: committed probes, a journey composition.
  - The sandbox couldn't run anything in a harness worktree until cs7.
- **Next slice:**
  - The rst gate names what it matched.
  - Replay compares artefacts.
  - Per-area "first-hurdle" kits, so a session starts testing within minutes.

## 5. Tells the testing story, visually and agentically

- **Have:** the Cockpit (map, live pill, health, Notice Board, decision log, next-moves panel), the MCP tools, and the debriefs.
- **Proved missing:**
  - **No view answers RST's three stories:** the product's status, how we know, and how good the testing was. Status is scattered across the Notice Board (501 of 661 cards are Ship-Blockers), the debriefs and the ledger.
  - The PM had to grep run directories to tell the story tonight.
- **Next slice:** a `testing_story(project, area?)` MCP tool and a matching Cockpit panel. Per value-chain link they show:
  - status: problems found, by evidence grade;
  - coverage: areas × quality criteria, with what was not looked at;
  - quality of the testing: obstacles, setup drag, replay losses;
  - what to do next: from `next_moves`.

## Suggested order

1. Evidence-graded Vault.
2. The `testing_story` tool and view.
3. The dispatcher on `next_moves`.
4. Verifier fixes (gate wording upstream; replay is done in cs11).
5. Value chain as data.

Items 1 and 2 are the heart of "understands the true state" and "tells the story". The rest make the decisions follow from them.
