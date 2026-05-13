// T3-1: two peers route to different agents, no state cross-contamination
// T3-2: turn counter is per-(agentId, peer)
// T3-3: /undo writes tombstone; /rename renames session file
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarveyApp } from "../../packages/app/src/host/app.js";
import type { HarveyAppConfig } from "../../packages/app/src/host/app.js";
import { paths, route, type AgentConfig } from "../../packages/lib/src/index.js";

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

function makeAgentConfig(id: string): AgentConfig {
	return {
		id,
		workspace: join(TEST_HOME, "agents", id, "workspace"),
		tools: { allow: [] },
		memory: { nudgeEnabled: false, coreMemoryByteCap: 32768, agentMemoryByteCap: 32768 },
		session: { maxInMemoryMessages: 100, maxLinesPerFile: 1000 },
	} as AgentConfig;
}

// ─── T3-1: routing isolation ──────────────────────────────────────────────────

describe("T3-1: two peers route to different agents, no cross-contamination", () => {
	it("alice→agentA, bob→agentB; each gets independent reply", async () => {
		const fauxA = registerFauxProvider({ models: [{ id: "faux-a" }] });
		const fauxB = registerFauxProvider({ models: [{ id: "faux-b" }] });

		const agentA = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: fauxA.getModel(), systemPrompt: "You are coding agent.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});
		const agentB = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: fauxB.getModel(), systemPrompt: "You are writing agent.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const appA = createHarveyApp({
			agentId: "coding",
			agentConfig: makeAgentConfig("coding"),
			agent: agentA,
			allowFrom: ["user:alice"],
		} as HarveyAppConfig);

		const appB = createHarveyApp({
			agentId: "writing",
			agentConfig: makeAgentConfig("writing"),
			agent: agentB,
			allowFrom: ["user:bob"],
		} as HarveyAppConfig);

		// Routing table
		const bindings = [
			{ agentId: "coding", match: { channel: "telegram", accountId: "default", peer: { kind: "direct" as const, id: "user:alice" } } },
			{ agentId: "writing", match: { channel: "telegram", accountId: "default", peer: { kind: "direct" as const, id: "user:bob" } } },
		];

		function dispatch(peer: string, text: string) {
			const msg = { channel: "telegram", accountId: "default", peer };
			const agentId = route(msg, bindings);
			if (agentId === "coding") return appA.simulateInbound({ peer, text });
			if (agentId === "writing") return appB.simulateInbound({ peer, text });
			return Promise.resolve(null);
		}

		fauxA.setResponses([fauxAssistantMessage("Hello from coding")]);
		fauxB.setResponses([fauxAssistantMessage("Hello from writing")]);

		const aliceReply = await dispatch("user:alice", "hi");
		const bobReply = await dispatch("user:bob", "hi");

		expect(aliceReply).toBe("Hello from coding");
		expect(bobReply).toBe("Hello from writing");

		// Each faux consumed exactly 1 response — no cross-contamination
		expect(fauxA.getPendingResponseCount()).toBe(0);
		expect(fauxB.getPendingResponseCount()).toBe(0);

		// JSONL files are per-agent — alice has a file under coding/, bob under writing/
		const aliceJsonl = paths.sessionJsonl("coding", "user:alice");
		const bobJsonl = paths.sessionJsonl("writing", "user:bob");
		expect(existsSync(aliceJsonl)).toBe(true);
		expect(existsSync(bobJsonl)).toBe(true);
		// No cross files
		expect(existsSync(paths.sessionJsonl("coding", "user:bob"))).toBe(false);
		expect(existsSync(paths.sessionJsonl("writing", "user:alice"))).toBe(false);

		fauxA.unregister();
		fauxB.unregister();
	});
});

// ─── T3-2: per-(agentId, peer) turn counter ──────────────────────────────────

describe("T3-2: turn counter is per-(agentId, peer)", () => {
	it("two peers on same agent accumulate independent counters", async () => {
		const faux = registerFauxProvider();
		faux.setResponses([
			fauxAssistantMessage("reply to alice"),
			fauxAssistantMessage("reply to bob"),
		]);

		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		// Single app allowing both peers (allowFrom empty = allow all)
		const app = createHarveyApp({
			agentId: "coding",
			agentConfig: makeAgentConfig("coding"),
			agent,
			allowFrom: [],  // empty = no filter (allow all)
		} as HarveyAppConfig);

		await app.simulateInbound({ peer: "user:alice", text: "hi" });
		await app.simulateInbound({ peer: "user:bob", text: "hi" });

		// Both session files should exist independently
		expect(existsSync(paths.sessionJsonl("coding", "user:alice"))).toBe(true);
		expect(existsSync(paths.sessionJsonl("coding", "user:bob"))).toBe(true);

		// Each meta file should have turnCount=1
		const aliceMeta = JSON.parse(readFileSync(paths.sessionMeta("coding", "user:alice"), "utf8"));
		const bobMeta = JSON.parse(readFileSync(paths.sessionMeta("coding", "user:bob"), "utf8"));
		expect(aliceMeta.turnCount).toBe(1);
		expect(bobMeta.turnCount).toBe(1);

		faux.unregister();
	});
});

// ─── T3-3: /undo and /rename ─────────────────────────────────────────────────

describe("T3-3: /undo and /rename session commands", () => {
	it("/undo appends tombstone to JSONL", async () => {
		const faux = registerFauxProvider();
		faux.setResponses([fauxAssistantMessage("reply"), fauxAssistantMessage("reply2")]);

		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const app = createHarveyApp({
			agentId: "coding",
			agentConfig: makeAgentConfig("coding"),
			agent,
			allowFrom: ["user:alice"],
		} as HarveyAppConfig);

		// Do one turn to create the session file
		await app.simulateInbound({ peer: "user:alice", text: "hello" });

		const jsonlPath = paths.sessionJsonl("coding", "user:alice");
		const linesBefore = readFileSync(jsonlPath, "utf8").trim().split("\n").filter(Boolean);
		expect(linesBefore).toHaveLength(2); // user + assistant

		// /undo
		await app.simulateInbound({ peer: "user:alice", text: "/undo" });

		const linesAfter = readFileSync(jsonlPath, "utf8").trim().split("\n").filter(Boolean);
		expect(linesAfter).toHaveLength(3); // user + assistant + tombstone
		const tombstone = JSON.parse(linesAfter[linesAfter.length - 1]);
		expect(tombstone.role).toBe("tombstone");
		expect(tombstone.pairsToRemove).toBe(1);

		faux.unregister();
	});

	it("/rename renames the session JSONL file", async () => {
		const faux = registerFauxProvider();
		faux.setResponses([fauxAssistantMessage("reply")]);

		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const app = createHarveyApp({
			agentId: "coding",
			agentConfig: makeAgentConfig("coding"),
			agent,
			allowFrom: ["user:alice"],
		} as HarveyAppConfig);

		await app.simulateInbound({ peer: "user:alice", text: "hello" });

		const originalPath = paths.sessionJsonl("coding", "user:alice");
		expect(existsSync(originalPath)).toBe(true);

		// /rename to "myproject"
		await app.simulateInbound({ peer: "user:alice", text: "/rename myproject" });

		const renamedPath = paths.sessionJsonl("coding", "myproject");
		expect(existsSync(originalPath)).toBe(false);
		expect(existsSync(renamedPath)).toBe(true);

		faux.unregister();
	});
});
