import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadEnvFile } from "./load-env.js";

let envFile: string;

beforeEach(() => {
	envFile = join(tmpdir(), `harvey-env-${Date.now()}.env`);
});
afterEach(() => {
	rmSync(envFile, { force: true });
});

describe("loadEnvFile", () => {
	it("returns {loaded:0, skipped:0} when file missing", () => {
		const r = loadEnvFile("/nonexistent/.env");
		expect(r).toEqual({ loaded: 0, skipped: 0 });
	});

	it("loads KEY=value into process.env", () => {
		writeFileSync(envFile, "TEST_HARVEY_FOO=bar123\n");
		delete process.env.TEST_HARVEY_FOO;
		loadEnvFile(envFile);
		expect(process.env.TEST_HARVEY_FOO).toBe("bar123");
		delete process.env.TEST_HARVEY_FOO;
	});

	it("strips double quotes from value", () => {
		writeFileSync(envFile, 'TEST_HARVEY_QUOTED="hello world"\n');
		delete process.env.TEST_HARVEY_QUOTED;
		loadEnvFile(envFile);
		expect(process.env.TEST_HARVEY_QUOTED).toBe("hello world");
		delete process.env.TEST_HARVEY_QUOTED;
	});

	it("strips single quotes from value", () => {
		writeFileSync(envFile, "TEST_HARVEY_SQ='my secret'\n");
		delete process.env.TEST_HARVEY_SQ;
		loadEnvFile(envFile);
		expect(process.env.TEST_HARVEY_SQ).toBe("my secret");
		delete process.env.TEST_HARVEY_SQ;
	});

	it("skips comment lines and blank lines", () => {
		writeFileSync(envFile, "# comment\n\nTEST_HARVEY_REAL=yes\n");
		delete process.env.TEST_HARVEY_REAL;
		loadEnvFile(envFile);
		expect(process.env.TEST_HARVEY_REAL).toBe("yes");
		delete process.env.TEST_HARVEY_REAL;
	});

	it("does not overwrite existing env var", () => {
		writeFileSync(envFile, "TEST_HARVEY_EXISTING=from_file\n");
		process.env.TEST_HARVEY_EXISTING = "from_shell";
		const r = loadEnvFile(envFile);
		expect(process.env.TEST_HARVEY_EXISTING).toBe("from_shell");
		expect(r.skipped).toBe(1);
		delete process.env.TEST_HARVEY_EXISTING;
	});

	it("returns correct loaded/skipped counts", () => {
		process.env.TEST_HARVEY_PRE = "exists";
		writeFileSync(envFile, "TEST_HARVEY_PRE=overwrite\nTEST_HARVEY_NEW=fresh\n");
		const r = loadEnvFile(envFile);
		expect(r.loaded).toBe(1);
		expect(r.skipped).toBe(1);
		delete process.env.TEST_HARVEY_PRE;
		delete process.env.TEST_HARVEY_NEW;
	});
});
