import assert from "node:assert/strict";
import { test } from "node:test";
import { unreadLine } from "../../src/core/swarm.ts";

test("unreadLine: one formatter for the unread-mail line", () => {
	assert.equal(unreadLine(3), "[harness] Unread messages: 3 (call read_messages).");
	assert.equal(unreadLine(0), "[harness] Unread messages: 0.");
});
