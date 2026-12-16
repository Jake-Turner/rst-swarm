/**
 * The tool calibration as one Vault row (plan: power-up testing, step 5; cs25b).
 *
 * A tool that was stacked under an explore is measured on the re-run of the same charter
 * (core/tool-calibration.ts). The result is appended to the project's Vault, where the next explore
 * of that ground carries it and the founder reads it: the measured before and after, and the one thing
 * no measurement can say — whether the tool paid. Pure: the caller writes the row (adapters/vault).
 */
import type { ToolCalibration } from "./tool-calibration.ts";
import type { OracleCalibration } from "./decision-loop.ts";

/** The subsystem a calibration on a charter is filed under: the area, not the run. */
export function calibrationSubsystem(project: string, charterId: string): string {
	const slug = charterId
		.toLowerCase()
		.replace(/^[a-z]{1,3}-/, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
	return slug || project;
}

/**
 * The row the project's Vault holds: an oracle calibration whose note is the measure and whose oracle
 * is the tool's stack. `ts` is the caller's clock, so the same record is replayable.
 */
export function toolCalibrationRow(c: ToolCalibration, ts: string): OracleCalibration {
	return {
		project: c.project,
		subsystem: calibrationSubsystem(c.project, c.charterId),
		frame: "testability",
		note: c.verdict,
		oracle: `stack ${c.stack.map((sha) => sha.slice(0, 12)).join(", ")}`,
		ts,
	};
}

/** The markdown line a Vault index or a session card shows for the row. */
export function renderToolCalibration(c: ToolCalibration): string {
	return (
		`- **${c.charterId}** · stack ${c.stack.map((sha) => sha.slice(0, 12)).join(", ")} · ` +
		`setup ${c.before.setupShare} → ${c.after.setupShare} · areas ${c.before.areasReached} → ${c.after.areasReached} · ` +
		`findings ${c.before.findings} → ${c.after.findings} · deadline ${c.delta.deadline}`
	);
}
