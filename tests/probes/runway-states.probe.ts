import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startUi } from "../../src/swarms/ui.ts";

const PASSED = ["served"];

const PNG = Buffer.from("89504e470d0a1a0a", "hex");

function fixture(runsDir: string) {
  const runDir = join(runsDir, "2026-12-13T12-00-56-explore-solo");
  mkdirSync(join(runDir, "evidence", "solo"), { recursive: true });
  writeFileSync(join(runDir, "evidence", "solo", "hero.png"), PNG);
  writeFileSync(
    join(runDir, "outcome.json"),
    JSON.stringify({ reason: "done", mode: "explore", costUsd: 0.01, durationMs: 1, summary: [] }),
  );
  const vaultDir = join(runsDir, "vault");
  const elements = join(vaultDir, "ttech", "product-elements");
  mkdirSync(elements, { recursive: true });
  writeFileSync(
    join(elements, "a.json"),
    JSON.stringify({
      id: "wave-ttech-portal-outlook-1",
      project: "ttech",
      title: "Portal editing",
      updatedAt: "2026-12-13T12:30:00.000Z",
      status: "risks-open",
      sfdpot: {},
      qualityCriteria: {},
      openRisks: [{ id: "hero", risk: "hero photo stale", oracle: "[Claims]", status: "open" }],
      sessions: ["2026-12-13T12-00-56-explore-solo"],
      story: { howIsTheTesting: { depth: "deep", obstacles: [] } },
    }),
  );
  writeFileSync(
    join(runsDir, "queue-state.json"),
    JSON.stringify({
      workers: [{ worker: "vibe-1", project: "ttech", spec: "wave-ttech-portal-outlook-1", activity: "explore" }],
    }),
  );
  return vaultDir;
}

const TICKETS = [
  { id: "SHIP-0101", branch: "feat/queued-one", sha: "aaa1011", state: "queued" },
  { id: "SHIP-0102", branch: "feat/merging-one", sha: "aaa1022", state: "merging" },
  { id: "SHIP-0103", branch: "feat/pipeline-one", sha: "aaa1033", state: "mr_pipeline" },
  { id: "SHIP-0104", branch: "feat/verifying-one", sha: "aaa1044", state: "verifying" },
  { id: "SHIP-0105", branch: "feat/verified-one", sha: "aaa1055", state: "verified" },
  { id: "SHIP-0106", branch: "feat/rejected-one", sha: "aaa1066", state: "rejected" },
  { id: "SHIP-0107", branch: "feat/unknown-one", sha: "aaa1077", state: "unknown" },
  { id: "SHIP-0108", branch: "feat/merged-one", sha: "aaa1088", state: "merged" },
];

function makeDom() {
  const els = new Map<string, any>();
  const el = (id: string) => {
    let e = els.get(id);
    if (!e) {
      e = { id, innerHTML: "", textContent: "", className: "", hidden: false, style: {}, setAttribute() {} };
      els.set(id, e);
    }
    return e;
  };
  return { el, doc: { getElementById: el, querySelectorAll: () => [], addEventListener() {} } };
}

/** Define `served` in the page's own scope, then run one of its renderers. */
function runPage(script: string, served: unknown, tail: string) {
  const code = script.slice(0, script.indexOf("\nrefresh();"));
  const dom = makeDom();
  const fn = new Function(
    "document",
    "window",
    "fetch",
    "setInterval",
    "MutationObserver",
    "requestAnimationFrame",
    "health",
    ...PASSED,
    code + "\n" + tail,
  );
  fn(
    dom.doc,
    { addEventListener() {}, matchMedia: () => ({ matches: false }) },
    () => new Promise(() => {}),
    () => 0,
    undefined,
    () => 0,
    null,
    served,
  );
  return dom;
}

async function main() {
  const runsDir = mkdtempSync(join(tmpdir(), "runway-probe-"));
  process.env.HARNESS_VAULT_DIR = fixture(runsDir);
  const { url, server } = await startUi(runsDir, 0, { readRunway: async () => TICKETS });
  try {
    const graph: any = await (await fetch(url + "api/territory-map")).json();
    const ship = graph.projects.find((p: any) => p.kind === "runway");
    console.log("=== /api/territory-map runway project ===");
    console.log("project name:", JSON.stringify(ship?.name));
    console.log("runway length:", ship?.runway?.length);
    for (const t of ship?.runway ?? []) console.log(" ticket:", JSON.stringify(t));

    const html = await (await fetch(url)).text();
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!;
    const served: any[] = ship.runway;

    const assign =
      "territory = { projects: [{ name: 'ship', kind: 'runway', nodes: [], runway: served }], scouts: [] };";

    const strip = runPage(script, served, assign + "\nrenderRunway();");
    console.log("=== runway strip in the map panel ===");
    console.log("hidden:", strip.el("runway").hidden);
    console.log(strip.el("runway").innerHTML.replace(/<span class="tk">/g, '\n  <span class="tk">'));

    const board = runPage(script, served, assign + "\nfilter = 'runway';\nareaFilter = null;\nrenderBoard();");
    console.log("=== notice board, Runway filter ===");
    console.log(board.el("front").innerHTML.replace(/<article/g, "\n<article"));
    console.log("=== filters row ===");
    console.log(board.el("filters").innerHTML.replace(/></g, ">\n<"));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
}

await main();
