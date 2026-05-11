import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { incrementTurnCount, readTurnCount, writeTurnCount } from "./turn-counter.js";

const TEST_HOME = join(tmpdir(), `harvey-turn-${Date.now()}`);

describe("turn counter", () => {
	beforeEach(() => {
		mkdirSync(TEST_HOME, { recursive: true });
		process.env.HARVEY_HOME = TEST_HOME;
	});
	afterEach(() => {
		rmSync(TEST_HOME, { recursive: true, force: true });
		delete process.env.HARVEY_HOME;
	});

	it("returns fallback when meta missing", async () => {
		expect(await readTurnCount("a1", "tg:1", 0)).toBe(0);
		expect(await readTurnCount("a1", "tg:1", 5)).toBe(5);
	});

	it("write+read round-trip via tmp+rename", async () => {
		await writeTurnCount("a1", "tg:1", 42);
		expect(await readTurnCount("a1", "tg:1", 0)).toBe(42);
	});

	it("increment returns new value", async () => {
		await writeTurnCount("a1", "tg:1", 10);
		const next = await incrementTurnCount("a1", "tg:1");
		expect(next).toBe(11);
	});
});
