/**
 * Post-session RST PROOF Debrief & Coaching runner.
 *
 * Reads every `rst/tester-*` session in a completed explore run directory, computes SBTM
 * T/B/S telemetry, runs a 1-turn hermetic Vibe OIDC debrief/coaching pass ("What did you
 * learn?", "What tools would have helped?", "What restricted testing?"), and writes:
 *   - <runDir>/debrief.json
 *   - <runDir>/debrief.md
 *   - appends tool/testability requests to <runsDir>/coaching-log.jsonl
 *
 * Usage:
 *   node src/swarms/debrief.ts <runDir>
 */
import { execFile } from "node:child_process";
import {
	appendFileSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { OracleCoverage } from "../core/hiccups.ts";
import {
	buildDebriefPrompt,
	computeSessionTelemetry,
	parseDebriefResponse,
	renderDebriefMarkdown,
	type DebriefReport,
	type RstSummaryJson,
} from "../core/rst-debrief.ts";
import { modelForRole } from "../adapters/pricing.ts";
import { vibeEnv } from "../adapters/vibe/vibe-agent.ts";
import { gardenRun } from "./garden.ts";

const execFileAsync = promisify(execFile);

function writeDebriefVibeHome(home: string): void {
	mkdirSync(home, { recursive: true });
	const { id } = modelForRole("tester");
	const config = [
		'active_model = "harness-worker"',
		"enabled_tools = []",
		'disabled_skills = ["*"]',
		"include_project_context = false",
		"\n[[models]]",
		`name = "${id}"`,
		'provider = "mistral"',
		'alias = "harness-worker"',
	];
	writeFileSync(join(home, "config.toml"), `${config.join("\n")}\n`);
	const authMech = join(homedir(), ".vibe", "auth_mechanism.json");
	if (existsSync(authMech)) copyFileSync(authMech, join(home, "auth_mechanism.json"));
}

async function callVibeDebrief(prompt: string, vibeHome: string): Promise<string> {
	writeDebriefVibeHome(vibeHome);
	const { stdout } = await execFileAsync("vibe", ["-p", prompt, "--output", "text", "--max-turns", "2"], {
		env: vibeEnv(process.env, vibeHome),
		timeout: 120_000,
		maxBuffer: 4 * 1024 * 1024,
	});
	return stdout;
}

export async function runDebrief(runDir: string, opts: { coachingLogPath?: string } = {}): Promise<DebriefReport[]> {
	const absRun = resolve(runDir);
	const rstRoot = join(absRun, "rst");
	if (!existsSync(rstRoot)) return [];

	const outcomePath = join(absRun, "outcome.json");
	const outcome = existsSync(outcomePath)
		? (JSON.parse(readFileSync(outcomePath, "utf8")) as {
				hiccups?: OracleCoverage;
				summary?: Array<{ spec?: string; title?: string }>;
			})
		: {};

	const testers = readdirSync(rstRoot)
		.filter((name) => name.startsWith("tester-") && statSync(join(rstRoot, name)).isDirectory())
		.sort();

	const reports: DebriefReport[] = [];
	const runId = basename(absRun);
	const vibeHome = join(absRun, "vibe", "debrief");

	for (const tester of testers) {
		const tDir = join(rstRoot, tester);
		const sheetPath = join(tDir, "sheet.md");
		if (!existsSync(sheetPath)) continue;
		const sheetMd = readFileSync(sheetPath, "utf8");
		const sumPath = join(tDir, "summary.json");
		const summary = existsSync(sumPath) ? (JSON.parse(readFileSync(sumPath, "utf8")) as RstSummaryJson) : undefined;
		const telemetry = computeSessionTelemetry(summary);
		const specId = tester.replace(/^tester-/, "");
		const charterTitle = outcome.summary?.find((s) => s.spec === specId)?.title;

		const prompt = buildDebriefPrompt({
			sessionId: runId,
			tester,
			charter: charterTitle,
			sheetMd,
			telemetry,
			hiccups: outcome.hiccups,
		});

		const raw = await callVibeDebrief(prompt, vibeHome);
		const report = parseDebriefResponse(raw, { sessionId: runId, tester, telemetry });
		reports.push(report);
	}

	if (reports.length > 0) {
		writeFileSync(join(absRun, "debrief.json"), `${JSON.stringify(reports, null, 2)}\n`);
		writeFileSync(join(absRun, "debrief.md"), `${reports.map(renderDebriefMarkdown).join("\n---\n\n")}\n`);

		const logPath = opts.coachingLogPath ?? join(dirname(absRun), "coaching-log.jsonl");
		const ts = new Date().toISOString();
		for (const r of reports) {
			appendFileSync(
				logPath,
				`${JSON.stringify({
					ts,
					runId: r.sessionId,
					tester: r.tester,
					tbs: { tPct: r.telemetry.tPct, bPct: r.telemetry.bPct, sPct: r.telemetry.sPct },
					warnings: r.telemetry.warnings,
					toolRequests: r.toolRequests,
					obstacles: r.obstacles,
					lessonsLearned: r.lessonsLearned,
					outlook: r.outlook,
					coachingNote: r.coachingNote,
				})}\n`,
			);
		}
		if (!process.argv.includes("--no-garden")) {
			try {
				await gardenRun(absRun);
			} catch (err) {
				console.error(`[garden] warning: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	}

	return reports;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const target = process.argv[2];
	if (!target) {
		console.error("usage: node src/swarms/debrief.ts <runDir>");
		process.exit(1);
	}
	const reports = await runDebrief(target);
	console.log(
		JSON.stringify({
			runDir: resolve(target),
			debriefed: reports.length,
			toolRequests: reports.flatMap((r) => r.toolRequests.map((t) => t.tool)),
			lessons: reports.flatMap((r) => r.lessonsLearned).length,
			nextCharters: reports.flatMap((r) => r.outlook.map((o) => o.title)),
		}),
	);
}
