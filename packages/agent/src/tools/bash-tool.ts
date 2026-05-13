// borrow-from: bash.ts (allowlist check); dropped: env injection guards, timeout config
import { spawnSync } from "node:child_process";
import { checkBashAllowlist } from "./bash.js";

export function createBashTool(allowConfig: { allow: string[] }) {
	return {
		name: "bash",
		label: "bash",
		description: "Run a shell command. Only pre-approved commands are allowed.",
		parameters: {
			type: "object" as const,
			properties: {
				command: { type: "string", description: "The command to run (space-separated tokens)" },
			},
			required: ["command"],
		},
		async execute(_toolCallId: string, params: { command: string }) {
			const argv = params.command.trim().split(/\s+/);
			checkBashAllowlist(argv, allowConfig); // throws → Pi marks isError=true
			const result = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", timeout: 30_000 });
			if (result.error) throw result.error;
			if (result.status !== 0) throw new Error(result.stderr || `exit code ${result.status}`);
			return { result: result.stdout };
		},
	};
}
