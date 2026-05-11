import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { ConfigLoadError, loadConfig } from "@harvey-agent/lib";
import { runDoctor } from "./doctor.js";

const DEFAULT_CONFIG = {
	version: 1,
	providers: { main: { provider: "test", model: "test-model", apiKeyEnv: "TEST_KEY" } },
	agents: [],
	channels: {},
	bindings: [],
};

describe("runDoctor", () => {
	beforeEach(() => {
		// vi.restoreAllMocks() in afterEach can clear vi.fn() implementations from
		// vi.mock() factories in Vitest 1.x — re-establish the default return value each test.
		vi.mocked(loadConfig).mockReturnValue(DEFAULT_CONFIG as any);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		delete process.env.TEST_KEY;
	});

	it("prints node version with checkmark when >= 20", async () => {
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called");
		});
		process.env.TEST_KEY = "fake-key";

		await runDoctor();

		expect(logs[0]).toMatch(/^node:\s+\d+\.\d+\.\d+\s+✓$/);
		expect(logs).toHaveLength(5);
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
	});

	it("does not call process.exit when node >= 20 and config/env are valid", async () => {
		const exitSpy = vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called unexpectedly");
		});
		vi.spyOn(console, "log").mockImplementation(() => {});
		process.env.TEST_KEY = "fake-key";

		await expect(runDoctor()).resolves.toBeUndefined();
		expect(exitSpy).not.toHaveBeenCalled();
	});

	it("prints config ✗ and calls process.exit(1) when config load fails", async () => {
		vi.mocked(loadConfig).mockImplementationOnce(() => {
			throw new ConfigLoadError({ kind: "missing" });
		});
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		const exitSpy = vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("exit");
		});

		await expect(runDoctor()).rejects.toThrow("exit");
		expect(logs.some((l) => l.startsWith("config:") && l.includes("✗"))).toBe(true);
		expect(exitSpy).toHaveBeenCalledWith(1);
	});

	it("prints env vars ✗ and calls process.exit(1) when required env var is missing", async () => {
		// TEST_KEY not set — provider check should fail
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		const exitSpy = vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("exit");
		});

		await expect(runDoctor()).rejects.toThrow("exit");
		expect(logs.some((l) => l.startsWith("env vars:") && l.includes("✗"))).toBe(true);
		expect(exitSpy).toHaveBeenCalledWith(1);
	});

	it("shows 'skipped' lines for env/telegram/provider when config fails", async () => {
		vi.mocked(loadConfig).mockImplementationOnce(() => {
			throw new ConfigLoadError({ kind: "missing" });
		});
		const logs: string[] = [];
		vi.spyOn(console, "log").mockImplementation((msg: string) => {
			logs.push(msg);
		});
		vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("exit");
		});

		await expect(runDoctor()).rejects.toThrow("exit");
		expect(logs.some((l) => l.includes("skipped"))).toBe(true);
	});
});
