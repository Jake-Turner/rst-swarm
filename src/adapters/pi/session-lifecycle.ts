/**
 * The host lifecycle pi's extensions expect (pi 1.8 SDK, proven in vendor/rst/test/sdk.test.ts):
 * `session_start` only fires after the host calls `bindExtensions({})`, and `session_shutdown`
 * only when the host emits it before dispose(). The pi CLI does both; our sessions must too.
 */
import type { AgentSession } from "@earendil-works/pi-coding-agent";

/** Emit `session_start` (extensions open their records here). Call once, after createAgentSession. */
export async function bindSessionExtensions(session: AgentSession): Promise<void> {
	await session.bindExtensions({});
}

/** Emit `session_shutdown` (extensions flush summaries here), then dispose. */
export async function closeSession(session: AgentSession): Promise<void> {
	try {
		await session.extensionRunner.emit({
			type: "session_shutdown",
			reason: "quit",
		});
	} finally {
		session.dispose();
	}
}

/** Fire-and-forget close, for synchronous dispose() paths. */
export function closeSessionSoon(session: AgentSession): void {
	void closeSession(session).catch(() => {});
}
