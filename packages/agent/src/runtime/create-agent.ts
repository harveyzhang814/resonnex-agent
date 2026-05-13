// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
// Phase 2: transformContext injects persistent-context; tools wired from config.
// dropped: multi-account auth profile rotation, context-pruning extension
// Pi API: Agent constructor takes AgentOptions; model+systemPrompt set via initialState.
// getModel(provider, modelId) from @earendil-works/pi-ai; streamSimple is the StreamFn.
import { existsSync, readFileSync } from "node:fs";
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel, streamSimple } from "@earendil-works/pi-ai";
import { type AgentConfig, buildPersistentContext, paths } from "@harvey-agent/lib";
import { createBashTool } from "../tools/bash-tool.js";
import { createEditFileTool } from "../tools/edit-file-tool.js";
import { createReadFileTool } from "../tools/read-file-tool.js";
import { createRememberTool } from "../tools/remember-tool.js";
import { createWriteFileTool } from "../tools/write-file-tool.js";
import { buildSystemPrompt } from "./system-prompt.js";
import { makeReadFileTool, makeWriteFileTool, makeEditFileTool } from "../tools/read-file.js";
import { makeBashTool } from "../tools/bash.js";
import { makeRememberTool } from "../tools/remember.js";
import { makeSearchMemoryTool } from "../tools/search-memory.js";

export interface CreateAgentInput {
	config: AgentConfig;
	provider: string;
	model: string;
	apiKey: string;
	/** Testing hook: pass a pre-built Pi Model object, bypasses getModel(). */
	piModelOverride?: unknown;
}

function readWorkspaceFile(agentId: string, getter: (id: string) => string): string {
	const p = getter(agentId);
	return existsSync(p) ? readFileSync(p, "utf8") : "";
}

export function createAgent(input: CreateAgentInput): Agent {
	const { config, provider, model: modelId, apiKey, piModelOverride } = input;

	const soul = readWorkspaceFile(config.id, paths.agentSoul);
	const agentsRules = readWorkspaceFile(config.id, paths.agentAgents);
	const systemPrompt = buildSystemPrompt({ soul, agentsRules });

	// piModelOverride lets tests inject a faux Model directly (getModel("faux",…) doesn't work
	// without prior registerFauxProvider). In production piModelOverride is always undefined.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const piModel = (piModelOverride as any) ?? getModel(provider as any, modelId as any);

	const allow = new Set(config.tools.allow);
	const tools = [];
	if (allow.has("read_file")) tools.push(makeReadFileTool(config.workspace));
	if (allow.has("write_file")) tools.push(makeWriteFileTool(config.workspace));
	if (allow.has("edit_file")) tools.push(makeEditFileTool(config.workspace));
	if (allow.has("bash")) tools.push(makeBashTool(config.tools.bash ?? { allow: [] }));
	if (allow.has("remember")) tools.push(makeRememberTool(config.id));
	if (allow.has("search_memory")) tools.push(makeSearchMemoryTool(config.id));

	const coreCap = config.memory?.coreMemoryByteCap ?? 32768;
	const agentCap = config.memory?.agentMemoryByteCap ?? 32768;

	const workspace = config.workspace;
	const coreMemPath = paths.coreMemory();
	const agentMemPath = paths.agentMemory(config.id);
	const coreMemCap = config.memory?.coreMemoryByteCap ?? 32768;
	const agentMemCap = config.memory?.agentMemoryByteCap ?? 32768;

	const bashAllow = config.tools.bash?.allow ?? config.tools.allow ?? [];

	const tools = [
		createRememberTool(agentMemPath),
		createBashTool({ allow: bashAllow }),
		createReadFileTool(workspace),
		createWriteFileTool(workspace),
		createEditFileTool(workspace),
	];

	const agent = new Agent({
		streamFn: streamSimple,
		getApiKey: (p) => (p === provider ? apiKey : undefined),
		initialState: {
			systemPrompt,
			model: piModel,
			tools,
		},
		steeringMode: config.steering?.mode ?? "one-at-a-time",
		followUpMode: config.steering?.followUpMode ?? "one-at-a-time",
		transformContext: async (messages) => {
			const ctx = await buildPersistentContext({ coreMemPath, agentMemPath, coreMemCap, agentMemCap });
			if (!ctx || messages.length === 0) return messages;
			// Prepend persistent-context to the last user message in the context window
			const result = [...messages];
			for (let i = result.length - 1; i >= 0; i--) {
				const m = result[i] as { role: string; content: unknown };
				if (m.role !== "user") continue;
				const prefix = `${ctx}\n\n`;
				const content =
					typeof m.content === "string"
						? prefix + m.content
						: [{ type: "text", text: prefix }, ...(Array.isArray(m.content) ? m.content : [])];
				result[i] = { ...m, content } as (typeof messages)[number];
				break;
			}
			return result;
		},
	});

	return agent;
}

export type { Agent } from "@earendil-works/pi-agent-core";
