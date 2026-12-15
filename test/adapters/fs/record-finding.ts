/**
 * Record a finding the way a tester does: through vendor/rst's real rst_finding, into
 * <rstDir>/findings.md. Fixtures use this so they hold what the recorder really writes.
 */
import { mkdirSync } from "node:fs";
import { registerTesterTools } from "../../../vendor/rst/tester-tools.ts";

type Execute = (id: string, p: Record<string, unknown>) => Promise<{ content: { text: string }[] }>;

/** The recorder's reply: "finding recorded (n)" or "rejected: …". */
export async function recordFinding(
	rstDir: string,
	draft: Record<string, unknown>,
	at: () => number = Date.now,
): Promise<string> {
	mkdirSync(rstDir, { recursive: true });
	const tools = new Map<string, Execute>();
	const pi = { registerTool: (t: { name: string; execute: Execute }) => tools.set(t.name, t.execute) };
	registerTesterTools(pi as never, { dir: () => rstDir, ledger: () => null, now: at });
	const execute = tools.get("rst_finding");
	if (!execute) throw new Error("vendor/rst did not register rst_finding");
	return (await execute("fixture", draft)).content[0]?.text ?? "";
}
