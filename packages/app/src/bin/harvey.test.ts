import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HARVEY = join(__dirname, "harvey.ts");
const TSX = join(__dirname, "../../../../node_modules/.bin/tsx");

function runHarvey(args: string[]): { stdout: string; stderr: string; code: number } {
	try {
		const stdout = execFileSync(TSX, [HARVEY, ...args], {
			encoding: "utf8",
			timeout: 10_000,
		});
		return { stdout, stderr: "", code: 0 };
	} catch (err: any) {
		return {
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? "",
			code: err.status ?? 1,
		};
	}
}

describe("harvey CLI dispatch", () => {
	it("prints usage for --help", () => {
		const { stdout, code } = runHarvey(["--help"]);
		expect(code).toBe(0);
		expect(stdout).toContain("usage:");
	});

	it("prints usage for -h", () => {
		const { stdout, code } = runHarvey(["-h"]);
		expect(code).toBe(0);
		expect(stdout).toContain("usage:");
	});

	it("prints usage when no subcommand", () => {
		const { stdout, code } = runHarvey([]);
		expect(code).toBe(0);
		expect(stdout).toContain("usage:");
	});

	it("exits 2 for unknown subcommand", () => {
		const { stderr, code } = runHarvey(["unknown-command"]);
		expect(code).toBe(2);
		expect(stderr).toContain("unknown subcommand");
	});

	it("exits 2 for unimplemented subcommands", () => {
		for (const sub of ["memory", "install-service", "restart"]) {
			const { code } = runHarvey([sub]);
			expect(code, `harvey ${sub} should exit 2`).toBe(2);
		}
	});

	it("exits 1 for start with missing env vars", () => {
		// start is now implemented; without config it exits 1 (missing env/config)
		const { code } = runHarvey(["start"]);
		expect(code).toBe(1);
	});

	it("runs doctor and exits 0", () => {
		const { stdout, code } = runHarvey(["doctor"]);
		expect(code).toBe(0);
		expect(stdout).toContain("node:");
	});
});
