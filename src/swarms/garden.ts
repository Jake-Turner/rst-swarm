/**
 * Living HTSM Vault Gardener & Testing Story synthesiser.
 *
 * Reads a completed explore or build run directory (outcome.json, debrief.json, sheet.md,
 * evidence/manifest.json), loads the existing HTSM Product Element note (if any) from
 * `<vaultDir>/<project>/product-elements/<subsystem>.json`, runs a fast hermetic Vibe OIDC
 * gardening pass, and writes:
 *   - `<vaultDir>/<project>/product-elements/<subsystem>.{json,md}`
 *   - `<vaultDir>/<project>/sessions/<runId>.md`
 *   - `<vaultDir>/<project>/INDEX.md`
 *   - `<runDir>/story.{json,md}` (per-run Testing Story snapshot for Review Queue)
 *
 * Usage:
 *   node src/swarms/garden.ts <runDir> [--vault <dir>]
 */
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { OracleCoverage } from "../core/hiccups.ts";
import {
	buildGardenPrompt,
	type FounderOracle,
	inferProjectFromText,
	inferSubsystem,
	parseGardenResponse,
	renderProductElementMarkdown,
	renderVaultBrief,
	renderVaultIndexMarkdown,
	type ProductElementNote,
} from "../core/htsm-vault.ts";
import type { DebriefReport, ToolRequest } from "../core/rst-debrief.ts";
import { modelForRole } from "../adapters/pricing.ts";
import { vibeEnv } from "../adapters/vibe/vibe-agent.ts";

const execFileAsync = promisify(execFile);

function writeGardenVibeHome(home: string): void {
	mkdirSync(home, { recursive: true });
	const { id } = modelForRole("toolsmith");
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

async function callVibeGardener(prompt: string, vibeHome: string): Promise<string> {
	writeGardenVibeHome(vibeHome);
	const { stdout } = await execFileAsync("vibe", ["-p", prompt, "--output", "text", "--max-turns", "2"], {
		env: vibeEnv(process.env, vibeHome),
		timeout: 120_000,
		maxBuffer: 4 * 1024 * 1024,
	});
	return stdout;
}

function inferProject(root: string | undefined, spec: string): string {
	return inferProjectFromText(root, spec);
}

/**
 * Loads the living HTSM Vault note for a subsystem + recent Founder Oracles from decisions.jsonl
 * and returns a compact prompt brief (empty string if neither exists).
 */
export function loadVaultBrief(opts: {
	root?: string;
	spec?: string;
	title?: string;
	vaultDir?: string;
	decisionsFile?: string;
}): string {
	const harnessRoot = resolve(import.meta.dirname, "..", "..");
	const vaultRoot = resolve(opts.vaultDir ?? process.env.HARNESS_VAULT_DIR ?? join(harnessRoot, "vault"));
	const project = inferProjectFromText(opts.root, opts.spec ?? opts.title ?? "");
	const sub = inferSubsystem({ spec: opts.spec, title: opts.title, project });
	const notePath = join(vaultRoot, project, "product-elements", `${sub.id}.json`);
	let note: ProductElementNote | undefined;
	if (existsSync(notePath)) {
		try {
			note = JSON.parse(readFileSync(notePath, "utf8")) as ProductElementNote;
		} catch {
			// ignore malformed note
		}
	}
	const decFile =
		opts.decisionsFile ??
		process.env.ENGINE_DECISIONS_FILE ??
		join(homedir(), "dev", "TTech-project", "engine", "decisions.jsonl");
	const oracles: FounderOracle[] = [];
	if (existsSync(decFile)) {
		for (const line of readFileSync(decFile, "utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				const row = JSON.parse(line) as {
					verdict?: string;
					spec?: string;
					note?: string;
					ts?: string;
					imageNotes?: Array<{ file?: string; note?: string }>;
				};
				const combined = [
					row.note ?? "",
					...(Array.isArray(row.imageNotes)
						? row.imageNotes.map((n) => `[${n.file ?? "img"}] ${n.note ?? ""}`)
						: []),
				]
					.filter(Boolean)
					.join(" | ")
					.trim();
				if (!combined) continue;
				oracles.push({
					verdict: row.verdict === "rejected" ? "rejected" : "accepted",
					spec: String(row.spec ?? ""),
					note: combined,
					ts: row.ts,
				});
			} catch {
				// ignore
			}
		}
	}
	return renderVaultBrief(note, oracles);
}

function readEvidenceManifest(runDir: string): Array<{ file: string; purpose?: string }> {
	const evRoot = join(runDir, "evidence");
	if (!existsSync(evRoot)) return [];
	const out: Array<{ file: string; purpose?: string }> = [];
	for (const agent of readdirSync(evRoot).sort()) {
		const agentDir = join(evRoot, agent);
		if (!statSync(agentDir).isDirectory()) continue;
		const mfPath = join(agentDir, "manifest.json");
		const purposes = new Map<string, string>();
		if (existsSync(mfPath)) {
			try {
				const raw = JSON.parse(readFileSync(mfPath, "utf8")) as unknown;
				if (Array.isArray(raw)) {
					for (const e of raw) {
						if (e && typeof e === "object" && typeof (e as { file?: unknown }).file === "string") {
							purposes.set((e as { file: string }).file, String((e as { purpose?: unknown }).purpose ?? ""));
						}
					}
				}
			} catch {
				// ignore
			}
		}
		for (const f of readdirSync(agentDir).sort()) {
			if (!/\.(png|jpg|jpeg|webp)$/i.test(f)) continue;
			out.push({ file: `${agent}/${f}`, purpose: purposes.get(f) || undefined });
		}
	}
	return out;
}

function readCoachingToolRequests(runsDir: string): ToolRequest[] {
	const p = join(runsDir, "coaching-log.jsonl");
	if (!existsSync(p)) return [];
	const seen = new Set<string>();
	const out: ToolRequest[] = [];
	for (const line of readFileSync(p, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as { toolRequests?: ToolRequest[] };
			for (const t of row.toolRequests ?? []) {
				const key = t.tool.toLowerCase();
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(t);
			}
		} catch {
			// ignore
		}
	}
	return out;
}

export async function gardenRun(runDir: string, opts: { vaultDir?: string } = {}): Promise<ProductElementNote | null> {
	const absRun = resolve(runDir);
	const outcomePath = join(absRun, "outcome.json");
	if (!existsSync(outcomePath)) return null;

	const outcome = JSON.parse(readFileSync(outcomePath, "utf8")) as {
		mode?: string;
		root?: string;
		hiccups?: OracleCoverage;
		costUsd?: number;
		durationMs?: number;
		summary?: Array<{
			spec?: string;
			title?: string;
			worktree?: string;
			drift?: { verifiedSha?: string };
			build?: { status?: string; verdicts?: Array<{ detail?: string } | null> };
			explore?: { status?: string; findings?: Array<{ summary?: string; evidence?: string }> };
		}>;
	};

	const first = outcome.summary?.[0];
	if (!first) return null;

	const runId = basename(absRun);
	const runKind: "explore" | "build" = outcome.mode === "explore" || first.explore ? "explore" : "build";
	const spec = first.spec ?? runId;
	const title = first.title ?? spec;
	const project = inferProject(outcome.root ?? first.worktree, spec);
	const sub = inferSubsystem({ spec, title, project });
	const sha = first.drift?.verifiedSha;

	const harnessRoot = dirname(dirname(absRun));
	const vaultRoot = opts.vaultDir ? resolve(opts.vaultDir) : join(harnessRoot, "vault");
	const projVault = join(vaultRoot, project);
	const elementsDir = join(projVault, "product-elements");
	const sessionsDir = join(projVault, "sessions");
	mkdirSync(elementsDir, { recursive: true });
	mkdirSync(sessionsDir, { recursive: true });

	const noteJsonPath = join(elementsDir, `${sub.id}.json`);
	const noteMdPath = join(elementsDir, `${sub.id}.md`);
	const existing = existsSync(noteJsonPath)
		? (JSON.parse(readFileSync(noteJsonPath, "utf8")) as ProductElementNote)
		: undefined;

	const debriefPath = join(absRun, "debrief.json");
	const debriefs: DebriefReport[] = existsSync(debriefPath)
		? (JSON.parse(readFileSync(debriefPath, "utf8")) as DebriefReport[])
		: [];

	// Gather up to 2 sheet excerpts if explore
	let sheetMd = "";
	const rstRoot = join(absRun, "rst");
	if (existsSync(rstRoot)) {
		const sheets: string[] = [];
		for (const d of readdirSync(rstRoot).sort()) {
			const sp = join(rstRoot, d, "sheet.md");
			if (existsSync(sp)) sheets.push(`--- ${d} ---\n${readFileSync(sp, "utf8").slice(0, 3000)}`);
		}
		sheetMd = sheets.join("\n\n");
	}

	let diffSummary = "";
	if (runKind === "build") {
		const verdicts = first.build?.verdicts ?? [];
		const lastDetail = [...verdicts].reverse().find((v) => v?.detail)?.detail ?? "";
		diffSummary = `Build "${title}" (${first.build?.status ?? "unknown"}${sha ? `, sha ${sha}` : ""}):\n${lastDetail.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 3500)}`;
	}

	const evidenceFiles = readEvidenceManifest(absRun);
	const telemetry = debriefs[0]?.telemetry;
	const prompt = buildGardenPrompt({
		project,
		subsystemId: sub.id,
		subsystemTitle: sub.title,
		runId,
		runKind,
		sha,
		existing,
		sheetMd: sheetMd || undefined,
		debriefs: debriefs.length ? debriefs : undefined,
		hiccups: outcome.hiccups,
		telemetry,
		diffSummary: diffSummary || undefined,
		evidenceFiles,
	});

	const raw = await callVibeGardener(prompt, join(absRun, "vibe", "garden"));
	const updated = parseGardenResponse(raw, {
		project,
		subsystemId: sub.id,
		subsystemTitle: sub.title,
		runId,
		sha,
		existing,
		telemetry,
		hiccups: outcome.hiccups,
		evidenceRefs: [
			...(sheetMd ? ["sheet.md"] : []),
			...(debriefs.length ? ["debrief.md"] : []),
			...evidenceFiles.map((e) => e.file),
		],
		debriefs,
	});

	writeFileSync(noteJsonPath, `${JSON.stringify(updated, null, 2)}\n`);
	writeFileSync(noteMdPath, `${renderProductElementMarkdown(updated)}\n`);

	// Write per-run Testing Story snapshot for Review Queue
	const storyPayload = {
		runId,
		project,
		subsystemId: sub.id,
		subsystemTitle: sub.title,
		status: updated.status,
		sha: updated.lastTestedSha,
		story: updated.story,
	};
	writeFileSync(join(absRun, "story.json"), `${JSON.stringify(storyPayload, null, 2)}\n`);
	writeFileSync(join(absRun, "story.md"), `${renderProductElementMarkdown(updated)}\n`);

	// Write lightweight session card in vault/sessions/
	const sessMd = [
		"---",
		`runId: ${runId}`,
		`project: ${project}`,
		`kind: ${runKind}`,
		`subsystem: ${sub.id}`,
		`status: ${updated.status}`,
		`costUsd: ${Number(outcome.costUsd ?? 0).toFixed(4)}`,
		"---",
		"",
		`# Session ${runId}`,
		"",
		`- **Subsystem:** [[product-elements/${sub.id}|${sub.title}]]`,
		`- **Kind:** \`${runKind}\`${sha ? ` · **SHA:** \`${sha}\`` : ""}`,
		`- **How's the product?** ${updated.story.howIsTheProduct.summary}`,
		`- **How's the testing?** ${updated.story.howIsTheTesting.summary}`,
		`- **How do we know?** ${updated.story.howDoWeKnow.summary}`,
		"",
	].join("\n");
	writeFileSync(join(sessionsDir, `${runId}.md`), sessMd);

	// Rebuild vault/<project>/INDEX.md across all modelled product elements
	const allNotes: ProductElementNote[] = readdirSync(elementsDir)
		.filter((f) => f.endsWith(".json"))
		.sort()
		.map((f) => JSON.parse(readFileSync(join(elementsDir, f), "utf8")) as ProductElementNote);
	const toolRequests = readCoachingToolRequests(dirname(absRun));
	writeFileSync(join(projVault, "INDEX.md"), `${renderVaultIndexMarkdown(project, allNotes, toolRequests)}\n`);

	return updated;
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const args = process.argv.slice(2);
	let vaultDir: string | undefined;
	const pos: string[] = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--vault") vaultDir = args[++i];
		else if (args[i]?.startsWith("--vault=")) vaultDir = args[i]!.slice("--vault=".length);
		else pos.push(args[i]!);
	}
	const target = pos[0];
	if (!target) {
		console.error("usage: node src/swarms/garden.ts <runDir> [--vault <dir>]");
		process.exit(1);
	}
	const note = await gardenRun(target, { vaultDir });
	if (!note) {
		console.log(JSON.stringify({ runDir: resolve(target), gardened: false }));
		process.exit(0);
	}
	console.log(
		JSON.stringify({
			runDir: resolve(target),
			gardened: true,
			project: note.project,
			subsystem: note.id,
			status: note.status,
			depth: note.story.howIsTheTesting.depth,
			openRisks: note.openRisks.filter((r) => r.status !== "resolved").length,
			sessions: note.sessions.length,
		}),
	);
}
