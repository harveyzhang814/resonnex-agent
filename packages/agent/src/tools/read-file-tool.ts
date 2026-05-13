// borrow-from: read-file.ts (workspace confinement); dropped: size cap
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkWorkspacePath } from "./read-file.js";

export function createReadFileTool(workspace: string) {
	return {
		name: "read_file",
		label: "read_file",
		description: "Read a file from the workspace.",
		parameters: {
			type: "object" as const,
			properties: {
				path: { type: "string", description: "File path (relative to workspace or absolute)" },
			},
			required: ["path"],
		},
		async execute(_toolCallId: string, params: { path: string }) {
			const absPath = resolve(workspace, params.path);
			checkWorkspacePath(absPath, workspace);
			return { result: readFileSync(absPath, "utf8") };
		},
	};
}
