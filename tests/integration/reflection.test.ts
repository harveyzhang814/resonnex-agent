// T4-1: turn completes → reflection enqueued → candidate written to pending/
// T4-3: 5 consecutive reflection failures → onFailure callback fires
// T4-4: /stop (isAborting=true) gates reflection — turn already tested in reflection unit tests
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, streamSimple } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarveyApp } from "../../packages/app/src/host/app.js";
import type { HarveyAppConfig } from "../../packages/app/src/host/app.js";
import {
	createReflectionQueue,
	createReflectionTaskRunner,
	createWriteCandidateTool,
	REFLECTION_SOUL,
} from "../../packages/agent/src/index.js";
import { paths, type AgentConfig } from "../../packages/lib/src/index.js";

const suiteName = "reflection";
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

// ─── T4-1: candidate written after turn ──────────────────────────────────────

describe("T4-1: turn completes → reflection writes candidate to pending/", () => {
	it("reflection agent calls write_candidate → file appears in pending/", async () => {
		// Two separate faux providers: one for main agent, one for reflection agent
		const fauxMain = registerFauxProvider({ models: [{ id: "faux-main" }] });
		const fauxRefl = registerFauxProvider({ models: [{ id: "faux-refl" }] });

		fauxMain.setResponses([fauxAssistantMessage("Great, I'll note that.")]);

		// Reflection agent: calls write_candidate once, then ends
		fauxRefl.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("write_candidate", {
						type: "preference",
						confidence: 0.85,
						scope: "agent",
						scopeReason: "User explicitly stated a preference",
						text: "User prefers TypeScript over JavaScript",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Noted."),
		]);

		const runner = createReflectionTaskRunner((task) =>
			new Agent({
				streamFn: streamSimple,
				getApiKey: () => undefined,
				initialState: {
					model: fauxRefl.getModel(),
					systemPrompt: REFLECTION_SOUL,
					tools: [createWriteCandidateTool(task.agentId, task.sessionId)],
				},
				steeringMode: "one-at-a-time",
				followUpMode: "one-at-a-time",
			})
		);

		const reflectionQueue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runner,
			onFailure: vi.fn(),
		});

		const mainAgent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: fauxMain.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent: mainAgent,
			allowFrom: ["user:alice"],
			reflectionQueue,
		} as HarveyAppConfig);

		await app.simulateInbound({ peer: "user:alice", text: "I prefer TypeScript" });

		// Wait for reflection to drain
		await reflectionQueue.waitForIdle();

		// Candidate file should exist in pending/
		const pendingDir = paths.pendingDir(AGENT_ID);
		expect(existsSync(pendingDir)).toBe(true);

		const files = readdirSync(pendingDir).filter((f) => f.endsWith(".md") && !f.startsWith("."));
		expect(files.length).toBe(1);

		const content = readFileSync(join(pendingDir, files[0]), "utf8");
		expect(content).toContain("type: preference");
		expect(content).toContain("TypeScript");
		expect(content).toContain("confidence: 0.85");

		fauxMain.unregister();
		fauxRefl.unregister();
	});

	it("reflection that finds nothing does not write any file", async () => {
		const fauxMain = registerFauxProvider({ models: [{ id: "faux-main-2" }] });
		const fauxRefl = registerFauxProvider({ models: [{ id: "faux-refl-2" }] });

		fauxMain.setResponses([fauxAssistantMessage("Hello!")]);
		// Reflection decides nothing to write — just responds with text
		fauxRefl.setResponses([fauxAssistantMessage("Nothing notable to save.")]);

		const runner = createReflectionTaskRunner((task) =>
			new Agent({
				streamFn: streamSimple,
				getApiKey: () => undefined,
				initialState: {
					model: fauxRefl.getModel(),
					systemPrompt: REFLECTION_SOUL,
					tools: [createWriteCandidateTool(task.agentId, task.sessionId)],
				},
				steeringMode: "one-at-a-time",
				followUpMode: "one-at-a-time",
			})
		);

		const reflectionQueue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runner,
			onFailure: vi.fn(),
		});

		const mainAgent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: fauxMain.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent: mainAgent,
			allowFrom: ["user:alice"],
			reflectionQueue,
		} as HarveyAppConfig);

		await app.simulateInbound({ peer: "user:alice", text: "hi" });
		await reflectionQueue.waitForIdle();

		// No candidate files
		const pendingDir = paths.pendingDir(AGENT_ID);
		const files = existsSync(pendingDir)
			? readdirSync(pendingDir).filter((f) => f.endsWith(".md") && !f.startsWith("."))
			: [];
		expect(files.length).toBe(0);

		fauxMain.unregister();
		fauxRefl.unregister();
	});
});

// ─── T4-3: consecutive failures → onFailure notification ─────────────────────

describe("T4-3: consecutive reflection failures → onFailure fires", () => {
	it("5 consecutive reflection failures trigger onFailure callback", async () => {
		const onFailure = vi.fn();
		const reflectionQueue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: async () => {
				throw new Error("reflection provider error");
			},
			onFailure,
		});

		const fauxMain = registerFauxProvider({ models: [{ id: "faux-main-3" }] });
		fauxMain.setResponses(Array.from({ length: 5 }, () => fauxAssistantMessage("ok")));

		const mainAgent = new Agent({
			streamFn: streamSimple,
			getApiKey: () => undefined,
			initialState: { model: fauxMain.getModel(), systemPrompt: "Test.", tools: [] },
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
		});

		const app = createHarveyApp({
			agentId: AGENT_ID,
			agentConfig: makeAgentConfig(),
			agent: mainAgent,
			allowFrom: ["user:alice"],
			reflectionQueue,
		} as HarveyAppConfig);

		// 5 turns — each queues one reflection task that will fail
		for (let i = 0; i < 5; i++) {
			await app.simulateInbound({ peer: "user:alice", text: `msg ${i}` });
		}
		await reflectionQueue.waitForIdle();

		expect(onFailure).toHaveBeenCalledWith(
			expect.objectContaining({ agentId: AGENT_ID, consecutiveFailures: 5 }),
		);

		fauxMain.unregister();
	});
});
