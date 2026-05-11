// borrow-from: openclaw allowlist concept; dropped: sandbox, shell expansion
// spec §5: T2-5/T2-6 argv-based allowlist, no shell, metachar rejection
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Type } from "@sinclair/typebox";
import { parse as shellParse } from "shell-quote";
import type { AgentTool } from "@earendil-works/pi-agent-core";

const exec = promisify(execFile);
const METACHAR_RE = /[;&|`$<>()*?{}[\]\\]/;

export interface BashAllowConfig {
	allow: string[];
}

export function checkBashAllowlist(argv: string[], cfg: BashAllowConfig): void {
	// metachar guard on all tokens
	for (const token of argv) {
		if (METACHAR_RE.test(token)) {
			throw new Error(`bash: rejected metachar in argv token: '${token}'`);
		}
	}
	if (argv.length === 0) throw new Error("bash: empty argv");

	// allowlist match: try longest multi-token prefix first
	const sorted = cfg.allow.slice().sort((a, b) => b.length - a.length);
	const matched = sorted.find((entry) => {
		const entryTokens = entry.trim().split(/\s+/);
		return entryTokens.length <= argv.length && entryTokens.every((t, i) => argv[i] === t);
	});
	if (!matched) {
		throw new Error(
			`bash: argv[0] '${argv[0]}' not in allowlist — allowed: ${cfg.allow.join(", ")}`,
		);
	}
}

export function makeBashTool(cfg: BashAllowConfig): AgentTool<any> {
	return {
		name: "bash",
		label: "Bash",
		description: `Run an allowed command (execFile, no shell). Allowlist: ${cfg.allow.join(", ")}`,
		parameters: Type.Object({ cmd: Type.String() }),
		execute: async (_id, params: { cmd: string }, signal) => {
			const tokens = (shellParse(params.cmd) as unknown[]).filter(
				(t): t is string => typeof t === "string",
			);
			checkBashAllowlist(tokens, cfg);
			const [exe, ...args] = tokens;
			const { stdout, stderr } = await exec(exe, args, {
				signal,
				timeout: 30_000,
				maxBuffer: 1024 * 1024,
			});
			return {
				content: [{ type: "text", text: stdout + (stderr ? `\n[stderr]\n${stderr}` : "") }],
			};
		},
	};
}
