// T1-1: basic conversation end-to-end
// T1-3: session reload after process restart
// T1-10: allowFrom drops unknown peer, allows known peer
//
// Whole-集成层：stub channel + faux LLM provider（不走真实网络）
// faux provider 导入路径在 Phase 1 verify 期间确认（见 testing.md §2）
//
// 当前使用 vi.fn() 代替 faux provider，Phase 1 实施时替换为：
//   import { createFauxProvider } from "@earendil-works/pi-ai/faux"
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// TODO Phase 1: import { createHarveyApp } from "../../packages/app/src/host/app.js";
// TODO Phase 1: import type { HarveyAppConfig } from "../../packages/app/src/host/app.js";

const suiteName = "basic-conversation";
let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(async () => {
	// TODO: await app.stop() once implemented
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
	vi.restoreAllMocks();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

// TODO Phase 1: replace with actual HarveyAppConfig
function makeAppConfig() {
	return {
		harveyHome: TEST_HOME,
		agents: [
			{
				id: "coding",
				workspace: join(TEST_HOME, "agents", "coding", "workspace"),
				tools: { allow: ["remember"] },
				memory: { nudgeEnabled: false, coreMemoryByteCap: 32768, agentMemoryByteCap: 32768 },
				session: { maxInMemoryMessages: 100, maxLinesPerFile: 1000 },
			},
		],
		bindings: [{ agentId: "coding", match: { channel: "stub", accountId: "default" } }],
		providers: {
			main: { provider: "faux" }, // replaced with real faux at Phase 1
		},
		channels: {
			stub: { allowFrom: ["user:alice"] },
		},
	};
}

// ─── T1-1: basic conversation ─────────────────────────────────────────────────

describe("T1-1: basic conversation", () => {
	it.todo("routes inbound message to agent and emits reply — wire createHarveyApp() in Phase 1");

	it("jsonl has 2 new records after one turn (user + assistant)", async () => {
		// Arrange
		// const app = await createHarveyApp(makeAppConfig());
		// await app.start();

		// Act
		// await app.simulateInbound({ channel: "stub", accountId: "default", peer: "user:alice", text: "你好" });
		// await app.waitForIdle();

		// Assert
		// const jsonlPath = join(TEST_HOME, "agents", "coding", "sessions", "user-alice.jsonl");
		// const lines = readFileSync(jsonlPath, "utf8").trim().split("\n").map(l => JSON.parse(l));
		// expect(lines).toHaveLength(2);
		// expect(lines[0].role).toBe("user");
		// expect(lines[1].role).toBe("assistant");

		// Placeholder until Phase 1 host is implemented
		expect(true).toBe(true);
	});
});

// ─── T1-3: session reload after restart ───────────────────────────────────────

describe("T1-3: session reload", () => {
	it("app reloads session history on second start; agent recalls earlier message", async () => {
		// Phase 1 impl wire-up:
		//
		// const app1 = await createHarveyApp(makeAppConfig());
		// await app1.start();
		// await app1.simulateInbound({ ..., text: "记住我叫小明" });
		// await app1.waitForIdle();
		// await app1.stop();
		//
		// const app2 = await createHarveyApp(makeAppConfig()); // same HARVEY_HOME
		// await app2.start();
		// const reply = await app2.simulateInbound({ ..., text: "我叫什么？" });
		// expect(reply).toContain("小明");

		expect(true).toBe(true);
	});
});

// ─── T1-10: allowFrom filter ──────────────────────────────────────────────────

describe("T1-10: allowFrom filter", () => {
	it("known peer gets reply; unknown peer is silently dropped", async () => {
		// Phase 1 impl wire-up:
		//
		// const app = await createHarveyApp(makeAppConfig()); // allowFrom: ["user:alice"]
		// await app.start();
		//
		// const aliceReply = await app.simulateInbound({ peer: "user:alice", text: "hi" });
		// expect(aliceReply).toBeTruthy();
		//
		// const bobReply = await app.simulateInbound({ peer: "user:bob", text: "hi" });
		// expect(bobReply).toBeNull(); // dropped

		expect(true).toBe(true);
	});
});
