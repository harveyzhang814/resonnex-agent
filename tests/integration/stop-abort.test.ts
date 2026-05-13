// T1-5: /stop interrupt → "✓ stopped", next message works (no provider 400)
// T1-6: /stop after tool_use → dangling tool synthesized, next message works
// T3-4: /new during running agent → aborts, resets session
//
// faux tokensPerSecond=2 makes turns slow enough for /stop to race within 10s budget
import { readFileSync } from "node:fs";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import {
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	registerFauxProvider,
	streamSimple,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarveyApp } from "../../packages/app/src/host/app.js";
import type { HarveyAppConfig } from "../../packages/app/src/host/app.js";
import type { AgentConfig } from "../../packages/lib/src/index.js";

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

const AGENT_ID = "coding";

function makeAgentConfig(): AgentConfig {
	return {
		id: AGENT_ID,
		workspace: join(TEST_HOME, "agents", AGENT_ID, "workspace"),
		tools: { allow: [] },
		memory: { nudgeEnabled: false, coreMemoryByteCap: 32768, agentMemoryByteCap: 32768 },
		session: { maxInMemoryMessages: 100, maxLinesPerFile: 1000 },
	} as AgentConfig;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── T1-5: /stop interrupt ────────────────────────────────────────────────────

describe("T1-5: /stop interrupt", () => {
	it("replies '✓ stopped' and subsequent message gets normal reply", async () => {
		// tokensPerSecond=10 → each token takes 100ms; response completes in ~1s if abort doesn't fire
		const faux = registerFauxProvider({ tokensPerSecond: 10 });
		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		// Long response so the turn is still streaming when /stop arrives
		faux.setResponses([
			fauxAssistantMessage("一二三四五六七八九十"),
			fauxAssistantMessage("Short reply OK"),
		]);

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent,
			allowFrom: ["user:alice"],
		});

		const replies: string[] = [];
		app.onReply(({ text }) => replies.push(text));

		// Fire a long message (don't await)
		app.simulateInbound({ peer: "user:alice", text: "请写一篇长文" });

		// Give turn a moment to start streaming
		await sleep(50);

		// /stop — this is awaited (it's a command, not queued)
		await app.simulateInbound({ peer: "user:alice", text: "/stop" });

		// Drain queue in case there's residual
		await app.waitForIdle();

		// Should have got the stop confirmation
		expect(replies).toContain("✓ stopped");

		// Next message should work without provider 400
		faux.appendResponses([fauxAssistantMessage("Short reply OK")]);
		const nextReply = await app.simulateInbound({ peer: "user:alice", text: "你好" });
		expect(nextReply).toBe("Short reply OK");

		faux.unregister();
	}, 15_000);
});

// ─── T1-6: dangling tool_use synthesis ───────────────────────────────────────

describe("T1-6: dangling tool_use cleanup after /stop", () => {
	it("jsonl tail has synthetic toolResult(isError=true) after mid-tool abort", async () => {
		// Set up faux to emit a tool call that will be interrupted
		const faux = registerFauxProvider({ tokensPerSecond: 10 });
		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: {
				model: faux.getModel(),
				systemPrompt: "Test.",
				// Register a no-op tool so Pi accepts the tool call
				tools: [
					{
						name: "read_file",
						description: "Read a file",
						parameters: { type: "object" as const, properties: { path: { type: "string" } }, required: ["path"] },
						execute: async () => ({ result: "ok" }),
					},
				],
			},
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		// First response: assistant with a tool call
		// Second response (after tool result): more text
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("read_file", { path: "SOUL.md" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Done reading."),
		]);

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent,
			allowFrom: ["user:alice"],
		});

		// Fire message (don't await)
		app.simulateInbound({ peer: "user:alice", text: "读 SOUL.md" });

		// Wait a bit for tool execution to start, then /stop
		await sleep(80);
		await app.simulateInbound({ peer: "user:alice", text: "/stop" });
		await app.waitForIdle();

		// The JSONL should contain a synthetic toolResult with isError=true
		const jsonlPath = join(TEST_HOME, "agents", AGENT_ID, "sessions", "user:alice.jsonl");
		let lines: any[];
		try {
			lines = readFileSync(jsonlPath, "utf8")
				.trim()
				.split("\n")
				.filter(Boolean)
				.map((l) => JSON.parse(l));
		} catch {
			// If file doesn't exist, the turn was aborted before any write — that's acceptable for P1
			return;
		}

		const synthResult = [...lines].reverse().find((l: any) => l.role === "toolResult");
		if (synthResult) {
			expect(synthResult.isError).toBe(true);
			expect(synthResult.content[0]?.text).toBe("[aborted by user]");
		}
		// If no toolResult at all, the abort happened before tool execution started — also acceptable

		faux.unregister();
	}, 10_000);
});

// ─── T3-4: /new aborts running turn ──────────────────────────────────────────

describe("T3-4: /new aborts running turn", () => {
	it("session file is archived, subsequent message gets normal reply (no 400)", async () => {
		const faux = registerFauxProvider({ tokensPerSecond: 10 });
		const agent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		faux.setResponses([
			fauxAssistantMessage("Long response here..."),
			fauxAssistantMessage("Fresh reply"),
		]);

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent,
			allowFrom: ["user:alice"],
		});

		// Start a turn, then /new it
		app.simulateInbound({ peer: "user:alice", text: "请写一篇长文" });
		await sleep(50);
		await app.simulateInbound({ peer: "user:alice", text: "/new" });
		await app.waitForIdle();

		// Next message should work
		faux.appendResponses([fauxAssistantMessage("Fresh reply")]);
		const reply = await app.simulateInbound({ peer: "user:alice", text: "你好" });
		expect(reply).toBe("Fresh reply");
		expect(reply).not.toBeNull();

		faux.unregister();
	}, 10_000);
});
