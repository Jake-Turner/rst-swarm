# Ideas (not yet in the design)

## I1. Role swarms: a tester swarm sized by cost (2026-12-07)

**User's note, lightly edited:** swarms can take on roles. (The figure of "16 agents max" was half-remembered and is unverified. Don't rely on it.) Picture a tester swarm split into groups:

- **API attackers.** They probe the API with tools such as curl or Postman, to learn how it behaves under various conditions.
- **API usability through personas.** Different personas read the API the way different humans might. They look for where it is obvious or hard to use, where people would make assumptions or fall back on trial and error, and where the documentation does not explain enough.
- **API-to-UI bridge.** A tester carries information between the API and UI teams. They work out how the API's data pipeline affects component state, and build MSW-style mocked components (Mock Service Worker) to explore it.

**How this maps onto the design:**
- These groups are test charters ([02], [03]) assigned to workers. Each group is a charter family, and the orchestrator debriefs sessions in PROOF style.
- The swarm's output is a three-part testing story, plus bugs and issues as Problem/Example/Oracle reports. A human owns the conclusions (P8).
- Personas match HTSM's usability criteria and the "user" family of FEW HICCUPPS oracles. API attacks match the function, stress and claims techniques. The bridge role matches the data and interfaces parts of SFDIPOT.
- Workers in different groups need to message each other, for example an attacker telling the bridge about a shape change. This is a case for `messaging: mesh` within a group and hub messaging across groups.

**Team size and shape are decided per round, by cost (user, 2026-12-07):**
- **The orchestrator plans each round of testing.** It scopes the round, judges how big it is, and splits a large round by feature. Team size comes from the budget, not a fixed number.
- **A test manager sits between the orchestrator and the testers.** It steers what each tester looks at, using the consistency oracles:
  - comparable products;
  - the world;
  - the product's own history and image;
  - claims made about the product;
  - user desires;
  - purpose and statutes.
  
  It also shares out the heuristics for finding problems across testers, the way a context-driven tester thinks about coverage. Testers report to it, and it debriefs them, removes duplicate findings, and points testers at gaps.
- So the topology is a **hierarchy**: orchestrator, then one test manager per feature or round, then testers. Messaging is hub-style within each team and goes through the managers across teams.

**What this asks of the harness:**
- **Spawning workers mid-run.** The orchestrator, or a manager, creates workers within a budget it was granted. Budgets nest: a manager cannot spend more than it was given.
- **A manager role** with its own tools: assign a charter, debrief, merge findings. It probably runs on a cheaper model than the orchestrator, which is something to test.
- **A coverage view on the board:** which charters, oracles and heuristics have been covered, so the manager can see gaps rather than guess.

**To check before relying on it:**
- Each extra layer adds coordination cost and another place where errors can spread. [05]: a centralised setup amplified errors 4.4×. Compare a manager layer with a flat hub at the same budget before adopting it.
- Make swarm size an experiment variable (charter C4, scaling), rather than assuming a ceiling.
- Cost: with many workers, most of the cost is debriefing at the manager and orchestrator levels, not the work itself. Debriefs need a fixed budget.
- Possible first real target: the waas API. Its UI is the subject of the bridge role.

## I2. Every swarm is a configuration of one substrate (2026-12-07)

**User's note:** the tester-swarm pattern applies to many kinds of work:
- planning swarms;
- development swarms;
- business functions: intelligence, querying, analytics;
- critiques and design sessions;
- bug bashes;
- release gates.

**What they share:** the shape from I1, which is orchestrator → manager per area → workers, sized per round by cost. What changes from one kind to the next is configuration, not code:

| Swarm kind | Work unit (task/charter) | What counts as evidence (P3) | Who closes it |
|---|---|---|---|
| Testing / bug bash | Charter + session sheet | Reproducible Problem/Example/Oracle report | Manager debrief → human (P8) |
| Development | Spec + acceptance check | Passing check (e.g. waas `pre-commit --check-only`) + diff | Orchestrator verify |
| Planning | Question to resolve, options | Sourced claims, costed options | Human decision |
| BI / analytics / querying | Question + data source | The query and its result, reproducible | Orchestrator verify, then human |
| Critique / design session | Artifact + lens (persona, heuristic) | Specific, located critique tied to a lens | Manager merge → human |
| Release gate | Gate criteria | Each criterion checked with evidence, or explicitly disclaimed [03] | Human go/no-go |

**What the harness needs:**
- **A swarm definition file:** roles, each role's model and tools, charter templates, the evidence rule per task type, the topology, and the budget split. The runner, broker, board and trace stay the same for every kind.
- **An evidence check per task type,** in place of the single hard-wired "check passed" rule. This is the hook that keeps every kind honest (P1, P3).
- **A safe default:** every swarm kind ends with a human decision. Planning, gates and critiques especially must not let the swarm decide for the human (P8; "bots cannot accept responsibility" [03]).

**Order of work:** build the substrate on development and testing first, because they have mechanical oracles. Add the other kinds only after their evidence rules are written down.
