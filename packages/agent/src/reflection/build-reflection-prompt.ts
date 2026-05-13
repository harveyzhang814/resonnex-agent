// borrow-from: none; dropped: embedding search, multi-turn context window management
import type { ReflectionTask } from "./reflection.js";

export function buildReflectionPrompt(task: ReflectionTask): string {
	const messages = task.messageSnapshot as Array<{ role: string; content: unknown }>;

	const lines: string[] = [];
	for (const m of messages) {
		if (m.role !== "user" && m.role !== "assistant") continue;
		const speaker = m.role === "user" ? "User" : "Assistant";
		const raw = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
		// Strip injected <persistent-context> blocks so the reflection agent only sees actual content
		const clean = raw.replace(/<persistent-context>[\s\S]*?<\/persistent-context>\n*/g, "").trim();
		if (clean) lines.push(`${speaker}: ${clean}`);
	}

	return `Agent: ${task.agentId}
Session: ${task.sessionId}

<conversation>
${lines.join("\n")}
</conversation>

Analyze the conversation. If you find something worth remembering (confidence ≥ 0.7), call write_candidate once. Otherwise do nothing.`;
}
