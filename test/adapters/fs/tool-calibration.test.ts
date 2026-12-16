/**
 * The measure read off disk: two explore runs written the way swarms/explore.ts writes them (an
 * outcome.json row per charter, an rst ledger per tester), the later one standing on a tool commit.
 * The comparison the Vault row carries comes from those files, not from a model's memory.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { measureToolRun, projectOf, readExploreMeasure } from "../../../src/adapters/fs/tool-calibration.ts";
import { calibrationNote } from "../../../src/core/tool-calibration.ts";

/** One explore run dir: its outcome row, its tester's ledger and its stop reason. */
function writeRun(
	runsDir: string,
	name: string,
	o: {
		commands: string[];
		findings: number;
		reason: string;
	},
): string {
	const dir = join(runsDir, name);
	mkdirSync(join(dir, "rst", "tester-X-portal"), { recursive: true });
	writeFileSync(
		join(dir, "outcome.json"),
		JSON.stringify({
			reason: o.reason,
			root: "/repos/ttech",
			summary: [
				{
					spec: "X-portal",
					title: "Portal editing",
					worktree: "/wt",
					...(name.includes("b") ? { stack: { commits: ["abc1234567"], picked: ["abc1234567"] } } : {}),
					explore: {
						status: "done",
						findings: Array.from({ length: o.findings }, (_, i) => ({ summary: `finding ${i}` })),
					},
				},
			],
		}),
	);
	writeFileSync(
		join(dir, "rst", "tester-X-portal", "ledger.jsonl"),
		o.commands.map((command) => JSON.stringify({ kind: "tool", name: "bash", args: { command } })).join("\n"),
	);
	return dir;
}

const setup = ["npm install", "cat .env.example", "docker compose up", "sleep 30", "curl http://localhost/health"];
const intoArea = ["open src/portal/index.tsx", "grep -r portal src", "cat src/portal/edit.tsx"];

test("tool calibration adapter: two runs of one charter are measured from what they wrote", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "runs-calib-"));
	try {
		writeRun(runsDir, "2026-12-15T09-00-00-explore-aaa", {
			commands: [...setup, ...intoArea.slice(0, 1)],
			findings: 1,
			reason: "deadline",
		});
		const after = writeRun(runsDir, "2026-12-16T09-00-00-explore-bbb", {
			commands: ["prep", "prep2", ...intoArea],
			findings: 3,
			reason: "done",
		});
		const calibration = measureToolRun({
			runsDir,
			project: "ttech",
			charterId: "X-portal",
			runDir: after,
			stack: ["abc1234567"],
		});
		assert.ok(calibration !== undefined);
		assert.deepEqual(
			{
				setupShare: calibration.before.setupShare,
				areas: calibration.before.areasReached,
				findings: calibration.before.findings,
				deadline: calibration.before.hitDeadline,
			},
			{ setupShare: 0.83, areas: 1, findings: 1, deadline: true },
			"the run before stood on main and spent its commands on setup",
		);
		assert.equal(calibration.after.setupShare, 0.4);
		assert.equal(
			calibration.after.areasReached,
			1,
			"the re-run reached the portal, and none of its setup commands named the area",
		);
		assert.equal(calibration.after.hitDeadline, false);
		assert.equal(calibration.delta.areasReached, 0, "both runs reached the one area word the charter names");
		assert.equal(calibration.delta.deadline, "cleared");
		assert.deepEqual(calibration.stack, ["abc1234567"]);
		assert.match(calibrationNote(calibration), /^Tool stack on ttech\/X-portal \(abc1234567\): setup down/);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("tool calibration adapter: a charter's first run has nothing to be measured against", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "runs-first-"));
	try {
		const only = writeRun(runsDir, "2026-12-16T09-00-00-explore-ccc", {
			commands: intoArea,
			findings: 2,
			reason: "done",
		});
		assert.equal(
			measureToolRun({ runsDir, project: "ttech", charterId: "X-portal", runDir: only, stack: ["abc1234567"] }),
			undefined,
		);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("tool calibration adapter: a run that issued no command is no measure at all", () => {
	const runsDir = mkdtempSync(join(tmpdir(), "runs-empty-"));
	try {
		const dir = writeRun(runsDir, "2026-12-16T09-00-00-explore-ddd", { commands: [], findings: 0, reason: "done" });
		const outcome = JSON.parse(readFileSync(join(dir, "outcome.json"), "utf8"));
		assert.equal(readExploreMeasure(dir, outcome.summary[0], outcome, true), undefined);
	} finally {
		rmSync(runsDir, { recursive: true, force: true });
	}
});

test("tool calibration adapter: the project a run is filed under comes from its root", () => {
	assert.equal(projectOf("/repos/ttech"), "ttech");
	assert.equal(projectOf("/home/x/projects/jobfind"), "jobfind");
});
