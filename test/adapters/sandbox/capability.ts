/**
 * Host capabilities some tests need. A test that needs one passes `{ skip: needsBwrap }`: on a host
 * that has it the test runs; elsewhere (the self-gate runs the suite inside bwrap, and bwrap does not
 * nest) it is skipped with the reason instead of failing or hanging.
 */
import { execSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";

function probe(): string | false {
	const dir = mkdtempSync(join(tmpdir(), "cap-"));
	try {
		execSync(sandboxCommand({ rw: [dir], cwd: dir }, "true"), {
			stdio: "ignore",
			timeout: 10_000,
		});
		return false;
	} catch {
		return "needs bwrap, which cannot start here (nested inside another sandbox?)";
	}
}

/** false when bwrap works here; otherwise the skip reason. */
export const needsBwrap: string | false = probe();
