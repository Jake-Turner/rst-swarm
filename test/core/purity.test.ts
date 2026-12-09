import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";

/**
 * Core purity guard (design §3.0a): src/core imports nothing from node, pi or the outside
 * world. Every module under src/core is covered automatically, so a new core file cannot
 * slip in a non-pure import unnoticed.
 */
const CORE_DIR = "src/core";

/** Specifiers of `... from "x"`, bare `import "x"` and dynamic `import("x")`. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;

function specifiersOf(src: string): string[] {
	return [...src.matchAll(SPECIFIER)].map((m) => m[1]);
}

function isInsideCore(specifier: string): boolean {
	const core = resolve(CORE_DIR);
	const target = resolve(core, specifier);
	return target === core || target.startsWith(core + sep);
}

const coreFiles = readdirSync(CORE_DIR)
	.filter((file) => file.endsWith(".ts"))
	.sort();

test("core purity: every src/core module imports only from inside src/core", () => {
	assert.ok(coreFiles.length > 0, `expected *.ts modules in ${CORE_DIR}`);
	for (const file of coreFiles) {
		const where = `${CORE_DIR}/${file}`;
		for (const specifier of specifiersOf(readFileSync(join(CORE_DIR, file), "utf8"))) {
			assert.ok(!specifier.startsWith("node:"), `${where} imports ${specifier}: core must not import node builtins`);
			assert.ok(
				!specifier.startsWith("@earendil"),
				`${where} imports ${specifier}: core must not import pi packages`,
			);
			assert.ok(
				specifier.startsWith("./") && isInsideCore(specifier),
				`${where} imports ${specifier}: core must import only ./… specifiers inside src/core`,
			);
		}
	}
});
