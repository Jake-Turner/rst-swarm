# The Notice Board & Decision Loop (`rst-swarm`)

> Grounded in James Bach and Michael Bolton's Rapid Software Testing (RST) canon:
> *Braiding the Stories* (2012), *Introducing Thread-Based Test Management* (2010),
> *Pressing the Green Button* (2018), *Four Frames for Testing* (2024–2025), and
> *From Experience Directly to Conference* (2015).

---

## 1. The Core Problem With "Review Queues" and Dashboards

An exploration report is **news**, not a deliverable waiting for sign-off.

When a tool puts an **Accept / Reject** button on a test report:
- It commits the **Pressing the Green Button** trap ([Bolton, 2018](https://developsense.com/blog/2018/12/pressing-the-green-button)): the button hides what the click actually means. Clicking `Accept` on an explore report neither ships code, nor queues a fix, nor records a risk deferral, nor corrects a bad oracle.
- It creates **inbox guilt**: the founder feels forced to click `Accept` just to clear a `Pending (N)` counter — turning active risk assessment into form-filling.
- It leaps over Jerry Weinberg's **First-Order Measurement** (*"What seems to be happening? What should I do now?"* — direct, qualitative, unobtrusive) into second-order dashboards (bug counts, `%` ratios, severity ladders) that obscure the one problem that actually threatens a release ([Bolton, 2012](https://developsense.com/blog/2012/02/braiding-the-stories)).

---

## 2. The Five-Dimension Factorisation

Every piece of testing information and every founder reaction lives in the cross-product of five orthogonal dimensions:

| Dimension | Values | Canon Anchor |
| :--- | :--- | :--- |
| **1. Frame** *(kind of trouble)* | `Intention` (spec/ADR/claim) · `Discipline` (avoidable error/debt) · `Testability` (can't observe/control) · `Realization` (harm in the built product) | [Four Frames Part 4–5](https://developsense.com/blog/2024/12/four-frames-for-testing-part-4-what-the-business-wants-from-testing) |
| **2. Epistemic state** *(how well we know)* | `Corroborated` (reproduced + strong oracle) · `Single-shot / intermittent` · `Hunch / MIP` · `Blind spot` (uncovered or blocked) | [Problem / Example / Oracle](https://developsense.com/blog/2024/02/problem-example-oracle-a-quick-checklist-for-bug-reports) |
| **3. Founder act** *(decision)* | `Act` (fix / seam / spec conference / probe) · `Knot / Defer` (park with trigger) · `Refute` (bad oracle / hallucination) · `Read` (no action needed) | [Conference](https://developsense.com/blog/2015/09/oracles-from-the-inside-out-part-3-from-experience-directly-to-conference) · [TBTM](https://www.satisfice.com/blog/archives/5214) |
| **4. Medium** *(where it lives)* | `Notice Board` (front-page evidence) · `Briefing` (1-page conference) · `HTSM Vault` (living memory) · `Pace & Wave` (budget/queue) · `ShipPort` (shipping lane) | [Braiding the Stories](https://developsense.com/blog/2012/02/braiding-the-stories) |
| **5. Re-entry trigger** *(when it wakes up)* | `Immediate` (blocks ship) · `Next wave` · `On code change` (diff touches paths) · `On milestone` (e.g. outreach batch) | [TBTM: Cut vs Knot](https://www.satisfice.com/blog/archives/5214) |

---

## 3. Five High-Leverage Permutations (The Missing Feedback Loops)

Factoring these five dimensions exposes five concrete engine loops — **none of which require a complex dashboard**:

1. **`Refute` × `HTSM Vault` → Oracle Calibration Loop**
   - When an AI tester hallucinates a bug or applies a weak oracle, refuting it writes a 1-line **calibration note** onto that subsystem in the Vault (*"Not a bug: ADR 00xx explicitly allows Y"*).
   - Future explore prompts inject those calibration notes so the swarm stops repeating the same noise.

2. **`Knot / Defer` × `On code change / milestone` → Self-Waking Risk Register**
   - In Bach's **Thread-Based Test Management** ([TBTM, 2010](https://www.satisfice.com/blog/archives/5214)), threads are rarely "done" — they are **active**, **knotted** (parked at a milestone), or **cut** (abandoned).
   - Deferring a finding **knots** it with a 1-line founder rationale and a wake-up trigger (`paths` or `milestone`). It leaves the Notice Board immediately and resurfaces automatically only when a diff touches those paths or the milestone approaches.

3. **`Blind spot` × `Testability` → Seam-Before-Explore Guard**
   - When the Vault records an active `Testability` obstacle blocking observation of a subsystem (e.g. unstyled preview iframe, missing offline fixture), `Pace & Wave` stops spending budget re-exploring that blind spot and proposes the **seam build first**.

4. **`Intention` × `Execution Queue` → Never Auto-Dispatch Code Workers for Spec Questions**
   - A `Realization` bug can be handed to an autonomous coder; an `Intention` question (pricing, copy claim, ADR trade-off) must never be handed to a blind code worker. It routes to a **Founder / ADR Conference** list.

5. **`Hunch / Intermittent` × `Act` → Cheap Falsification Probe Before Build**
   - Only `Corroborated` findings should spawn a code-fixing branch. `Single-shot` or `Hunch` items route to a narrow, cheap falsification probe (or remain MIP — *Mention In Passing*).

---

## 4. The UI Shape: A Newspaper Notice Board, Not a Dashboard

Replace the "Review Queue with Accept/Reject" with a **Notice Board** modelled directly on Bolton's newspaper metaphor ([Braiding the Stories, 2012](https://developsense.com/blog/2012/02/braiding-the-stories)):

### Above the Fold (First-Order: *"What is happening? What blocks shipping?"*)
1. **Shipping Lane Strip (`ShipPort`)** — only shown when a verified branch/integration branch is ready, or a ship is in flight.
   - *Surfaced control:* **`Ship <branch> @ <sha> →`** (the *only* true green button in the entire app, because shipping is an actual founder decision).
2. **Front-Page Headlines (Bad News First)** — the 1–5 highest-signal findings from recent exploration, each with:
   - Impact-first headline + **Frame** tag (`Realization` / `Intention` / `Discipline`)
   - **Problem · Example · Oracle** + inline screenshot strip (click for depth on demand)
   - *No `Accept / Reject` buttons.* Reading a headline requires zero clicks.
   - *Contextual controls (surfaced only when you want to steer):*
     - `Fix before ship` *(corroborated Realization/Discipline → queues build)*
     - `Spec conference` *(Intention → parks for founder/ADR)*
     - `Probe deeper` *(single-shot/hunch → cheap falsification)*
     - `Knot / Defer…` *(1-line rationale + wake-up trigger → clears from front page)*
     - `Refute oracle…` *(1-line correction → Vault calibration)*
3. **Sidebar: Testing Obstacles & Blind Spots (Level 3 Story)**
   - What slowed the swarm down or remained uncovered, grouped by canonical subsystem.
   - *Surfaced control:* **`Build seam →`** (queues a `Testability` build and pauses blind re-exploration of that area).

### Below the Fold (Continuation & Live Pulse)
- **Live Swarm Pulse:** what workers are running right now, elapsed time, rough daily spend (inquiry metric, not a KPI).
- **Subsystem Threads (TBTM):** the 3–5 canonical subsystems per repo (folding per-run `wave-*` sprawl), showing thread state (`Active` · `Knotted` · `Blocked by testability`) and **Depth on Demand** (full PROOF Debrief + raw evidence behind a single click).

### Explicitly Forbidden (Anti-Dashboard Rules)
- **No `Pending (N)` inbox counter on explore reports** — news is read, not cleared.
- **No `Accept / Reject` buttons on explore reports** — only real acts (`Ship`, `Fix`, `Build seam`, `Knot`, `Refute`).
- **No `%` Investment Mix KPI bars or "51 open risks" defect counters** — define what blocks a ship and count to one.
- **No mandatory multi-field forms** — every steering action takes at most one click + an optional 1-line human note.

---

## 5. The Live Territory Map (Geography, Not KPIs)

Bach manages threads in a **living mind-map** ([TBTM, 2010](https://www.satisfice.com/blog/archives/5214)), and Bolton calls for a **blink test** where cheap visualisation lets you read the shape of risk and uncovered ground in seconds ([EuroSTAR Trip Report Part 3](https://developsense.com/blog/2010/12/eurostar-trip-report-part-3)). A **map** is first-order observation (*where is the fire, where is the fog of war, where are the scouts?*) — the opposite of a second-order KPI dashboard.

### Deterministic SVG Graph (Zero Heavy Dependencies)
Rendered live from the HTSM Vault + `queue-state.json` + `ShipPort` (structured left-to-right or radial territory layout — never a jittering force-directed hairball, and respecting `prefers-reduced-motion`):

- **Territory Nodes:** `Project → Canonical Subsystems` (folding `wave-ttech-outlook-*` sprawl into real areas: e.g. `Portal & Editor`, `Public Sites & Demos`, `Outreach & Billing`, plus `ShipPort Runway`).
- **Four Visual Channels (3-Second Blink Test):**
  1. **Knowledge / Fog of War (Node Fill):** dashed pale (*black box / untouched*) → light (*skimmed*) → solid (*deeply explored*) → hatched wall (*blocked by Testability*).
  2. **Risk & Frame Satellites:** red beacon (*active `Realization` threat*), amber (*`Intention` / `Discipline`*), muted knot (*deferred with wake-up trigger*), shield (*calibrated oracle*).
  3. **Live Swarm Activity:** each active Vibe worker in `queue-state.json` appears as a live scout tethered to the subsystem it is currently exploring or building on, with elapsed time.
  4. **Shipping Runway (`ShipPort`):** verified branches sit on the runway edge with the single green control: `Ship <branch> @ <sha> →`.
- **Map ↔ Notice Board Coupling:** clicking any node on the map filters the Notice Board beside it to that subsystem's headlines, inline screenshots, obstacles, knotted deferrals, and contextual controls.

