// borrow-from: read-file.ts (workspace confinement pattern); dropped: none
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { checkWorkspacePath } from "./read-file.js";

export function createWriteFileTool(workspace: string) {
	return {
		name: "write_file",
		label: "write_file",
		description: "Write content to a file in the workspace.",
		parameters: {
			type: "object" as const,
			properties: {
				path: { type: "string" },
				content: { type: "string" },
			},
			required: ["path", "content"],
		},
		async execute(_toolCallId: string, params: { path: string; content: string }) {
			const absPath = resolve(workspace, params.path);
			checkWorkspacePath(absPath, workspace);
			mkdirSync(dirname(absPath), { recursive: true });
			writeFileSync(absPath, params.content, "utf8");
			return { result: `Written: ${params.path}` };
		},
	};
}
