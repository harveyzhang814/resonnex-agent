// borrow-from: none; dropped: regex replace, multi-occurrence — single exact-string replacement only
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkWorkspacePath } from "./read-file.js";

export function createEditFileTool(workspace: string) {
	return {
		name: "edit_file",
		label: "edit_file",
		description: "Replace an exact string in a workspace file.",
		parameters: {
			type: "object" as const,
			properties: {
				path: { type: "string" },
				old_string: { type: "string", description: "Exact string to find" },
				new_string: { type: "string", description: "Replacement string" },
			},
			required: ["path", "old_string", "new_string"],
		},
		async execute(_toolCallId: string, params: { path: string; old_string: string; new_string: string }) {
			const absPath = resolve(workspace, params.path);
			checkWorkspacePath(absPath, workspace);
			const content = readFileSync(absPath, "utf8");
			if (!content.includes(params.old_string)) {
				throw new Error(`String not found in ${params.path}: "${params.old_string.slice(0, 60)}"`);
			}
			writeFileSync(absPath, content.replace(params.old_string, params.new_string), "utf8");
			return { result: "Edited." };
		},
	};
}
