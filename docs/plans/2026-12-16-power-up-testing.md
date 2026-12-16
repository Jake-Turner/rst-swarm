# Power up testing: usage, models, budgets, and a toolsmith for the swarm (2026-12-16)

## The ask

> "we're sitting at 14% monthly usage, with 15 days to go. we're going to need to ramp up quick, this seems like it's under reporting. a) can we get a bigger model to act as orchestrator from the minstral vibe side, soi the harness is self sufficient? b) can we ramp up the limit per worker, $3 is too small for good workers doing things, perhaps make the task dynamic? 3, 5, 10 dollar allowances so the orceestrator can pick? If thats a bad idea and not data driven, ignore it. c) what else can we do to ramp up? Should we add a new project like https://github.com/Adam-420/A-LIMS and do exploration mapping, toolsmithing, etd on it? actually how is toolsmithing a part of this? If MSW wasn't a dependency, could this harness find the use case for it, build it, and start using it to power up risk exploration? how is that loop closed?"

> "take your big reply and write it down, it's gold. I want the orchestrator to look at the testing being done and suggest how to power up testing, by taking a /rst approach to toolsmithing. maybe a skill or poersona or something?"

## The data (runs since 2026-12-14, read at about 12:15 on 2026-12-16)

| kind | runs | shadow cost | median | p90 | max | ended on budget | of those verified |
|---|---|---|---|---|---|---|---|
| harness builds | 30 | $12.00 | $0.24 | $0.69 | $3.00 | 3 | 0 |
| TTech builds | 95 | $39.45 | $0.24 | $0.95 | $2.00 | 4 | 0 |
| explores | 76 | $29.00 | $0.33 | $0.68 | $0.91 | 1 | 0 |

- Every run is DeepSeek V4.1 Flash on the Vibe subscription. The dollar figures are a **shadow price** the harness computes from DeepSeek's list price (`src/adapters/pricing.ts`), not the subscription's meter, so the two will disagree. 14% of the month used at mid-month is roughly 3× headroom.
- Verified harness builds: median $0.21, maximum $0.96.
- 10 of 76 explores ended on the hard-coded 15-minute deadline, including one that had finished its sheet.
- What limits throughput today is not money: 3 TTech slots, one harness build at a time, the 15-minute explore deadline, and PM triage.

## a) A bigger model as orchestrator, on the Vibe side

The subscription also offers **Mistral Large 4** and **GLM 5.3** (flagship class, 1M context, reasoning up to high/max), plus Mistral Medium 3.5 and GLM 5.3 Flash. The harness pins one model for every role (`WORKER_MODEL`) and sets no reasoning level.

Proposal: a model per role. The orchestrator (reads `next_moves`, splits specs, triages review lanes, queues work, runs the toolsmith below) on Large 4 or GLM 5.3; workers stay on Flash. This moves the PM work now done in Claude Code onto the under-used subscription.

Conditions: the orchestrator needs state tools to drive (review lane cs17a–c, queue hold cs22, dispatch order cs18, all in the build queue), and it keeps today's rules: it lands only on integration branches, never main, and the founder judges (P8). Prove it before trusting it: re-run cs17 (the spec Flash failed whole) on GLM 5.3 and compare.

## b) Bigger per-worker budgets: not by default (the data says no)

- 8 of 201 runs ended on their budget and **none verified**: they were thrashing (cs17 spent 89M input tokens and committed nothing), not starved.
- The budget is already per item: the queue runner turns each item's `estCostEur` into its budget, so the orchestrator can already pick.

What the data does support:
1. **Escalate on progress, not by default.** A retry gets a stronger model or twice the budget only when the first attempt made progress (commits, passing tests); a churning attempt gets its spec split instead (as cs17 was).
2. **Explore minutes per charter.** Journey charters get 30 minutes; the 15-minute deadline is the binding limit for explores, not money.

## c) Other ramps

- **More TTech slots:** load sits around 2–6 and the throttle already protects the machine above 10 and 16; 3 → 5 is cheap and reversible.
- **A second harness build lane:** needs a merge lock between lanes (cs23, harness build queue).
- **A-LIMS as a second target:** worth it as a low-priority lane on idle slots. Its value is testing whether the harness generalises to a repo it has never seen (check list, explores, toolsmithing). It is someone else's public repo: explore a local clone only; never push or file issues without the founder.

## How toolsmithing fits: the loop today and its gaps

Today the loop exists, with the PM in it:
- The month-one explore spent 74 commands on portal login and never explored. The PM queued a portal fixture (`pm12-portal-enquiry-fixture`); the re-run then proved the practice cannot see its enquiries.
- RST debriefs request tools directly (`p1-rst-probes-and-photo-corpus`: "Requested by RST PROOF Debrief").

Gaps:
1. Detection is by eye.
2. Explores start from TTech main, so a verified tool cannot help them until it lands (morning pack decision 14).
3. Nothing measures whether a tool helped.

**Could the harness find MSW's use case by itself?** Partly. The signal would be explores spending their commands on auth and backend setup, and "not covered: needs a backend" lines. It would propose "stub the API layer"; whether it picks MSW by name is incidental. The loop closes like this:

1. **Sense:** per explore, how much effort went on setup before the charter's risk was touched, which setup recipes repeat across explores, and the "could not cover because" lines.
2. **Request:** the toolsmith turns a signal into one tool request (below), with the tester as client.
3. **Build:** a testability build whose oracle is the obstacle itself ("this charter's setup takes under N commands").
4. **Stack:** the next explore of that charter runs on main plus the tool's commit.
5. **Measure:** compare the re-run with the run before it (setup share, charter areas reached, findings, deadline hits); record the result in the Vault as a calibration. A tool that moves nothing is deleted.
6. **Land:** a tool that paid goes to lane A of the review sheet.

## The Toolsmith: a persona for the orchestrator

Grounded in *Taking Testing Seriously* ch. 6, pp. 235–237 (notes: `~/.agents/rst/library/taking-testing-seriously-notes.md:341-410`) and the RST appendices on tool-supported testing (`rst-appendices.txt:7164`), paraphrased:

- A toolsmith is a **consultant whose client is the tester**: responds to tester requests, seeks productivity problems, investigates solutions with testers, advocates testability features, curates tools.
- **Small, tactical, near the testing** beats big frameworks; throwaway tools are fine; delete tools that find nothing ("kill your darlings").
- **Testability first:** tools work when the product is controllable and observable; sometimes the right "tool" is a product change (a hook, a log line, a fixture).
- **Tools extend testers; they never judge.** Configuring, generating data, monitoring, parsing logs, providing oracles and visualising are all tool support; evaluation stays with the tester and the founder (`moments/think.md`, "Tools and AI").
- **AI may act as toolsmith, but its tools can hide problems**: test a tool before an explore relies on it.
- **Price the whole list** (design, build, maintenance, interpretation, opportunity cost) before buying speed.

### What the persona reads (mechanised: pure core functions over the runs, no judgement)

- Ledger per explore: commands before the first one that touches the charter's named risk area; errored commands; commands that repeat across explores of different charters (shared setup recipes).
- Debrief sections: "Not covered" and "How good the testing was" lines naming an obstacle.
- Outcomes: deadline hits, verifier refusals and their class, time to first finding.
- Tool inventory: which committed tools (fixtures, probes, sinks) each explore used, from its ledger.

### What it writes: one tool request card per obstacle (judgement: the persona's, approved by the founder)

| field | content |
|---|---|
| client | the charter(s) and tester run(s) that hit the obstacle |
| obstacle | quoted from the debrief or ledger, with the count (for example "74 of 120 commands on login") |
| smallest helpful tool | or the testability change in the product that removes the need |
| throwaway or keep | and why |
| oracle that it helped | measured on the re-run of the same charter |
| cost | estimate, plus what it displaces |
| kill rule | for example "unused by the next two explores of that area, or no change in setup share: delete" |

Cards go into `next_moves` as moves of kind `toolsmith`, ranked with everything else by value and risk; the founder approves or vetoes them like any move. The persona never lands, never ships, and never calls a tool good: the measured re-run and the founder do.

### Where it runs

- **In the harness** (the durable form): a `toolsmith` role with its prompt in `src/swarms/prompts.ts` and a swarm entry that reads recent runs and writes cards, run by the orchestrator after each batch of explores. The signal functions live in `src/core` with tests (P1: the harness computes the signals; the prompt only explains them).
- **Until it exists:** the PM session runs the same review by hand after each explore batch, with this section as its checklist.

## Specs this creates

- **cs25-toolsmith:** core signal functions over ledgers, debriefs and outcomes; the `toolsmith` persona and swarm entry; tool request cards as `next_moves` of kind `toolsmith`; explore rows that may name verified tool commits to stack under them (base = main plus those commits, recorded in the outcome); the before/after measure written to the Vault.
- **cs26-model-per-role:** model and reasoning level per role (orchestrator, toolsmith, worker, tester), escalation on progress for retries, explore minutes per charter, and the replay sandbox built from the same spec as the tester's (five replay refusals today came from the two drifting apart).

## Open decisions for the founder

1. Re-run cs17 on GLM 5.3 as the model trial (cost: within the subscription).
2. TTech slots 3 → 5.
3. A-LIMS as a low-priority second target, after cs25 lands.
