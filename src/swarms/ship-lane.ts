#!/usr/bin/env node
/**
 * Shipping Lane CLI: drives any configured project's `ShipPort` adapter (`ttech-ship` or `git-merge`).
 *
 * Usage:
 *   node src/swarms/ship-lane.ts list [--project ttech] [--json]
 *   node src/swarms/ship-lane.ts status <ticketId> [--project ttech] [--json]
 *   node src/swarms/ship-lane.ts submit --project ttech --branch <br> --sha <sha> --summary <msg> --approved-by <who> [--json]
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { GitMergeShipAdapter } from "../adapters/ship/git-merge.ts";
import { TTechShipAdapter } from "../adapters/ship/ttech-ship.ts";
import { classifyShipOutcome, type ShipPort } from "../core/ship-port.ts";

const args = process.argv.slice(2);
const cmd = args[0] ?? "list";
const flag = (name: string): string | undefined => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const asJson = args.includes("--json");
const project = (flag("--project") ?? "ttech").toLowerCase();

function resolvePort(proj: string): ShipPort {
	if (proj === "ttech" || proj === "waas") {
		const repoRoot = process.env.TTECH_REPO_ROOT ?? join(homedir(), "dev", "TTech-project");
		return new TTechShipAdapter({ repoRoot });
	}
	if (proj === "harness") {
		const repoRoot = process.env.HARNESS_REPO_ROOT ?? join(homedir(), "projects", "harness");
		return new GitMergeShipAdapter({ repoRoot, targetBranch: "main" });
	}
	if (proj === "house") {
		const repoRoot = process.env.HOUSE_REPO_ROOT ?? join(homedir(), "dev", "house");
		return new GitMergeShipAdapter({ repoRoot, targetBranch: "main" });
	}
	if (proj === "jobfind") {
		const repoRoot = process.env.JOBFIND_REPO_ROOT ?? join(homedir(), "projects", "jobfind");
		return new GitMergeShipAdapter({ repoRoot, targetBranch: "main" });
	}
	throw new Error(`Unknown ship project: ${proj}`);
}

async function main(): Promise<void> {
	const port = resolvePort(project);
	if (cmd === "list") {
		const tickets = await port.list();
		const enriched = tickets.map((t) => ({ ...t, classification: classifyShipOutcome(t) }));
		if (asJson) {
			console.log(JSON.stringify({ adapter: port.adapter, project, tickets: enriched }, null, 2));
		} else if (enriched.length === 0) {
			console.log(`[${port.adapter}] No open ship tickets.`);
		} else {
			for (const t of enriched) {
				console.log(`${t.id}  ${t.state.padEnd(11)}  ${t.branch}  (${t.classification.action})`);
			}
		}
		return;
	}
	if (cmd === "status") {
		const id = args[1];
		if (!id) throw new Error("Usage: ship-lane.ts status <ticketId>");
		const st = await port.status(id);
		const classification = classifyShipOutcome(st);
		if (asJson) {
			console.log(JSON.stringify({ adapter: port.adapter, project, status: st, classification }, null, 2));
		} else {
			console.log(
				`${st.id} [${st.state}] ${st.branch} @ ${st.sha ?? "?"} -> ${classification.action}: ${classification.reason}`,
			);
		}
		return;
	}
	if (cmd === "submit") {
		const branch = flag("--branch") ?? "";
		const sha = flag("--sha") ?? "";
		const summary = flag("--summary") ?? "";
		const approvedBy = flag("--approved-by") ?? "";
		const ticket = await port.submit({
			project,
			branch,
			sha,
			summary,
			approval: {
				by: approvedBy,
				at: new Date().toISOString(),
				sha,
			},
		});
		if (asJson) {
			console.log(JSON.stringify({ ok: true, adapter: port.adapter, ticket }, null, 2));
		} else {
			console.log(`Submitted ${ticket.id} (${ticket.state}) via ${port.adapter}: ${ticket.branch} @ ${ticket.sha}`);
		}
		return;
	}
	throw new Error(`Unknown command: ${cmd}. Use list | status | submit.`);
}

main().catch((e) => {
	console.error(e instanceof Error ? e.message : String(e));
	process.exit(1);
});
