/**
 * RST tester extension for SDK hosts. vendor/rst is the user's pi extension (pinned in RST_PIN);
 * here it is loaded as an inline extension factory with explicit options instead of CLI flags.
 * Host lifecycle: bindSessionExtensions() after createAgentSession, closeSession() before dispose
 * (both below); without them the ledger never opens and summary.json is never written.
 */
export { createRstTester } from "../../../vendor/rst/index.ts";

/** The eight tools the rst extension registers; a tester's allowlist needs all of them. */
export const RST_TOOLS = [
	"rst_mode",
	"rst_note",
	"rst_finding",
	"rst_issue",
	"rst_not_covered",
	"rst_end",
	"rst_route",
	"rst_tool_propose",
] as const;
