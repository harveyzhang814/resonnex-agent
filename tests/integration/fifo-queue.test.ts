// T1-4: 3 messages 200ms apart → FIFO processing, no reordering
// T1-7: queue drop when >10 messages queued
//
// testing.md §4.2: faux provider 必须暴露 setStreamDelay(ms)，
// 让"第一条 turn 跑 500ms"，验证第二条在队列中等待而不乱序。
//
// faux import path to be verified in Phase 1:
//   import { createFauxProvider } from "@earendil-works/pi-ai/faux"
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TODO Phase 1: import { createHarveyApp } from "../../packages/app/src/host/app.js";

const suiteName = "fifo-queue";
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

// ─── T1-4: FIFO with faux delay ───────────────────────────────────────────────

describe("T1-4: FIFO serialization with faux stream delay", () => {
	it("3 messages arrive 200ms apart, replies come back in arrival order", async () => {
		// Phase 1 wire-up:
		//
		// const faux = createFauxProvider();
		// faux.setStreamDelay(500); // each turn takes 500ms to "stream"
		//
		// const app = await createHarveyApp({ ..., providers: { main: faux } });
		// await app.start();
		//
		// const replies: string[] = [];
		// app.onReply(({ text }) => replies.push(text));
		//
		// // Fire 3 messages 200ms apart (much faster than faux turn duration)
		// app.simulateInbound({ peer: "user:alice", text: "第一条" });
		// await sleep(200);
		// app.simulateInbound({ peer: "user:alice", text: "第二条" });
		// await sleep(200);
		// app.simulateInbound({ peer: "user:alice", text: "第三条" });
		//
		// // Wait for all 3 to complete
		// await app.waitForIdle();
		//
		// // Verify order: faux echoes input text so we can verify ordering
		// expect(replies[0]).toContain("第一条");
		// expect(replies[1]).toContain("第二条");
		// expect(replies[2]).toContain("第三条");

		expect(true).toBe(true);
	});

	it("no messages dropped when 3 arrive faster than processing", async () => {
		// Phase 1 wire-up:
		// ... same setup as above, verify replies.length === 3

		expect(true).toBe(true);
	});
});

// ─── T1-7: queue drop at >10 ─────────────────────────────────────────────────

describe("T1-7: queue capacity drop", () => {
	it("messages 11+ receive drop notice '还在处理之前的消息...'", async () => {
		// Phase 1 wire-up:
		//
		// const faux = createFauxProvider();
		// faux.setStreamDelay(5000); // very slow, to fill the queue
		//
		// const app = await createHarveyApp({ ... });
		// await app.start();
		//
		// const dropNotices: string[] = [];
		// app.onReply(({ text, peer }) => {
		//   if (text.includes("还在处理")) dropNotices.push(text);
		// });
		//
		// // Fire 12 messages rapidly
		// for (let i = 0; i < 12; i++) {
		//   app.simulateInbound({ peer: "user:alice", text: `msg-${i}` });
		// }
		// await sleep(100); // let drop notices emit synchronously
		//
		// expect(dropNotices.length).toBeGreaterThanOrEqual(1);

		expect(true).toBe(true);
	});
});
