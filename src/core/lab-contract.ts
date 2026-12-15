/**
 * P11: a repo's Lab Contract, the tools a worker's gate needs, declared rather than assumed. The
 * gate runs the declared runner by absolute path, with `readOnly` paths re-bound read-only, so a
 * runner a worker writes inside its worktree is never the one that runs. Preflight probes run
 * before any worker is spawned: a broken lab costs nothing.
 */
export interface LabProbe {
	name: string;
	argv: string[];
	timeoutMs: number;
}
export interface LabContract {
	project: string;
	/** Absolute repo root the swarm's --root must equal. */
	root: string;
	/** Gate command argv; argv[0] absolute. */
	runner: string[];
	/** Absolute paths re-bound read-only inside the gate sandbox (e.g. the venv). */
	readOnly: string[];
	probes: LabProbe[];
}

export type ProbeRunner = (
	argv: string[],
	timeoutMs: number,
) => { ok: boolean; out: string } | Promise<{ ok: boolean; out: string }>;

const abs = (p: unknown): p is string => typeof p === "string" && p.startsWith("/");
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

export function parseLabContract(raw: unknown): LabContract {
	const o = (raw ?? {}) as Record<string, unknown>;
	if (typeof o.project !== "string" || !o.project) throw new Error("lab: project must be a non-empty string");
	if (!abs(o.root)) throw new Error("lab: root must be an absolute path");
	if (!strings(o.runner) || !o.runner.length || !abs(o.runner[0]))
		throw new Error("lab: runner[0] must be an absolute path");
	const readOnly = o.readOnly ?? [];
	if (!strings(readOnly) || !readOnly.every(abs)) throw new Error("lab: readOnly must be absolute paths");
	if (!Array.isArray(o.probes) || !o.probes.length) throw new Error("lab: at least one probe is required");
	const probes = o.probes.map((p: Record<string, unknown>) => {
		const name = typeof p.name === "string" && p.name ? p.name : "?";
		if (!strings(p.argv) || !abs(p.argv[0])) throw new Error(`lab: probe ${name}: argv[0] must be an absolute path`);
		const t = p.timeoutMs;
		if (typeof t !== "number" || !Number.isInteger(t) || t <= 0 || t > 600_000)
			throw new Error(`lab: probe ${name}: timeoutMs must be an integer in 1..600000`);
		return { name, argv: p.argv, timeoutMs: t };
	});
	return { project: o.project, root: o.root, runner: o.runner, readOnly, probes };
}

/** The runner is not inside the worktree (and the worktree is not inside the runner's path). */
export function runnerOutside(c: LabContract, worktree: string): boolean {
	const r = c.runner[0]!;
	const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
	return !inside(r, worktree) && !c.readOnly.some((p) => inside(worktree, p) || inside(p, worktree));
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
export const gateCommandFor = (c: LabContract) => c.runner.map(quote).join(" ");

export async function preflight(
	c: LabContract,
	run: ProbeRunner,
): Promise<{ ok: boolean; failures: Array<{ name: string; detail: string }> }> {
	const failures: Array<{ name: string; detail: string }> = [];
	for (const p of c.probes) {
		const r = await run(p.argv, p.timeoutMs);
		if (!r.ok) failures.push({ name: p.name, detail: r.out.trim().slice(-400) });
	}
	return { ok: failures.length === 0, failures };
}
