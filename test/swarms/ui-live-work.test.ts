import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { LiveWork } from "../../src/core/live-work.ts";
import { startUi } from "../../src/swarms/ui.ts";

const LIVE: LiveWork = {
	dispatcher: { state: "running", heartbeatAgeS: 2, todaySpendUsd: 9.66, dailyCapEur: 50, maxConcurrent: 3 },
	inFlight: [
		{
			id: "tt-fix-x",
			runId: "r1",
			title: "Fix consent",
			state: "active",
			wallMin: 240,
			activeMin: 39.5,
			lastEventMin: 0.5,
		},
	],
	headline: "1 running",
};

test("UI: GET /api/live serves live work, and the header pill is a button with its own popover", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-live-"));
	const { url, server } = await startUi(dir, 0, { readLive: () => LIVE, readHealth: async () => ({}) as never });
	try {
		assert.deepEqual(await (await fetch(`${url}api/live`)).json(), LIVE);
		const html = await (await fetch(url)).text();
		assert.match(html, /<button id="pulse" data-act="live"/);
		assert.match(html, /<div id="live-pop" hidden role="dialog" aria-label="Work in flight">/);
		assert.match(html, /fetchLive\(\)/);
	} finally {
		server.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
