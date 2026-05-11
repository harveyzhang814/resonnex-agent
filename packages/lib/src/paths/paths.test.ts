import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { paths } from "./paths.js";

describe("paths", () => {
	beforeEach(() => {
		process.env.HARVEY_HOME = "/tmp/.harvey-agent-test";
	});
	afterEach(() => {
		delete process.env.HARVEY_HOME;
	});

	it("returns abs paths under HARVEY_HOME", () => {
		expect(paths.configFile()).toBe("/tmp/.harvey-agent-test/config.json");
		expect(paths.coreMemory()).toBe("/tmp/.harvey-agent-test/core/MEMORY.md");
		expect(paths.agentWorkspace("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/workspace");
		expect(paths.agentMemory("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/workspace/MEMORY.md");
		expect(paths.sessionJsonl("coding", "tg:123")).toBe(
			"/tmp/.harvey-agent-test/agents/coding/sessions/tg:123.jsonl",
		);
		expect(paths.sessionMeta("coding", "tg:123")).toBe(
			"/tmp/.harvey-agent-test/agents/coding/sessions/tg:123.meta.json",
		);
		expect(paths.pendingDir("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/pending");
	});

	it("defaults to ~/.harvey-agent when HARVEY_HOME unset", () => {
		delete process.env.HARVEY_HOME;
		expect(paths.configFile()).toMatch(/\/.harvey-agent\/config\.json$/);
	});
});
