// test/core/lab-contract.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	gateCommandFor,
	type LabContract,
	parseLabContract,
	preflight,
	runnerOutside,
} from "../../src/core/lab-contract.ts";

const valid = {
	project: "p",
	root: "/r",
	runner: ["/r/.venv/bin/pytest", "-q"],
	readOnly: ["/r/.venv"],
	probes: [{ name: "pytest", argv: ["/r/.venv/bin/pytest", "--version"], timeoutMs: 30000 }],
};

test("lab: a valid contract parses", () => {
	const c = parseLabContract(valid);
	assert.equal(c.runner[0], "/r/.venv/bin/pytest");
	assert.deepEqual(c.readOnly, ["/r/.venv"]);
});

test("lab: relative runner, relative probe, missing probes and bad timeouts are refused with a reason", () => {
	assert.throws(() => parseLabContract({ ...valid, runner: ["pytest"] }), /runner\[0\] must be an absolute path/);
	assert.throws(
		() => parseLabContract({ ...valid, probes: [{ name: "x", argv: ["python3"], timeoutMs: 1 }] }),
		/probe x: argv\[0\] must be an absolute path/,
	);
	assert.throws(() => parseLabContract({ ...valid, probes: [] }), /at least one probe/);
	assert.throws(
		() => parseLabContract({ ...valid, probes: [{ name: "x", argv: ["/bin/true"], timeoutMs: 0 }] }),
		/timeoutMs/,
	);
	assert.throws(() => parseLabContract({ ...valid, readOnly: ["rel"] }), /readOnly/);
	assert.throws(() => parseLabContract({ ...valid, root: "" }), /root/);
});

test("lab: the runner must live outside the worktree, so a worker can never supply it", () => {
	const c = parseLabContract(valid);
	assert.equal(runnerOutside(c, "/runs/wt/p/swarm/a"), true);
	assert.equal(runnerOutside({ ...c, runner: ["/runs/wt/p/swarm/a/pytest"] }, "/runs/wt/p/swarm/a"), false);
	assert.equal(runnerOutside(c, "/r/.venv"), false, "a worktree containing the runner");
});

test("lab: the gate command is the quoted absolute runner argv", () => {
	assert.equal(gateCommandFor(parseLabContract(valid)), "'/r/.venv/bin/pytest' '-q'");
	assert.equal(gateCommandFor({ ...parseLabContract(valid), runner: ["/a b/x", "it's"] }), `'/a b/x' 'it'\\''s'`);
});

test("lab: preflight runs every probe with its own timeout and reports each failure", async () => {
	const c: LabContract = {
		...parseLabContract(valid),
		probes: [
			{ name: "ok", argv: ["/bin/true"], timeoutMs: 5 },
			{ name: "bad", argv: ["/bin/false"], timeoutMs: 7 },
		],
	};
	const seen: Array<[string, number]> = [];
	const r = await preflight(c, (argv, t) => {
		seen.push([argv[0]!, t]);
		return { ok: argv[0] === "/bin/true", out: argv[0] === "/bin/true" ? "" : "exit 1" };
	});
	assert.equal(r.ok, false);
	assert.deepEqual(r.failures, [{ name: "bad", detail: "exit 1" }]);
	assert.deepEqual(seen, [
		["/bin/true", 5],
		["/bin/false", 7],
	]);
});
