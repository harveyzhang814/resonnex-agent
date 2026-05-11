// borrow-from: hermes-agent memory write concept; dropped: confidence scoring, type classification
// spec §3.2: injection scan + dedup check + locked append; scanner rejects suspicious content
import { Type } from "@sinclair/typebox";
import { appendMemory, isDuplicate, paths, scanForInjection } from "@harvey-agent/lib";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export function makeRememberTool(agentId: string): AgentTool<any> {
	return {
		name: "remember",
		label: "Remember",
		description:
			"Persist a fact or preference to MEMORY.md. scope=agent for this agent only, scope=core for all agents. Visible next turn without restart.",
		parameters: Type.Object({
			scope: Type.Union([Type.Literal("agent"), Type.Literal("core")]),
			text: Type.String(),
		}),
		execute: async (_id, params: { scope: "agent" | "core"; text: string }) => {
			if (scanForInjection(params.text)) {
				return {
					content: [{ type: "text", text: "content rejected: injection pattern detected" }],
					isError: true,
				};
			}
			const filePath =
				params.scope === "core" ? paths.coreMemory() : paths.agentMemory(agentId);
			if (await isDuplicate(filePath, params.text)) {
				return { content: [{ type: "text", text: "already recorded" }] };
			}
			await appendMemory(filePath, params.text);
			return {
				content: [{ type: "text", text: `remembered (${params.scope}): ${params.text}` }],
			};
		},
	};
}
