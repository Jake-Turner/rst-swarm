import { FakeFindingStore } from "./fake-finding-store.ts";
import { findingStoreContract } from "./finding-store.contract.ts";

findingStoreContract("fake finding store", () => {
	const store = new FakeFindingStore();
	return { store, record: (runId, agent, draft, at) => store.record(runId, agent, draft, at) };
});
