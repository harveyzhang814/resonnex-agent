// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts (streaming reply collect)
// dropped: multi-turn follow-up, image attachments
import type { Agent } from "@earendil-works/pi-agent-core";
import type { JsonlMessage } from "@harvey-agent/lib";

/**
 * Run one prompt turn, collect reply text, return it.
 * Owns all Pi-specific event types so app/host doesn't need to import Pi.
 *
 * Pi AgentEvent shape:
 *   agent_end  → { type: "agent_end"; messages: AgentMessage[] }
 *   AgentMessage with role "assistant" has content: (TextContent | ThinkingContent | ToolCall)[]
 *   TextContent has { type: "text"; text: string }
 */
export async function runTurn(agent: Agent, text: string): Promise<string> {
	let replyText = "";

	const unsub = agent.subscribe((evt) => {
		if (evt.type === "agent_end") {
			const msgs = evt.messages;
			// Find the last assistant message in this turn's output
			for (let i = msgs.length - 1; i >= 0; i--) {
				const m = msgs[i] as any;
				if (m.role === "assistant") {
					const parts: string[] = [];
					for (const block of m.content ?? []) {
						if (block.type === "text" && typeof block.text === "string") {
							parts.push(block.text);
						}
					}
					replyText = parts.join("");
					break;
				}
			}
		}
	});

	try {
		await agent.prompt(text);
	} finally {
		unsub();
	}

	return replyText;
}

/**
 * Restore previous session messages into agent state.
 * Converts flat JsonlMessage objects to Pi's AgentMessage format.
 * JsonlMessage has role/content/timestamp which is compatible at runtime.
 */
export function restoreSession(agent: Agent, messages: JsonlMessage[]): void {
	if (messages.length === 0) return;
	// Pi's AgentState.messages setter accepts AgentMessage[].
	// JsonlMessage (role/content/timestamp) is structurally compatible at runtime.
	// Cast via unknown to satisfy TypeScript; Pi validates on next prompt call.
	agent.state.messages = messages as unknown as any[];
}

/**
 * Get the last assistant message from agent state as a JsonlMessage for persistence.
 * Extracts text content from Pi's structured content blocks.
 */
export function getLastAssistantMessage(agent: Agent): JsonlMessage | null {
	const messages = agent.state.messages;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i] as any;
		if (m.role === "assistant") {
			// Flatten content blocks to a string for jsonl storage
			let content: unknown = m.content;
			if (Array.isArray(content)) {
				const text = content
					.filter((c: any) => c.type === "text")
					.map((c: any) => c.text ?? "")
					.join("");
				content = text;
			}
			return {
				role: "assistant",
				content,
				timestamp: (m as any).timestamp ?? Date.now(),
			};
		}
	}
	return null;
}
