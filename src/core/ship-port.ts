/**
 * Driven port for shipping an explicitly founder-approved branch/SHA through a target repository's
 * shipping lane (e.g. TTech-project's ADR 0032 ship orchestrator, local fast-forward git merge, or
 * an in-memory mock for zero-cost tests).
 *
 * Pure TypeScript: zero Node or adapter imports.
 */

export type ShipState = "queued" | "merging" | "mr_pipeline" | "verifying" | "verified" | "rejected" | "unknown";

export type ShipRejectionKind = "conflict" | "flake" | "gate" | "test" | "build" | "other";

export type ShipNextAction = "wait" | "landed" | "rebase-needed" | "retry-flake" | "fix-required" | "inspect";

export interface ShipApproval {
	/** Who approved this exact SHA (e.g. "founder", "jake"). */
	by: string;
	/** ISO-8601 timestamp when approval was recorded. */
	at: string;
	/** Exact commit SHA approved — must match `ShipRequest.sha`. */
	sha: string;
}

export interface ShipRequest {
	project: string;
	branch: string;
	sha: string;
	summary: string;
	approval: ShipApproval;
}

export interface ShipTicket {
	id: string;
	project: string;
	branch: string;
	sha: string;
	state: ShipState;
	submittedAt: string;
	detail?: string;
}

export interface ShipStatus {
	id: string;
	project?: string;
	branch: string;
	sha?: string;
	state: ShipState;
	summary?: string;
	mrUrl?: string;
	pipelineUrl?: string;
	failedJob?: string;
	detail?: string;
	logTail?: string;
	updatedAt?: string;
}

export interface ShipClassification {
	action: ShipNextAction;
	rejectionKind?: ShipRejectionKind;
	reason: string;
}

export interface ShipPort {
	readonly adapter: string;
	submit(req: ShipRequest): Promise<ShipTicket>;
	status(ticketId: string): Promise<ShipStatus>;
	list(): Promise<ShipStatus[]>;
}

const SHA_RE = /^[0-9a-f]{7,40}$/i;

/**
 * Domain invariant: a ship request is only valid when the branch, SHA, summary and explicit
 * approval are all present and `approval.sha` matches `req.sha`.
 */
export function validateShipRequest(req: ShipRequest): string[] {
	const errors: string[] = [];
	if (!req.project?.trim()) errors.push("project is required");
	if (!req.branch?.trim()) errors.push("branch is required");
	if (req.branch === "main" || req.branch === "master") {
		errors.push("refusing to ship main/master directly; use a feature branch");
	}
	if (!SHA_RE.test(req.sha ?? "")) errors.push("sha must be a 7-40 char hex commit hash");
	if (!req.summary?.trim()) errors.push("summary is required");
	if (!req.approval?.by?.trim()) errors.push("explicit approval.by is required");
	if (!req.approval?.at?.trim()) errors.push("explicit approval.at timestamp is required");
	if (req.approval?.sha !== req.sha) {
		errors.push("approval.sha must exactly match request sha");
	}
	return errors;
}

/**
 * Pure classifier turning a normalized `ShipStatus` into a concrete next action for Command Center
 * or an autonomous follow-up queue (rebase, retry network flake, fix test/gate failure, or sync clone).
 */
export function classifyShipOutcome(st: ShipStatus): ShipClassification {
	if (st.state === "verified") {
		return { action: "landed", reason: "Verified on target branch; safe to sync clone and re-verify Vault risks." };
	}
	if (st.state === "queued" || st.state === "merging" || st.state === "mr_pipeline" || st.state === "verifying") {
		return { action: "wait", reason: `In flight (${st.state}).` };
	}
	if (st.state !== "rejected") {
		return { action: "inspect", reason: `Unrecognised ship state: ${st.state}.` };
	}
	const blob = [st.detail ?? "", st.failedJob ?? "", st.logTail ?? ""].join("\n");
	if (/conflict/i.test(blob)) {
		return {
			action: "rebase-needed",
			rejectionKind: "conflict",
			reason: "Merge conflict with main; rebase branch onto origin/main and re-verify.",
		};
	}
	if (/curl\s+(56|92)|unexpected eof|early eof|fetch-pack|timed?\s*out|status=50[234]/i.test(blob)) {
		return {
			action: "retry-flake",
			rejectionKind: "flake",
			reason: "Transient runner/network flake during CI fetch or artifact download; safe to resubmit.",
		};
	}
	if (/already used|port.*4399/i.test(blob)) {
		return {
			action: "retry-flake",
			rejectionKind: "flake",
			reason: "Local port collision (e.g. stale preview server on 4399); free port and resubmit.",
		};
	}
	if (/gate failed|pre-commit/i.test(blob)) {
		return {
			action: "fix-required",
			rejectionKind: "gate",
			reason: "Pre-commit gate failed; inspect failing check and fix on branch.",
		};
	}
	if (/e2e|playwright|lighthouse|test/i.test(blob)) {
		return {
			action: "fix-required",
			rejectionKind: "test",
			reason: `Test suite failed${st.failedJob ? ` (${st.failedJob})` : ""}; fix failing assertion on branch.`,
		};
	}
	if (/build/i.test(blob)) {
		return {
			action: "fix-required",
			rejectionKind: "build",
			reason: `Build job failed${st.failedJob ? ` (${st.failedJob})` : ""}; inspect CI log.`,
		};
	}
	return {
		action: "inspect",
		rejectionKind: "other",
		reason: st.detail || "Rejected without a classified reason; inspect status log.",
	};
}

/** Parses `node scripts/ship.mjs list` stdout into normalized `ShipStatus[]`. */
export function parseShipListOutput(stdout: string): ShipStatus[] {
	const out: ShipStatus[] = [];
	for (const raw of stdout.split("\n")) {
		const line = raw.trim();
		if (!line || line.startsWith("owner:") || line.startsWith("no open tickets")) continue;
		// Format: SHIP-0040  merging                  waas       feat/fix-colours-lane-layout
		const m = line.match(/^(SHIP-\d+)\s+(\S+(?:\s+\([^)]+\))?)\s+(\S+)\s+(\S+)/);
		if (!m) continue;
		const [, id, rawState, project, branch] = m;
		out.push({
			id: id!,
			project: project!,
			branch: branch!,
			state: normalizeShipState(rawState!),
			detail: rawState!.includes("(") ? rawState! : undefined,
		});
	}
	return out;
}

/** Parses `node scripts/ship.mjs status <id>` stdout into a normalized `ShipStatus`. */
export function parseShipStatusOutput(stdout: string, fallbackId = ""): ShipStatus {
	const lines = stdout.split("\n");
	const first = lines.map((l) => l.trim()).find(Boolean) ?? "";
	// Format: SHIP-0040  rejected (build)  waas  feat/fix-esp-hero-photo @ a0cdaf746994
	const head = first.match(/^(SHIP-\d+)\s+(\S+(?:\s+\([^)]+\))?)\s+(\S+)\s+(\S+)(?:\s+@\s+([0-9a-f]+))?/i);
	const id = head?.[1] ?? fallbackId;
	const rawState = head?.[2] ?? "unknown";
	const project = head?.[3];
	const branch = head?.[4] ?? "";
	const sha = head?.[5];

	const field = (name: string): string | undefined => {
		const re = new RegExp(`^\\s*${name}\\s+(.+)$`);
		for (const l of lines) {
			const m = l.match(re);
			if (m?.[1]) return m[1].trim();
		}
		return undefined;
	};

	const logIdx = lines.findIndex((l) => l.includes("--- log tail ---"));
	const eventsIdx = lines.findIndex((l, i) => i > logIdx && l.includes("--- events ---"));
	const logTail =
		logIdx >= 0
			? lines
					.slice(logIdx + 1, eventsIdx > logIdx ? eventsIdx : logIdx + 30)
					.join("\n")
					.trim()
			: undefined;

	return {
		id,
		project,
		branch,
		sha,
		state: normalizeShipState(rawState),
		summary: field("message"),
		mrUrl: field("MR"),
		pipelineUrl: field("pipeline"),
		failedJob: field("failed job"),
		detail: field("detail") ?? (rawState.includes("(") ? rawState : undefined),
		logTail: logTail || undefined,
		updatedAt: field("updated"),
	};
}

export function normalizeShipState(raw: string): ShipState {
	const s = raw.toLowerCase().trim();
	if (s.startsWith("verified")) return "verified";
	if (s.startsWith("rejected")) return "rejected";
	if (s.startsWith("queued")) return "queued";
	if (s.startsWith("merging")) return "merging";
	if (s.startsWith("mr_pipeline")) return "mr_pipeline";
	if (s.startsWith("verifying")) return "verifying";
	return "unknown";
}
