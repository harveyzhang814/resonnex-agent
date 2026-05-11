// borrow-from: pi/packages/coding-agent/src/tools (read_file); workspace path guard added
// spec §5: T2-7 workspace whitelist — absolute path normalized, reject if resolves outside workspace
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, normalize, relative, resolve } from "node:path";
import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export function checkWorkspacePath(filePath: string, workspace: string): void {
	if (!filePath) throw new Error("path must not be empty");
	const abs = isAbsolute(filePath) ? normalize(filePath) : resolve(workspace, filePath);
	const rel = relative(workspace, abs);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error(`path outside workspace: ${filePath}`);
	}
}

export function makeReadFileTool(workspace: string): AgentTool<any> {
	return {
		name: "read_file",
		label: "Read File",
		description: "Read a text file inside the agent workspace.",
		parameters: Type.Object({ path: Type.String() }),
		execute: async (_id, params: { path: string }) => {
			checkWorkspacePath(params.path, workspace);
			const abs = isAbsolute(params.path) ? params.path : resolve(workspace, params.path);
			if (!existsSync(abs)) throw new Error(`file not found: ${params.path}`);
			const text = readFileSync(abs, "utf8");
			return { content: [{ type: "text", text }] };
		},
	};
}

export function makeWriteFileTool(workspace: string): AgentTool<any> {
	return {
		name: "write_file",
		label: "Write File",
		description: "Write a text file inside the agent workspace (overwrites).",
		parameters: Type.Object({ path: Type.String(), content: Type.String() }),
		execute: async (_id, params: { path: string; content: string }) => {
			checkWorkspacePath(params.path, workspace);
			const abs = isAbsolute(params.path) ? params.path : resolve(workspace, params.path);
			mkdirSync(dirname(abs), { recursive: true });
			writeFileSync(abs, params.content);
			return { content: [{ type: "text", text: `wrote ${params.content.length} chars` }] };
		},
	};
}

export function makeEditFileTool(workspace: string): AgentTool<any> {
	return {
		name: "edit_file",
		label: "Edit File",
		description: "Replace oldStr with newStr inside the file (must be unique).",
		parameters: Type.Object({ path: Type.String(), oldStr: Type.String(), newStr: Type.String() }),
		execute: async (_id, params: { path: string; oldStr: string; newStr: string }) => {
			checkWorkspacePath(params.path, workspace);
			const abs = isAbsolute(params.path) ? params.path : resolve(workspace, params.path);
			const text = readFileSync(abs, "utf8");
			const count = text.split(params.oldStr).length - 1;
			if (count === 0) throw new Error(`oldStr not found in ${params.path}`);
			if (count > 1) throw new Error(`oldStr matches ${count} times in ${params.path}; must be unique`);
			writeFileSync(abs, text.replace(params.oldStr, params.newStr));
			return { content: [{ type: "text", text: "replaced 1 occurrence" }] };
		},
	};
}
