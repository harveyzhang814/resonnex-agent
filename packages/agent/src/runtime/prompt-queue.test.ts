import { describe, expect, it } from "vitest";
import { PromptQueueManager } from "./prompt-queue.js";

describe("PromptQueueManager", () => {
	it("serializes calls per (agentId, peer) — FIFO despite timing", async () => {
		const mgr = new PromptQueueManager(10);
		const order: string[] = [];
		const slow = (label: string, ms: number) => () =>
			new Promise<void>((r) =>
				setTimeout(() => {
					order.push(label);
					r();
				}, ms),
			);

		const p1 = mgr.enqueue("a", "tg:1", slow("a-1", 50));
		const p2 = mgr.enqueue("a", "tg:1", slow("a-2", 10));
		await Promise.all([p1, p2]);
		expect(order).toEqual(["a-1", "a-2"]);
	});

	it("different peers run in parallel", async () => {
		const mgr = new PromptQueueManager(10);
		const order: string[] = [];
		const task = (label: string, ms: number) => () =>
			new Promise<void>((r) =>
				setTimeout(() => {
					order.push(label);
					r();
				}, ms),
			);

		const p1 = mgr.enqueue("a", "tg:1", task("peer1", 30));
		const p2 = mgr.enqueue("a", "tg:2", task("peer2", 5));
		await Promise.all([p1, p2]);
		expect(order).toEqual(["peer2", "peer1"]);
	});

	it("rejects when queue full", async () => {
		const mgr = new PromptQueueManager(2);
		const slow = () => new Promise<void>((r) => setTimeout(r, 100));
		mgr.enqueue("a", "tg:1", slow);
		mgr.enqueue("a", "tg:1", slow);
		mgr.enqueue("a", "tg:1", slow);
		await expect(mgr.enqueue("a", "tg:1", slow)).rejects.toThrow(/queue full/);
	});
});
