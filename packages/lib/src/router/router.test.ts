// T3-1: multi-agent routing isolation; T1-10: peer not in allowFrom
// T3-2: per-(agentId, peer) independence implicitly covered here
import { describe, expect, it } from "vitest";
import { resolveAgentId, route } from "./router.js";
import type { Binding, ChannelMessage } from "./router.js";

// Mirrors the config.example.json structure from §4
const bindings: Binding[] = [
	{
		agentId: "coding",
		match: {
			channel: "telegram",
			accountId: "default",
			peer: { kind: "direct", id: "tg:111" },
		},
	},
	{
		agentId: "life",
		match: {
			channel: "telegram",
			accountId: "default",
			// no peer → fallback for any unmatched peer
		},
	},
];

describe("route — peer exact match wins", () => {
	it("routes tg:111 to coding agent", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:111" };
		expect(route(msg, bindings)).toBe("coding");
	});

	it("routes tg:222 (no explicit peer binding) to life agent", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:222" };
		expect(route(msg, bindings)).toBe("life");
	});

	it("routes tg:333 to life agent (channel+accountId fallback)", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:333" };
		expect(route(msg, bindings)).toBe("life");
	});
});

describe("route — priority: peer exact > accountId exact > channel only", () => {
	const multiLevelBindings: Binding[] = [
		{
			agentId: "specific-peer-agent",
			match: { channel: "telegram", accountId: "default", peer: { kind: "direct", id: "tg:999" } },
		},
		{
			agentId: "account-agent",
			match: { channel: "telegram", accountId: "default" },
		},
		{
			agentId: "channel-agent",
			match: { channel: "telegram" },
		},
	];

	it("picks peer exact over accountId exact", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:999" };
		expect(route(msg, multiLevelBindings)).toBe("specific-peer-agent");
	});

	it("picks accountId exact over channel-only when no peer match", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:100" };
		expect(route(msg, multiLevelBindings)).toBe("account-agent");
	});

	it("picks channel-only when no peer or accountId match", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "other", peer: "tg:100" };
		expect(route(msg, multiLevelBindings)).toBe("channel-agent");
	});
});

describe("route — no match", () => {
	it("returns null when no binding matches", () => {
		const msg: ChannelMessage = { channel: "discord", accountId: "srv1", peer: "user:42" };
		expect(route(msg, bindings)).toBeNull();
	});

	it("returns null for empty bindings", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:111" };
		expect(route(msg, [])).toBeNull();
	});
});

describe("route — config array order tie-break (same priority level)", () => {
	const samePriorityBindings: Binding[] = [
		{ agentId: "first", match: { channel: "telegram", accountId: "default" } },
		{ agentId: "second", match: { channel: "telegram", accountId: "default" } },
	];

	it("picks first binding in array when priority is equal", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:1" };
		expect(route(msg, samePriorityBindings)).toBe("first");
	});
});

describe("resolveAgentId — defaultAgentId fallback", () => {
	const bindings: Binding[] = [
		{ agentId: "coding", match: { channel: "telegram", accountId: "default", peer: { kind: "direct", id: "tg:111" } } },
	];

	it("returns binding match when one exists (ignores defaultAgentId)", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:111" };
		expect(resolveAgentId(msg, bindings, "life")).toBe("coding");
	});

	it("falls back to defaultAgentId when no binding matches", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:999" };
		expect(resolveAgentId(msg, bindings, "life")).toBe("life");
	});

	it("returns null when no binding and no defaultAgentId", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:999" };
		expect(resolveAgentId(msg, bindings, undefined)).toBeNull();
	});

	it("returns null for empty bindings and no defaultAgentId", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:1" };
		expect(resolveAgentId(msg, [], undefined)).toBeNull();
	});
});

describe("route — _reflection agent is never in bindings", () => {
	const bindingsWithReflection: Binding[] = [
		{
			agentId: "_reflection",
			match: { channel: "telegram", accountId: "default" },
		},
		{
			agentId: "coding",
			match: { channel: "telegram", accountId: "default" },
		},
	];

	// doctor validation (TODO-3) blocks this from reaching prod, but router
	// itself should still route correctly based on first match
	it("would route to _reflection if mistakenly in bindings (doctor should prevent this)", () => {
		const msg: ChannelMessage = { channel: "telegram", accountId: "default", peer: "tg:1" };
		// Router itself doesn't validate _reflection; doctor does.
		// This test documents that router doesn't special-case _ prefix.
		expect(route(msg, bindingsWithReflection)).toBe("_reflection");
	});
});
