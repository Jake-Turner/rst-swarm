/**
 * Repetitions runner and per-condition comparison (design §5). Usage:
 *   node src/swarms/repeat.ts <tasks.json> <swarm|solo> <N> <budgetPerRun> <label>
 *   node src/swarms/repeat.ts --report <label> <condition>=<runDir>[,<runDir>...] ...
 *
 * Runs are started one after another, never in parallel: concurrency limits. Writes
 * runs/comparisons/<label>/{facts.json,comparison.json,comparison.md} under the cwd.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readRunFacts } from "../adapters/fs/run-reader.ts";
import { summarise, toMarkdown, type RunFacts } from "../core/metrics.ts";

const BUILD = resolve(import.meta.dirname, "build.ts");

function liveRuns(tasks: string, mode: string, n: number, budget: number): RunFacts[] {
	const facts: RunFacts[] = [];
	const totalBudget = n * budget;
	let spent = 0;
	for (let i = 1; i <= n; i++) {
		// Design §5: repetitions cost money, so stop once another run at the observed
		// average price would push the campaign past N * budgetPerRun.
		if (i > 1 && spent + spent / (i - 1) > totalBudget) {
			console.error(
				`stopping after ${i - 1} of ${n} runs: spent $${spent.toFixed(3)} of $${totalBudget.toFixed(3)}`,
			);
			break;
		}
		console.error(`run ${i}/${n} (${mode}, budget $${budget})`);
		const res = spawnSync(process.execPath, [BUILD, resolve(tasks), mode, String(budget)], { encoding: "utf8" });
		const last = (res.stdout ?? "").trim().split("\n").pop() ?? "";
		let dir: string | undefined;
		try {
			dir = (JSON.parse(last) as { dir?: string }).dir;
		} catch {
			dir = undefined;
		}
		if (!dir) {
			console.error(`run ${i} produced no run dir (exit ${res.status}): ${last || res.stderr}`);
			break;
		}
		const runFacts = readRunFacts(dir, mode);
		facts.push(runFacts);
		spent += runFacts.costUsd;
	}
	return facts;
}

function reportedRuns(specs: string[]): RunFacts[] {
	// --report only reads finished run dirs, so past runs compare without any spend.
	return specs.flatMap((spec) => {
		const eq = spec.indexOf("=");
		if (eq < 1) throw new Error(`expected <condition>=<runDir>[,<runDir>...], got "${spec}"`);
		const condition = spec.slice(0, eq);
		return spec
			.slice(eq + 1)
			.split(",")
			.filter(Boolean)
			.map((dir) => readRunFacts(resolve(dir), condition));
	});
}

const args = process.argv.slice(2);
let label: string | undefined;
let facts: RunFacts[];
if (args[0] === "--report") {
	label = args[1];
	facts = reportedRuns(args.slice(2));
} else {
	const [tasks, mode, n, budget, lab] = args;
	label = lab;
	if (!tasks || !mode || !n || !budget)
		throw new Error("usage: repeat.ts <tasks.json> <swarm|solo> <N> <budgetPerRun> <label>");
	facts = liveRuns(tasks, mode, Number(n), Number(budget));
}
if (!label) throw new Error("usage: repeat.ts --report <label> <condition>=<runDir>[,...] ...");

const rows = summarise(facts);
const out = join(process.cwd(), "runs", "comparisons", label);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "facts.json"), `${JSON.stringify(facts, null, 2)}\n`);
writeFileSync(join(out, "comparison.json"), `${JSON.stringify(rows, null, 2)}\n`);
const md = toMarkdown(rows);
writeFileSync(join(out, "comparison.md"), md);
console.log(md);
console.log(`wrote ${out}/comparison.md`);
