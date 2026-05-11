// borrow-from: openclaw/src/agents/pi-embedded-runner/system-prompt.ts; dropped: sandbox info, model-specific tweaks
export interface SystemPromptInput {
	soul: string;
	agentsRules: string;
}

export function buildSystemPrompt(input: SystemPromptInput): string {
	const soul = input.soul.trim() || "(no persona configured)";
	const rules = input.agentsRules.trim() || "(no rules configured)";
	return [
		"<soul>",
		soul,
		"</soul>",
		"",
		"<agents>",
		rules,
		"</agents>",
		"",
		"Persistent memory and pending candidates are injected per-turn before the user message.",
	].join("\n");
}
