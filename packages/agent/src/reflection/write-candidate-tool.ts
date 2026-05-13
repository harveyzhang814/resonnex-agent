// borrow-from: none; format mirrors candidate.ts writeCandidateFile; dropped: eviction, duplicate check (caller's concern)
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { paths, type CandidateScope, type CandidateType } from "@harvey-agent/lib";

export function createWriteCandidateTool(agentId: string, sessionId: string) {
	return {
		name: "write_candidate",
		label: "write_candidate",
		description: "Write a memory candidate to pending/ for later review. Call only when confidence ≥ 0.7.",
		parameters: {
			type: "object" as const,
			properties: {
				type: { type: "string", enum: ["fact", "preference", "failure"] },
				confidence: { type: "number", minimum: 0, maximum: 1 },
				scope: { type: "string", enum: ["core", "agent"] },
				scopeReason: { type: "string", description: "One sentence: why this scope" },
				text: { type: "string", description: "The memory text to save" },
			},
			required: ["type", "confidence", "scope", "scopeReason", "text"],
		},
		async execute(
			_toolCallId: string,
			params: { type: CandidateType; confidence: number; scope: CandidateScope; scopeReason: string; text: string },
		) {
			const id = randomBytes(6).toString("hex");
			const filePath = paths.pendingFile(agentId, sessionId, Date.now());
			const escaped = params.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
			const lines = [
				"---",
				`id: ${id}`,
				`text: "${escaped}"`,
				`type: ${params.type}`,
				`confidence: ${params.confidence}`,
				`scope: ${params.scope}`,
				`scopeReason: ${params.scopeReason}`,
				`createdAt: ${new Date().toISOString()}`,
				`sourceSessionId: ${sessionId}`,
				`nextEligibleTurn: 0`,
				`dismissCount: 0`,
				"---",
				"",
				params.text,
				"",
			].join("\n");
			mkdirSync(dirname(filePath), { recursive: true });
			writeFileSync(filePath, lines, "utf8");
			return { result: "Candidate written." };
		},
	};
}
