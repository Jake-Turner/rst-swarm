/**
 * The shared worker protocol is backend-neutral: every swarm appends PROTOCOL to its systemPrompt, so a rule
 * that binds every worker (worktree cwd, verbatim replay of cited commands) belongs here, not in one adapter.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PROTOCOL } from "../../src/swarms/common.ts";

test("PROTOCOL carries the worker rules both backends must see", () => {
	assert.match(PROTOCOL, /Your shell starts in your worktree\./);
	assert.match(
		PROTOCOL,
		/Cited commands are replayed verbatim: run each one you cite once bare \(no cd, pipes or redirects\)/,
	);
});

test("PROTOCOL is not backend namespaced: no vibe-specific tool naming leaks in", () => {
	assert.doesNotMatch(PROTOCOL, /swarm_\*/);
	assert.doesNotMatch(PROTOCOL, /built-in tools/i);
});
