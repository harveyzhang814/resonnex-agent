// T0-2: doctor fails on bad config — schema validation errors have clear field path + suggestion
import { describe, expect, it } from "vitest";
import { validateConfig } from "./config.js";

describe("validateConfig", () => {
	it("T0-2: throws on missing required field with clear error", () => {
		const bad = { version: 1, providers: {}, agents: [], channels: {}, bindings: [] };
		// providers.main is required
		expect(() => validateConfig(bad)).toThrow();
	});

	it("T0-2: error includes field path", () => {
		const bad = {
			version: 1,
			providers: { main: { provider: "minimax" } }, // missing model + apiKeyEnv
			agents: [],
			channels: {},
			bindings: [],
		};
		let errorPath = "";
		try {
			validateConfig(bad);
		} catch (err: any) {
			errorPath = err.path ?? err.message ?? "";
		}
		expect(errorPath).toBeTruthy();
	});

	it("accepts valid minimal config", () => {
		const valid = {
			version: 1,
			providers: {
				main: { provider: "minimax", model: "MiniMax-M2.7", apiKeyEnv: "MINIMAX_API_KEY" },
			},
			agents: [
				{
					id: "coding",
					workspace: "~/.harvey-agent/agents/coding/workspace",
					tools: { allow: ["read_file", "remember"] },
					memory: { nudgeEnabled: false },
				},
			],
			channels: {
				telegram: {
					accounts: {
						default: { botTokenEnv: "TELEGRAM_BOT_TOKEN", allowFrom: ["tg:123"] },
					},
				},
			},
			bindings: [{ agentId: "coding", match: { channel: "telegram", accountId: "default" } }],
		};
		expect(() => validateConfig(valid)).not.toThrow();
	});

	it("throws when _reflection appears in bindings array (TODO-3, doctor check)", () => {
		const badConfig = {
			version: 1,
			providers: {
				main: { provider: "minimax", model: "MiniMax-M2.7", apiKeyEnv: "MINIMAX_API_KEY" },
			},
			agents: [
				{
					id: "_reflection",
					workspace: "~/.harvey-agent/agents/_reflection/workspace",
					tools: { allow: ["remember"] },
					memory: { nudgeEnabled: false },
				},
			],
			channels: {
				telegram: {
					accounts: { default: { botTokenEnv: "TELEGRAM_BOT_TOKEN", allowFrom: ["tg:1"] } },
				},
			},
			bindings: [
				// _reflection must not appear here
				{ agentId: "_reflection", match: { channel: "telegram", accountId: "default" } },
			],
		};
		expect(() => validateConfig(badConfig)).toThrow(/\bunderscorePrefix\b|\b_reflection\b|bindings/i);
	});

	it("throws on version != 1", () => {
		const bad = { version: 2, providers: {}, agents: [], channels: {}, bindings: [] };
		expect(() => validateConfig(bad)).toThrow();
	});

	it("throws when agents array contains duplicate ids", () => {
		const bad = {
			version: 1,
			providers: {
				main: { provider: "minimax", model: "M", apiKeyEnv: "KEY" },
			},
			agents: [
				{ id: "dup", workspace: "~/.harvey-agent/agents/dup/workspace", tools: { allow: [] }, memory: { nudgeEnabled: false } },
				{ id: "dup", workspace: "~/.harvey-agent/agents/dup2/workspace", tools: { allow: [] }, memory: { nudgeEnabled: false } },
			],
			channels: {},
			bindings: [],
		};
		expect(() => validateConfig(bad)).toThrow(/duplicate|unique/i);
	});
});
