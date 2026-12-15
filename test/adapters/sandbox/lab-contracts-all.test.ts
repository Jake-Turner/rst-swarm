import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { TTECH_ROOT } from "../../../src/adapters/ttech/gate.ts";
import { parseLabContract, runnerOutside } from "../../../src/core/lab-contract.ts";

const LAB_FILES = ["labs/jobfind.json", "labs/ttech.json", "labs/harness.json", "labs/house.json"];

describe("all repo Lab Contracts", () => {
	it("labs/ holds exactly the four known contracts", () => {
		assert.deepEqual(
			readdirSync("labs")
				.filter((f) => f.endsWith(".json"))
				.map((f) => `labs/${f}`)
				.sort(),
			[...LAB_FILES].sort(),
		);
	});

	it("every labs/*.json parses cleanly and keeps runner outside worktrees", () => {
		for (const file of LAB_FILES) {
			const lab = parseLabContract(JSON.parse(readFileSync(file, "utf8")));
			assert.equal(
				runnerOutside(lab, `${lab.root}/wt/sample-task`),
				true,
				`${file}: runner/readOnly must stay outside worktrees`,
			);
		}
	});

	it("labs/ttech.json root matches TTECH_ROOT (build.ts requires lab.root === --root)", () => {
		const lab = parseLabContract(JSON.parse(readFileSync("labs/ttech.json", "utf8")));
		assert.equal(lab.root, TTECH_ROOT);
	});
});
