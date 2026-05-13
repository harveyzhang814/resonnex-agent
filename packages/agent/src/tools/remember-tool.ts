// borrow-from: none; dropped: embedding-based dedup (plain text append only)
import { appendMemory, scanForInjection } from "@harvey-agent/lib";

export function createRememberTool(agentMemPath: string) {
	return {
		name: "remember",
		label: "remember",
		description:
			"Save a piece of information to your persistent memory. Call this when the user explicitly asks you to remember something.",
		parameters: {
			type: "object" as const,
			properties: {
				text: { type: "string", description: "The text to save to memory" },
			},
			required: ["text"],
		},
		async execute(_toolCallId: string, params: { text: string }) {
			if (scanForInjection(params.text)) {
				throw new Error("Memory write rejected: injection pattern detected.");
			}
			await appendMemory(agentMemPath, params.text);
			return { result: "Remembered." };
		},
	};
}
