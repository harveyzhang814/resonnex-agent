import { afterEach, describe, expect, it, vi } from "vitest";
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

		await runDoctor();

		expect(logs.some((l) => l.startsWith("node:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("config:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("env vars:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("telegram:"))).toBe(true);
		expect(logs.some((l) => l.startsWith("provider:"))).toBe(true);
	});

	it("does not call process.exit when node >= 20", async () => {
		const exitSpy = vi.spyOn(process, "exit").mockImplementation((_code?: string | number | null): never => {
			throw new Error("process.exit called unexpectedly");
		});
		vi.spyOn(console, "log").mockImplementation(() => {});

		await expect(runDoctor()).resolves.toBeUndefined();
		expect(exitSpy).not.toHaveBeenCalled();
	});
});
