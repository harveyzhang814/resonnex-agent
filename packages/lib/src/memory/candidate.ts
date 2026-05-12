// borrow-from: hermes-agent/memory_manager.py (frontmatter + eviction strategy); dropped: SQLite index, scheduler
// dismissed: parse frontmatter with gray-matter; evict: lowest confidence first, tie-break by createdAt (oldest)

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import matter from "gray-matter";
import { appendMemory } from "./memory.js";
import type { CandidateFrontmatter } from "../types/candidate.js";

export type { CandidateFrontmatter };

export interface Candidate extends CandidateFrontmatter {
	filePath: string;
}

const MAX_DISMISS_COUNT = 3;

function readCandidateFile(filePath: string): Candidate | null {
	try {
		const raw = readFileSync(filePath, "utf8");
		const parsed = matter(raw);
		const fm = parsed.data as CandidateFrontmatter;
		if (!fm.id) return null;
		return { ...fm, filePath };
	} catch {
		return null;
	}
}

function writeCandidateFile(candidate: Candidate): void {
	const { filePath, ...fm } = candidate;
	// Build frontmatter block manually to preserve field order
	const lines = [
		"---",
		`id: ${fm.id}`,
		`text: "${fm.text}"`,
		`type: ${fm.type}`,
		`confidence: ${fm.confidence}`,
		`scope: ${fm.scope}`,
		`scopeReason: ${fm.scopeReason}`,
		`createdAt: ${fm.createdAt}`,
		`sourceSessionId: ${fm.sourceSessionId ?? ""}`,
		`nextEligibleTurn: ${fm.nextEligibleTurn}`,
		`dismissCount: ${fm.dismissCount}`,
		"---",
		"",
		fm.text,
		"",
	];
	writeFileSync(filePath, lines.join("\n"), "utf8");
}

export async function listCandidates(pendingDir: string): Promise<Candidate[]> {
	if (!existsSync(pendingDir)) return [];
	const files = readdirSync(pendingDir).filter(
		(f) => f.endsWith(".md") && !f.startsWith("."),
	);
	const results: Candidate[] = [];
	for (const f of files) {
		const c = readCandidateFile(join(pendingDir, f));
		if (c) results.push(c);
	}
	return results;
}

function findById(pendingDir: string, id: string): Candidate | null {
	if (!existsSync(pendingDir)) return null;
	const files = readdirSync(pendingDir).filter(
		(f) => f.endsWith(".md") && !f.startsWith("."),
	);
	for (const f of files) {
		const c = readCandidateFile(join(pendingDir, f));
		if (c && c.id === id) return c;
	}
	return null;
}

export async function dismissCandidate(
	pendingDir: string,
	id: string,
	opts: { currentTurn: number; nudgeIntervalTurns: number },
): Promise<void> {
	const candidate = findById(pendingDir, id);
	if (!candidate) {
		throw new Error(`Candidate not found: ${id}`);
	}

	const newDismissCount = candidate.dismissCount + 1;

	if (newDismissCount >= MAX_DISMISS_COUNT) {
		rmSync(candidate.filePath);
		return;
	}

	const nextEligibleTurn =
		opts.currentTurn + opts.nudgeIntervalTurns * Math.pow(2, newDismissCount);

	writeCandidateFile({
		...candidate,
		dismissCount: newDismissCount,
		nextEligibleTurn,
	});
}

export async function promoteCandidate(
	pendingDir: string,
	id: string,
	opts: { scope: string; memoryPath: string },
): Promise<void> {
	const candidate = findById(pendingDir, id);
	if (!candidate) {
		throw new Error(`Candidate not found: ${id}`);
	}

	mkdirSync(dirname(opts.memoryPath), { recursive: true });
	await appendMemory(opts.memoryPath, candidate.text);
	rmSync(candidate.filePath);
}

export async function evictIfNeeded(pendingDir: string, maxPending: number): Promise<void> {
	const candidates = await listCandidates(pendingDir);
	if (candidates.length <= maxPending) return;

	// Sort: lowest confidence first, tie-break by oldest createdAt
	const sorted = [...candidates].sort((a, b) => {
		if (a.confidence !== b.confidence) return a.confidence - b.confidence;
		return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
	});

	const toEvict = sorted.slice(0, candidates.length - maxPending);
	for (const c of toEvict) {
		rmSync(c.filePath);
	}
}
