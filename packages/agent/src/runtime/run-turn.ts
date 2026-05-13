// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts (streaming reply collect)
// dropped: multi-turn follow-up, image attachments
// dangling tool_use synthesis: pi state getter returns the live array, so push() mutates state directly (Plan A verified)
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

export interface SynthToolResult {
	role: "toolResult";
	toolCallId: string;
	toolName: string;
	content: Array<{ type: "text"; text: string }>;
	isError: true;
	timestamp: number;
}

/**
 * After an abort, the last assistant message may contain tool calls that never
 * received a toolResult. Synthesize error results for each dangling call and push
 * them onto agent.state.messages so the next prompt doesn't cause a provider 400.
 *
 * Pi's state getter returns the live internal array, so push() mutates it directly.
 */
export function synthesizeDanglingToolResults(agent: Agent): SynthToolResult[] {
	const messages = agent.state.messages as any[];

	// Walk backwards to find the last assistant message with tool calls
	let lastAssistantIdx = -1;
	const danglingCalls: Array<{ id: string; name: string }> = [];

	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.role !== "assistant") continue;
		const toolCalls = (m.content ?? []).filter((c: any) => c.type === "toolCall");
		if (toolCalls.length > 0) {
			lastAssistantIdx = i;
			for (const tc of toolCalls) {
				danglingCalls.push({ id: tc.id, name: tc.name });
			}
		}
		break; // only check the last assistant message
	}

	if (lastAssistantIdx < 0 || danglingCalls.length === 0) return [];

	// Collect toolCallIds that already have a matching toolResult after lastAssistantIdx
	const resolved = new Set<string>();
	for (let i = lastAssistantIdx + 1; i < messages.length; i++) {
		const m = messages[i];
		if (m.role === "toolResult" && m.toolCallId) resolved.add(m.toolCallId);
	}

	const synths: SynthToolResult[] = [];
	for (const tc of danglingCalls) {
		if (!resolved.has(tc.id)) {
			synths.push({
				role: "toolResult",
				toolCallId: tc.id,
				toolName: tc.name,
				content: [{ type: "text", text: "[aborted by user]" }],
				isError: true,
				timestamp: Date.now(),
			});
		}
	}

	for (const s of synths) messages.push(s);
	return synths;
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
