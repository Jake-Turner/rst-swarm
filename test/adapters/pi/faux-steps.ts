import { fauxAssistantMessage, type FauxResponseStep } from "@earendil-works/pi-ai";

type Ctx = { messages: Array<{ role: string; content: unknown }> };

/** Text of every user message the model was shown, in order. */
export function userTexts(context: Ctx): string[] {
	return context.messages
		.filter((m) => m.role === "user")
		.map((m) =>
			typeof m.content === "string"
				? m.content
				: (m.content as Array<{ type: string; text?: string }>)
						.filter((b) => b.type === "text")
						.map((b) => b.text)
						.join(""),
		);
}

/** A response that records the context it was shown. */
export function recording(text: string, seen: string[][]): FauxResponseStep {
	return (context) => {
		seen.push(userTexts(context as unknown as Ctx));
		return fauxAssistantMessage(text);
	};
}

/** A response that blocks until released or aborted, so a run stays in flight. */
export function gated(text: string, seen?: string[][]) {
	let release!: () => void;
	const opened = new Promise<void>((r) => {
		release = r;
	});
	let entered!: () => void;
	const started = new Promise<void>((r) => {
		entered = r;
	});
	const step: FauxResponseStep = async (context, options) => {
		seen?.push(userTexts(context as unknown as Ctx));
		entered();
		const signal = options?.signal;
		await new Promise<void>((resolve) => {
			opened.then(resolve);
			signal?.addEventListener("abort", () => resolve(), { once: true });
		});
		if (signal?.aborted)
			return fauxAssistantMessage("", {
				stopReason: "aborted",
				errorMessage: "aborted",
			});
		return fauxAssistantMessage(text);
	};
	return { step, release, started };
}

export const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
	const end = Date.now() + ms;
	while (!cond()) {
		if (Date.now() > end) throw new Error("waitFor timed out");
		await tick(5);
	}
}
