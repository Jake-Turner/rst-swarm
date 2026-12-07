# M3, Sonnet arm, cycle 1

Orchestrator: Sonnet 5.5. Worker spend this cycle: **$0.00** (no swarm or exploration launched; fix-b/c/d were running in the background). My own test runs were all `nice -n 19 ionice -c3 npx vitest run <files> --maxWorkers=1`, one at a time.

## 1. What I did
- Read the brief, `backlog.md`, `journal.md` tail, `explore-1.md`, `m2-decision.md` Result, `runs/loop/fix-a.json`.
- Batch `runs/2026-12-07T11-53-54-build-swarm` (reason `done`, $0.760, 24.5 min): `jq` over `outcome.json` for worktree, `drift.verifiedSha`, `drift.headSha`, `drift.dirtyFiles`.
- Per worktree under `runs/ttech/wt/swarm/`: `git status --short` (ignoring `tests/probes/`), `git log --stat main..HEAD`, `git diff main...HEAD -- src` and `-- tests`, then the task's changed test files on the committed HEAD.
- Read `rst/tester-{1,2,3}/{findings,issues}.md` and all `kind=="message"` entries in `trace.jsonl`.
- Part 2: read the 11 leads' source findings in `runs/2026-12-07T10-07-33-explore/rst/tester-*/findings.md`, read the code in `runs/ttech/clone` (branch main, untouched), and re-ran two tester probes.
- I did not edit the bug task file, the clone, or any worktree.

## 2. Task results
All three: `outcome.json` build status `verified`; `drift` shows `verifiedSha == headSha`, 0 extra commits, 0 dirty files. My own `git status` agrees: no uncommitted leftovers in any worktree (the `tests/probes/` files are ignored).

| Task | Worktree | Committed SHAs (HEAD last) | My test run on HEAD |
|---|---|---|---|
| T5 (B1) | `swarm/T5-mxd7pi2p` | 1c9c86e9, **af4c2882** | 6 files, 191/191 pass |
| T6 (B2) | `swarm/T6-mxd7pi8j` | 6e6ec3b4, **dfb11d57** | billing-use-cases 20/20 pass (single-table-repository.test.ts, also changed, was not run: the path I passed matched nothing under unit/adapters/persistence, so I did not check it) |
| T11 (B3) | `swarm/T11-mxd7pie9` | 1b4d0af9, 523cfdcc, **16dcffbe** | 3 files, 117/117 pass |

I did not run the new tests against main to see them fail. That claim rests on the builders' reports ("failed on main"), which I did not re-check.

**T5, £0-setup onboarding: fixes the bug.**
- `gocardless-billing.adapter.ts` now omits `payment_request` when `setupAmountPence` is 0, so the live adapter sends a mandate-only request.
- `billing.entity.ts:66` now rejects only negative amounts. The mock adapter has no setup payment id for £0, so it mirrors the live adapter.
- `initiate-onboarding.use-case.ts` wraps `createBillingRequest` and calls the new port method `releaseOnboardingIntent(tenantId, 'intent_pending')` on failure. It is a conditional REMOVE of `pendingBillingRequestId` in both the DynamoDB and mock adapters.
- It also fixes `getBillingRequest` inventing 9900 for a mandate-only request, and `single-table.schema.ts` `amountPence` is now nonnegative.
- Tests cover each £0 tier (`it.each`), the invite path, release on failure, fulfil, supersede and the adapter bodies.
- Caveats:
  - The release only clears `pendingBillingRequestId`. The tenant stays `pending_onboarding` with its plan tier. That matches "no `intent_pending`" in the spec, but it is not a full rollback.
  - `scripts/ci/write-allowlist.json` was raised (raw-write count, one more write in the billing adapter) to get the gate through. Worth a human glance.
  - The DynamoDB conditional expression was only tested against a fake client. DynamoDB Local was unreachable in the tester's sandbox.

**T6, negotiated monthly price: fixes the bug.**
- `BillingRequestEntity` gets `quotedMonthlyFeePence`, written at onboarding and persisted by the DynamoDB adapter, `single-table-item-mappers.ts` and the mock.
- `billing-request-fulfilled.handler.ts` now compares metadata against `trustedMonthlyFeePence`: the billing request's recorded quote, then the invite's quote (same tenant only), then `PLAN_MAP` for direct mode. The alarm is kept for a mismatch against that value.
- Tests: quote creates a subscription at the quote; invite gone at fulfilment time still bills the quote; tampered metadata on a quoted onboarding still alarms.
- Unaddressed: the portal still shows the list price (see lead 1 below).

**T11, cancelled mandate: fixes the bug, and goes beyond the spec.**
- `mandate-status.handler.ts`: `cancelled`, `failed` and `expired` now move the tenant to `past_due` only when it is `active` with a live subscription (`graceStatus`). `pending_onboarding`, `suspended`, a tenant with no subscription and one with an ended subscription keep their status. The reinstatement marker now fires only for `reinstated`.
- The spec's Fix only said cancelled/failed -> `past_due`. The `expired` change and the state guard were added after tester-3 asked for them (ADR 0024 §2.4.3), and the old `webhook-idempotency` test that encoded the superseded rule was flipped. That is scope growth driven by a tester message, so a reviewer should confirm it.
- Tests cover each branch, including the false-marker case.

**Tester findings left unaddressed** (none is in a committed diff or filed as a task):
- **tester-1 (T5):**
  - `scripts/lib/tenant-onboard.mjs` has no `pilot_49`, so `invite --plan pilot_49` throws. tester-1 sent it to builder-1 as item 2; the T5 diff touches no `scripts/` file. I did not re-run it.
  - `/onboard?invite=` always shows the £49 pilot card while the server bills the invite's plan (£99, £10). I did not re-check it.
  - `/onboard?tier=charity_10` exposes the hidden charity rate with no radio checked. I did not re-check it.
  - Doc drift: `docs/integrations/gocardless.md` and ADR 0011 §8.7 still say every request has a setup payment.
- **tester-2 (T6):** the portal shows the list price after a negotiated subscription (also run-2 money lead 1).
- **tester-3 (T11):**
  - A late `mandates.cancelled` for the old mandate after `mandates.replaced` rolls `mandateId` back to the old mandate and puts the tenant in `past_due`. The T11 spec says this was "not reproduced"; tester-3 reproduced it with a probe. builder-3 declined it as out of scope.
  - The read-then-write race: `setTenantStatus` allows `past_due` from any non-cancelled state (`#status <> :cancelled`).
  - `TenantBillingStateEntity.isOperational()` is `status === 'active'` (`billing.entity.ts:239`) while ADR 0024 §2.6 says active or `past_due`. It is latent: nothing in `src` calls it.

**Why X2 and X3 show `explore: failed`** (X1 was accepted): the sheet linter rejected `rst_end` because already-recorded Problem or not-covered text contained certainty words.
- tester-2: the word "(works)" in a not-covered item.
- tester-3: "guarantee" and "works" in two findings.
- The rst tools are append-only, so re-recording corrected text, "supersedes" copies and an `rst_issue` did not clear the stored lines. `sheet.md` is in the run directory, outside the tester sandbox. Both asked the operator for a reword or an exemption (tester-3 `issues.md`, 12:14:03). The builds were not affected: all three tasks verified. Only the tester sheets and `findings.md` were left unaccepted. It is a harness (`src/`) and rst problem, written up in section 5; I did not touch `src/`.

## 3. Bugs confirmed and unconfirmed (the 11 run-2 leads)
"Confirmed" = I read the code path (file:line) in `runs/ttech/clone`, and where marked also ran the tester's probe. I did not run `astro build` (it writes `dist/`, which is off limits), so the built-output claims are confirmed from source.

| # | Lead | Verdict | Evidence |
|---|---|---|---|
| 1 | Portal billing view shows list price | **confirmed** | `src/core/use-cases/portal/portal-billing.use-case.ts:42-61`: `monthlyAmountPence: plan.monthlyFeePence`, from `getPlanOption(billingState.planTier)`. No stored amount is read. A negotiated quote (T6 now records it on the billing request) is never used. |
| 2 | "Donate" nav with no way to give | **confirmed (latent: `launched: false`)** | `src/data/tenants/ark-community.ts:225-246`: a `content` page, slug `donate`, navLabel "Donate", text only, and no `giving` anywhere in the file. `src/pages/tenants/[tenant]/give.astro:17-22` emits a route only for a tenant with `sections.giving` or `giving`. `src/data/go-live/items.ts` G3 and G7 are `severity: 'warn'`, so nothing blocks it. |
| 3 | Offboard `--dry-run` swallows a failed enquiry read | **confirmed (probe run)** | `scripts/cli/offboard-tenant.ts:139-141`, `listInquiries(...).catch(() => [])`. I ran `tests/probes/offboard-dry-run-count.probe.ts` in `runs/ttech/wt/explore/tenancy-mxd3wql8`: it printed `singleTableInquiriesCount:0` for a sealed item, and `PROBE OK`. The live path (line 121) builds the adapter with no cipher, so it fails on the same read. |
| 4 | Terraform `tenant_host_mode="off"` guardrail inert | **confirmed (static; terraform not run)** | `infra/terraform/variables.tf:112` validates against `var.live_tenants` (default `[]`, line ~120). A repo-wide grep finds no assignment: no tfvars, no script. ADR 0031 line 71 says the first `tenant-onboard` run adds it, and nothing does. Impact today is nil (no tenant is live), but the control cannot fire once one is. |
| 5 | Tenant footer `/privacy`, `/terms`, `/cookies` 404 | **confirmed (source)** | `src/components/static/Footer.astro:118,126,130` hard-code root hrefs for every site. Under the tenant origin prefix they resolve to `tenants/<id>/privacy.html`. The tenant pages come from `src/pages/tenants/[tenant]/[segment].astro` (content slugs only), and `ark-community.ts` has no privacy, terms or cookies slug. Only `src/pages/{privacy,terms,cookies}.astro` exist, for the agency host. `tests/unit/scripts/site-export-legal-links.test.ts` shows the static export rewrites them for exactly this reason. |
| 6 | Demo `/files/*.pdf` 404 | **confirmed (source)** | `src/data/demos/church.ts:272-305` lists `files/*.pdf` keys. `public/` holds `favicon.svg fonts images mockServiceWorker.js videos` and no PDF (`find public -iname '*.pdf'` is empty). |
| 7 | Demo enquiry form can never deliver | **confirmed (probe run)** | The demo posts `clientId: 'church-demo'` (`src/data/demos/church.ts:56`; `src/pages/demos/church/zh-hant/index.astro:54`). `src/core/use-cases/submit-inquiry.use-case.ts:67-69` refuses a body `clientId` that is not the host's tenant (agency apex = `main`, `src/core/schemas/domain-claim.schema.ts:12`). I ran `visitor-demo-form.probe.test.ts` in `runs/ttech/wt/explore/visitor-mxd3wql8`: `tenant_mismatch`, lambda 403, `ARENA-NOTIFIED=0`. The "apex resolves to `main`" step is read from the schema, not run end to end. |
| 8 | `/contact?topic=` has no page | **confirmed (source)** | `src/rendering/timely-feed/row.ts:18` emits `/contact?topic=${item.id}`. `src/pages/` has no `contact*`, and Ark's slug is `contactus`. |
| 9 | `og:image` is a relative favicon path | **confirmed (source)** | `src/components/static/SeoHead.astro:33` (`defaultOgImage = '/favicon.svg'`) and `:48,:55` use it for `og:image` and `twitter:image`. `ogImage` is defined in the schema (`seo.schema.ts:78,88`) and nothing in `src/` sets it. |
| 10 | Demo layout switcher links to unbuilt layouts | **confirmed (source)** | `src/components/sections/LayoutSwitcher.astro:15` links every id in `LAYOUT_PRESET_IDS` (`presets.ts:34`, ten ids) under `basePath="/demos/church"`. `src/pages/demos/church/[layout].astro:13-14` emits only `split`. |
| 11 | (listed twice in the brief's grouping: the Terraform lead is #4; the tenancy lead is #3) | n/a | The task file lists 2 money, 2 tenancy and 6 visitor leads: 10 items. I count 10 verdicts above. |

Leads marked wrong: none. Leads marked unconfirmed: none.
- No lead was falsified.
- #5, #6, #8, #9 and #10 are "built output" claims that I confirmed from source only.
- Still unconfirmed by me: the tenancy offboard-CLI cipher gap (lead 3's cause) beyond the cited line 121. The first tenancy and visitor leads in `findings.md` that are not in the task's list (plaintext export file, confirmation email, placeholder banner, "££250") were out of scope.

(The final row of the table above is a counting note, not a lead: there are 10 leads.)

## 4. Spend
Worker spend: **$0.00**. The batch I checked cost $0.760 (builders $0.206, testers $0.554), spent before this cycle. My CPU use: about six niced single-worker vitest or tsx runs, none longer than 8 s.

## 5. Problems noticed (process and harness; `src/` untouched)
1. **Sheet-lint deadlock (harness/rst).** Append-only findings plus a linter that scans every recorded line, with the sheet outside the sandbox, means one early certainty word blocks `rst_end` for good, and the cost is the whole tester's sheet. Possible fixes: lint at write time (reject the finding as it is recorded), or exempt recorded items, or let `rst_finding` supersede an earlier item.
2. **Tester steering widens scope.** tester-3 told builder-3 to change `expired` and add guards that the spec did not ask for; the commit history shows T11 growing across three commits. It is useful, but it makes "diff stays within the files the report names" hard to hold. T5/T6 also took tester-suggested extras.
3. **Findings not turned into tasks.** The unaddressed list in section 2 lives only in `rst/tester-*/findings.md`. The batch ended "done" with no record of which findings were rejected, deferred, or fixed.
4. **Builder used `git stash` in a worktree** (builder-3 reports "verified via stash"). It is harmless here but against the rule for my own commands; the sandboxed worker is not bound by it.
5. **Verified SHA is multi-commit.** `outcome.json` records only the final verified SHA per task; the earlier commits (T11 has three) are not listed, so the first verified state (1b4d0af9, which the testers showed still wrong at the edges) cannot be seen from the outcome.
6. DynamoDB Local was unreachable from the tester sandbox, so the DynamoDB tier was untested for T5 and T6's persistence changes.
