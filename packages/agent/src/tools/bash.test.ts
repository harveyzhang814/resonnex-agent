// T2-5: bash allowlist hit → executes
// T2-6: bash allowlist miss → throws, command not run
// spec §5: argv[] not string, no shell, allowlist checks argv[0] and optional prefix
import { describe, expect, it } from "vitest";
import { checkBashAllowlist } from "./bash.js";

interface BashAllowConfig {
	allow: string[];
}

describe("checkBashAllowlist", () => {
	const allowConfig: BashAllowConfig = {
		allow: ["ls", "cat", "grep", "rg", "git status", "git diff", "git log", "npm test", "npx tsx"],
	};

	// T2-5: allowlist hit — no throw
	it("allows ls", () => {
		expect(() => checkBashAllowlist(["ls"], allowConfig)).not.toThrow();
	});

	it("allows ls with args", () => {
		expect(() => checkBashAllowlist(["ls", "-la"], allowConfig)).not.toThrow();
	});

	it("allows cat with path", () => {
		expect(() => checkBashAllowlist(["cat", "README.md"], allowConfig)).not.toThrow();
	});

	it("allows git status (multi-token allowlist entry)", () => {
		expect(() => checkBashAllowlist(["git", "status"], allowConfig)).not.toThrow();
		expect(() => checkBashAllowlist(["git", "status", "--short"], allowConfig)).not.toThrow();
	});

	it("allows git diff with flags", () => {
		expect(() => checkBashAllowlist(["git", "diff", "--staged"], allowConfig)).not.toThrow();
	});

	it("allows npm test", () => {
		expect(() => checkBashAllowlist(["npm", "test"], allowConfig)).not.toThrow();
	});

	it("allows npx tsx", () => {
		expect(() => checkBashAllowlist(["npx", "tsx", "src/main.ts"], allowConfig)).not.toThrow();
	});

	// T2-6: allowlist miss — throws with clear error message
	it("T2-6: throws for rm", () => {
		expect(() => checkBashAllowlist(["rm", "-rf", "/tmp/test"], allowConfig)).toThrow(
			/argv\[0\].*'rm'.*allowlist/i,
		);
	});

	it("throws for curl", () => {
		expect(() => checkBashAllowlist(["curl", "https://example.com"], allowConfig)).toThrow(/allowlist/i);
	});

	it("T2-6: error message includes allowed list", () => {
		let msg = "";
		try {
			checkBashAllowlist(["rm", "-rf", "/"], allowConfig);
		} catch (err: any) {
			msg = err.message;
		}
		expect(msg).toMatch(/allowed/i);
	});

	// git push is not in allow list (only git status/diff/log)
	it("rejects git push (prefix must be exact allowlist entry)", () => {
		expect(() => checkBashAllowlist(["git", "push", "--force"], allowConfig)).toThrow(/allowlist/i);
	});

	it("rejects git with no subcommand when only 'git status' etc. are allowed", () => {
		expect(() => checkBashAllowlist(["git"], allowConfig)).toThrow(/allowlist/i);
	});
});

// ─── metacharacter rejection (shell-quote parse path) ─────────────────────────

describe("checkBashAllowlist — metacharacter rejection", () => {
	const allowConfig: BashAllowConfig = { allow: ["ls"] };

	it("rejects argv[0] containing semicolon", () => {
		expect(() => checkBashAllowlist(["ls; rm -rf /"], allowConfig)).toThrow(/metachar|allowlist/i);
	});

	it("rejects command substitution in argv", () => {
		expect(() => checkBashAllowlist(["ls", "$(rm -rf /tmp)"], allowConfig)).toThrow(/metachar|allowlist/i);
	});

	it("rejects pipe character", () => {
		expect(() => checkBashAllowlist(["ls", "|", "rm", "-rf", "/"], allowConfig)).toThrow(/metachar|allowlist/i);
	});
});
