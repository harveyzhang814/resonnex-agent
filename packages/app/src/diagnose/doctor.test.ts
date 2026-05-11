import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@harvey-agent/lib", async (importOriginal) => {
	const orig = await importOriginal<typeof import("@harvey-agent/lib")>();
	return {
		...orig,
		loadConfig: vi.fn().mockReturnValue({
			version: 1,
			providers: { main: { provider: "test", model: "test-model", apiKeyEnv: "TEST_KEY" } },
			agents: [],
			channels: {},
			bindings: [],
		}),
		paths: orig.paths,
		ConfigLoadError: orig.ConfigLoadError,
	};
});

import { runDoctor } from "./doctor.js";

describe("runDoctor", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("prints node version with checkmark when >= 20", async () => {
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called");
		});
		// Set env var so provider check passes and exit is not called
		process.env.TEST_KEY = "fake-key";

		await runDoctor();

		expect(logs[0]).toMatch(/^node:\s+\d+\.\d+\.\d+\s+✓$/);
		expect(logs).toHaveLength(5);

		delete process.env.TEST_KEY;
	});

	it("prints all 5 check lines", async () => {
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called");
		});
		process.env.TEST_KEY = "fake-key";

		await runDoctor();

		expect(logs.some((l) => l.startsWith("node:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("config:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("env vars:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("telegram:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("provider:"))).toBe(true);

		delete process.env.TEST_KEY;
	});

	it("does not call process.exit when node >= 20 and config/env are valid", async () => {
		const exitSpy = vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called unexpectedly");
		});
		vi.spyOn(console, "log").mockImplementation(() => {});
		process.env.TEST_KEY = "fake-key";

		await expect(runDoctor()).resolves.toBeUndefined();
		expect(exitSpy).not.toHaveBeenCalled();

		delete process.env.TEST_KEY;
	});
});
