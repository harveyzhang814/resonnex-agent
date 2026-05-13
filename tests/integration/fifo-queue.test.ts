// T1-4: 3 messages 200ms apart → FIFO processing, no reordering
// T1-7: queue drop when >10 messages queued
//
// Use instant faux (no tokensPerSecond) for queue ordering tests.
// PQueue with concurrency=1 guarantees serial execution regardless of response speed.
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarveyApp } from "../../packages/app/src/host/app.js";
import type { HarveyAppConfig } from "../../packages/app/src/host/app.js";
import type { AgentConfig } from "../../packages/lib/src/index.js";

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

function makeApp(faux: ReturnType<typeof registerFauxProvider>) {
	const agent = new Agent({
		streamFn: streamSimple,
		getApiKey: () => undefined,
		initialState: { model: faux.getModel(), systemPrompt: "Test.", tools: [] },
		steeringMode: "one-at-a-time",
		followUpMode: "one-at-a-time",
	});

	const app = createHarveyApp({
		agentId: AGENT_ID,
		agentConfig: makeAgentConfig(),
		agent,
		allowFrom: ["user:alice"],
	} as HarveyAppConfig);

	return { agent, app };
}

// ─── T1-4: FIFO with faux instant responses ───────────────────────────────────

describe("T1-4: FIFO serialization", () => {
	it("3 messages enqueued simultaneously, replies come back in arrival order", async () => {
		// No tokensPerSecond → instant responses (microtask delay only)
		// PQueue concurrency=1 guarantees FIFO regardless of response speed
		const faux = registerFauxProvider();
		const { app } = makeApp(faux);

		faux.setResponses([
			fauxAssistantMessage("Reply to 第一条"),
			fauxAssistantMessage("Reply to 第二条"),
			fauxAssistantMessage("Reply to 第三条"),
		]);

		const replies: string[] = [];
		app.onReply(({ text }) => replies.push(text));

		// Fire all 3 without awaiting — they queue up in PQueue
		app.simulateInbound({ peer: "user:alice", text: "第一条" });
		app.simulateInbound({ peer: "user:alice", text: "第二条" });
		app.simulateInbound({ peer: "user:alice", text: "第三条" });

		await app.waitForIdle();

		expect(replies).toHaveLength(3);
		expect(replies[0]).toContain("第一条");
		expect(replies[1]).toContain("第二条");
		expect(replies[2]).toContain("第三条");

		faux.unregister();
	});

	it("no messages dropped when 3 arrive before first completes", async () => {
		const faux = registerFauxProvider();
		const { app } = makeApp(faux);

		faux.appendResponses([
			fauxAssistantMessage("one"),
			fauxAssistantMessage("two"),
			fauxAssistantMessage("three"),
		]);

		const replies: string[] = [];
		app.onReply(({ text }) => replies.push(text));

		app.simulateInbound({ peer: "user:alice", text: "a" });
		app.simulateInbound({ peer: "user:alice", text: "b" });
		app.simulateInbound({ peer: "user:alice", text: "c" });

		await app.waitForIdle();
		expect(replies).toHaveLength(3);

		faux.unregister();
	});
});

// ─── T1-7: queue capacity drop ────────────────────────────────────────────────

describe("T1-7: queue capacity drop", () => {
	it("messages 11+ receive drop notice when queue is full", async () => {
		// Use a factory that blocks the first response indefinitely so the queue fills
		let resolveFirst: (() => void) | undefined;
		const faux = registerFauxProvider({
			models: [{ id: "faux-1" }],
		});

		const { agent, app } = makeApp(faux);

		// First response: blocks until we resolve it manually
		const firstBlock = new Promise<void>((resolve) => {
			resolveFirst = resolve;
		});
		faux.setResponses([
			async () => {
				await firstBlock;
				return fauxAssistantMessage("first");
			},
			// More responses for messages that eventually run
			...Array.from({ length: 12 }, (_, i) => fauxAssistantMessage(`resp-${i}`)),
		]);

		const dropNotices: string[] = [];
		app.onReply(({ text }) => {
			if (text.includes("还在处理")) dropNotices.push(text);
		});

		// Fire 13 messages without awaiting
		// Message 1: starts running (blocks on firstBlock)
		// Messages 2-11: queue up (q.size 1..10)
		// Messages 12-13: hit q.size >= 10, get drop notices immediately
		for (let i = 0; i < 13; i++) {
			app.simulateInbound({ peer: "user:alice", text: `msg-${i}` });
		}

		// Wait a bit for drop notices to propagate (they are synchronous within processMessage)
		await sleep(50);

		expect(dropNotices.length).toBeGreaterThanOrEqual(1);

		// Unblock first response and drain the queue cleanly before afterEach deletes TEST_HOME
		resolveFirst?.();
		await app.waitForIdle();
		faux.unregister();
	}, 10_000);
});
