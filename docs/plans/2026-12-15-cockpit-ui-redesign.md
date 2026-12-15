# Spec: `rst-swarm` Cockpit UI Redesign — Round Earth Mind Map, Attention Cards & Value-First Pacing

**Date:** 2026-12-15
**Status:** Proposed (awaiting founder approval)
**Repo:** `/home/esp/projects/harness`
**Supersedes UI section of:** `docs/decision-loop.md` (§4–§5 visual layout; preserves all 5 RST feedback loops & API contracts)

---

## 1. Problem Statement & Root Cause of Previous Regression

The previous UI iteration (`0026259` / `b806a77`) regressed from a scannable, colour-coded Command Center into a high-cognitive-load text wall across all three tabs:

1. **Tab 1 (`Notice Board`):**
   - **Flat pink list instead of a spatial model:** Six identical pink-striped `blocked` rectangles with 6 red dots (`••••••`) gave zero signal about *where* risk sits (surface vs subterranean), *how* product factors connect, or *what* needs attention first.
   - **Newspaper wall of text:** 440-character bold headlines, 500-character Examples, 500-character Oracles, and 6 raw grey buttons per item competed at identical visual weight.
   - **Broken 3-column overflow:** The right-hand `"Testing Obstacles & Blin..."` pane clipped off the viewport and dumped unformatted `·`-joined paragraphs.
2. **Tab 2 (`HTSM Vault`):**
   - **Session-sprawl dot spreadsheet:** 21 raw session titles (`Explore [Data]: ...`, `Testability #1: ...`) leaked in as fake "subsystems" (plus cross-project leakage of `Portal Editing` into `jobfind`), rendered as a green/white dot matrix (`● ○ ● ○`) that powers no concrete decision.
3. **Tab 3 (`Pace & Wave`):**
   - **Blending cells & buzzword pillboxes:** Identical off-white cells topped with raw internal tuples (`large · explore · ttech · realization · surface`) in a single blue pillbox, and raw local file paths (`plan: /home/esp/Downloads/...`) as body copy — hiding the **actual founder value** of running each item.
   - **Text-only discipline mix:** Spend breakdown shown as 4 pale grey pills instead of an at-a-glance proportion chart.

---

## 2. Design Foundations: Information-Heavy Systems + RST Canon

This redesign borrows proven patterns from high-density operational interfaces (SRE observability, incident triage, product analytics) while strictly honouring Bach & Bolton's Rapid Software Testing canon:

| Reference Discipline | Concrete Pattern Adopted | How It Applies Here |
| :--- | :--- | :--- |
| **SRE Topology Maps** *(Datadog Service Map, Kiali, Honeycomb)* | **Spatial graph left + triage stream right + slide-over drawer.** Never dump stack traces inline in the feed; show *where* trouble is and *how* upstream layers leak downstream. | **Left:** Interactive Round Earth Mind Map showing Bedrock → Subterranean → Surface layers and leak arcs. **Right:** 3-line Attention Cards. **Drawer:** Full Example, Oracle, screenshots & secondary acts on click. |
| **Shneiderman's Visual Information-Seeking Mantra** | **"Overview first, zoom and filter, then details-on-demand."** | Overview = Round Earth Mind Map + SFDIPOT fog petals. Zoom/filter = click any node, petal, or project pill. Details-on-demand = slide-over inspection drawer & collapsible Wave `Details`. |
| **Product Analytics & Linear / Stripe UI** | **Restrained semantic colour on a calm neutral canvas.** Off-white canvas (`#f4f6f9`), crisp white elevated cards (`#ffffff`), 4px semantic left-accent stripes, visual encodings for ratios. | Replaces blending cells and monochrome walls with instant <1s visual scanning: Crimson = Ship-Blocker, Amber = Testability Wall, Indigo = Exploration/Spec, Emerald = Clear/Runway. SVG Donut + Burn Bar for budget & mix. |
| **Edward Tufte — Data-Ink Ratio & Small Multiples** | **Every pixel carries signal; kill chartjunk and boilerplate.** | Kills the 21-row dot spreadsheet and the `large · explore · ttech · realization · surface` buzzword pillboxes. Replaces them with 7 radial SFDIPOT fog petals per canonical area and plain-English Value lead lines. |
| **Bach's Round Earth Test Strategy** *(satisfice.com, 2018)* | **Concentric spheres** — Bedrock (trusted platform) → Subterranean (controlled API/seam "submarines") → Surface ("where people live", widest arc because *risk grows toward the user*) + dynamic data-flow arcs. | Gives the Territory Map immediate semantic meaning: you see whether an issue is a **surface user harm**, a **subterranean seam/data bug**, or a **testability blind spot** blocking visibility underground. |
| **Bolton's Four Frames & First-Order Observation** | **No vanity `%` coverage ladders or defect-count leaderboards.** Colour encodes *kind of trouble*, not a fake pass/fail score. | Petals show **Fog / Wall / Risk / Clear** — never a fake "78% covered" KPI. Decisions remain typed founder acts (`Fix before ship`, `Build seam`, `Knot / Defer`, `Refute oracle`, `Probe deeper`). |

---

## 3. Hexagonal Architecture: Pure ViewModel Boundary (`src/core/`)

To prevent raw AI debrief paragraphs, session-slug sprawl, or local file paths from ever bleeding into HTML again, all presentation shaping lives in a **100% pure TypeScript ViewModel module** (`src/core/cockpit-viewmodel.ts`, zero `node:fs` / `http` / DOM imports):

### 3.1 Canonical Folding & Cross-Project Hygiene
- `foldToCanonicalArea(project: string, rawSlugOrTitle: string): string | null`
  - Maps all `wave-*-outlook-*`, `Explore [X]: ...`, and `Testability #N` slugs into the **3–4 canonical product areas** per repo:
    - **`ttech`:** `Portal & Editor` (surface), `Public Sites & Demos` (surface), `Outreach & Billing` (surface), `Core & Platform` (subterranean)
    - **`harness`:** `Swarm & Decision Loop` (surface), `MCP & ShipPort` (subterranean), `Sandbox & Probes` (subterranean)
    - **`house`:** `CLI & Ops` (surface), `Cloud & API` (subterranean), `Edge & MQTT` (subterranean)
    - **`jobfind`:** `Pipeline & UI` (surface), `Scoring & Storage` (subterranean)
  - **Cross-project leak guard:** If a vault file under `jobfind` matches a `ttech`-only area (e.g. `Portal Editing, Roles & Act-As`), return `null` so it is excluded from `jobfind`'s map and Vault views.

### 3.2 Cognitive-Budget Text Shaping
- `summarizeHeadline(raw: string, maxChars = 90): string`
  - Strips internal prefixes (`Explore [Data]:`, `Explore [Time]:`, `[Claims]`, etc.).
  - Breaks cleanly at a sentence, clause, or word boundary ≤ 90 characters with `…` — **never** emits raw length suffixes like `...(440)`.
- `translatePaceValue(item: PaceWaveItem): { headline: string; valueLine: string; details: { planRef: string; scope: string; oracles: string[] } }`
  - Produces a scannable **plain-English value statement** (≤ 120 chars) explaining *what customer risk is retired or what shippable capability is unlocked*, moving raw file paths (`/home/esp/Downloads/...`, `docs/plans/...`) and oracle lists into the collapsed `details` object.

### 3.3 Round Earth & SFDIPOT Petal Model
```ts
export type RoundEarthRing = "bedrock" | "subterranean" | "surface";
export type SfdipotFactor = "Str" | "Fun" | "Dat" | "Int" | "Pla" | "Ope" | "Tim";
export type PetalState = "fog" | "wall" | "risk" | "clear";

export interface RoundEarthNode {
  id: string;
  project: string;
  title: string;
  ring: RoundEarthRing;
  petals: Record<SfdipotFactor, PetalState>;
  riskCount: number;
  wallCount: number;
  activeScouts: Scout[];
  /** Explicit upstream -> downstream leak/dependency links (node ids). */
  connectsTo: string[];
}

export interface DisciplineMixSlice {
  kind: "explore" | "build" | "audit" | "polish";
  label: string;
  eur: number;
  pct: number;
  color: string;
}
```
- **Petal state precedence** for each `(canonicalArea, SfdipotFactor)`:
  1. `"risk"` (Crimson) — at least one open Realization/Intention finding in this factor.
  2. `"wall"` (Amber dashed) — an active testability obstacle blocks observing this factor.
  3. `"clear"` (Emerald) — explored in at least one session with no open risk or wall.
  4. `"fog"` (Misty slate) — untouched / unexplored.

---

## 4. Screen-by-Screen Specification (3 Tabs)

### Global Chrome & Visual Tokens
- **Palette:**
  - Page canvas: `#f4f6f9` (cool light slate so white cards pop cleanly)
  - Elevated card surface: `#ffffff` with `1px solid #e2e8f0` and subtle shadow `0 1px 2px rgba(15,23,42,0.05)`
  - Primary ink: `#0f172a` (contrast > 14:1), secondary ink: `#475569` (contrast > 7:1 WCAG AAA)
  - Semantic accents (left border + soft tinted badge only — never full-bleed saturated blocks):
    - **Ship-Blocker / Risk (`realization`):** `#dc2626` (tint `#fef2f2`)
    - **Testability Wall (`testability`):** `#d97706` (tint `#fffbeb`)
    - **Exploration / Spec (`intention` / `explore`):** `#4f46e5` (tint `#eef2ff`)
    - **Clear / Build / Runway (`discipline` / `ship`):** `#059669` (tint `#ecfdf5`)
    - **Polish:** `#e11d48` (tint `#fff1f2`)
    - **Fog:** `#cbd5e1` (tint `#f8fafc`, dashed stroke)
- **Top Navigation Bar (single compact 52px row):**
  - Brand (`rst-swarm`) · 3 Tabs: **`Territory & Attention`** | **`Vault Memory`** | **`Pace & Wave`** · Live Swarm Pulse pill (`Idle` or `N scouts active` with subtle indicator) · `Refresh`.
- **Responsive & Overflow Invariant:**
  - Maximum **2 columns** on any tab; collapses cleanly to 1 column below `1024px`.
  - `overflow-x: hidden` never hides content — `document.documentElement.scrollWidth <= document.documentElement.clientWidth` MUST hold at both `1440×900` and `1024×768`.

---

### Tab 1: `Territory & Attention` (Default — Replaces Notice Board + Clipped 3rd Column)

**Layout:** 2-pane split (`52%` Left / `48%` Right on desktop, `gap: 20px`, `padding: 20px`).

#### Left Pane: Interactive Round Earth Mind Map (SVG)
- **Header:** Project switcher pills (`TTech` · `Harness` · `House` · `Jobfind`, defaulting to `TTech`) + compact legend (`Fog` · `Wall` · `Risk` · `Clear` · `Scout`).
- **SVG Concentric Canvas (`viewBox="0 0 640 520"`, scales cleanly):**
  - **Center Core (Bedrock):** Soft slate disc labelled with the project's trusted platform bedrock (e.g. `AWS · CloudFront · Astro · DynamoDB` for TTech).
  - **Inner Ring (Subterranean — *"Submarines"*):** Subterranean canonical areas (`Core & Platform`, `Cloud & API`, `Edge & MQTT`, `MCP & ShipPort`).
  - **Outer Ring (Surface — *"Where People Live"*):** User-facing areas (`Portal & Editor`, `Public Sites & Demos`, `Outreach & Billing`).
  - **Curved Leak / Relationship Arcs:** Subtle Bézier connectors linking subterranean areas to the surface areas they feed (e.g. `Core & Platform → Portal & Editor`, `Core & Platform → Public Sites & Demos`).
  - **7 Radial SFDIPOT Petals around each Node:** Small colour-coded wedge/pill petals (`Str · Fun · Dat · Int · Pla · Ope · Tim`) arranged radially around each node circle. You immediately see **where fog is concentrated** (e.g. pale misty wedges on `Pla / Ope / Tim`).
  - **Active Scout Ring:** Animated pulse ring (`prefers-reduced-motion: reduce` disables animation) around any node currently being probed.
- **Direct Manipulation:**
  - Click a **node** → highlights node and filters the Right Pane to that area.
  - Click a **Fog petal** → opens a compact inline popover: *"Unexplored fog: [Area · Factor]"* with 1-click **`Send scout →`** (queues a targeted explore wave item).
  - Click a **Wall petal** → filters Right Pane to that area's Testability Wall card with **`Build seam →`**.
  - **Shipping Runway strip** pinned neatly below the SVG (only shown when tickets exist, e.g. `SHIP-0046 · mr_pipeline · feat/integration-testability-palette-2026-12-14`).

#### Right Pane: Colour-Coded Attention Cards (Progressive Disclosure)
- **Filter bar:** `All` · `Ship-Blockers` · `Testability Walls` · `Spec Questions` · `Runway` (with clean counts, e.g. `Ship-Blockers (4)` — clicking an area on the map adds a dismissible `Area: Portal & Editor ×` filter chip).
- **Strict 3-Line Card Ceiling (no walls of text):**
  - **4px semantic left border** (Crimson / Amber / Indigo / Emerald) on crisp `#ffffff` card.
  - **Line 1:** Tinted frame badge (`SHIP-BLOCKER` / `TESTABILITY WALL` / `SPEC QUESTION`) + crisp 1-line headline (≤ 90 chars).
  - **Line 2:** Compact metadata chips (`Portal & Editor` · `Surface` · `3 screenshots` · `Oracle: Product Consistency`).
  - **Line 3:** **1 primary action button** (`Fix before ship` for Realization, `Build seam` for Wall, `Spec conference` for Intention) + **`Inspect →`** button.
- **Slide-Over Detail Drawer (`Inspect →`):**
  - Opens smoothly from the right (`width: min(560px, 92vw)`, `Escape` or backdrop click closes).
  - Shows full **Problem**, **Example**, **Oracle**, **Screenshots** (clickable lightbox + per-image feedback input), and secondary founder acts: **`Knot / Defer…`** (with required wake trigger), **`Refute oracle…`** (with required calibration note), and **`Probe deeper`**.

---

### Tab 2: `Vault Memory` (Kills the 21-Row Dot Spreadsheet)

Replaces the session-sprawl table with **3 human-readable memory sections** (filterable by project pill at top):
1. **Knotted Deferrals** *(Amber-accented cards)* — Each deferred risk with its 1-line headline, founder rationale, and highlighted **Wake Trigger** (`paths:` / `milestone:`).
2. **Oracle Calibrations** *(Indigo-accented cards)* — Each `Refute` rule you recorded so you can verify what constraints are being injected into future scout prompts.
3. **Testability Seam Backlog** *(Teal/Amber-accented cards)* — Deduplicated tool/observability gaps surfaced by tester coaching debriefs, each with a 1-click **`Queue seam →`** button.

---

### Tab 3: `Pace & Wave` (Visual Budget + Value-First Cards)

#### Top Visual Strip (2-card horizontal grid)
1. **Budget Burn Card (Left):**
   - Subscription name (`Mistral Vibe Subscription`) + clean status pill.
   - **Horizontal visual progress bar** showing spent vs remaining (`€240.56 remaining · 17 days left`), with a marker for daily target (`€14.15/day`) vs today's planned wave (`€14.00`).
2. **Discipline Mix Card (Right):**
   - **Deterministic SVG Donut Chart** (`120×120`, zero external chart libraries) showing exact spend proportions:
     - **Explore** (`#4f46e5` Indigo) · **Build** (`#059669` Emerald) · **Audit** (`#d97706` Amber) · **Polish** (`#e11d48` Rose).
   - Crisp right-hand legend with colour dot, label, `€` amount, and `%`.

#### Value-First Wave Cards
- **Header:** `Today's Wave` + **`Approve & Queue Wave (€14.00)`** primary CTA button.
- **Cards (separated on `#f4f6f9` canvas with 4px type-coloured left border — ZERO buzzword pillboxes):**
  - **Top Row:** Clean **Project badge** (`TTech` / `Harness` / `House` / `Jobfind`) + **Work Type badge** (`Explore` / `Build` / `Audit` / `Polish`) + **Ring tag** (`Surface` / `Subterranean`) + **€ Cost** right-aligned in tabular-nums.
  - **Title:** Crisp action title (≤ 90 chars).
  - **Value Line (prominent):** Plain-English outcome (*"Retires dental mobile/PECR risk before Batch 1 outreach"* or *"Builds offline photo-library & consent guard for ADR 0089"*).
  - **Footer Row:** Collapsible **`Details ▸`** toggle (reveals `planRef`, `scope`, `oracles` only when clicked) + single **`Queue`** button.

---

## 5. Verification Gate (Mandatory Before Merge)

No merge or "done" claim without all 4 passing:

1. **Pure Core Unit Tests (`test/core/cockpit-viewmodel.test.ts`):**
   - Verifies canonical folding of 21+ raw session slugs into 3–4 areas per project and rejection of cross-project leaks (`Portal Editing` dropped from `jobfind`).
   - Verifies `summarizeHeadline` ≤ 90 chars with zero `(440)` artifacts.
   - Verifies SFDIPOT petal precedence (`risk > wall > clear > fog`) and `computeDisciplineMixDonut` totals/percentages.
   - Verifies `translatePaceValue` never exposes raw `/home/...` file paths on the card surface.
2. **UI Adapter Contract Tests (`test/swarms/ui-notice-board.test.ts`):**
   - Extracted `<script>` compiles via `new Function(...)`.
   - All existing endpoints (`/api/state`, `/api/territory-map`, `/api/vault`, `/api/pace`, `/api/decision/knot`, `/api/decision/refute`, `/api/image-feedback`, `/evidence`) remain backward-compatible for the `rst-swarm` MCP server.
3. **Harness Full Suite:**
   - `GIT_CONFIG_GLOBAL=/dev/null npm run format && npm run typecheck && npm run check` (0 diffs, 0 TS errors, 100% tests passing).
4. **`agent-browser` Multi-Tab, Multi-Viewport Visual Gate:**
   - Capture and visually inspect **6 screenshots**: all 3 tabs (`Territory & Attention`, `Vault Memory`, `Pace & Wave`) at **both `1440×900` and `1024×768`**, plus the slide-over Detail Drawer open.
   - Assert `document.documentElement.scrollWidth <= document.documentElement.clientWidth` on every tab at both viewports (zero horizontal clipping).
   - Human-consumption check: can a founder spot fog concentration, top ship-blocker, and wave value in <2 seconds per tab?
