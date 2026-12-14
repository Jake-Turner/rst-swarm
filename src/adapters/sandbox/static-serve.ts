/**
 * One-shot static server for a built site (design: testability #2). A tester needs the built
 * output over http://127.0.0.1:<port> because root-relative /_astro/*.css assets do not load
 * from file://, and a hand-rolled background server outlives the command that started it.
 *
 *   serve-dist <dir> -- <cmd> [args...]
 *
 * Binds 127.0.0.1:0 over <dir>, exports BASE_URL to the child, and stops the server when the
 * child exits, so the command owns the server's lifetime. Requests emulate CloudFront's
 * extensionless rewrites (/preview -> /preview.html, /demos/dental -> /demos/dental/index.html,
 * directories -> index.html) and /health answers 200 while the server is serving.
 * Self-contained (node builtins only): it is copied into the sandbox at /tmp/bin/serve-dist.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve, sep } from "node:path";
import { spawn } from "node:child_process";

const TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".txt": "text/plain; charset=utf-8",
	".xml": "application/xml",
	".webmanifest": "application/manifest+json",
};

const USAGE = "usage: serve-dist <dir> -- <command> [args...]";

/** The file a request path serves, or null: extensionless and directory paths fall back the way CloudFront does. */
export function resolveRequest(root: string, requestPath: string): string | null {
	let pathname: string;
	try {
		pathname = decodeURIComponent(new URL(requestPath, "http://127.0.0.1").pathname);
	} catch {
		return null;
	}
	const base = resolve(root);
	const inside = (p: string) => p.startsWith(base + sep);
	// CloudFront: the path as given, then its .html file, then its directory index.
	const candidates = [pathname];
	if (pathname.endsWith("/")) candidates.push(`${pathname}index.html`);
	else candidates.push(`${pathname}.html`, `${pathname}/index.html`);
	for (const candidate of candidates) {
		const file = normalize(join(base, candidate));
		if (!inside(file) || !existsSync(file)) continue;
		const stat = statSync(file);
		if (stat.isFile()) return file;
	}
	return null;
}

function send(res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
	res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body) });
	res.end(body);
}

/** Start the server on loopback; port 0 picks a free port. */
export async function startStaticServer(root: string): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer((req, res) => {
		const url = req.url ?? "/";
		if (url === "/health") return send(res, 200, "ok");
		if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "method not allowed");
		const file = resolveRequest(root, url);
		if (!file) return send(res, 404, `not found: ${url}`);
		res.writeHead(200, {
			"content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
			"content-length": statSync(file).size,
		});
		if (req.method === "HEAD") return res.end();
		createReadStream(file).pipe(res);
	});
	await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		url,
		close: () =>
			new Promise<void>((ok) => {
				server.close(() => ok());
				server.closeAllConnections();
			}),
	};
}

/** `serve-dist <dir> -- <cmd>`: the child's exit code, the server always stopped first. */
export async function serveDist(
	argv: string[],
	io: { out?: (s: string) => void; err?: (s: string) => void } = {},
): Promise<number> {
	const out = io.out ?? ((s: string) => process.stdout.write(s));
	const err = io.err ?? ((s: string) => process.stderr.write(s));
	const sep = argv.indexOf("--");
	const dir = sep > 0 ? argv[0] : undefined;
	const cmd = sep > 0 ? argv.slice(sep + 1) : [];
	if (!dir || !cmd.length) {
		err(`${USAGE}\n`);
		return 2;
	}
	if (!existsSync(resolve(dir))) {
		err(`serve-dist: no such directory: ${dir}\n`);
		return 2;
	}
	const server = await startStaticServer(dir);
	try {
		out(`serve-dist: ${resolve(dir)} at ${server.url}\n`);
		return await new Promise<number>((ok) => {
			const child = spawn(cmd[0], cmd.slice(1), {
				stdio: ["inherit", "inherit", "inherit"],
				env: { ...process.env, BASE_URL: server.url },
			});
			const stop = () => child.kill("SIGTERM");
			process.once("SIGTERM", stop);
			process.once("SIGINT", stop);
			child.once("error", (e) => {
				err(`serve-dist: ${e.message}\n`);
				ok(127);
			});
			child.once("exit", (code, signal) => ok(signal ? 128 : (code ?? 1)));
		});
	} finally {
		await server.close();
	}
}

if (import.meta.main) serveDist(process.argv.slice(2)).then((code) => process.exit(code));
