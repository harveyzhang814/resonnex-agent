// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
// Phase 2: wires transformContext (re-read MEMORY every turn) + file-io / bash / memory tools.
// dropped: multi-account auth profile rotation, context-pruning extension
// Pi API: Agent constructor takes AgentOptions; model+systemPrompt set via initialState.
// getModel(provider, modelId) from @earendil-works/pi-ai; streamSimple is the StreamFn.
import { existsSync, readFileSync } from "node:fs";
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel, streamSimple } from "@earendil-works/pi-ai";
import type { AgentConfig } from "@harvey-agent/lib";
import { buildPersistentContext, paths } from "@harvey-agent/lib";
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

	const agent = new Agent({
		streamFn: streamSimple,
		getApiKey: (p) => (p === provider ? apiKey : undefined),
		initialState: {
			systemPrompt,
			model: piModel,
			tools,
		},
		transformContext: async (messages) => {
			const ctx = await buildPersistentContext({
				coreMemPath: paths.coreMemory(),
				agentMemPath: paths.agentMemory(config.id),
				coreMemCap: coreCap,
				agentMemCap: agentCap,
				pendingNudge: null, // phase 5 wires nudge
			});
			if (!ctx) return messages as any;

			// find last user message, deep-clone, prepend context block (spec §3.1.1 invariants)
			let idx = -1;
			for (let i = messages.length - 1; i >= 0; i--) {
				if ((messages[i] as any).role === "user") {
					idx = i;
					break;
				}
			}
			if (idx < 0) return messages as any;

			const cloned = JSON.parse(JSON.stringify(messages[idx]));
			if (typeof cloned.content === "string") {
				cloned.content = `${ctx}\n\n${cloned.content}`;
			} else {
				const arr = Array.isArray(cloned.content) ? cloned.content : [cloned.content];
				cloned.content = [{ type: "text", text: ctx + "\n\n" }, ...arr];
			}
			return messages.map((m, i) => (i === idx ? cloned : m)) as any;
		},
		steeringMode: config.steering?.mode ?? "one-at-a-time",
		followUpMode: config.steering?.followUpMode ?? "one-at-a-time",
	});

	return agent;
}

export type { Agent } from "@earendil-works/pi-agent-core";
