// borrow-from: p-queue docs; dropped: priority, concurrency >1
import PQueue from "p-queue";

export class PromptQueueManager {
	private queues = new Map<string, PQueue>();
	constructor(private readonly maxPerKey = 10) {}

	private key(agentId: string, peer: string): string {
		return `${agentId}::${peer}`;
	}

	private getQueue(agentId: string, peer: string): PQueue {
		const k = this.key(agentId, peer);
		let q = this.queues.get(k);
		if (!q) {
			q = new PQueue({ concurrency: 1 });
			this.queues.set(k, q);
		}
		return q;
	}

	async enqueue<T>(agentId: string, peer: string, task: () => Promise<T>): Promise<T> {
		const q = this.getQueue(agentId, peer);
		// q.size = waiting; q.pending = running (max 1). Cap the *waiting* backlog.
		if (q.size >= this.maxPerKey) {
			throw new Error(`prompt queue full for ${this.key(agentId, peer)} (>= ${this.maxPerKey})`);
		}
		const result = await q.add(task);
		return result as T;
	}

	async waitForIdle(): Promise<void> {
		await Promise.all([...this.queues.values()].map((q) => q.onIdle()));
	}
}
