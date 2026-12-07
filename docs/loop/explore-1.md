# Exploration run 1: problems that threaten value (TTech/waas)

**Status:** candidates only. Nothing here has been reproduced by Claude yet.

- **Run:** `runs/2026-12-07T09-48-48-explore` (log `runs/loop/explore-1.log`). 4 rst testers, charters in `runs/loop/explore-charters.json`.
- **Cost and time:** $1.003 against the $1.0 budget, stopped by the budget after 10.4 min. That is about $0.10/min for 4 testers.
- **Verifier outcome:** tenancy failed/3, money failed/3, golive claimed/1, visitor failed/2. Why they failed is not yet investigated: check `replay.json` and the verdicts in trace.jsonl. It may be a harness bug, which the §7a rule lets Claude fix straight away.

## Candidate problems (from each tester's `rst/tester-*/findings.md`)

| Area | Problem (tester's claim) | Oracle cited | Repro command |
|---|---|---|---|
| tenancy | The live inquiry Lambda never wires the tenant data-protection profile, so the ADR 0055 special-category controls do nothing on the real intake path: full content is stored, sent and synced to the CRM, and a missing profile does not pause intake. | ADR 0055; UK GDPR Art 9 | in `rst/tester-tenancy/findings.md`; compare `inquiry.composition.ts` with `tenant-publisher.composition.ts` |
| money | A monthly Gift Aid donor's declaration is stored as covering one donation, yet every later monthly payment links to it and is export-eligible. The donor saw HMRC multi-donation wording. | HMRC Gift Aid declaration rules; consistency | `npx vitest run --config tests/probes/vitest.probes.config.ts --maxWorkers=1 tests/probes/giving-widget-submission.test.ts tests/probes/giving-chain.test.ts` (worktree `runs/ttech/wt/explore/money-*`) |
| golive | The domain-drift monitor never reports an apex (ALIAS/ANAME) domain moved away, or a deleted host (NXDOMAIN): both map to `{status:'ok', cname:null}`, and null/null counts as clean. | ADR 0004 A2.2 item 4 | in `rst/tester-golive/findings.md` |
| visitor | The enquiry form requires a UK phone number, so a visitor without one (or with an overseas number) cannot contact the church at all. | user expectation; purpose (the only contact route) | `npx vitest run --config tests/probes/probe.vitest.config.ts tests/probes/visitor-form.probe.test.tsx --maxWorkers=1` (worktree `runs/ttech/wt/explore/visitor-*`) |

Each tester recorded more findings: read every findings.md in full. Their probes live in the worktrees under `runs/ttech/wt/explore/`.

## Next (Claude)
1. Reproduce each claim yourself, sandboxed, and read the code path. Mark each reproduced, not reproduced, or partly.
2. Rank by who it hurts and how badly, then write a plain summary for the user and add a section to the artifact (`read_artifact` first; the local copy is stale).
3. Find out why the reports failed verification, and fix it if it is a harness bug (bug fixes are exempt from the freeze).
4. Budget lesson: 4 testers need about $2 for 20 minutes. Plan the next run at about $0.50 per tester.

## Budget for the next run (user, 2026-12-07)
"I think its worth bumping the budget. if the testers find value."
- **Plan:** once at least 2 of run 1's claims reproduce, run explore 2 at up to $3 (4 testers × $0.75, about 25 min). Each tester starts from its own `not-covered.md`, so it goes deeper instead of repeating.
- **If fewer than 2 reproduce:** keep $1 and fix the charters or the prompt first.
- **Day total:** stays at $10. About $3 is spent so far.

## Reproduction (Claude)

### tenancy: CONFIRMED, a latent defect that blocks go-live
- `src/adapters/inbound/composition/inquiry.composition.ts:114` builds `SubmitInquiryUseCase` without `dataProtection`.
- Every special-category control in `src/core/use-cases/submit-inquiry.use-case.ts:76-95` sits behind `if (this.dataProtection)`: the DPA go-live gate, `DATA_PROFILE_MISSING` fail-closed, minimal handling and the CRM-sync skip.
- ADR 0055 (Accepted) requires this wiring: §Composition row "wires cipher and profile", and slice 1's go-live gate.
- **Impact today: none.** `infra/terraform/runtime-mode.auto.tfvars.json` has `"inquiry": "disabled"`.
- **Impact once live:** switching that one key to `live` would take special-category enquiries (prayer requests, health) unprotected.

### visitor: CONFIRMED as behaviour; whether it is a problem is a product question
- `src/core/schemas/inquiry.schema.ts:7`: `phone: ukPhoneSchema()` is required at the server, so a visitor with no phone, or an overseas number, cannot send an enquiry.
- The rule fits the trades lead forms it came from. For a church's only contact route it shuts people out.

### money: CONFIRMED (core); one detail of the claim was wrong
- `src/components/islands/GivingWidgetIsland.tsx:186` always sends `declarationScope: 'single'`, even when the donor picks Monthly (frequency state at line 132; options at 336-350).
- The schema supports `'enduring'` (`src/core/schemas/gift-aid-declaration.schema.ts:11`), but no client ever sends it.
- Result: a monthly Gift Aid donor's declaration is recorded as covering one donation.
- **Correction:** the "all my donations in that tax year" sentence (line 377) is standard HMRC text for single declarations too, so the wording is not itself wrong.
- **Not yet traced by Claude:** the claim that each later monthly payment is linked to the declaration and export-eligible (tester's probe: giving-chain.test.ts).

### golive: CONFIRMED
- `src/core/use-cases/domain-drift/evaluate-drift.ts:121-131` reports `dns_drift` only when both resolvers return a CNAME and neither matches.
- So an apex on ALIAS/ANAME (no CNAME), or a deleted host (NXDOMAIN, which maps to `ok` with `cname: null`), is never reported.
- ADR 0004 A2.2 item 4 (lines 38, 110) requires apex hosts to compare A/AAAA with `edge.rapidedgedesigns.com`.
- Who it hurts: a customer whose apex DNS was moved away or deleted. Their site goes down, and the daily monitor stays silent.

### Tally
4 of 4 claims confirmed: 3 defects (tenancy, money, golive) and 1 product question (visitor). The condition for the $3 explore budget is met.

## Filed
Written as tasks T1–T4 in TTech: `docs/plans/2026-12-07-explore-1-findings-fixes.md` on local branch `bugs/explore-1` (4bc42dac, worktree `runs/ttech/wt/bugs-explore-1`). Not pushed (no remote).

## Run 2 (`runs/2026-12-07T10-07-33-explore`, $3 budget)
- **Spend and time:** $0.767 in 7.4 min. The run ended "done", with all testers finished, rather than on budget, so the bigger budget was not the limit.
- **Verifier:** tenancy and visitor verified; money failed/3; golive failed/2.
- **Findings:** 24 raised, about 20 distinct, and none repeat run 1. That supports starting each tester from run 1's not-covered list.
- **Reproduced by Claude (5):**
  - £0-setup plans cannot onboard (probe re-run);
  - negotiated price means no subscription (code);
  - the offboard CLI has no cipher and leaves a tenant half-offboarded (probe re-run);
  - editable content is never swept (code, plus the handler's own comment);
  - placeholder text on the agency's live legal pages (code).
- **Filed** as T5–T13 in TTech `docs/plans/2026-12-07-explore-1-findings-fixes.md` (6ec99ca7, ae28c4b5); about 10 leads remain unreproduced.
- **Value per dollar so far:** 2 runs, $1.77, 9 confirmed defects (3 in money, 2 that block go-live).
