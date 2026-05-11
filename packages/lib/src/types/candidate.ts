// borrow-from: hermes-agent/memory_manager.py candidate schema; dropped: Python dataclass, scheduler fields
export type CandidateType = "fact" | "preference" | "failure";
export type CandidateScope = "core" | "agent";

export interface CandidateFrontmatter {
	id: string;
	text: string;
	type: CandidateType;
	confidence: number;
	scope: CandidateScope;
	scopeReason: string;
	createdAt: string;
	sourceSessionId: string;
	nextEligibleTurn: number;
	dismissCount: number;
}
