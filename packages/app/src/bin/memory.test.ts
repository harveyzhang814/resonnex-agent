// harvey memory subcommand CLI tests (spec-first; fail until Phase 5 implements memory CLI)
// NOTE: when memory is implemented, remove "memory" from the unimplemented list in harvey.test.ts

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HARVEY = join(__dirname, "harvey.ts");
const TSX = join(__dirname, "../../../../node_modules/.bin/tsx");

let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-memory-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
});

function run(args: string[]): { stdout: string; stderr: string; code: number } {
	try {
		const stdout = execFileSync(TSX, [HARVEY, "memory", ...args], {
			encoding: "utf8",
			timeout: 10_000,
			env: { ...process.env, HARVEY_HOME: TEST_HOME },
		});
		return { stdout, stderr: "", code: 0 };
	} catch (err: any) {
		return { stdout: err.stdout ?? "", stderr: err.stderr ?? "", code: err.status ?? 1 };
	}
}

function writeCandidate(
	agentId: string,
	id: string,
	frontmatter: string,
	body: string,
): string {
	const pendingDir = join(TEST_HOME, "agents", agentId, "pending");
	mkdirSync(pendingDir, { recursive: true });
	const path = join(pendingDir, `${id}.md`);
	writeFileSync(path, `${frontmatter}\n${body}`, "utf8");
	return path;
}

const CANDIDATE_ID = "a1b2c3d4-0000-0000-0000-000000000001";
const CANDIDATE_FRONTMATTER = `---
id: ${CANDIDATE_ID}
text: 用户是 TypeScript 开发者
type: fact
confidence: 0.92
scope: agent
scopeReason: 个人技术偏好
agentId: coding
createdAt: 2026-05-01T00:00:00.000Z
dismissCount: 0
nextEligibleTurn: 0
---`;
const CANDIDATE_BODY = "用户是 TypeScript 开发者";

describe("harvey memory list (T5-1)", () => {
	it("shows No pending candidates when pending/ is empty", () => {
		const { stdout, code } = run(["list"]);
		expect(code).toBe(0);
		expect(stdout).toContain("No pending candidates");
	});

	it("lists candidates with id prefix, type, confidence, dismissCount, text", () => {
		writeCandidate("coding", CANDIDATE_ID, CANDIDATE_FRONTMATTER, CANDIDATE_BODY);
		const { stdout, code } = run(["list"]);
		expect(code).toBe(0);
		expect(stdout).toContain("a1b2c3d4");
		expect(stdout).toContain("fact");
		expect(stdout).toContain("0.92");
		expect(stdout).toContain("dismissed=0");
		expect(stdout).toContain("用户是 TypeScript 开发者");
	});
});

describe("harvey memory show (T5-2)", () => {
	it("prints full frontmatter and body for matching id prefix", () => {
		writeCandidate("coding", CANDIDATE_ID, CANDIDATE_FRONTMATTER, CANDIDATE_BODY);
		const { stdout, code } = run(["show", "a1b2c3d4"]);
		expect(code).toBe(0);
		expect(stdout).toContain("scope: agent");
		expect(stdout).toContain("scopeReason");
		expect(stdout).toContain("createdAt");
		expect(stdout).toContain("用户是 TypeScript 开发者");
	});

	it("exits non-zero for unknown id prefix", () => {
		const { code } = run(["show", "xxxxxxxx"]);
		expect(code).not.toBe(0);
	});
});

describe("harvey memory promote --scope agent (T5-3)", () => {
	it("appends body to agent MEMORY.md and removes candidate file", () => {
		const candidatePath = writeCandidate(
			"coding",
			CANDIDATE_ID,
			CANDIDATE_FRONTMATTER,
			CANDIDATE_BODY,
		);
		const workspaceDir = join(TEST_HOME, "agents", "coding", "workspace");
		mkdirSync(workspaceDir, { recursive: true });

		const { code } = run(["promote", "a1b2c3d4", "--scope", "agent"]);
		expect(code).toBe(0);

		const memory = readFileSync(join(workspaceDir, "MEMORY.md"), "utf8");
		expect(memory).toContain("用户是 TypeScript 开发者");
		expect(existsSync(candidatePath)).toBe(false);
	});
});

describe("harvey memory promote --scope core (T5-4)", () => {
	it("appends body to core MEMORY.md and removes candidate file", () => {
		const candidatePath = writeCandidate(
			"coding",
			CANDIDATE_ID,
			CANDIDATE_FRONTMATTER,
			CANDIDATE_BODY,
		);
		const coreDir = join(TEST_HOME, "core");
		mkdirSync(coreDir, { recursive: true });

		const { code } = run(["promote", "a1b2c3d4", "--scope", "core"]);
		expect(code).toBe(0);

		const memory = readFileSync(join(coreDir, "MEMORY.md"), "utf8");
		expect(memory).toContain("用户是 TypeScript 开发者");
		expect(existsSync(candidatePath)).toBe(false);
	});
});

describe("harvey memory add (T5-7)", () => {
	it("appends text to agent MEMORY.md when --scope agent", () => {
		const workspaceDir = join(TEST_HOME, "agents", "coding", "workspace");
		mkdirSync(workspaceDir, { recursive: true });

		const { code } = run([
			"add",
			"--scope",
			"agent",
			"--agent",
			"coding",
			"用户习惯在深夜工作",
		]);
		expect(code).toBe(0);

		const memory = readFileSync(join(workspaceDir, "MEMORY.md"), "utf8");
		expect(memory).toContain("用户习惯在深夜工作");
	});

	it("appends text to core MEMORY.md when --scope core", () => {
		const coreDir = join(TEST_HOME, "core");
		mkdirSync(coreDir, { recursive: true });

		const { code } = run(["add", "--scope", "core", "用户叫张三"]);
		expect(code).toBe(0);

		const memory = readFileSync(join(coreDir, "MEMORY.md"), "utf8");
		expect(memory).toContain("用户叫张三");
	});
});

describe("harvey memory reset-eligibility (T5-9)", () => {
	it("resets nextEligibleTurn away from stale high value for all candidates", () => {
		writeCandidate(
			"coding",
			CANDIDATE_ID,
			CANDIDATE_FRONTMATTER.replace("nextEligibleTurn: 0", "nextEligibleTurn: 9999"),
			CANDIDATE_BODY,
		);

		const { code } = run(["reset-eligibility", "--agent", "coding"]);
		expect(code).toBe(0);

		const content = readFileSync(
			join(TEST_HOME, "agents", "coding", "pending", `${CANDIDATE_ID}.md`),
			"utf8",
		);
		expect(content).not.toContain("nextEligibleTurn: 9999");
	});

	it("exits 0 with a message when agent has no candidates", () => {
		const { code, stdout, stderr } = run(["reset-eligibility", "--agent", "nonexistent"]);
		expect(code).toBe(0);
		expect(stdout.length + stderr.length).toBeGreaterThan(0);
	});
});
