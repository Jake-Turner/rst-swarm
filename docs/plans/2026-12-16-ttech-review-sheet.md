# Review sheet: 29 verified builds with no verdict (2026-12-15 to 2026-12-16 09:00)

Every build below passed its self-gate in the sandbox (the change size is the gate's own `git` count). None has a verdict in `engine/decisions.jsonl`, so none has reached TTech's integration branch: the night's value, and this morning's two velocity fixes, sit on `baseline/*` branches. Landing tool: `node src/swarms/land.ts <runId> --repo <TTech repo> --branch <integration branch>`.

**Basis of the recommendation:** title, scope, size and attempts only; I have not read the diffs. The "look" rows are where reading the diff matters. You judge (P8).

**Verdict 2026-12-16 10:05 (founder): land A and B now onto one integration branch; C waits for a look.** **Landed about 12:05 on `integration/2026-12-16-ab`** (morning pack decision 17): 14 landed plus one fix-up, route integrity reverted for a rebuild, four lane-B rows conflicted (rebuild from main after the merge). The branch awaits your review and merge. Landing goes through cs21 (`land.ts --many`) from the Cockpit review lane (cs17), not a one-off script.

## A. Accept: testability and gates (low product risk, speeds every later run)

| Build | sha | attempts | change |
|---|---|---|---|
| pm7-lockfile-check-only-on-deps | 0bf72330 | 1 | 3 files, +126 |
| pm6-onboarding-journey-harness | 415a324f | 1 | 2 files, +425 |
| pm8-dynamodb-local-no-leak | 3f41a0cb | 1 | stops the container leak that OOM-killed 1Password |
| pm2-gocardless-onboarding-fixture | b425bfea | 2 | 2 files, +323 |
| pm1-dental-submit-path-tests | d833f415 | 1 | 2 files, +200 |
| pm1-portal-committed-probes | b3ba5b01 | 1 | 3 files, +411 |
| pm3-site-route-integrity | 1ff4eb24 | 3 | 15 files, +463 (wide: skim) |

## B. Accept: no false claims to a prospect or customer (MISSION value)

| Build | sha | attempts | change |
|---|---|---|---|
| pm1-dental-data-controller-claim | 77257724 | 2 | 2 files, +60 |
| pm2-fake-reviews-beside-prospect | a8e37be5 | 1 | 5 files, +139 |
| pm2-unmeasured-perf-claim | e5349133 | 1 | 5 files, +150 |
| pm5-claims-gate-on-drafts | c0a56d4e | 1 | 2 files, +151 |
| pm5-greeting-city-placeholders | 5bebdc75 | 1 | 4 files, +133 |
| pm5-demo-fake-city | 35f40d67 | 2 | 9 files, +69 |
| pm2-mobile-disclaimer-truncated | 7eb0482d | 3 | size not recorded |
| pm5-unreachable-not-secure | 0332fc0a | 1 | 3 files, +106 |
| pm5-draft-discarded-defect | e3037708 | 1 | 2 files, +59 |
| pm5-unconditioned-load-time | 60434366 | 1 | 5 files, +158 |
| pm9-demo-fetch-failure-fake-success | 5eeb503e | 4 | size not recorded |

## C. Look before accepting: money, compliance or wide behaviour

| Build | sha | attempts | change | why look |
|---|---|---|---|---|
| pm6-direct-mode-unbounded-charge | 8d7f8162 | 1 | 16 files, +299 | billing path; ADR 0039 condition |
| pm2-pricing-single-source | 908ec593 | 1 | 7 files, +171 | touches the dental pricing decision (morning pack 1) |
| tt-fix-pecr-ctps-and-corporate-gate | 59929aa7 | 3 | size not recorded | PECR compliance |
| tt-fix-back-to-live-tightened-floor | 277e6b46 | 1 | 6 files, +228 | live-site behaviour |
| tt-fix-shared-cta-footer-across-verticals | b513b37d | 2 | 10 files, +308 | every vertical |
| pm1-colours-deactivated-operator | 4eff66a3 | 2 | 7 files, +390 | portal roles |
| pm1-dental-touch-targets | 4af28a26 | 1 | 4 files, +152 | visual; check screenshots |
| pm7-scanclaims-in-gate-r3 | e08e33c3 | 1 | 24 files, +191 | asked for gate wiring, touched 24 files: likely copy the new gate flagged; read which pages changed |
| pm6-pipeline-past-built | c41f3233 | 1 | 5 files, +404 | ADR 0052 prospect state machine |
| pm6-send-no-delivery | e77c25fd | 3 | size not recorded | outreach send and its lock; MISSION never-auto-send |
| pm10-one-eligibility-rule-fail-closed | 5fcf2f61 | 3 | size not recorded | one eligibility rule, fails closed; changes who can submit, so look first |
| pm9-booking-validation-one-channel | dd19640b | 4 | size not recorded | booking form shows validation one way; changes the patient form |
| pm9-booking-refusal-and-reset-state | be5a752e | 1 | size not recorded | booking refusal and reset state; patient-facing |
| pm9-booking-hyphenated-mobile | 25e9345c | 1 | size not recorded | hyphenated UK mobiles accepted; patient-facing |
| pm10-eligibility-evidence | 7d3d84c9 | 1 | size not recorded | name suffix alone no longer proves corporate status (PECR) |
| pm10-retention-honours-tenant-policy | 72d6c115 | 4 | size not recorded | patient data kept per the tenant's retention policy (GDPR) |
| pm10-triage-eligibility-column | ecc29b95 | 1 | size not recorded | export shows legal form, source, eligibility |
| pm10-clientid-not-a-tag | 1a1b55ab | ? | size not recorded | see run |
| pm10-rejected-confirmation-not-success | f28ec98e | 2 | size not recorded | a rejected enquiry no longer shows a success confirmation; patient-facing |
| pm12-notifier-config-fails-closed | 952efac1 | 1 | size not recorded | a tenant-kind lookup fault no longer silently mocks practice alerts (released ahead of the hold, decision 9) |
| pm12-alert-has-patient-contact | 013aab1e | 1 | size not recorded | the practice's enquiry alert carries the patient's contact details (released ahead of the hold, decision 9); patient data in email, so look |
| pm13-sensitive-row-not-published | 7ba33c97 | 1 | size not recorded | sensitive schedule rows kept off public sites (safeguarding; released ahead of the hold, decision 10) |
| pm12-portal-enquiry-fixture | 7f6340cd | 2 | size not recorded | testability: portal fixture with tenant, staff session and one enquiry (decision 12); belongs in lane A |

## E. Verified after the A+B integration (2026-12-16, 11:40–13:00): next integration batch

| Build | sha | lane | why it matters |
|---|---|---|---|
| pm14-form-no-success-on-error | d5400225 | B (no false claims) | a patient never sees 'Request received' on an error |
| pm14-portal-shows-enquiries | 03f646ad | look | the practice sees its enquiries in the portal (tab, list, CSV, unread) |
| pm11-dental-pricing-pilot-only (-rw) | a3d3cbc0 | look (money) | dental leads see the £49 pilot only, also via ?plan=dental |
| pm12-duplicate-submit-one-alert | 979acc5d | look | two identical submits make one enquiry and one alert |
| pm12-email-sink-and-fault-builder | 7ea07dcc | A (testability) | in-memory email sink and fault builder for Deliver tests |
| pm13-offboard-removes-inquiry-lookup | f4d4180e | look (GDPR) | offboarding removes INQUIRY_LOOKUP pointers; queue shows 'failed' only because the runner restart reaped it, the run verified |
| pm13-article17-erase-complete | 37206917 | look (GDPR) | an Art 17 erase masks every identifying field; same reap note |

## D. Other projects (novelties: lowest priority)

tb-house-wire-recorder-edge-fakes (1cde7ba), tb-jobfind-folder-fixture-writer-r2 (8ecc551), tb-jobfind-heading-format-seam-r2 (aefcefd).

## What I need

A one-line answer: "land A and B", plus any of C you accept after a look. I then land them onto one integration branch in run order, run TTech's full gate on the result once, and report the conflicts (if any) and the gate output; shipping it stays yours.
