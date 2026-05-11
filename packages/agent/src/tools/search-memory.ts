// borrow-from: hermes-agent memory search concept; dropped: semantic/vector search, pagination
// spec §3.2: substring search across core + agent MEMORY.md
import { existsSync, readFileSync } from "node:fs";
import { Type } from "@sinclair/typebox";
import { paths } from "@harvey-agent/lib";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export function makeSearchMemoryTool(agentId: string): AgentTool<any> {
	return {
		name: "search_memory",
		label: "Search Memory",
		description: "Case-insensitive substring search across core + agent MEMORY.md. Returns matching lines.",
		parameters: Type.Object({ query: Type.String() }),
		execute: async (_id, params: { query: string }) => {
			const files = [
				{ label: "core", path: paths.coreMemory() },
				{ label: "agent", path: paths.agentMemory(agentId) },
			];
			const q = params.query.toLowerCase();
			const hits: string[] = [];
			for (const { label, path } of files) {
				if (!existsSync(path)) continue;
				for (const line of readFileSync(path, "utf8").split("\n")) {
					if (line.toLowerCase().includes(q)) hits.push(`[${label}] ${line}`);
				}
			}
			return { content: [{ type: "text", text: hits.join("\n") || "(no matches)" }] };
		},
	};
}
