// T3-1: multi-agent routing isolation — two agents, two peers, no session crosstalk
// T3-2: per-(agentId, peer) turn counter independence
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentLike } from "../../packages/agent/src/runtime/agent-like.js";
import { createHarveyApp } from "../../packages/app/src/host/app.js";

const suiteName = "multi-agent";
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

function makeFakeAgent(fixedReply: string): AgentLike & { callCount: number } {
	let _cb: ((evt: unknown) => void) | null = null;
	const state: { messages: any[] } = { messages: [] };
	let callCount = 0;
	return {
		get callCount() { return callCount; },
		subscribe(cb) { _cb = cb; return () => { _cb = null; }; },
		async prompt(text) {
			callCount++;
			const msg = {
				role: "assistant",
				content: [{ type: "text", text: fixedReply }],
				timestamp: Date.now(),
			};
			state.messages = [...state.messages, { role: "user", content: text }, msg];
			_cb?.({ type: "agent_end", messages: state.messages });
		},
		async abort() {},
		state,
	};
}

function makeTwoAgentApp(codingAgent: AgentLike, lifeAgent: AgentLike) {
	return createHarveyApp({
		agents: [
			{
				id: "coding",
				workspace: join(TEST_HOME, "agents", "coding", "workspace"),
				tools: { allow: [] },
			},
			{
				id: "life",
				workspace: join(TEST_HOME, "agents", "life", "workspace"),
				tools: { allow: [] },
			},
		],
		providers: { main: { provider: "faux", model: "faux-1", apiKey: "test" } },
		bindings: [
			{
				agentId: "coding",
				match: { channel: "stub", accountId: "default", peer: { kind: "direct" as const, id: "user:alice" } },
			},
			{
				agentId: "life",
				match: { channel: "stub", accountId: "default" },
			},
		],
		_agentInstances: { coding: codingAgent, life: lifeAgent },
	});
}

// ─── T3-1: routing isolation ──────────────────────────────────────────────────

describe("T3-1: multi-agent routing isolation", () => {
	it("routes alice to coding agent and bob to life agent", async () => {
		const coding = makeFakeAgent("coding reply");
		const life = makeFakeAgent("life reply");
		const app = makeTwoAgentApp(coding, life);

		const r1 = await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "hello" });
		const r2 = await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "hello" });

		expect(r1).toBe("coding reply");
		expect(r2).toBe("life reply");
		expect(coding.callCount).toBe(1);
		expect(life.callCount).toBe(1);
	});

	it("coding agent jsonl is written to coding sessions dir", async () => {
		const app = makeTwoAgentApp(makeFakeAgent("a"), makeFakeAgent("b"));
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "hi" });

		const codingJsonl = join(TEST_HOME, "agents", "coding", "sessions", "user:alice.jsonl");
		expect(existsSync(codingJsonl)).toBe(true);
	});

	it("life agent jsonl is written to life sessions dir", async () => {
		const app = makeTwoAgentApp(makeFakeAgent("a"), makeFakeAgent("b"));
		await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "hi" });

		const lifeJsonl = join(TEST_HOME, "agents", "life", "sessions", "user:bob.jsonl");
		expect(existsSync(lifeJsonl)).toBe(true);
	});

	it("bob's messages do not appear in coding agent session", async () => {
		const app = makeTwoAgentApp(makeFakeAgent("a"), makeFakeAgent("b"));
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "msg from alice" });
		await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "msg from bob" });

		const codingJsonl = join(TEST_HOME, "agents", "coding", "sessions", "user:alice.jsonl");
		const content = readFileSync(codingJsonl, "utf8");
		expect(content).toContain("msg from alice");
		expect(content).not.toContain("msg from bob");
	});

	it("alice's messages do not appear in life agent session", async () => {
		const app = makeTwoAgentApp(makeFakeAgent("a"), makeFakeAgent("b"));
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "msg from alice" });
		await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "msg from bob" });

		const lifeJsonl = join(TEST_HOME, "agents", "life", "sessions", "user:bob.jsonl");
		const content = readFileSync(lifeJsonl, "utf8");
		expect(content).toContain("msg from bob");
		expect(content).not.toContain("msg from alice");
	});
});

// ─── defaultAgentId fallback ──────────────────────────────────────────────────

describe("defaultAgentId fallback", () => {
	it("routes unmatched peer to defaultAgentId when set", async () => {
		const coding = makeFakeAgent("coding reply");
		const life = makeFakeAgent("life reply");
		const app = createHarveyApp({
			agents: [
				{ id: "coding", workspace: join(TEST_HOME, "agents", "coding", "workspace"), tools: { allow: [] } },
				{ id: "life", workspace: join(TEST_HOME, "agents", "life", "workspace"), tools: { allow: [] } },
			],
			providers: { main: { provider: "faux", model: "faux-1", apiKey: "test" } },
			bindings: [
				{ agentId: "coding", match: { channel: "stub", accountId: "default", peer: { kind: "direct" as const, id: "user:alice" } } },
			],
			defaultAgentId: "life",
			_agentInstances: { coding, life },
		});

		// alice matches binding → coding
		const r1 = await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "hi" });
		// bob has no binding → falls back to life
		const r2 = await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "hi" });

		expect(r1).toBe("coding reply");
		expect(r2).toBe("life reply");
	});

	it("returns null when no binding and no defaultAgentId", async () => {
		const coding = makeFakeAgent("coding reply");
		const app = createHarveyApp({
			agents: [
				{ id: "coding", workspace: join(TEST_HOME, "agents", "coding", "workspace"), tools: { allow: [] } },
			],
			providers: { main: { provider: "faux", model: "faux-1", apiKey: "test" } },
			bindings: [],
			// no defaultAgentId
			_agentInstances: { coding },
		});

		const reply = await app.simulateInbound({ channel: "stub", peer: "user:anyone", text: "hi" });
		expect(reply).toBeNull();
	});
});

// ─── T3-2: per-(agentId, peer) turn counter independence ─────────────────────

describe("T3-2: per-(agentId, peer) turn counter independence", () => {
	it("coding and life turn counters increment independently", async () => {
		const { paths } = await import("@harvey-agent/lib");
		const app = makeTwoAgentApp(makeFakeAgent("a"), makeFakeAgent("b"));

		// 3 turns for alice (coding), 1 turn for bob (life)
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "t1" });
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "t2" });
		await app.simulateInbound({ channel: "stub", peer: "user:alice", text: "t3" });
		await app.simulateInbound({ channel: "stub", peer: "user:bob", text: "t1" });

		const codingMeta = JSON.parse(readFileSync(paths.sessionMeta("coding", "user:alice"), "utf8"));
		const lifeMeta = JSON.parse(readFileSync(paths.sessionMeta("life", "user:bob"), "utf8"));

		expect(codingMeta.turnCount).toBe(3);
		expect(lifeMeta.turnCount).toBe(1);
	});
});
