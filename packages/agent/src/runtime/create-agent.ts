// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
// Phase 1: tools=[], transformContext is identity. Phase 2 wires memory.
// dropped: multi-account auth profile rotation, context-pruning extension
// Pi API: Agent constructor takes AgentOptions; model+systemPrompt set via initialState.
// getModel(provider, modelId) from @earendil-works/pi-ai; streamSimple is the StreamFn.
import { existsSync, readFileSync } from "node:fs";
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel, streamSimple } from "@earendil-works/pi-ai";
import type { AgentConfig } from "@harvey-agent/lib";
import { paths } from "@harvey-agent/lib";
import { buildSystemPrompt } from "./system-prompt.js";

export interface CreateAgentInput {
	config: AgentConfig;
	provider: string;
	model: string;
	apiKey: string;
}

function readWorkspaceFile(agentId: string, getter: (id: string) => string): string {
	const p = getter(agentId);
	return existsSync(p) ? readFileSync(p, "utf8") : "";
}

export function createAgent(input: CreateAgentInput): Agent {
	const { config, provider, model: modelId, apiKey } = input;

	const soul = readWorkspaceFile(config.id, paths.agentSoul);
	const agentsRules = readWorkspaceFile(config.id, paths.agentAgents);
	const systemPrompt = buildSystemPrompt({ soul, agentsRules });

	// getModel is typed to known providers/models; cast to string for custom providers
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const piModel = getModel(provider as any, modelId as any);

	const agent = new Agent({
		streamFn: streamSimple,
		getApiKey: (p) => (p === provider ? apiKey : undefined),
		initialState: {
			systemPrompt,
			model: piModel,
			tools: [],
		},
		steeringMode: config.steering?.mode ?? "one-at-a-time",
		followUpMode: config.steering?.followUpMode ?? "one-at-a-time",
	});

	return agent;
}

export type { Agent } from "@earendil-works/pi-agent-core";
