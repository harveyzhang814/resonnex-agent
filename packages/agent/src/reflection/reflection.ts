// borrow-from: curator.py engineering pattern (queue + failure counter); dropped: embedding, LLM reflection logic
// CLAUDE.md: listener enqueues synchronously; snapshot is plain object; p-queue concurrency=1, dedup by dedupKey

import PQueue from "p-queue";

export const CONSECUTIVE_FAILURE_THRESHOLD = 5;

export interface ReflectionTask {
	agentId: string;
	sessionId: string;
	messageSnapshot: unknown[];
	dedupKey: string;
}

export interface SessionState {
	isAborting: boolean;
}

export interface FailureEvent {
	agentId: string;
	consecutiveFailures: number;
}

export interface ReflectionQueueOptions {
	concurrency: number;
	runReflectionTask: (task: ReflectionTask) => Promise<void>;
	onFailure: (event: FailureEvent) => void;
}

export interface ReflectionQueue {
	concurrency: number;
	enqueue(task: ReflectionTask, sessionState: SessionState): Promise<void>;
	waitForIdle(): Promise<void>;
}

export function createReflectionQueue(opts: ReflectionQueueOptions): ReflectionQueue {
	const { concurrency, runReflectionTask, onFailure } = opts;
	const pq = new PQueue({ concurrency });

	// Dedup: maps dedupKey → latest task/state waiting to run
	const latestTask = new Map<string, ReflectionTask>();
	const latestState = new Map<string, SessionState>();
	const isQueued = new Set<string>();

	let consecutiveFailures = 0;
	let lastFailedAgentId = "";

	return {
		concurrency,

		async enqueue(task: ReflectionTask, sessionState: SessionState): Promise<void> {
			latestTask.set(task.dedupKey, task);
			latestState.set(task.dedupKey, sessionState);

			if (isQueued.has(task.dedupKey)) {
				// Waiting task will pick up the updated latestTask at execution time
				return;
			}

			isQueued.add(task.dedupKey);

			return pq.add(async () => {
				isQueued.delete(task.dedupKey);
				const t = latestTask.get(task.dedupKey);
				const s = latestState.get(task.dedupKey);
				latestTask.delete(task.dedupKey);
				latestState.delete(task.dedupKey);

				if (!t || s?.isAborting) return;

				try {
					await runReflectionTask(t);
					consecutiveFailures = 0;
				} catch {
					consecutiveFailures++;
					lastFailedAgentId = t.agentId;
					if (consecutiveFailures >= CONSECUTIVE_FAILURE_THRESHOLD) {
						onFailure({ agentId: lastFailedAgentId, consecutiveFailures });
					}
				}
			}) as Promise<void>;
		},

		async waitForIdle(): Promise<void> {
			await pq.onIdle();
		},
	};
}
