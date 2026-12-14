/**
 * One-shot static server (testability #2): a tester points it at a built site and runs one command
 * with BASE_URL, instead of starting a background server that outlives the command. The process is
 * spawned as a child so the tests see what a worker sees: a real port, a real exit code.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resolveRequest, serveDist, startStaticServer } from "../../../src/adapters/sandbox/static-serve.ts";
import { sandboxCommand } from "../../../src/adapters/sandbox/bwrap.ts";

/** A built site: the pages TTech's CloudFront serves extensionless, plus one asset. */
function site(): string {
	const root = mkdtempSync(join(tmpdir(), "dist-"));
	for (const [path, body] of [
		["index.html", "<h1>home</h1>"],
		["preview.html", "<h1>preview</h1>"],
		["demos/dental/index.html", "<h1>dental</h1>"],
		["_astro/site.css", "body{}"],
	] as const) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), body);
	}
	return root;
}

const get = async (url: string) => {
	const res = await fetch(url);
	return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
};

/** Run serve-dist in a child: `serve-dist <dir> -- sh -c <script>`, with the results a worker would read. */
function run(dir: string, script: string) {
	const child = spawn(process.execPath, ["src/adapters/sandbox/static-serve.ts", dir, "--", "sh", "-c", script], {
		cwd: new URL("../../../", import.meta.url).pathname,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let out = "";
	child.stdout.on("data", (d) => (out += String(d)));
	child.stderr.on("data", (d) => (out += String(d)));
	const exited = new Promise<number>((ok) => child.once("exit", (code) => ok(code ?? -1)));
	return { child, out: () => out, exited };
}

const baseUrl = (out: string): string => out.match(/at (http:\/\/127\.0\.0\.1:\d+)/)?.[1] ?? "";

test("static-serve: CloudFront's extensionless rewrites and directory indexes resolve to the page", () => {
	const root = site();
	assert.equal(resolveRequest(root, "/"), join(root, "index.html"));
	assert.equal(resolveRequest(root, "/preview"), join(root, "preview.html"));
	assert.equal(resolveRequest(root, "/preview.html"), join(root, "preview.html"));
	assert.equal(resolveRequest(root, "/demos/dental"), join(root, "demos/dental/index.html"));
	assert.equal(resolveRequest(root, "/demos/dental/"), join(root, "demos/dental/index.html"));
	assert.equal(resolveRequest(root, "/_astro/site.css"), join(root, "_astro/site.css"));
	assert.equal(resolveRequest(root, "/missing"), null, "a missing page is a 404, not the home page");
});

test("static-serve: never serves a path outside the target directory", () => {
	const root = site();
	writeFileSync(join(root, "..", "secret.txt"), "secret");
	assert.equal(resolveRequest(root, "/../secret.txt"), null);
	assert.equal(resolveRequest(root, "/%2e%2e/secret.txt"), null);
});

test("static-serve: serves extensionless HTML rewrites over HTTP and /health is 200", async () => {
	const root = site();
	const server = await startStaticServer(root);
	try {
		const preview = await get(`${server.url}/preview`);
		assert.equal(preview.status, 200);
		assert.match(preview.type ?? "", /text\/html/);
		assert.equal(preview.body, "<h1>preview</h1>");
		const dental = await get(`${server.url}/demos/dental`);
		assert.equal(dental.body, "<h1>dental</h1>");
		const css = await get(`${server.url}/_astro/site.css`);
		assert.match(css.type ?? "", /text\/css/);
		const health = await get(`${server.url}/health`);
		assert.equal(health.status, 200);
		assert.equal((await get(`${server.url}/missing`)).status, 404);
	} finally {
		await server.close();
	}
});

test("static-serve: the wrapped command gets BASE_URL for a loopback server that is already serving", async () => {
	const run1 = run(site(), 'curl -sf "$BASE_URL/health" && curl -sf "$BASE_URL/preview" && curl -sf "$BASE_URL"');
	const code = await run1.exited;
	assert.equal(code, 0, run1.out());
	assert.match(run1.out(), /ok<h1>preview<\/h1><h1>home<\/h1>/);
	assert.match(baseUrl(run1.out()), /^http:\/\/127\.0\.0\.1:\d+$/);
});

test("static-serve: a failing command's exit code reaches the caller", async () => {
	const r = run(site(), "exit 3");
	assert.equal(await r.exited, 3);
});

test("static-serve: the server is stopped when the command exits, so the port is free again", async () => {
	const r = run(site(), 'curl -sf "$BASE_URL/health"');
	assert.equal(await r.exited, 0, r.out());
	const port = Number(new URL(baseUrl(r.out())).port);
	await assert.rejects(fetch(`http://127.0.0.1:${port}/health`), "the server must not outlive the command");
	const reuse = createServer();
	await new Promise<void>((ok, fail) => {
		reuse.once("error", fail);
		reuse.listen(port, "127.0.0.1", ok);
	});
	await new Promise<void>((ok) => reuse.close(() => ok()));
});

test("static-serve: serveDist reports a bad invocation instead of starting a server", async () => {
	const errors: string[] = [];
	const code = await serveDist(["dist"], { out: () => {}, err: (s) => errors.push(s) });
	assert.equal(code, 2);
	assert.match(errors.join(""), /usage: serve-dist <dir> -- <command>/);
});

test("sandboxCommand: installs the serve-dist wrapper next to agent-browser", () => {
	const dir = site();
	const command = sandboxCommand({ rw: [dir], cwd: dir }, "true");
	assert.match(command, /\/tmp\/bin\/serve-dist/);
	assert.match(command, /serve-dist\.ts/);
});
