// T1-4: 3 messages 200ms apart → FIFO processing (timing-sensitive, uses faux delay)
// T1-7: queue drop >10 → reply "还在处理之前的消息..."
// T1-10: message from peer not in allowFrom → silent drop + log
import { describe, expect, it, vi } from "vitest";
import { createTelegramChannel } from "./telegram.js";
import type { TelegramChannelConfig } from "./telegram.js";

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeConfig(overrides?: Partial<TelegramChannelConfig>): TelegramChannelConfig {
	return {
		botTokenEnv: "TELEGRAM_BOT_TOKEN",
		allowFrom: ["tg:111", "tg:222"],
		...overrides,
	};
}

// ─── allowFrom filter (T1-10) ─────────────────────────────────────────────────

describe("allowFrom filter", () => {
	it("T1-10: drops message from peer not in allowFrom", async () => {
		const onMessage = vi.fn();
		const logger = { warn: vi.fn(), info: vi.fn() };

		const channel = createTelegramChannel(makeConfig(), { onMessage, logger });
		await channel.simulateInbound({ peer: "tg:999", text: "hello", accountId: "default" });

		expect(onMessage).not.toHaveBeenCalled();
	});

	it("T1-10: logs 'peer not in allowFrom' when dropping", async () => {
		const logger = { warn: vi.fn(), info: vi.fn() };
		const channel = createTelegramChannel(makeConfig(), { onMessage: vi.fn(), logger });

		await channel.simulateInbound({ peer: "tg:999", text: "hello", accountId: "default" });

		const warnCalls = logger.warn.mock.calls;
		expect(warnCalls.some(([msg]) => /allowFrom|dropping/i.test(String(msg)))).toBe(true);
	});

	it("allows message from peer in allowFrom", async () => {
		const onMessage = vi.fn();
		const channel = createTelegramChannel(makeConfig(), { onMessage, logger: { warn: vi.fn(), info: vi.fn() } });

		await channel.simulateInbound({ peer: "tg:111", text: "hello", accountId: "default" });

		expect(onMessage).toHaveBeenCalledOnce();
	});
});

// ─── queue drop at >10 (T1-7) ─────────────────────────────────────────────────

describe("queue drop at capacity > 10", () => {
	it("T1-7: message 11+ returns drop notice '还在处理之前的消息...'", async () => {
		const QUEUE_LIMIT = 10;
		const sent: Array<{ peer: string; text: string }> = [];

		// Slow handler so queue fills up
		const onMessage = vi.fn(async () => {
			await new Promise((r) => setTimeout(r, 5000)); // block queue
		});

		const channel = createTelegramChannel(makeConfig(), {
			onMessage,
			send: vi.fn(async (peer: string, text: string) => { sent.push({ peer, text }); }),
			logger: { warn: vi.fn(), info: vi.fn() },
		});

		// Fill queue to limit + 2 (limit = 10 in-flight + maybe 1 running)
		const inbounds = Array.from({ length: QUEUE_LIMIT + 2 }, (_, i) => ({
			peer: "tg:111",
			text: `msg-${i}`,
			accountId: "default",
		}));

		for (const msg of inbounds) {
			channel.simulateInbound(msg); // fire and forget (no await)
		}

		// Small delay to let the drop notice be sent synchronously
		await new Promise((r) => setTimeout(r, 50));

		// Last 2 should have received drop notice
		const dropNotices = sent.filter((s) => s.text.includes("还在处理之前的消息"));
		expect(dropNotices.length).toBeGreaterThanOrEqual(1);
	});
});

// ─── FIFO serialization (T1-4) ────────────────────────────────────────────────
// Note: T1-4 with faux setStreamDelay is the "real" version; this tests
// that messages are enqueued in order. See testing.md §4.2 for timing-sensitive
// full FIFO test using faux.setStreamDelay(500).

describe("FIFO ordering", () => {
	it("T1-4: messages processed in arrival order", async () => {
		const processed: string[] = [];

		const onMessage = vi.fn(async ({ text }: { text: string }) => {
			processed.push(text);
		});

		const channel = createTelegramChannel(makeConfig(), {
			onMessage,
			logger: { warn: vi.fn(), info: vi.fn() },
		});

		// Send 3 messages without await — they should queue in order
		channel.simulateInbound({ peer: "tg:111", text: "first", accountId: "default" });
		channel.simulateInbound({ peer: "tg:111", text: "second", accountId: "default" });
		channel.simulateInbound({ peer: "tg:111", text: "third", accountId: "default" });

		// Wait for all to be processed
		await new Promise((r) => setTimeout(r, 100));

		expect(processed).toEqual(["first", "second", "third"]);
	});
});
