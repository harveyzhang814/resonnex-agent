import { describe, expect, it, vi } from "vitest";
import { getLastAssistantMessage, restoreSession, runTurn } from "./run-turn.js";

function makeFakeAgent(replyMessages: any[] = []) {
	let _cb: ((evt: any) => void) | null = null;
	const state = { messages: [] as any[] };
	return {
		subscribe(cb: (evt: any) => void) {
			_cb = cb;
			return () => {
				_cb = null;
			};
		},
		async prompt(_text: string) {
			_cb?.({ type: "agent_end", messages: replyMessages });
			state.messages = [...replyMessages];
		},
		state,
	};
}

describe("runTurn", () => {
	it("collects text from last assistant message", async () => {
		const agent = makeFakeAgent([{ role: "assistant", content: [{ type: "text", text: "hello" }], timestamp: 1 }]);
		const result = await runTurn(agent as any, "hi");
		expect(result).toBe("hello");
	});

	it("concatenates multiple text blocks", async () => {
		const agent = makeFakeAgent([
			{
				role: "assistant",
				content: [
					{ type: "text", text: "foo" },
					{ type: "thinking", thinking: "..." },
					{ type: "text", text: "bar" },
				],
				timestamp: 1,
			},
		]);
		const result = await runTurn(agent as any, "hi");
		expect(result).toBe("foobar");
	});

	it("returns empty string when no assistant message in response", async () => {
		const agent = makeFakeAgent([{ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 }]);
		const result = await runTurn(agent as any, "hi");
		expect(result).toBe("");
	});

	it("returns empty string when agent_end not fired", async () => {
		const agent = {
			subscribe: (_cb: any) => () => {},
			async prompt(_: string) {},
			state: { messages: [] },
		};
		const result = await runTurn(agent as any, "hi");
		expect(result).toBe("");
	});

	it("unsubscribes after prompt resolves", async () => {
		let unsubCalled = false;
		const agent = {
			subscribe(_cb: any) {
				return () => {
					unsubCalled = true;
				};
			},
			async prompt(_: string) {},
			state: { messages: [] },
		};
		await runTurn(agent as any, "hi");
		expect(unsubCalled).toBe(true);
	});

	it("picks last assistant message when multiple messages present", async () => {
		const agent = makeFakeAgent([
			{ role: "assistant", content: [{ type: "text", text: "first" }], timestamp: 1 },
			{ role: "user", content: [{ type: "text", text: "follow-up" }], timestamp: 2 },
			{ role: "assistant", content: [{ type: "text", text: "last" }], timestamp: 3 },
		]);
		const result = await runTurn(agent as any, "hi");
		expect(result).toBe("last");
	});
});

describe("restoreSession", () => {
	it("is a no-op for empty array", () => {
		const state = { messages: [] as any[] };
		const agent = { subscribe: vi.fn(), prompt: vi.fn(), state };
		restoreSession(agent as any, []);
		expect(state.messages).toHaveLength(0);
	});

	it("sets agent state messages from JsonlMessages", () => {
		const state = { messages: [] as any[] };
		const agent = { subscribe: vi.fn(), prompt: vi.fn(), state };
		restoreSession(agent as any, [
			{ role: "user", content: "hi", timestamp: 1 },
			{ role: "assistant", content: "hello", timestamp: 2 },
		]);
		expect(state.messages).toHaveLength(2);
		expect(state.messages[0].role).toBe("user");
		expect(state.messages[1].role).toBe("assistant");
	});
});

describe("getLastAssistantMessage", () => {
	it("returns null when no messages", () => {
		const agent = { state: { messages: [] } };
		expect(getLastAssistantMessage(agent as any)).toBeNull();
	});

	it("returns null when only user messages", () => {
		const agent = { state: { messages: [{ role: "user", content: "hi", timestamp: 1 }] } };
		expect(getLastAssistantMessage(agent as any)).toBeNull();
	});

	it("returns last assistant message with flattened text", () => {
		const agent = {
			state: {
				messages: [
					{ role: "user", content: "hi", timestamp: 1 },
					{
						role: "assistant",
						content: [
							{ type: "text", text: "hello" },
							{ type: "text", text: " world" },
						],
						timestamp: 2,
					},
				],
			},
		};
		const msg = getLastAssistantMessage(agent as any);
		expect(msg?.role).toBe("assistant");
		expect(msg?.content).toBe("hello world");
		expect(msg?.timestamp).toBe(2);
	});

	it("handles string content (already flattened)", () => {
		const agent = {
			state: { messages: [{ role: "assistant", content: "plain text", timestamp: 5 }] },
		};
		const msg = getLastAssistantMessage(agent as any);
		expect(msg?.content).toBe("plain text");
	});

	it("skips non-text content blocks (thinking)", () => {
		const agent = {
			state: {
				messages: [
					{
						role: "assistant",
						content: [
							{ type: "thinking", thinking: "internal" },
							{ type: "text", text: "visible" },
						],
						timestamp: 1,
					},
				],
			},
		};
		const msg = getLastAssistantMessage(agent as any);
		expect(msg?.content).toBe("visible");
	});
});
