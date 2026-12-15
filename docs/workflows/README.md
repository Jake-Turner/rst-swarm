# Lightweight Workflow Model (`rst-swarm`)

Workflows capture **who does what, what they look for, what decision they make, and what can go wrong** — so agents can weigh journeys against each other and find holes *before* building UI or tools.

## Role Split: Product Manager (Human) vs Engineering/QA Operator (Agent)

- **Human (`pm`):** Product Manager & Risk Owner. Assumes product/business risk, reviews evidence (*what we're exploring, where, why, what we found, bugs, plans*), approves irreversible gates (`integration/next` prod ship, outreach, claims/pricing), and retroactively overrides/calibrates agent calls.
- **Agent (`agent`):** Operates the swarm continuously via `rst-swarm` MCP (`swarm_pulse`, `view_territory_map`, `view_notice_board`, `steer_decision`, `ship_lane`), keeps labs/worktrees healthy, runs waves, integrates green work onto `integration/next`, and prepares evidence-backed briefs.

## Authority Tiers
- `autonomous`: Agent acts & logs (briefing only).
- `act-then-ratify`: Agent decides & acts; PM can retroactively **Undo** or **Calibrate** (trains future agent judgment).
- `human-gate`: Agent prepares evidence & stops; PM approves before execution.

## Schema (~25 lines per workflow)
```yaml
id: <kebab-case>
owner: agent | pm
authority: autonomous | act-then-ratify | human-gate
undo: "<how to reverse cleanly, or 'n/a (pre-approved gate)'>"
trigger: "<when this workflow starts>"
goal: "<what success looks like in one sentence>"
steps:
  - look_for: "<evidence or signal needed>"
    surface: "<MCP tool or Cockpit surface>"
    decision: "<concrete call made here>"
watch_outs:
  - "<failure mode, blind spot, or anti-pattern (doubles as RST charter)>"
handoffs_to: [<workflow-id>, ...]
done_when: "<observable exit condition>"
```
