# A-LIMS requirements ledger: requirements as a fluid oracle, behind ports (2026-12-17)

Status: PROPOSED, nothing queued. Written 2026-12-16 evening after a grill with the founder.
Branch: `alims-requirements-ledger` (from `worktree-orchestrate-mcp` @ fb53e6d).
Research it rests on: [`research/09-lims-regulations-and-comparable-products.md`](../../research/09-lims-regulations-and-comparable-products.md) and its notes in `research/09-lims-regulations-notes/`.

## The ask

> "Create a high quality A-LIMS product that satisfies the explicit requirements while being felxible and portable to sell to other labs"

> "this mission is loosely defined right now, so yes the harness should build more "requirements" with the fact they are explicit and not total; implicit requirements will require adam and jake using and expliring with users"

> "all of this should be represented as hexagonal ports and adapotors, with the elements of excellent testing embraced. Requirements are one thing we can look for consistency with, they are a consistency heuristic, as well as explicit requirements. the orchestrator may dynamicallyt decide a requirement as it's discovered, they are fluid."

> PRs on A-LIMS: "Yes, but we must trigger them and ensure we keep them very limited, structural, let adam do the big implementations while we do things like tidy, add scaffolding, steer. we have 13 years of experience from me, and I know how to steer your billions of years of training. Adam is learning, and we shouldn't steel his opportunity to learn and understand. One at a time open maximum, and this should be a behaviour port, as the way we might do this might change"

## Decisions from the grill (founder, 2026-12-16 ~20:40)

| Question | Answer |
|---|---|
| First receiver | Adam's own lab, an ISO 17025 / ISO 9001 lab. GMP, Part 11 and Annex 11 rows are "later, to sell": tracked, not current. |
| Requirement sources | All of: `docs/charter.md` rules, the regulation report, Braindump + GitHub issues, Adam/Jake use notes. Fluid: the orchestrator may add or change requirements as it finds them. |
| "Flexible and portable" | All four: configurable per lab, runs on any platform, validatable anywhere, easy to hand over. |
| Use-note intake | All four channels: notes folder, labelled GitHub issues, chat with the PM, a Cockpit form. |
| Conflicts between sources | Orchestrator settles reversible, in-app conflicts and records why; lab practice, data or compliance become a Question for Adam. |
| Authority over A-LIMS code | Swarm PRs only when a human triggers them, at most one open, structural only (tidy, scaffolding, steering). Adam builds features. A behaviour port. |

These are also in the thread (`~/.agents/threads/harness/bash-input-git-checkout-master.md`, Decisions, 2026-12-16 20:40).

## Why: what 2026-12-16 showed

- 126 runs, **$53.10 shadow price** (computed from DeepSeek's list price in `src/adapters/pricing.ts`; the runs bill to the Vibe subscription, so this is not a meter reading). About $1.70 of it went to A-LIMS.
- Agents read 1.45 billion input tokens and wrote 4.17 million: **about 350 read per 1 written**. One explore tester read 11.8M to write 48k.
- A-LIMS explores: of 12 findings, 2 were filed as reported, 2 were narrowed and filed (#31–#34), and the rest were refuted or held on PM re-run. The verifier (`src/adapters/ttech/rst-verifier.ts`) checks that a cited command exits the same way on replay; it does not check that the output the finding quotes appears in the replay. Probes misused the A-LIMS API (a test id where `reopenTest` takes an index; `status` where it takes `complete: true`) and `tests/support/unseen.ts`, and reported their own errors as product bugs. The PM was the real verifier.
- The regulation report almost died with an auto-removed worktree; it lived only under ignored `runs/`. It is now committed under `research/`.

## The model

### A requirement is a claim with a source, not a truth

RST treats a requirement as one oracle among several (FEW HICCUPPS: Familiarity, Explainability, World, History, Image, Comparable products, Claims, User desires, Product, Purpose, Statutes/Standards; Bolton, [developsense 2012/07](https://developsense.com/blog/2012/07/few-hiccupps)). A row in the ledger says *someone or something claims the product should behave this way*. A problem is suspected when the product is inconsistent with it, and every problem still names its oracle. A row is never "the definition of correct", and a passing check against a row is evidence about that row, not a verdict on quality.

Source → lens mapping (what `hiccups.ts` already tags):

| Source | Lens | Receiver |
|---|---|---|
| `docs/charter.md` rules (54) | Claims (describes code as of 2026-12-13, so also History) | now |
| Report rows citing ISO 17025 (20: AT-2, AT-5, RR-9, RV-4, RV-6, SR-1, SR-5, SR-6, RS-1, RS-3, EQ-1, RP-1, RP-3, RP-4, RP-6, DX-1, VC-4, VC-5, SB-3, SB-4) | Statutes/Standards | now (if Adam's lab is accredited; Q1) |
| Other report rows (GMP, GLP, Part 11, Annex 11 draft) | Statutes/Standards | later, to sell |
| Braindump items, GitHub issues | Purpose, User desires | now |
| Use notes (Adam, Jake, lab users) | User desires, World | now |
| Comparable products (SENAITE, eLabFTW…) | Comparable products | later, to sell |
| Discovered by a tester or the orchestrator | the lens it cites | as the source says |

### The row

```ts
// src/core/requirements.ts (pure)
interface RequirementRow {
  id: string;                    // stable: source kind + source ref, e.g. charter:R5, report:SR-1, note:<file>#<n>
  statement: string;             // the claim, in the source's words where it has them
  source: { kind: SourceKind; ref: string; quote?: string };
  lens: HiccupsLensName;         // from hiccups.ts
  receiver: "now" | "later-to-sell";
  layer: "app" | "env" | "proc"; // from the report; app is testable in A-LIMS alone
  status: "unexamined" | "consistent" | "inconsistent" | "question" | "retired";
  evidence: EvidenceGrade;       // reuse htsm-vault EVIDENCE_GRADES: proven | code-read | weak-oracle | refuted | unknown
  conflictsWith: string[];       // other row ids that disagree with this one
}
```

Rows are never edited in place. Every change is an event (`added`, `restated`, `examined`, `conflict-found`, `settled`, `asked`, `answered`, `retired`) with who (`orchestrator | adam | jake | tester:<run>`), when, and why. The fold of the events is the ledger. Events go through `core/trace.ts`, one append-only trace (P5).

"Fluid" means: the orchestrator may emit `added` and `restated` from what testers find, and `settled` for reversible app conflicts. It may never emit `retired` for a row whose source is a person (Adam, Jake, a use note) or a standard; it emits `asked` instead.

`status` is not a coverage figure. Nothing in this plan computes "% of requirements met" (a construct-validity trap; Bolton, [developsense 2014/09](https://developsense.com/blog/2014/09/construct-validity)). The ledger feeds `testing-story.ts`, which tells per area what we know, how, what we have not looked at, and how good that testing was.

## Ports and adapters

All in the existing style: pure core in `src/core/`, adapters in `src/adapters/`, a contract test per port in `test/**/*.contract.ts` run against the fake and the real adapter.

| Port | Job | Adapters (slice) |
|---|---|---|
| `RequirementSource` | `read(): Promise<SourcedClaim[]>` — claims as their source states them, with a stable ref | fake (S1); `charter-md` (S1); `report-md` (S1); `braindump-md` (S2); `github-issues` via `gh`, label `from-use` (S2); `notes-folder` (S2; chat lands here too: the PM writes a note citing the conversation); `cockpit-form` (S5) |
| `RequirementLedger` | append events, fold to rows | fake (S1); `vault-jsonl` under `vault/alims/` (S1) |
| `ConflictPolicy` | `decide(conflict) → { settle, why } \| { ask, owner, question }` | `adam-or-orchestrator` (S3): settle only when both rows are `layer: app`, the change is reversible, and neither source is a person or standard; else ask Adam |
| `ContributionPolicy` | `may(proposal, state) → { ok } \| { refused, reason }` before any A-LIMS PR | `adam-learns` (S3): requires a human trigger token, open PRs on the repo = 0, kind ∈ {tidy, scaffold, steer}, diff under a line cap; refuses `feature` always |
| `ProbeDriver` | turn a tester's claim into a check that can be replayed | `alims-vitest` (S4): a finding is a vitest file that calls A-LIMS's public API (`src/application/public-api.ts`) and fails; plus the verifier's example-echo rule below |

`ConflictPolicy` and `ContributionPolicy` are ports because the founder said the way will change. Swapping `adam-learns` for another adapter must not touch the core or the swarms.

## Slices

Every slice: faux provider only, **$0 live spend**, `npm run check` and `npm run typecheck` pass with output pasted, one commit per slice on this branch or a `loop/<id>` branch, merged by hand.

**S1 — ledger core and the two document sources.** `src/core/requirements.ts` (row, events, fold, receiver/layer rules), `RequirementSource` + `RequirementLedger` ports, fakes, `charter-md` and `report-md` adapters, contract tests. The `report-md` adapter parses the requirement tables of `research/09-…md` (ID, requirement, source, status, basis, layer).
*Oracle for done:* reading the real A-LIMS clone's charter yields 54 rows with ids `charter:<rule>`; reading the report yields 108 rows, of which 20 carry an ISO 17025 citation and default to `receiver: now`. A test reads the real files, not a hand-written string (thread decision 2026-12-16 16:01).
*Kill rule:* if the charter's rule format cannot be parsed without guessing, stop and ask Adam to mark rules, rather than writing a fuzzy parser.

**S2 — use-note intake.** `notes-folder` (markdown, one claim per bullet, `#req` optional), `braindump-md`, `github-issues` (`gh issue list --label from-use --json`, read-only). Notes folder path in config, outside `runs/`.
*Oracle:* a note dropped in the folder appears as an `added` event with source `note:` and lens User desires; re-reading does not duplicate it (idempotent ids).

**S3 — the two policies.** `ConflictPolicy` and `ContributionPolicy` with the `adam-or-orchestrator` and `adam-learns` adapters, wired into the queue so an A-LIMS build or PR request is refused before a worker starts (P1: the harness enforces, the prompt only explains).
*Oracle:* contract tests cover: a second PR while one is open is refused; a `feature` proposal is refused; no trigger token is refused; a conflict between a charter rule and a use note goes to `asked` with owner Adam.

**S4 — findings that cannot lie about their example.** Two changes:
1. *Example-echo rule* in the verifier: the text a finding quotes as its Example must appear in the replayed output, else `refused: example not reproduced`. Applies to every project, not only A-LIMS.
2. *A-LIMS lab contract* `labs/alims.json` (vitest runner, the clone's `node_modules` read-only) and a brief section: a finding is a failing vitest test through the public API, naming its ledger row id and oracle lens. The verifier runs it on a clean checkout: it must fail, with the quoted message.
*Oracle:* replay today's refuted A-LIMS findings (Vault lessons 2026-12-16 16:58, 17:02, 17:12) through the new verifier; the API-misuse ones are refused. One live A-LIMS explore at **≤ $2 shadow price** after this lands, findings re-run by hand.
*Kill rule:* if precision on that explore is still under 60% (fewer than 3 in 5 findings survive a hand re-run), stop explores and add the "challenge the probe" pass (a second cheap agent tries to make the test pass by changing only the test) before any more spend.

**S5 — the testing story reads the ledger.** `testing-story.ts` takes ledger rows per area; Cockpit shows per area: rows by status and evidence grade, open Questions for Adam, what has not been examined. `cockpit-form` adapter for use notes.
*Oracle:* the MCP `testing_story(project: "alims")` and the Cockpit panel render the same model (as cs15 did).

**S6 — reading less.** Record input/output tokens per agent in the trace and show the read/write ratio on the Cockpit; a per-agent input cap with a fresh-context restart from a short brief (rows under test, public API types, oracle text). Target under 70:1, measured, not assumed.

Order: S1 → S4 → S3 → S2 → S5 → S6. S4 comes second because false findings are the largest cost today; S3 must land before any A-LIMS PR.

## Not in this plan

- No feature builds on A-LIMS. Bigger problems go to Adam as RST-form issues (Problem / Example / Oracle) or `Question:` issues.
- No PR is opened by this work. S3 builds the gate; the first PR waits for a human trigger.
- No requirement coverage percentage, pass rate or score.
- No change to TTech priority. Whether A-LIMS takes run slots ahead of TTech is open (Q4).
- Small tidy noticed, not done here: `hiccups.ts` uses "User Expectations"; the canon retired it for "User desires" in 2014.

## Risks (what could go wrong)

1. **The ledger becomes the oracle.** Victim: Adam's lab users. Testers check rows and stop looking beyond them, so problems no row names go unseen. Mitigation: briefs keep a free charter; the story shows unexamined areas and findings with no row.
2. **The orchestrator invents requirements.** Victim: Adam. Rows added by the orchestrator read as if Adam asked for them. Mitigation: source is always shown; orchestrator rows are `discovered`, never `retired`/settled against a person's row.
3. **The swarm takes Adam's learning.** Victim: Adam. Fixes arrive done, he merges without understanding. Mitigation: `adam-learns` refuses features; steering PRs explain, they do not complete.
4. **Parsing drift.** The charter or report format changes and rows silently vanish. Mitigation: adapters fail loudly on zero rows or unparsable tables; contract tests read the real files.
5. **Misses.** This list was written without watching anyone use A-LIMS. Use notes are the correction.

## Open questions

| # | Question | Owner |
|---|---|---|
| Q1 | Is Adam's lab ISO 17025-accredited, or ISO 9001 only? (Changes whether the 20 rows are `now`.) | Adam |
| Q2 | Which rounding and decision rule does the lab use for pass/fail (ISO 17025 §7.8.6)? | Adam |
| Q3 | Which portability meaning matters for the first outside sale? | Adam, Jake |
| Q4 | Do A-LIMS runs move ahead of TTech for slots? | Jake |
| Q5 | Where should the use-notes folder live so Adam can write to it? | Jake |

## Limits of this plan

Built from the founder's answers, the A-LIMS repo, the regulation report and one day of run data. ISO 17025 clause numbers come from the report; read the standard before using them as oracles. Efficiency gains are inferred from where 2026-12-16's waste sat, not measured; S4's live explore and S6's ratio are the first measurements.
