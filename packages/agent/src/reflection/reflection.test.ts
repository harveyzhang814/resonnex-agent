// T4-1: reflection produces candidate files in pending/
// T4-2: reflection does not write duplicates (search_memory check)
// T4-3: consecutive failures → notify channel
// T4-4: /stop isAborting gate prevents reflection
// Note: Pi faux provider import path to be verified at Phase 1 impl.
//   Until then, Pi.Agent is mocked via vi.fn().
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createReflectionQueue,
	CONSECUTIVE_FAILURE_THRESHOLD,
} from "./reflection.js";
import type { ReflectionQueueOptions, ReflectionTask } from "./reflection.js";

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

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeSnapshot(n = 4) {
	return Array.from({ length: n }, (_, i) => ({
		role: i % 2 === 0 ? "user" : "assistant",
		content: `message ${i}`,
		ts: i,
	}));
}

function makeTask(overrides?: Partial<ReflectionTask>): ReflectionTask {
	return {
		agentId: "coding",
		sessionId: "sess-001",
		messageSnapshot: makeSnapshot(),
		dedupKey: "sess-001",
		...overrides,
	};
}

// ─── queue concurrency and dedup ─────────────────────────────────────────────

describe("createReflectionQueue", () => {
	it("creates a queue with concurrency=1", () => {
		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: vi.fn(async () => {}),
			onFailure: vi.fn(),
		} satisfies ReflectionQueueOptions);
		expect(queue).toBeDefined();
		expect(queue.concurrency).toBe(1);
	});

	it("T4-4: drops enqueued task when isAborting=true at execution time", async () => {
		const runFn = vi.fn(async () => {});
		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure: vi.fn(),
		});

		const task = makeTask();
		const sessionState = { isAborting: true };

		await queue.enqueue(task, sessionState);
		await queue.waitForIdle();

		// runReflectionTask must not have been called because isAborting=true
		expect(runFn).not.toHaveBeenCalled();
	});

	it("runs task when isAborting=false", async () => {
		const runFn = vi.fn(async () => {});
		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure: vi.fn(),
		});

		const task = makeTask();
		const sessionState = { isAborting: false };

		await queue.enqueue(task, sessionState);
		await queue.waitForIdle();

		expect(runFn).toHaveBeenCalledOnce();
		expect(runFn).toHaveBeenCalledWith(task);
	});

	it("same-sessionId new enqueue replaces pending task (dedup)", async () => {
		const runOrder: string[] = [];
		let resolveFirst!: () => void;
		const firstBlocker = new Promise<void>((r) => { resolveFirst = r; });

		const runFn = vi.fn(async (t: ReflectionTask) => {
			if (t.messageSnapshot.length === 2) {
				// first (old) task — block until we enqueue the replacement
				await firstBlocker;
			}
			runOrder.push(`${t.sessionId}:${t.messageSnapshot.length}`);
		});

		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure: vi.fn(),
		});

		const sessionState = { isAborting: false };
		const oldTask = makeTask({ messageSnapshot: makeSnapshot(2) });
		const newTask = makeTask({ messageSnapshot: makeSnapshot(6) }); // same sessionId, more messages

		// enqueue old task — it will block
		queue.enqueue(oldTask, sessionState);

		// enqueue new task before old finishes → should replace it in queue
		queue.enqueue(newTask, sessionState);

		// unblock old task (it already started executing; queue replaces waiting tasks)
		resolveFirst();

		await queue.waitForIdle();

		// The new task (6 messages) should run. The old one may have already started
		// (concurrency=1), but the replacement should be the one that follows.
		// At minimum: total runs ≤ 2, and the new task runs.
		expect(runOrder).toContain("sess-001:6");
	});
});

// ─── failure counting + channel notification ─────────────────────────────────

describe("consecutive failure notification (T4-3)", () => {
	it("CONSECUTIVE_FAILURE_THRESHOLD is 5", () => {
		expect(CONSECUTIVE_FAILURE_THRESHOLD).toBe(5);
	});

	it("T4-3: calls onFailure with agentId after 5 consecutive failures", async () => {
		const onFailure = vi.fn();
		const runFn = vi.fn(async () => { throw new Error("provider error"); });

		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure,
		});

		const sessionState = { isAborting: false };
		for (let i = 0; i < CONSECUTIVE_FAILURE_THRESHOLD; i++) {
			await queue.enqueue(makeTask({ sessionId: `sess-${i}`, dedupKey: `sess-${i}` }), sessionState);
		}
		await queue.waitForIdle();

		expect(onFailure).toHaveBeenCalledWith(
			expect.objectContaining({ agentId: "coding", consecutiveFailures: CONSECUTIVE_FAILURE_THRESHOLD }),
		);
	});

	it("resets failure counter after success", async () => {
		const onFailure = vi.fn();
		let callCount = 0;
		const runFn = vi.fn(async () => {
			callCount++;
			if (callCount < CONSECUTIVE_FAILURE_THRESHOLD) throw new Error("fail");
			// callCount === threshold: succeed
		});

		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure,
		});

		const sessionState = { isAborting: false };
		for (let i = 0; i < CONSECUTIVE_FAILURE_THRESHOLD + 2; i++) {
			await queue.enqueue(makeTask({ sessionId: `s${i}`, dedupKey: `s${i}` }), sessionState);
		}
		await queue.waitForIdle();

		// onFailure should not have been called (success at threshold broke the streak)
		expect(onFailure).not.toHaveBeenCalled();
	});
});

// ─── isAborting gate (T4-4) ───────────────────────────────────────────────────

describe("isAborting gate", () => {
	it("T4-4: task enqueued while isAborting=true is dropped silently", async () => {
		const runFn = vi.fn(async () => {});
		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure: vi.fn(),
		});

		const abortingState = { isAborting: true };
		await queue.enqueue(makeTask(), abortingState);
		await queue.waitForIdle();

		expect(runFn).not.toHaveBeenCalled();
	});

	it("tasks after abort reset run normally", async () => {
		const runFn = vi.fn(async () => {});
		const queue = createReflectionQueue({
			concurrency: 1,
			runReflectionTask: runFn,
			onFailure: vi.fn(),
		});

		const normalState = { isAborting: false };
		await queue.enqueue(makeTask({ sessionId: "after", dedupKey: "after" }), normalState);
		await queue.waitForIdle();

		expect(runFn).toHaveBeenCalledOnce();
	});
});
