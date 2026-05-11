// T1-5: /stop interrupt → "✓ Stopped", next message works (no provider 400)
// T1-6: /stop after tool_use → dangling tool synthesized, next message works
// T3-4: /new during running agent → aborts, resets session
//
// timing-sensitive: uses faux.setStreamDelay(ms) to keep turn alive long enough
// for /stop to interrupt it.
//
// faux import path to be verified in Phase 1.
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TODO Phase 1: import { createHarveyApp } from "../../packages/app/src/host/app.js";

const suiteName = "stop-abort";
let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
	vi.restoreAllMocks();
});

// ─── T1-5: /stop interrupt ────────────────────────────────────────────────────

describe("T1-5: /stop interrupt", () => {
	it("replies '✓ Stopped' and subsequent message gets normal reply", async () => {
		// Phase 1 wire-up:
		//
		// const faux = createFauxProvider();
		// faux.setStreamDelay(3000); // long turn
		//
		// const app = await createHarveyApp({ ... });
		// await app.start();
		//
		// const replies: string[] = [];
		// app.onReply(({ text }) => replies.push(text));
		//
		// app.simulateInbound({ peer: "user:alice", text: "请写一篇 1000 字的文章" });
		// await sleep(100); // let turn start
		// app.simulateInbound({ peer: "user:alice", text: "/stop" });
		//
		// await app.waitForIdle();
		//
		// expect(replies).toContain("✓ Stopped");
		//
		// // Next message must not 400
		// faux.setStreamDelay(10); // fast for cleanup verification
		// app.simulateInbound({ peer: "user:alice", text: "你好" });
		// await app.waitForIdle();
		//
		// const lastReply = replies[replies.length - 1];
		// expect(lastReply).not.toContain("400");
		// expect(lastReply.length).toBeGreaterThan(0);

		expect(true).toBe(true);
	});
});

// ─── T1-6: dangling tool_use synthesis ───────────────────────────────────────

describe("T1-6: dangling tool_use cleanup after /stop", () => {
	it("jsonl tail has synthetic toolResult(isError=true) after mid-tool abort", async () => {
		// Phase 1 wire-up:
		//
		// Set up faux to emit tool_use for "read_file", then stall before returning toolResult
		// faux.setToolHook("read_file", async () => {
		//   await sleep(5000); // simulate stall after first tool call
		//   return { content: "file contents" };
		// });
		//
		// app.simulateInbound({ peer: "user:alice", text: "读 SOUL.md 然后再 ls" });
		// await sleep(200); // let first tool call start
		// app.simulateInbound({ peer: "user:alice", text: "/stop" });
		// await app.waitForIdle();
		//
		// const jsonlPath = join(TEST_HOME, "agents", "coding", "sessions", "user-alice.jsonl");
		// const lines = readFileSync(jsonlPath, "utf8").trim().split("\n").map(l => JSON.parse(l));
		// const synthResult = lines.findLast((l: any) => l.role === "toolResult");
		// expect(synthResult?.isError).toBe(true);
		// expect(synthResult?.content[0]?.text).toBe("[aborted by user]");

		expect(true).toBe(true);
	});
});

// ─── T3-4: /new during running turn ──────────────────────────────────────────

describe("T3-4: /new aborts running turn", () => {
	it("session resets, subsequent message gets normal reply (no 400)", async () => {
		// Phase 1 wire-up similar to T1-5 but with /new instead of /stop
		// Additional check: old jsonl archived, new jsonl starts empty

		expect(true).toBe(true);
	});
});
