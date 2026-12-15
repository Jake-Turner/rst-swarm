/**
 * P11: run one or all Lab Contracts' preflight probes in the gate sandbox, spawn nothing else.
 * Usage:
 *   node src/swarms/lab-check.ts <labs/project.json> [--record]
 *   node src/swarms/lab-check.ts --all [--record]
 * --record writes one `lab_preflight` event per lab into a new runs/<stamp>-lab-check/trace.jsonl, which
 * P13 process health reads (health never runs probes itself). Exit 0 = every lab ok, 2 = a lab is broken.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JsonlTrace } from "../adapters/fs/jsonl-trace.ts";
import { sandboxProbeRunner } from "../adapters/sandbox/lab-probe.ts";
import { parseLabContract, preflight } from "../core/lab-contract.ts";
import { runDir } from "./common.ts";

if (import.meta.main) {
	const argv = process.argv.slice(2);
	const all = argv.includes("--all");
	const record = argv.includes("--record");
	const positional = argv.filter((a) => !a.startsWith("--"));
	const files = all
		? readdirSync("labs")
				.filter((f) => f.endsWith(".json"))
				.sort()
				.map((f) => join("labs", f))
		: positional.slice(0, 1);
	if (!files.length) throw new Error("usage: lab-check.ts <lab.json> | --all [--record]");

	const trace = record ? new JsonlTrace(join(runDir("lab-check"), "trace.jsonl")) : undefined;
	const results: Array<{ project: string; ok: boolean; failures: Array<{ name: string; detail: string }> }> = [];
	for (const file of files) {
		const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
		const r = await preflight(lab, sandboxProbeRunner(lab.root, lab.readOnly));
		trace?.write({ kind: "lab_preflight", project: lab.project, ok: r.ok, failures: r.failures });
		results.push({ project: lab.project, ...r });
	}
	console.log(JSON.stringify(all ? results : results[0], null, 2));
	process.exit(results.every((r) => r.ok) ? 0 : 2);
}
