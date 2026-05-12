// borrow-from: openclaw/src/tools/read-file.ts (workspace confinement); dropped: symlink resolution, size cap
// spec §5: resolve path and verify it remains inside workspace prefix

import { resolve } from "node:path";

export function checkWorkspacePath(filePath: string, workspace: string): void {
	if (!filePath) {
		throw new Error("Path must not be empty");
	}

	const resolved = resolve(filePath);
	const workspaceResolved = resolve(workspace);

	if (!resolved.startsWith(`${workspaceResolved}/`) && resolved !== workspaceResolved) {
		throw new Error(
			`Path '${filePath}' (resolved: '${resolved}') is outside the workspace '${workspaceResolved}'`,
		);
	}
}
