// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts (streaming reply collect)
// dropped: multi-turn follow-up, image attachments
import type { JsonlMessage } from "@harvey-agent/lib";
import type { AgentLike } from "./agent-like.js";

/**
 * Run one prompt turn, collect reply text, return it.
 * Owns all Pi-specific event types so app/host doesn't need to import Pi.
 *
 * Pi AgentEvent shape:
 *   agent_end  → { type: "agent_end"; messages: AgentMessage[] }
 *   AgentMessage with role "assistant" has content: (TextContent | ThinkingContent | ToolCall)[]
 *   TextContent has { type: "text"; text: string }
 */
export async function runTurn(agent: AgentLike, text: string): Promise<string> {
	let replyText = "";

	const unsub = agent.subscribe((evt: any) => {
		if (evt.type === "agent_end") {
			const msgs = evt.messages;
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
export function restoreSession(agent: AgentLike, messages: JsonlMessage[]): void {
	if (messages.length === 0) return;
	// Pi's AgentState.messages setter accepts AgentMessage[].
	// JsonlMessage (role/content/timestamp) is structurally compatible at runtime.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(agent.state as any).messages = messages;
}

/**
 * Get the last assistant message from agent state as a JsonlMessage for persistence.
 * Extracts text content from Pi's structured content blocks.
 */
export function getLastAssistantMessage(agent: AgentLike): JsonlMessage | null {
	const messages = agent.state.messages;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i] as any;
		if (m.role === "assistant") {
			let content: unknown = m.content;
			if (Array.isArray(content)) {
				content = content
					.filter((c: any) => c.type === "text")
					.map((c: any) => c.text ?? "")
					.join("");
			}
			return {
				role: "assistant",
				content,
				timestamp: m.timestamp ?? Date.now(),
			};
		}
	}
	return null;
}
