import { describe, expect, it, vi } from "vitest";
import { TelegramChannel } from "./telegram.js";

describe("TelegramChannel", () => {
	it("normalizes telegraf update to ChannelMessage and respects allowlist", async () => {
		const onSpy = vi.fn();
		const fakeBot = {
			on: onSpy,
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage: vi.fn(), getMe: vi.fn().mockResolvedValue({ username: "test" }) },
		};

		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: ["tg:42"] }, fakeBot as any);
		const incoming: any[] = [];
		await ch.start(async (m) => {
			incoming.push(m);
		});

		// simulate telegraf 'message' callback
		const cb = onSpy.mock.calls.find((c) => c[0] === "message")![1];
		await cb({ message: { chat: { id: 42, type: "private" }, text: "hello", from: { id: 42 } } });

		expect(incoming).toHaveLength(1);
		expect(incoming[0]).toMatchObject({
			channel: "telegram",
			accountId: "default",
			peer: { kind: "direct", id: "tg:42" },
			text: "hello",
		});
	});

	it("drops messages from peers not in allowlist", async () => {
		const onSpy = vi.fn();
		const fakeBot = {
			on: onSpy,
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage: vi.fn(), getMe: vi.fn() },
		};
		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: ["tg:42"] }, fakeBot as any);
		const incoming: any[] = [];
		await ch.start(async (m) => {
			incoming.push(m);
		});

		const cb = onSpy.mock.calls.find((c) => c[0] === "message")![1];
		await cb({ message: { chat: { id: 999, type: "private" }, text: "spam", from: { id: 999 } } });

		expect(incoming).toHaveLength(0);
	});

	it("normalizes group chat as kind=group", async () => {
		const onSpy = vi.fn();
		const fakeBot = {
			on: onSpy,
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage: vi.fn(), getMe: vi.fn() },
		};
		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: [] }, fakeBot as any);
		const incoming: any[] = [];
		await ch.start(async (m) => {
			incoming.push(m);
		});

		const cb = onSpy.mock.calls.find((c) => c[0] === "message")![1];
		await cb({ message: { chat: { id: -100, type: "group" }, text: "hi", from: { id: 42 } } });

		expect(incoming[0].peer.kind).toBe("group");
		expect(incoming[0].peer.id).toBe("tg:-100");
	});

	it("send() passes correct numeric ID for direct peer", async () => {
		const sendMessage = vi.fn().mockResolvedValue(undefined);
		const fakeBot = {
			on: vi.fn(),
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage, getMe: vi.fn() },
		};
		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: [] }, fakeBot as any);
		await ch.send({ kind: "direct", id: "tg:42" }, "hello");
		expect(sendMessage).toHaveBeenCalledWith(42, "hello");
	});

	it("send() passes negative numeric ID for group peer", async () => {
		const sendMessage = vi.fn().mockResolvedValue(undefined);
		const fakeBot = {
			on: vi.fn(),
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage, getMe: vi.fn() },
		};
		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: [] }, fakeBot as any);
		await ch.send({ kind: "group", id: "tg:-1001234567890" }, "hello group");
		expect(sendMessage).toHaveBeenCalledWith(-1001234567890, "hello group");
	});

	it("allowFrom empty permits all incoming messages", async () => {
		const onSpy = vi.fn();
		const fakeBot = {
			on: onSpy,
			launch: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn(),
			telegram: { sendMessage: vi.fn(), getMe: vi.fn() },
		};
		const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: [] }, fakeBot as any);
		const incoming: any[] = [];
		await ch.start(async (m) => {
			incoming.push(m);
		});

		const cb = onSpy.mock.calls.find((c) => c[0] === "message")![1];
		await cb({ message: { chat: { id: 999, type: "private" }, text: "hi", from: { id: 999 } } });
		expect(incoming).toHaveLength(1);
	});
});
