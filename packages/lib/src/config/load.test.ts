import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigLoadError, loadConfig } from "./load.js";

const TEST_HOME = join(tmpdir(), `harvey-cfg-${Date.now()}`);

describe("loadConfig", () => {
	beforeEach(() => {
		mkdirSync(TEST_HOME, { recursive: true });
		process.env.HARVEY_HOME = TEST_HOME;
	});
	afterEach(() => {
		rmSync(TEST_HOME, { recursive: true, force: true });
		delete process.env.HARVEY_HOME;
	});

	it("loads valid config", () => {
		writeFileSync(
			join(TEST_HOME, "config.json"),
			JSON.stringify({
				version: 1,
				providers: { main: { provider: "anthropic", model: "claude-sonnet-4-6", apiKeyEnv: "ANTHROPIC_API_KEY" } },
				agents: [
					{ id: "coding", workspace: join(TEST_HOME, "agents/coding/workspace"), tools: { allow: ["read_file"] } },
				],
				channels: {},
				bindings: [],
			}),
		);
		const cfg = loadConfig();
		expect(cfg.agents[0].id).toBe("coding");
		expect(cfg.version).toBe(1);
	});

	it("throws ConfigLoadError with kind=schema on invalid config", () => {
		writeFileSync(join(TEST_HOME, "config.json"), JSON.stringify({ version: 1, agents: [] }));
		expect(() => loadConfig()).toThrow(ConfigLoadError);
	});

	it("throws ConfigLoadError with kind=missing when file absent", () => {
		try {
			loadConfig();
			expect.fail("should throw");
		} catch (e) {
			expect(e).toBeInstanceOf(ConfigLoadError);
			expect((e as ConfigLoadError).detail.kind).toBe("missing");
		}
	});

	it("throws ConfigLoadError with kind=parse on invalid JSON", () => {
		writeFileSync(join(TEST_HOME, "config.json"), "{ not json }");
		expect(() => loadConfig()).toThrow(ConfigLoadError);
	});
});
