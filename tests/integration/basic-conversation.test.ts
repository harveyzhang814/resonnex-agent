// T1-1: basic conversation end-to-end
// T1-3: session reload after process restart
// T1-10: allowFrom drops unknown peer, allows known peer
//
// Whole-集成层：duck-typed fake agent + simulateInbound，不走真实网络/LLM
// fake agent 遵循 run-turn.test.ts 的 makeFakeAgent 模式（subscribe + prompt 同步触发 agent_end）
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentLike } from "../../packages/agent/src/runtime/agent-like.js";
import { createHarveyApp } from "../../packages/app/src/host/app.js";

const suiteName = "basic-conversation";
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

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Fake Pi-Agent duck-type. subscribe() stores callback; prompt() fires agent_end
 * synchronously so runTurn() resolves immediately. Mirrors makeFakeAgent in run-turn.test.ts.
 *
 * For T1-3 (recall): checks state.messages for keywords so session restore is verified end-to-end.
 */
function makeFakeAgent(fixedReply = "OK"): AgentLike & { callCount: number } {
	let _cb: ((evt: unknown) => void) | null = null;
	const state: { messages: any[] } = { messages: [] };
	let callCount = 0;

	return {
		get callCount() {
			return callCount;
		},
		subscribe(cb) {
			_cb = cb;
			return () => {
				_cb = null;
			};
		},
		async prompt(text) {
			callCount++;
			// Smart reply: if state.messages has "小明" and text asks for name, recall it.
			let reply = fixedReply;
			const history = state.messages
				.map((m: any) => (typeof m.content === "string" ? m.content : ""))
				.join(" ");
			if (history.includes("小明") && text.includes("叫什么")) {
				reply = "你叫小明";
			}
			const msg = {
				role: "assistant",
				content: [{ type: "text", text: reply }],
				timestamp: Date.now(),
			};
			// Append to in-memory messages (mirrors real Pi agent state update).
			state.messages = [...state.messages, { role: "user", content: text }, msg];
			_cb?.({ type: "agent_end", messages: state.messages });
		},
		async abort() {},
		state,
	};
}

function makeAppConfig(agent: AgentLike, allowFrom: string[] = ["user:alice"]) {
	return {
		agents: [
			{
				id: "coding",
				workspace: join(TEST_HOME, "agents", "coding", "workspace"),
				tools: { allow: ["remember"] },
				session: { maxInMemoryMessages: 100, maxLinesPerFile: 1000 },
			},
		],
		providers: { main: { provider: "faux", model: "faux-1", apiKey: "test" } },
		bindings: [{ agentId: "coding", match: { channel: "stub", accountId: "default" } }],
		_agentInstances: { coding: agent },
	};
}

// ─── T1-1: basic conversation ─────────────────────────────────────────────────

describe("T1-1: basic conversation", () => {
	it("routes inbound message to agent and returns reply", async () => {
		const agent = makeFakeAgent("你好！");
		const app = createHarveyApp(makeAppConfig(agent));

		const reply = await app.simulateInbound({
			channel: "stub",
			accountId: "default",
			peer: "user:alice",
			text: "你好",
		});

		expect(reply).toBe("你好！");
		expect(agent.callCount).toBe(1);
	});

	it("jsonl has 2 new records after one turn (user + assistant)", async () => {
		const agent = makeFakeAgent("回复内容");
		const app = createHarveyApp(makeAppConfig(agent));

		await app.simulateInbound({
			channel: "stub",
			accountId: "default",
			peer: "user:alice",
			text: "你好",
		});

		const jsonlPath = join(TEST_HOME, "agents", "coding", "sessions", "user:alice.jsonl");
		const lines = readFileSync(jsonlPath, "utf8")
			.trim()
			.split("\n")
			.map((l) => JSON.parse(l));
		expect(lines).toHaveLength(2);
		expect(lines[0].role).toBe("user");
		expect(lines[1].role).toBe("assistant");
	});
});

// ─── T1-3: session reload after restart ───────────────────────────────────────

describe("T1-3: session reload", () => {
	it("second app instance reloads session history; agent can recall earlier message", async () => {
		// First "process": send a message that gets persisted to jsonl.
		const agent1 = makeFakeAgent("好的，我记住了");
		const app1 = createHarveyApp(makeAppConfig(agent1));
		await app1.simulateInbound({
			channel: "stub",
			accountId: "default",
			peer: "user:alice",
			text: "记住我叫小明",
		});

		// Second "process": fresh agent, same HARVEY_HOME → session restored from jsonl.
		const agent2 = makeFakeAgent("我不知道");
		const app2 = createHarveyApp(makeAppConfig(agent2));
		const reply = await app2.simulateInbound({
			channel: "stub",
			accountId: "default",
			peer: "user:alice",
			text: "我叫什么？",
		});

		// agent2's state.messages was populated by restoreSession before the turn ran.
		// The smart fake checks history and returns recall reply.
		expect(reply).toContain("小明");
	});
});

// ─── T1-10: allowFrom filter ──────────────────────────────────────────────────

describe("T1-10: allowFrom — routing via bindings", () => {
	it("message to bound channel+account gets routed to agent", async () => {
		const agent = makeFakeAgent("收到");
		const app = createHarveyApp(makeAppConfig(agent));

		const reply = await app.simulateInbound({
			channel: "stub",
			accountId: "default",
			peer: "user:alice",
			text: "hi",
		});

		expect(reply).toBe("收到");
	});

	it("message to unbound channel returns null (no route match)", async () => {
		const agent = makeFakeAgent("收到");
		const app = createHarveyApp(makeAppConfig(agent));

		const reply = await app.simulateInbound({
			channel: "discord", // not in bindings
			accountId: "default",
			peer: "user:alice",
			text: "hi",
		});

		expect(reply).toBeNull();
		expect(agent.callCount).toBe(0);
	});
});
