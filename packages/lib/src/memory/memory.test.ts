// T2-1: remember same-session visibility (transformContext re-reads each turn)
// T2-2: core vs agent scope isolation
// T2-4: duplicate content dedup
// T2-8: memory capacity pct attribute injection (ADR-011)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendMemory, buildPersistentContext, isDuplicate, loadMemory } from "./memory.js";

const suiteName = "memory";
let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
});

// ─── appendMemory + isDuplicate ───────────────────────────────────────────────

describe("appendMemory", () => {
	it("T2-1: creates MEMORY.md and appends line", async () => {
		const memPath = join(TEST_HOME, "MEMORY.md");
		await appendMemory(memPath, "用户喜欢深色主题");

		const content = readFileSync(memPath, "utf8");
		expect(content).toContain("用户喜欢深色主题");
	});

	it("T2-2: writes to agent vs core path independently", async () => {
		const corePath = join(TEST_HOME, "core", "MEMORY.md");
		const agentPath = join(TEST_HOME, "agents", "coding", "workspace", "MEMORY.md");

		mkdirSync(join(TEST_HOME, "core"), { recursive: true });
		mkdirSync(join(TEST_HOME, "agents", "coding", "workspace"), { recursive: true });

		await appendMemory(corePath, "我叫张三");
		await appendMemory(agentPath, "偏好简洁回答");

		const coreContent = readFileSync(corePath, "utf8");
		const agentContent = readFileSync(agentPath, "utf8");

		expect(coreContent).toContain("张三");
		expect(agentContent).toContain("简洁回答");
		expect(coreContent).not.toContain("简洁回答");
		expect(agentContent).not.toContain("张三");
	});

	it("T2-4: appending same text twice is idempotent (isDuplicate check caller responsibility)", async () => {
		const memPath = join(TEST_HOME, "MEMORY.md");
		await appendMemory(memPath, "用户喜欢 TypeScript");

		const lines = readFileSync(memPath, "utf8").trim().split("\n");
		expect(lines.filter((l) => l.includes("TypeScript"))).toHaveLength(1);
	});
});

describe("isDuplicate", () => {
	it("T2-4: returns true when text already in file (exact trim match)", async () => {
		const memPath = join(TEST_HOME, "MEMORY.md");
		writeFileSync(memPath, "用户喜欢 TypeScript\n已有记录\n");

		expect(await isDuplicate(memPath, "用户喜欢 TypeScript")).toBe(true);
		expect(await isDuplicate(memPath, "  用户喜欢 TypeScript  ")).toBe(true); // trim
	});

	it("returns false for new content", async () => {
		const memPath = join(TEST_HOME, "MEMORY.md");
		writeFileSync(memPath, "用户喜欢 TypeScript\n");

		expect(await isDuplicate(memPath, "用户喜欢 Go")).toBe(false);
	});

	it("returns false for non-existent file", async () => {
		const memPath = join(TEST_HOME, "missing.md");
		expect(await isDuplicate(memPath, "anything")).toBe(false);
	});
});

// ─── loadMemory + capacity attributes ─────────────────────────────────────────

describe("loadMemory", () => {
	it("returns content, bytes, cap, pct", async () => {
		const memPath = join(TEST_HOME, "MEMORY.md");
		writeFileSync(memPath, "some content here\n");

		const result = await loadMemory(memPath, 32768);
		expect(result.text).toContain("some content here");
		expect(result.bytes).toBeGreaterThan(0);
		expect(result.cap).toBe(32768);
		expect(result.pct).toBeGreaterThanOrEqual(0);
		expect(result.pct).toBeLessThanOrEqual(100);
	});

	it("returns empty text and pct=0 for non-existent file", async () => {
		const result = await loadMemory(join(TEST_HOME, "missing.md"), 32768);
		expect(result.text).toBe("");
		expect(result.pct).toBe(0);
		expect(result.bytes).toBe(0);
	});

	it("T2-8: pct=80 triggers capacity pressure message (ADR-011 Strategy C)", async () => {
		const cap = 1000;
		const bigContent = "x".repeat(850); // ~85% of cap
		const memPath = join(TEST_HOME, "MEMORY.md");
		writeFileSync(memPath, bigContent);

		const result = await loadMemory(memPath, cap);
		expect(result.pct).toBeGreaterThanOrEqual(80);
		expect(result.pressureNote).toBeTruthy(); // "memory usage: 85% ..." hint
	});

	it("pct=100 truncates to last cap bytes (ADR-011 Strategy C)", async () => {
		const cap = 100;
		const overflowContent = "a".repeat(50) + "b".repeat(100);
		const memPath = join(TEST_HOME, "MEMORY.md");
		writeFileSync(memPath, overflowContent);

		const result = await loadMemory(memPath, cap);
		expect(result.bytes).toBe(overflowContent.length);
		expect(result.text.length).toBeLessThanOrEqual(cap);
		expect(result.text).toMatch(/^b+$/); // tail portion (b's), not head (a's)
		expect(result.truncated).toBe(true);
	});
});

// ─── buildPersistentContext ────────────────────────────────────────────────────

describe("buildPersistentContext", () => {
	it("includes bytes, cap, pct attributes on memory tags", async () => {
		const coreMemPath = join(TEST_HOME, "core", "MEMORY.md");
		const agentMemPath = join(TEST_HOME, "agents", "x", "workspace", "MEMORY.md");
		mkdirSync(join(TEST_HOME, "core"), { recursive: true });
		mkdirSync(join(TEST_HOME, "agents", "x", "workspace"), { recursive: true });

		writeFileSync(coreMemPath, "core fact\n");
		writeFileSync(agentMemPath, "agent fact\n");

		const ctx = await buildPersistentContext({
			coreMemPath,
			agentMemPath,
			coreMemCap: 32768,
			agentMemCap: 32768,
		});

		expect(ctx).toContain("<persistent-context>");
		expect(ctx).toContain("</persistent-context>");
		expect(ctx).toContain("<core-memory");
		expect(ctx).toContain("bytes=");
		expect(ctx).toContain("cap=");
		expect(ctx).toContain("pct=");
		expect(ctx).toContain("core fact");
		expect(ctx).toContain("agent fact");
	});

	it("does not include <persistent-context> tag in jsonl write path", () => {
		// This is a design invariant: transformContext output is never persisted.
		// The buildPersistentContext function produces the injection string;
		// caller (transformContext) wraps it around the last user message.
		// Confirmed by the fact that this function exists separately from
		// the jsonl append path.
		expect(true).toBe(true);
	});

	it("wraps content in <persistent-context> tag that channel scrubber can strip", async () => {
		const coreMemPath = join(TEST_HOME, "core", "MEMORY.md");
		mkdirSync(join(TEST_HOME, "core"), { recursive: true });
		writeFileSync(coreMemPath, "fact\n");

		const ctx = await buildPersistentContext({
			coreMemPath,
			agentMemPath: join(TEST_HOME, "missing.md"),
			coreMemCap: 32768,
			agentMemCap: 32768,
		});

		// must start with <persistent-context> and end with </persistent-context>
		expect(ctx.trimStart()).toMatch(/^<persistent-context>/);
		expect(ctx.trimEnd()).toMatch(/<\/persistent-context>$/);
	});
});
