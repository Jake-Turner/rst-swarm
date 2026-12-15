# Agent guide: swarm-harness

Read [`README.md`](README.md) for what this is and how to run it, and [`docs/design.md`](docs/design.md) (P1–P8) before changing behaviour. Proposed extensions and their enforcement status live in [`docs/harness-design-principles.md`](docs/harness-design-principles.md) (P9–P14). This file holds the rules.

## Before you change anything

- **Check the loop state.** [`docs/loop/backlog.md`](docs/loop/backlog.md) says what may be built and its oracle; [`docs/loop/journal.md`](docs/loop/journal.md) says what happened last. Design §7a limits harness growth (a line cap on `src/`, and a share of the day's spend); don't add features outside the backlog.
- **Know what is proven.** The README's "Evidence it works, and its limits" section links every result. Don't describe the swarm as better than the baselines beyond what those documents show, and add new results there when a decision record lands.
- **Verify before claiming.** `npm run check` and `npm run typecheck` must pass. Paste their output when you report; never report done from reasoning alone.

## Architecture rules

- **Hexagonal, even in spikes.** `src/core/` is pure TypeScript: no pi, fs, network or process imports. Anything with a side effect is an adapter behind a port, and every port has a contract test (`test/**/*.contract.ts`) that runs against the fake and the real adapter.
- **The harness enforces coordination; prompts only explain it** (design P1). A new rule goes in code with a test, not only in a prompt.
- **Pull, not push** (P2): agents get unread counts, never message bodies in their turn.
- **A done or exhausted claim is a hypothesis** (P3): only a verifier (gate, rst verifier, self-gate) closes a task.
- **One append-only trace** (P5): new events go through `core/trace.ts`, never a side log.
- **Cost is an output** (P6): count spend with pi's session stats and respect every cap.
- **No example values in prompts** (P7).

## Testing

- Layer A tests run pi on the faux provider: no network, no spend. Add tests there first.
- Live runs (`src/swarms/*`) cost money: set a budget, say the expected spend before you start, and run one at a time.
- Use `node --test`; format with `npm run format` (Biome from `vendor/pi`).

## Safety

- Never read, print or copy credentials (`~/.pi/agent/auth.json`, `.env*`, tokens). Workers run in `bwrap` from an empty environment; keep it that way.
- `vendor/` and `runs/` are not committed. Pin upstream changes in `PI_PIN` / `RST_PIN` with the commit and how it was merged.
- Swarms touch other repos (the TTech clone under `runs/ttech/`) only through worktrees on their own branches. Never push, merge to a main branch, or ship from a swarm; a human reviews and merges.
- Humans own conclusions (P8): reports gather evidence, a person judges.

## Commits

Small commits on a branch, with a message that says what changed and why. Harness changes made by a worker land on `loop/<id>-<stamp>` and are merged into `main` by hand after review.
