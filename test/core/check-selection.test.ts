import assert from "node:assert/strict";
import { test } from "node:test";
import { CHECKS, checksForRisks, selectChecks } from "../../src/core/check-selection.ts";

/** A tracker change as the gate sees it: the source file and the unit test beside it. */
const TRACKER = ["src/pages/tracker.astro", "tests/component/tracker.test.ts"];

test("selectChecks: an .astro change runs targeted tests and file-scoped checks, defers the full build", () => {
	const s = selectChecks({ files: TRACKER });
	for (const id of ["targeted-unit", "syntax", "lint-changed"] as const)
		assert.ok(s.run.includes(id), `${id} must run: ${s.why.join(" | ")}`);
	assert.ok(s.deferred.includes("astro-build"), "a full Astro build waits for integration");
	assert.ok(!s.run.includes("astro-build"));
	assert.ok(
		s.why.some((w) => w.startsWith("astro-build: deferred")),
		"why says why each deferred check waits",
	);
});

test("selectChecks: an accessibility risk runs wcag on the same .astro change", () => {
	const s = selectChecks({
		files: TRACKER,
		risks: ["the form's labels and contrast fail WCAG for screen reader users"],
	});
	assert.ok(s.run.includes("wcag"), s.why.join(" | "));
	assert.ok(!s.deferred.includes("wcag"));
	assert.ok(!s.run.includes("astro-build"), "a risk about accessibility does not ask for a full build");
});

test("selectChecks: a copy-only change to another page kind runs no page audit", () => {
	const s = selectChecks({ files: ["src/styles/base.css"] });
	assert.deepEqual(s.run, ["targeted-unit", "related-unit", "syntax", "raw-writes"]);
	for (const id of ["wcag", "astro-build", "astro-check"] as const) assert.ok(s.deferred.includes(id));
});

test("selectChecks: an oracle about accessibility selects wcag too", () => {
	assert.ok(selectChecks({ files: TRACKER, oracles: ["a11y tree of the booking form"] }).run.includes("wcag"));
});

test("selectChecks: a package.json change with no dependency risk still selects lockfile", () => {
	const s = selectChecks({ files: ["package.json", "tests/unit/pkg.test.ts"] });
	assert.ok(s.run.includes("lockfile"), s.why.join(" | "));
	assert.ok(!s.run.includes("audit"), "an advisory scan is a heavy check no risk here asks for");
	assert.ok(s.deferred.includes("audit"));
	assert.ok(s.run.includes("targeted-unit"));
});

test("selectChecks: a src/core change runs targeted and related unit tests, not the whole suite", () => {
	const s = selectChecks({ files: ["src/core/check-selection.ts", "test/core/check-selection.test.ts"] });
	assert.ok(s.run.includes("targeted-unit"));
	assert.ok(s.run.includes("related-unit"), s.why.join(" | "));
	assert.ok(!s.run.includes("integration"), "the whole unit suite belongs to integration, not to an attempt");
});

test("selectChecks: a risk about types or contracts selects typecheck; infrastructure selects terraform; auth selects mutation", () => {
	const files = ["src/core/board.ts", "test/core/board.test.ts"];
	assert.ok(selectChecks({ files, risks: ["the port's contract changes"] }).run.includes("typecheck"));
	assert.ok(selectChecks({ files, risks: ["auth tokens are minted here"] }).run.includes("mutation"));
});

test("selectChecks: an infrastructure risk runs terraform, where the diff is anywhere", () => {
	const infra = selectChecks({ files: ["terraform/staging/main.tf", "test/core/x.test.ts"], risks: ["DNS records"] });
	assert.ok(infra.run.includes("terraform"), infra.why.join(" | "));
	const app = selectChecks({ files: TRACKER, risks: ["terraform changes the staging DNS"] });
	assert.ok(app.run.includes("terraform"), "named infrastructure is checked wherever the change lives");
	const unasked = selectChecks({ files: ["terraform/staging/main.tf"] });
	assert.ok(!unasked.run.includes("terraform"), "no risk names it, so it waits for integration");
});

test("selectChecks: raw-writes runs when src changes and waits otherwise", () => {
	assert.ok(selectChecks({ files: ["src/app.ts"] }).run.includes("raw-writes"));
	assert.ok(!selectChecks({ files: ["docs/x.md", "tests/x.test.ts"] }).run.includes("raw-writes"));
});

test("checksForRisks: unknown words select nothing; every catalogue check names what it reveals", () => {
	assert.deepEqual(checksForRisks(["a typo in a headline"]), []);
	for (const [id, info] of Object.entries(CHECKS)) assert.ok(info.reveals.length > 10, `${id} reveals nothing`);
});
