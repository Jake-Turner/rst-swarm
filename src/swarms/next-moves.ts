/**
 * The dispatch order's command line (plan: control surface, cs18): the one adapter the TTech engine's
 * queue-runner calls each tick to learn the order next_moves would run its inbox in.
 *
 * `node src/swarms/next-moves.ts --runs <dir> --json --candidates <file>` reads the candidates as a
 * JSON array of {id, priority} from the file, or from stdin when the flag is absent, and prints one
 * JSON object {order, why, rankedAt, moveCount} and nothing else, so the caller parses the whole of
 * stdout. Any error prints {error} and exits 1: the engine then keeps its own order rather than
 * stopping. The ranking is asked for as many lines as there are candidates, because the engine's
 * inbox holds more items than the founder's shortlist shows, and a move outside the shortlist is
 * still an item to dispatch.
 */
import { readFileSync } from "node:fs";
import { dispatchOrder } from "../core/dispatch-order.ts";
import { readNextMoves } from "./ui.ts";

export interface Args {
	runsDir: string;
	json: boolean;
	/** The file the candidates are read from; stdin when it is absent. */
	candidatesFile?: string;
}

/** `--runs <dir> [--json] [--candidates <file>]` */
export function parseArgs(argv: string[]): Args {
	let runsDir: string | undefined;
	let candidatesFile: string | undefined;
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--json") json = true;
		else if (arg === "--runs") runsDir = argv[++i];
		else if (arg === "--candidates") candidatesFile = argv[++i];
		else if (arg.startsWith("--runs=")) runsDir = arg.slice("--runs=".length);
		else if (arg.startsWith("--candidates=")) candidatesFile = arg.slice("--candidates=".length);
		else throw new Error(`unknown argument: ${arg}`);
	}
	if (!runsDir) throw new Error("--runs <dir> is required: it is where the ledger and the moves live");
	return { runsDir, json, ...(candidatesFile === undefined ? {} : { candidatesFile }) };
}

/** The candidates a caller passes: an array of {id, priority?}, and nothing else. */
export function parseCandidates(text: string): { id: string; priority?: number }[] {
	const raw: unknown = JSON.parse(text);
	if (!Array.isArray(raw)) throw new Error("candidates must be a JSON array of {id, priority?}");
	return raw.map((row: unknown, index) => {
		const entry = (row ?? {}) as Record<string, unknown>;
		if (typeof entry.id !== "string" || entry.id === "") throw new Error(`candidate #${index + 1} has no id`);
		const priority = entry.priority;
		return typeof priority === "number" && Number.isFinite(priority) ? { id: entry.id, priority } : { id: entry.id };
	});
}

/** The printed object: the order, the sentence per id, when it was ranked, and how many moves it ranked. */
export async function dispatchPrintout(
	runsDir: string,
	candidates: { id: string; priority?: number }[],
	now: () => Date = () => new Date(),
): Promise<{ order: string[]; why: Record<string, string>; rankedAt: string; moveCount: number }> {
	// One line of ranking per candidate with nothing left to spare: the cut must never be the reason an
	// inbox item is missing from the order.
	const limit = Math.max(candidates.length, 1);
	const view = await readNextMoves(runsDir, undefined, Date.now(), limit);
	const { order, why } = dispatchOrder({
		candidates,
		moves: view.moves.map((move) => ({
			id: move.id,
			...(move.blockedBy === undefined ? {} : { blockedBy: move.blockedBy }),
		})),
	});
	return { order, why, rankedAt: now().toISOString(), moveCount: view.moves.length };
}

async function readStdin(): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const text = args.candidatesFile === undefined ? await readStdin() : readFileSync(args.candidatesFile, "utf8");
	if (text.trim() === "")
		throw new Error("no candidates: pass a JSON array of {id, priority?} on stdin or in --candidates");
	const printout = await dispatchPrintout(args.runsDir, parseCandidates(text));
	process.stdout.write(`${JSON.stringify(printout)}\n`);
}

if (process.argv[1] && /next-moves\.ts$/.test(process.argv[1])) {
	main().catch((e: unknown) => {
		process.stdout.write(`${JSON.stringify({ error: e instanceof Error ? e.message : String(e) })}\n`);
		process.exitCode = 1;
	});
}
