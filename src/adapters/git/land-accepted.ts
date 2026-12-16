/**
 * The real AcceptedIntegrationPort: writes the lane's accepted items as a --many file and runs
 * src/swarms/land.ts --many with --checks onto the branch, in the project's repo. Never pushes and
 * never merges: land.ts works in a worktree beside the repo and leaves that checkout alone.
 *
 * The outcome is read back from the report land.ts writes (report.json), so this adapter adds
 * nothing to landing and invents nothing about it. A lander that dies before writing a report still
 * leaves a result: the run is recorded as a failure, never as landed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AcceptedItem } from "../../core/integration-plan.ts";
import type { AcceptedIntegrationPort, IntegrateResult, LandReport } from "../../core/integration-port.ts";
import { reportDirFor } from "../../core/integration-run.ts";

export interface LandCliAdapterOptions {
	/** The harness checkout holding src/swarms/land.ts. */
	harnessDir: string;
	/** How the lander is started; tests pass a stub, the default runs node on land.ts. */
	run?: (args: string[]) => { status: number | null; stderr?: Buffer | string };
}

export class LandCliAdapter implements AcceptedIntegrationPort {
	readonly harnessDir: string;
	private readonly run: (args: string[]) => { status: number | null; stderr?: Buffer | string };

	constructor(options: LandCliAdapterOptions) {
		this.harnessDir = options.harnessDir;
		this.run =
			options.run ??
			((args) => {
				try {
					execFileSync(process.execPath, [join(this.harnessDir, "src", "swarms", "land.ts"), ...args], {
						cwd: this.harnessDir,
						encoding: "utf8",
						stdio: ["ignore", "pipe", "pipe"],
					});
					return { status: 0 };
				} catch (e) {
					const err = e as { status?: number | null; stderr?: Buffer | string };
					return { status: err.status ?? null, stderr: err.stderr ?? (e as Error).message };
				}
			});
	}

	integrate(input: {
		project: string;
		repo: string;
		branch: string;
		base: string;
		items: readonly AcceptedItem[];
	}): IntegrateResult {
		const reportDir = join(this.harnessDir, reportDirFor(input.branch));
		const manyPath = join(reportDir, "accepted.json");
		mkdirSync(dirname(manyPath), { recursive: true });
		writeFileSync(manyPath, JSON.stringify({ items: input.items }, null, 2) + "\n");
		const result = this.run([
			"--many",
			manyPath,
			"--repo",
			input.repo,
			"--branch",
			input.branch,
			"--base",
			input.base,
			"--checks",
		]);
		const reportPath = join(reportDir, "report.json");
		const written = readReport(reportPath, input.branch);
		if (written) return { reportPath, report: { ...written, project: input.project, base: input.base } };
		const last = String(result.stderr ?? "")
			.trim()
			.split("\n")
			.slice(-1)
			.join("");
		return {
			reportPath,
			report: {
				project: input.project,
				repo: input.repo,
				branch: input.branch,
				base: input.base,
				outcomes: [],
				failure: last || `lander exited ${result.status}`,
			},
		};
	}
}

/** The lander's report, or undefined when it wrote none (or left the last run's: a stale branch). */
function readReport(path: string, branch: string): LandReport | undefined {
	try {
		const report = JSON.parse(readFileSync(path, "utf8")) as LandReport;
		return report.branch === branch ? report : undefined;
	} catch {
		return undefined;
	}
}
