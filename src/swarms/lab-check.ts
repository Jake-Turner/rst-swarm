/**
 * P11: run a Lab Contract's preflight probes in the gate sandbox, spawn nothing.
 * Usage: node src/swarms/lab-check.ts <labs/project.json>   exit 0 = lab ok, 2 = lab broken.
 */
import { readFileSync } from "node:fs";
import { sandboxProbeRunner } from "../adapters/sandbox/lab-probe.ts";
import { parseLabContract, preflight } from "../core/lab-contract.ts";

if (import.meta.main) {
	const file = process.argv[2];
	if (!file) throw new Error("usage: lab-check.ts <lab.json>");
	const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
	const r = await preflight(lab, sandboxProbeRunner(lab.root, lab.readOnly));
	console.log(JSON.stringify({ project: lab.project, ...r }, null, 2));
	process.exit(r.ok ? 0 : 2);
}
