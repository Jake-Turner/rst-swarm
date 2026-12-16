/**
 * A tool calibration, appended to the project's Vault (plan: power-up testing, step 5; cs25b).
 *
 * The row is the same append-only one the founder's refuted oracles go to
 * (`vault/<project>/calibrations.jsonl`), so the next explore of that ground carries it as a
 * calibration and the map shows it as a beacon. The core decides the row's content
 * (core/tool-calibration-vault.ts); this adapter only writes it.
 */
import type { ToolCalibration } from "../../core/tool-calibration.ts";
import { toolCalibrationRow } from "../../core/tool-calibration-vault.ts";
import { appendCalibration } from "./decisions.ts";

/** Appends the calibration and returns the file it went to. */
export function appendToolCalibration(vaultDir: string, calibration: ToolCalibration, ts: string): string {
	return appendCalibration(vaultDir, toolCalibrationRow(calibration, ts));
}
