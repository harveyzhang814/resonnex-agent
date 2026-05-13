// borrow-from: curator.py (agentic loop pattern); dropped: embedding search, Python dataclass
// Each reflection task creates a fresh Pi.Agent — it must not hold the conversation Agent reference.
import type { Agent } from "@earendil-works/pi-agent-core";
import { runTurn } from "../runtime/run-turn.js";
import { buildReflectionPrompt } from "./build-reflection-prompt.js";
import type { ReflectionTask } from "./reflection.js";

export const REFLECTION_SOUL = `You are a memory curator for a personal AI assistant.

Your job: analyze a conversation and decide if anything is worth saving to long-term memory.

Rules:
- Only write candidates with confidence ≥ 0.7
- Only write facts the user explicitly stated, clear preferences, or patterns that repeat
- Do NOT write: generic observations, speculation, obvious facts, or content from <persistent-context>
- Write at most ONE candidate per conversation
- If nothing meets the bar: do nothing

Types:
- fact: A specific fact about the user (name, location, role, project context)
- preference: Something the user likes, dislikes, or prefers
- failure: Something the assistant did wrong that should not be repeated

Scopes:
- core: Relevant across all agents (personal facts, universal preferences)
- agent: Relevant only to this agent (task-specific patterns, style preferences)`;

export type ReflectionAgentCreator = (task: ReflectionTask) => Agent;

export function createReflectionTaskRunner(agentCreator: ReflectionAgentCreator) {
	return async (task: ReflectionTask): Promise<void> => {
		const agent = agentCreator(task);
		const prompt = buildReflectionPrompt(task);
		await runTurn(agent, prompt);
	};
}
