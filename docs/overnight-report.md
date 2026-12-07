# Overnight report: first swarms on TTech (2026-12-07)

**In one line:** the harness works. A DeepSeek scout swarm found real, ADR-backed gaps for $0.35. Build swarms fixed two of them on local branches, and the repo's own gate verified the fixes. The swarm's advantage over a single worker came from its **tester**, not its builder. In one run, the tester's review led to a fix that prevented a privacy leak, which the solo worker left in. **Total spend: $0.66 of the $2 budget.** Nothing was pushed: all work is on local branches in an isolated clone.

## Setup

- **Harness:** `~/projects/harness`, commits `8669fca`..HEAD. It has a hexagonal core (pull mailbox, task board with an atomic claim, refusal to claim while you have unread mail, a verifier port, a swarm loop with budget, deadline and quiet-swarm stops) and a pi v1.8.0 adapter built from source. Everything was checked on the faux model first: `npm run check`, 22 checks passing.
- **Workers:** `mistral/deepseek-v4-1-flash-1017` (DeepSeek V4.1 Flash), thinking level low. Each has its own ModelRuntime and runs hermetically: no user extensions, skills or context files.
- **Isolation:** the clone is `runs/ttech/clone` (from `~/dev/TTech-project` at `7f34e85c`), with **no remote** and hooks off. Every worker shell runs in **bubblewrap**: no network, `$HOME` and the ssh-agent socket hidden, write access only to the worker's own worktree. File tools are limited to the worktree by a lane policy, and `.env*` files are blocked.
- **Gate (the verifier for build tasks):** stages the worktree. It requires at least one `tests/**/*.test.ts` in the diff, then runs `node scripts/hooks/pre-commit.mjs --check-only`, the changed unit tests, and `vitest related` on the changed source. It commits to the task branch only if all of these pass. A worker's "done" is never taken on its word.

## Runs

| # | Run | Workers | Result | Cost | Time |
|---|---|---|---|---|---|
| 0 | Live smoke test (count ADR files) | 2 | verified, and the answer (81) is correct | $0.012 | 0.2 min |
| 1 | **Scout & Spec swarm** | scout-a, scout-b, critic | 9 candidates; S1, S2 and K1 verified | $0.351 | 6.0 min |
| 2 | Build & Test swarm, round 1 | 2 builders and 2 testers | **all gates failed: harness bug** (see below) | $0.137 | 7.1 min |
| 3 | Solo baseline, round 1 (C5) | 1 | gate failed: same harness bug | $0.015 | 2.0 min |
| 4 | **Build & Test swarm, round 2** | 2 builders and 2 testers | B1, B2, X1 and X2 all verified, first gate attempt | $0.136 | 6.4 min |
| 5 | **Solo baseline, round 2** (C5) | 1 | B1 verified, first gate attempt | $0.011 | 1.6 min |

Cost per worker, round 2 swarm: builder-1 $0.016, **tester-1 $0.068**, builder-2 $0.009, tester-2 $0.044. Testers cost 3–7× as much as builders.

## 1. The shortlist and why these were chosen

The scouts split the ADRs (0001–0043 and 0044–0085, skipping 0086 and 0087 because work on them is in flight). They proposed 9 candidates, and the critic checked each one against the code. In rank order:

| Id | Critic | Size | Candidate |
|---|---|---|---|
| C1 | keep 5/5 | ~20 lines | ADR 0059 AC7: let `.mp3/.m4a/.aac` through the edge static-asset rewrite (`infra/edge/viewer-request.js:25`) |
| C2 | keep 4/5 | ~110 lines | ADR 0080: `projectInquiry` list projection and list-item schemas |
| **C5** | keep 4/5 | ~90 lines | **Fix IPv6 /48 masking in `AuditEventEntity.maskSubnet`** (`2001:db8::1` came out as `2001:db8:::/48`) |
| **C6** | keep 4/5 | ~35 lines | **Presigned media upload expiry: 5 minutes per ADR 0041 §2.2, not 15** (`request-media-upload.use-case.ts:93` passes 900) |
| C8 | keep 4/5 | ~80 lines | Unit tests for DynamoDB transient vs configuration error classification (ADR 0011) |
| C3, C4 | keep 3/5 | ~140–150 lines | ADR 0080 cursor codec and inbox repository port (the critic flagged a mock-parity rule and drift from the ADR's hexagonal layout) |
| C7 | keep 3/5 | ~170 lines | ADR 0039 invite contact binding (a larger change across several layers) |
| C9 | keep 3/5 | ~150 lines | ADR 0059 Sermon and Series entities (two places diverge from the spec) |

Full specs and critiques are in `runs/2026-12-07T00-35-43-scout/shortlist.md`.

**Why C5 and C6:** both are real defects that I confirmed by reading the code before spending anything. C5 is a privacy and data-quality bug with a rich edge-case surface, a good target for a tester. C6 is a small ADR mismatch where the critic had already spotted a trap (the mock adapter uses `Date.now()`, not the injected clock). C1 was the most certain, but it is too trivial to show anything. The swarm took 2 tasks, not 3, to keep it to 4 workers (the limit was under 6).

## 2. Branches, diff size and gate results

All branches are in `runs/ttech/clone`; see `git -C runs/ttech/clone branch`. None exist on GitLab.

| Branch | Task | Commit | Diff | Gate |
|---|---|---|---|---|
| `swarm/C5-mxcjpmmu` (round 1) | C5 | `78d62252` | 3 files, +109 −15 | failed in-run (harness); **passed on re-run after the fix** |
| `swarm/C6-mxcjpmsi` (round 1) | C6 | `d56de786` | 2 files, +32 −3 | failed in-run (harness); **passed on re-run after the fix** |
| `baseline/C5-mxcjpo6r` (round 1) | C5 | `6da2dbef` | 3 files, +98 −13 | failed in-run (harness); **passed on re-run after the fix** |
| `swarm/C5-mxckqllm` (round 2) | C5 | `68a17816` | 3 files, +70 −12 | **passed**, first attempt |
| `swarm/C6-mxckqlrf` (round 2) | C6 | `05f2a4cb` | 2 files, +12 −2 | **passed**, first attempt |
| `baseline/C5-mxckqn56` (round 2) | C5 | `48f71409` | 3 files, +72 −13 | **passed**, first attempt |

Every commit touches only `src/` and `tests/` files.

**The round 1 harness failure:** TTech's `astro check` step installs a pinned checker into `tools/astro-check` during the gate (`npm ci`), and the sandbox has no network, so every `src/**` change failed with `EAI_AGAIN`. **The workers diagnosed this themselves:**
- the solo worker reported `blocked` with the correct root cause and did not claim the work was done;
- the swarm builders told each other and their testers within minutes.

The fix pre-installs the checker in the clone and links it into each worktree (commit "TTech gate: link the pre-installed…"). That is two lines, so I made it directly rather than through pi headless: deviation noted. Round 2 then ran clean.

## 3. Swarm vs baseline (C5, same spec, same gate)

| | Solo baseline (round 2) | Swarm (round 2) | Swarm (round 1, re-gated) |
|---|---|---|---|
| Gate | passed, first attempt | passed, first attempt | passed (after the harness fix) |
| Cost for C5 | **$0.011** | $0.084 (builder $0.016 + tester $0.068) | $0.062 |
| Time | 1.6 min | ~6 min | ~7 min |
| Compressed IPv6 (`2001:db8::1`, `::1`, `FE80::1`) | fixed | fixed | fixed |
| **Input with a prefix** (`2001:db8:abcd:12:3456::1/128`) | **stored with host bits** | **stored with host bits** | **masked to `2001:db8:abcd::/48`** |

I ran the same 10 inputs through all three branches. The two round-2 builds behave identically. **On the bare fix, the swarm added nothing and cost about 8× as much.**

The swarm's value was the tester:
- **Round 1:** tester-1 reviewed the builder's diff before it reported. It flagged a **lint blocker** in the new test and the prefix passthrough, which lets host bits through, contrary to ADR 0040's "never store raw IP addresses". The builder fixed both. That is the only C5 branch that closes the leak.
- **Round 2:** tester-1 raised the same leak, but the builder declined because the spec said to keep passthrough as it is ("per spec, leaving as is"). The tester then recorded it as a Problem/Example/Oracle finding for a human.

So whether the swarm helps depends on how much the builder defers to the spec. Both behaviours can be defended. The scout spec, not the swarm, told it to keep the leak.

## 4. What the testers found (round 2, both accepted by the harness)

**C5 (tester-1, $0.068):**
- **Confirmed** the fix with a 69,214-case randomised IPv6 sweep: valid literals, exactly the first 48 bits kept, idempotent, and consistent with `truncateIp` on the prefix bits. The full unit suite passed (562 files, 6,654 tests).
- **Problem 1 (pre-existing, privacy):** an address that already has a prefix passes through unmasked.
  - **Example:** `AuditEventEntity.create({clientIp:'2001:db8:abcd:12:3456::1/64'})` stores the host bits.
  - **Oracle:** ADR 0040 §2.5.
  - **Reachability:** only an event without `sourceIp`, plus a client-controlled `X-Forwarded-For`, or a direct caller.
  - **Suggested fix:** pass through only if the input is already a /24 or /48 network.
- **Problem 2 (cosmetic):** the output is not RFC 5952 canonical, for example `0:0:0::/48` where `truncateIp` gives `::`. The tester also notes that the commit message's word "canonical" overstates it.
- **Not covered:** real API Gateway and DynamoDB, existing audit rows with old malformed values (no migration), zone-id forms, mutation testing.

**C6 (tester-2, $0.044):**
- **Confirmed** against a real `S3MediaStorageAdapter` with dummy credentials. The decoded POST policy expires in 300 seconds (±5), and `expiresAt` agrees with the policy to within 1 second. A regression probe showed the new test fails on the old code.
- **Problem (latent):** both media-storage adapters still default to `expiresInSeconds ?? 900`, so a future caller that leaves out the argument silently gets 15 minutes again. A probe without the argument produced a 900-second policy.
- **Problem (needs an ADR decision):** `request-document-upload.use-case.ts:54` still passes 900. ADR 0051 says document uploads reuse ADR 0041's presign pattern, so this might be a miss. The builder left it alone because it was out of scope.
- **Noted:** an existing mismatch between the ADR and the code on minimum upload size.
- **Not covered:** live S3, a browser end-to-end upload across the 5-minute boundary, clock skew.

## 5. What not to trust

- **Sample size of one.** Each condition ran once or twice, against the design's minimum of 5 runs. The comparison above is an anecdote, not a measurement.
- **The scout ranking.** The critic is the same model as the scouts. I confirmed C5 and C6 myself; I have not checked the other 7 candidates. C3, C4, C7 and C9 have flaws flagged by the critic.
- **The specs shape the outcome.** The scout spec for C5 told builders to keep the passthrough, which is why the leak survived in 2 of 3 branches. Scout specs need human review before a build.
- **Tester claims I did not re-run:** the 69k sweep, the 6,654-test suite and the S3 policy decode. They are recorded as tool calls in the trace but **I did not reproduce them**. The harness checks only that a tester ran at least 2 shell commands and wrote findings, a low bar.
- **Gate coverage.** The pre-commit gate is scoped by TTech's domain graph, plus the changed and related unit tests. It is not the full CI: no lint, integration or e2e runs. Run `npm run lint && npm run test:unit` before taking any of these branches.
- **Lint.** Round-1 tester-1 found a lint failure that the gate did not catch, which shows the gate is weaker than `npm run lint`.
- **Cost figures** come from pi's per-session stats at Mistral's listed prices (input $0.30/M, output $1.20/M). They were not reconciled against the Mistral invoice.
- **The swarm's own mechanics are unproven at scale.** There were no duplicate claims or livelocks, but with 4 workers and 2 tasks there was little contention to test.

## 6. Suggested next steps for a human

1. Review `swarm/C5-mxcjpmmu` (the one that closes the leak) and `swarm/C6-mxckqlrf`. Run the full lint and unit suite. If good, cherry-pick them into a real branch of TTech yourself.
2. Make two decisions the swarms surfaced: the C6 adapter default and the document-upload expiry (ADR 0051), and the C5 prefix-passthrough rule.
3. Harness: add a lint step to the gate, require testers' key claims to be re-runnable (save their probe commands), and run 5 repetitions per condition before trusting the comparison.

## Where everything is

- Traces and outcomes: `runs/<timestamp>-{scout,build-swarm,build-solo}/{trace.jsonl,outcome.json}`
- Scout shortlist: `runs/2026-12-07T00-35-43-scout/shortlist.md`
- Tasks given to the build swarms: `runs/build-tasks.json`
- Isolated clone and worktrees: `runs/ttech/clone`, `runs/ttech/wt/{swarm,baseline}/…`
