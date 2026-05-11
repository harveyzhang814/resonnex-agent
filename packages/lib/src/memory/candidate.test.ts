// T5-5: harvey memory dismiss → dismissCount+1, nextEligibleTurn updated, file kept
// T5-6: dismiss 3x → physical delete (dismissCount >= 3)
// T5-1 list / T5-3 promote / T5-4 promote core covered in CLI integration tests
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dismissCandidate, listCandidates, promoteCandidate } from "./candidate.js";
import type { Candidate } from "./candidate.js";

const suiteName = "candidate";
let TEST_HOME: string;
let pendingDir: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	pendingDir = join(TEST_HOME, "agents", "coding", "pending");
	mkdirSync(pendingDir, { recursive: true });
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
});

// ─── helpers ─────────────────────────────────────────────────────────────────

function writeCandidateFile(name: string, data: Partial<Candidate> = {}): string {
	const candidate: Candidate = {
		id: data.id ?? "test-uuid-0001",
		text: data.text ?? "用户喜欢 TypeScript",
		type: data.type ?? "preference",
		confidence: data.confidence ?? 0.85,
		scope: data.scope ?? "agent",
		scopeReason: data.scopeReason ?? "agent-specific preference",
		createdAt: data.createdAt ?? "2026-01-01T00:00:00Z",
		sourceSessionId: data.sourceSessionId ?? "sess-001",
		nextEligibleTurn: data.nextEligibleTurn ?? 0,
		dismissCount: data.dismissCount ?? 0,
	};
	const frontmatter = `---
id: ${candidate.id}
text: "${candidate.text}"
type: ${candidate.type}
confidence: ${candidate.confidence}
scope: ${candidate.scope}
scopeReason: ${candidate.scopeReason}
createdAt: ${candidate.createdAt}
sourceSessionId: ${candidate.sourceSessionId}
nextEligibleTurn: ${candidate.nextEligibleTurn}
dismissCount: ${candidate.dismissCount}
---

${candidate.text}
`;
	const filePath = join(pendingDir, name);
	writeFileSync(filePath, frontmatter);
	return filePath;
}

// ─── listCandidates ───────────────────────────────────────────────────────────

describe("listCandidates", () => {
	it("T5-1: returns all candidate files with parsed frontmatter", async () => {
		writeCandidateFile("sess-001-1234.md");
		writeCandidateFile("sess-002-5678.md", { id: "test-uuid-0002", text: "用户是后端工程师" });

		const candidates = await listCandidates(pendingDir);
		expect(candidates).toHaveLength(2);
		expect(candidates.some((c) => c.text === "用户喜欢 TypeScript")).toBe(true);
		expect(candidates.some((c) => c.text === "用户是后端工程师")).toBe(true);
	});

	it("returns empty array when pending/ is empty", async () => {
		const candidates = await listCandidates(pendingDir);
		expect(candidates).toHaveLength(0);
	});

	it("T5-1: each candidate includes id, type, confidence, dismissCount, text", async () => {
		writeCandidateFile("sess-001-9999.md");
		const [c] = await listCandidates(pendingDir);
		expect(c.id).toBeTruthy();
		expect(c.type).toBeTruthy();
		expect(typeof c.confidence).toBe("number");
		expect(typeof c.dismissCount).toBe("number");
		expect(c.text).toBeTruthy();
	});
});

// ─── dismissCandidate ─────────────────────────────────────────────────────────

describe("dismissCandidate", () => {
	it("T5-5: increments dismissCount", async () => {
		writeCandidateFile("sess-001-ts.md", { id: "uuid-0001" });
		await dismissCandidate(pendingDir, "uuid-0001", { currentTurn: 5, nudgeIntervalTurns: 10 });

		const candidates = await listCandidates(pendingDir);
		const c = candidates.find((x) => x.id === "uuid-0001");
		expect(c?.dismissCount).toBe(1);
	});

	it("T5-5: updates nextEligibleTurn = currentTurn + nudgeIntervalTurns * 2^dismissCount", async () => {
		// First dismiss: dismissCount was 0 → nextEligible = 5 + 10 * 2^1 = 25
		writeCandidateFile("sess-001-ts.md", { id: "uuid-0001", dismissCount: 0 });
		await dismissCandidate(pendingDir, "uuid-0001", { currentTurn: 5, nudgeIntervalTurns: 10 });

		const [c] = await listCandidates(pendingDir);
		expect(c.nextEligibleTurn).toBe(5 + 10 * Math.pow(2, 1));
	});

	it("T5-5: file is kept (not deleted) after first dismiss", async () => {
		const filePath = writeCandidateFile("sess-001-kept.md", { id: "uuid-kept" });
		await dismissCandidate(pendingDir, "uuid-kept", { currentTurn: 0, nudgeIntervalTurns: 10 });
		expect(existsSync(filePath)).toBe(true);
	});

	it("T5-6: physical delete after dismissCount reaches 3", async () => {
		const filePath = writeCandidateFile("sess-001-del.md", { id: "uuid-del", dismissCount: 2 });
		// This dismiss brings it to 3
		await dismissCandidate(pendingDir, "uuid-del", { currentTurn: 0, nudgeIntervalTurns: 10 });
		expect(existsSync(filePath)).toBe(false);
	});

	it("T5-6: file not present in listCandidates after physical delete", async () => {
		writeCandidateFile("sess-001-gone.md", { id: "uuid-gone", dismissCount: 2 });
		await dismissCandidate(pendingDir, "uuid-gone", { currentTurn: 0, nudgeIntervalTurns: 10 });
		const candidates = await listCandidates(pendingDir);
		expect(candidates.some((c) => c.id === "uuid-gone")).toBe(false);
	});

	it("throws or returns error for unknown id", async () => {
		await expect(
			dismissCandidate(pendingDir, "unknown-id", { currentTurn: 0, nudgeIntervalTurns: 10 }),
		).rejects.toThrow(/not found|unknown/i);
	});
});

// ─── promoteCandidate ─────────────────────────────────────────────────────────

describe("promoteCandidate", () => {
	it("T5-3: appends candidate body to agent MEMORY.md", async () => {
		const agentMemPath = join(TEST_HOME, "agents", "coding", "workspace", "MEMORY.md");
		mkdirSync(join(TEST_HOME, "agents", "coding", "workspace"), { recursive: true });
		writeFileSync(agentMemPath, "# existing\n");

		writeCandidateFile("sess-001-promo.md", { id: "uuid-promo", text: "用户偏好简洁回答" });
		await promoteCandidate(pendingDir, "uuid-promo", { scope: "agent", memoryPath: agentMemPath });

		const content = readFileSync(agentMemPath, "utf8");
		expect(content).toContain("用户偏好简洁回答");
	});

	it("T5-3: deletes pending file after promote", async () => {
		const agentMemPath = join(TEST_HOME, "agents", "coding", "workspace", "MEMORY.md");
		mkdirSync(join(TEST_HOME, "agents", "coding", "workspace"), { recursive: true });
		writeFileSync(agentMemPath, "");

		const filePath = writeCandidateFile("sess-001-del.md", { id: "uuid-del-promo" });
		await promoteCandidate(pendingDir, "uuid-del-promo", { scope: "agent", memoryPath: agentMemPath });
		expect(existsSync(filePath)).toBe(false);
	});

	it("T5-4: appends to core MEMORY.md when scope=core", async () => {
		const coreMemPath = join(TEST_HOME, "core", "MEMORY.md");
		mkdirSync(join(TEST_HOME, "core"), { recursive: true });
		writeFileSync(coreMemPath, "");

		writeCandidateFile("sess-001-core.md", { id: "uuid-core", text: "我叫张三" });
		await promoteCandidate(pendingDir, "uuid-core", { scope: "core", memoryPath: coreMemPath });

		const content = readFileSync(coreMemPath, "utf8");
		expect(content).toContain("我叫张三");
	});
});

// ─── maxPending eviction (capacity) ───────────────────────────────────────────

describe("maxPending eviction (TODO-5)", () => {
	it("evicts lowest-confidence candidate when count exceeds maxPending", async () => {
		const { evictIfNeeded } = await import("./candidate.js");

		// Create 51 candidates; one with low confidence that should be evicted
		const MAX_PENDING = 50;
		for (let i = 0; i < MAX_PENDING; i++) {
			writeCandidateFile(`sess-${i}-high.md`, {
				id: `high-${i}`,
				confidence: 0.9,
				createdAt: `2026-01-01T00:0${String(i).padStart(2, "0")}:00Z`,
			});
		}
		writeCandidateFile("sess-low.md", { id: "low-conf", confidence: 0.1, createdAt: "2026-02-01T00:00:00Z" });

		await evictIfNeeded(pendingDir, MAX_PENDING);

		const remaining = await listCandidates(pendingDir);
		expect(remaining).toHaveLength(MAX_PENDING);
		expect(remaining.some((c) => c.id === "low-conf")).toBe(false);
	});

	it("among same-confidence, evicts older candidate first", async () => {
		const { evictIfNeeded } = await import("./candidate.js");
		const MAX_PENDING = 2;

		writeCandidateFile("old.md", { id: "old", confidence: 0.5, createdAt: "2026-01-01T00:00:00Z" });
		writeCandidateFile("new.md", { id: "new", confidence: 0.5, createdAt: "2026-06-01T00:00:00Z" });
		writeCandidateFile("extra.md", { id: "extra", confidence: 0.5, createdAt: "2026-06-02T00:00:00Z" });

		await evictIfNeeded(pendingDir, MAX_PENDING);

		const remaining = await listCandidates(pendingDir);
		expect(remaining).toHaveLength(MAX_PENDING);
		expect(remaining.some((c) => c.id === "old")).toBe(false);
	});
});
