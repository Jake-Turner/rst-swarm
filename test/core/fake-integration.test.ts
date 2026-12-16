// test/core/fake-integration.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeIntegration } from "./fake-integration.ts";
import { integrationContract } from "./integration.contract.ts";

integrationContract("fake IntegrationPort", () => {
	const fake = new FakeIntegration("/tmp/target-repo", "/tmp/source-repo");
	const tips = new Map<string, string>();
	return {
		port: fake,
		repo: fake.repo,
		source: fake.source,
		commitInSource: (branch: string, files: Record<string, string>, parents: string[] = []) => {
			// A branch tip is built on the commit the caller names, else on the branch's own tip.
			const full = fake.commitOnBranch(branch, files, parents[0] ?? tips.get(branch));
			tips.set(branch, full);
			return { full, short: full.slice(0, 10) };
		},
		targetCheckout: () => fake.targetCheckout(),
		readFile: (wt: string, f: string) => fake.readFile(wt, f),
		head: (wt: string) => fake.head(wt),
	};
});

test("fake IntegrationPort: a worktree lives beside the repo, under <repoName>-wt", () => {
	const fake = new FakeIntegration("/tmp/target-repo", "/tmp/source-repo");
	assert.equal(fake.createWorktree(fake.repo, "land/many-1", "main"), "/tmp/target-repo-wt/land-many-1");
});
