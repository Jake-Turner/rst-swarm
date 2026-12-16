# cs18: the engine patch — dispatch order from next_moves, and a per-core load throttle

**Not applied by this build.** This document is the change a person applies in the
`TTech-project` repo; the harness build only ships the order function, the CLI and the tests
that prove them.

## Why

The queue-runner sorts its own inbox (P0, then project, then builds before explores, then
priority), so the order work runs in is not the order the PM and the founder look at in
`next_moves`: mission explores starve behind builds and a ranked move never jumps a queue.

`readNextMoves` also cut its list at 8 lines. Measured 2026-12-16 09:35: 8 moves returned while
16 inbox items waited. So the patch joins the two rules instead of replacing one with the other:
the ranking reorders the inbox, and every item the ranking does not name still runs. A veto is the
only thing that removes an item, because a person said no.

The absolute load throttle is tuned to the machine it was written on: on a small box it never
throttles, on a large one it throttles far too early. Load per core says the same thing on any
machine.

## What the harness provides (already on `main`)

```
node src/swarms/next-moves.ts --runs <runsDir> --json
```

* candidates on stdin as a JSON array of `{id, priority?}` (`--candidates <file>` reads a file instead);
* stdout is **one** JSON object: `{order: string[], why: Record<string, string>, rankedAt: string, moveCount: number}`;
* exit 0 on success; on any error it prints `{error: string}` and exits 1;
* the ranking is asked for as many lines as there are candidates, so no open ledger item is cut;
* a candidate the founder overrode (`priority: 0`) is first; ranked moves follow in ranked order
  (share/cap-blocked ones after the unblocked); items no move names keep their queue order;
  a `vetoed` item is absent from `order`.

The CLI is read-only and does not spend.

## The patch

```diff
--- a/src/queue-runner.ts
+++ b/src/queue-runner.ts
@@
-import { readFileSync } from "node:fs";
+import { execFileSync } from "node:child_process";
+import { availableParallelism, loadavg } from "node:os";
+import { readFileSync } from "node:fs";
+import { dirname, join } from "node:path";
+import { fileURLToPath } from "node:url";
+
+/** The harness checkout that holds the CLI; set HARNESS_DIR when it is not beside this repo. */
+const HARNESS_DIR = process.env.HARNESS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "swarm-harness");
+
+/**
+ * Reorder the inbox the way the PM and the founder see it, and drop what they vetoed. A failure of
+ * any kind keeps the caller's own order: the queue must never stop because the shortlist did.
+ */
+function dispatchOrder(candidates: QueueCandidate[]): QueueCandidate[] {
+	try {
+		const stdout = execFileSync(process.execPath, ["src/swarms/next-moves.ts", "--runs", RUNS_DIR, "--json"], {
+			cwd: HARNESS_DIR,
+			input: JSON.stringify(candidates.map((c) => ({ id: c.id, priority: c.priority }))),
+			encoding: "utf8",
+			timeout: 10_000,
+			maxBuffer: 8 * 1024 * 1024,
+		});
+		const answer = JSON.parse(stdout) as { order?: string[] };
+		if (!Array.isArray(answer.order)) throw new Error("next-moves printed no order");
+		const byId = new Map(candidates.map((c) => [c.id, c]));
+		const ordered = answer.order.flatMap((id) => {
+			const candidate = byId.get(id);
+			if (candidate === undefined) return [];
+			byId.delete(id);
+			return [candidate];
+		});
+		// Ids in no order are the vetoed ones: a person said no, so they do not run this tick.
+		if (byId.size > 0)
+			log(`next-moves did not dispatch ${byId.size} vetoed item(s): ${[...byId.keys()].join(", ")}`);
+		return ordered;
+	} catch (e) {
+		log(`next-moves dispatch order unavailable, keeping the queue\'s own sort: ${(e as Error).message}`);
+		return candidates;
+	}
+}
@@
-const MAX_CONCURRENT_SLOTS = 4;
-const LOAD_THROTTLE = 16;
-
-function availableSlots(maxConcurrent: number): number {
-	if (loadavg()[0] > LOAD_THROTTLE) return 0;
-	return maxConcurrent;
-}
+const MAX_CONCURRENT_SLOTS = 4;
+/** Load per core: above this the machine is saturated, above half it has room for one more. */
+const BUSY_PER_CORE = 0.8;
+const ONE_MORE_PER_CORE = 0.5;
+
+/**
+ * Slots by load per core, not by an absolute load tuned to one machine: on a 20-core box a load of
+ * 16 is 0.8 per core (no slots), which is what the old constant did there, and the same fractions
+ * hold on a 4-core laptop or a 96-core server.
+ */
+function availableSlots(maxConcurrent: number): number {
+	const perCore = loadavg()[0]! / availableParallelism();
+	if (perCore > BUSY_PER_CORE) return 0;
+	if (perCore > ONE_MORE_PER_CORE) return 1;
+	return maxConcurrent;
+}
@@
 export function nextCandidates(queue: QueueState, maxConcurrent: number): QueueCandidate[] {
 	const open = queue.items.filter((item) => item.status === "open");
 	const sorted = open.sort(byQueueRules);
+	// Before any slicing: the ranking reorders the whole inbox, and an id it leaves out is the veto.
+	const ordered = dispatchOrder(sorted);
 	const slots = availableSlots(maxConcurrent);
-	return sorted.slice(0, slots);
+	return ordered.slice(0, slots);
 }
```

### Notes for the person applying it

* `RUNS_DIR` is the runs directory the queue-runner already reads for the ledger; pass the same
  value here. `HARNESS_DIR` is the harness checkout (default: a sibling `swarm-harness`).
* `byQueueRules` stays as the fallback and as the order of the candidates handed to the CLI, so the
  CLI's candidate order is the queue's own: that decides ties among items the ranking treats alike,
  and the order of the items no move names.
* A failure logs one line per tick, naming the error (`log` is the queue-runner's existing logger).
  Nothing else changes, so a harness that is missing or slow costs one log line and the old sort.
* 10 s timeout: the CLI is measured at about 100 ms on the live runs dir.
* Run the harness's own tests before landing this:
  `node --test test/core/dispatch-order.test.ts test/swarms/next-moves-cli.test.ts`.
