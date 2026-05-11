// T6-1: stub channel loads without crashing harvey start
// T6-2: stub channel.start() throws "not implemented; PR welcome"
import { describe, expect, it } from "vitest";
import { createDiscordStubChannel, createFeishuStubChannel } from "./stubs.js";

describe("Discord stub channel", () => {
	it("T6-1: can be constructed without throwing", () => {
		expect(() => createDiscordStubChannel({ guildId: "test-guild" })).not.toThrow();
	});

	it("T6-2: start() throws 'not implemented; PR welcome'", async () => {
		const ch = createDiscordStubChannel({ guildId: "test-guild" });
		await expect(ch.start()).rejects.toThrow("not implemented; PR welcome");
	});

	it("does not affect other channels when constructed", () => {
		// constructing discord stub does not throw or pollute module state
		const ch1 = createDiscordStubChannel({ guildId: "guild-1" });
		const ch2 = createDiscordStubChannel({ guildId: "guild-2" });
		expect(ch1).not.toBe(ch2);
	});
});

describe("Feishu stub channel", () => {
	it("T6-1: can be constructed without throwing", () => {
		expect(() => createFeishuStubChannel({ appId: "test-app" })).not.toThrow();
	});

	it("T6-2: start() throws 'not implemented; PR welcome'", async () => {
		const ch = createFeishuStubChannel({ appId: "test-app" });
		await expect(ch.start()).rejects.toThrow("not implemented; PR welcome");
	});
});
