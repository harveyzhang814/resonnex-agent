// T2-7: read_file workspace path whitelist
// spec §5: workspace path whitelist; paths outside workspace → toolResult error
import { describe, expect, it } from "vitest";
import { checkWorkspacePath } from "./read-file.js";

describe("checkWorkspacePath", () => {
	const workspace = "/Users/test/.harvey-agent/agents/coding/workspace";

	// T2-7: allowed workspace paths
	it("T2-7: allows SOUL.md in workspace", () => {
		expect(() => checkWorkspacePath(`${workspace}/SOUL.md`, workspace)).not.toThrow();
	});

	it("allows nested path inside workspace", () => {
		expect(() => checkWorkspacePath(`${workspace}/subdir/file.md`, workspace)).not.toThrow();
	});

	it("allows path with resolved form still inside workspace", () => {
		expect(() => checkWorkspacePath(`${workspace}/./subdir/../README.md`, workspace)).not.toThrow();
	});

	// T2-7: rejected paths outside workspace
	it("T2-7: rejects /etc/passwd", () => {
		expect(() => checkWorkspacePath("/etc/passwd", workspace)).toThrow(/workspace/i);
	});

	it("rejects /etc/hosts", () => {
		expect(() => checkWorkspacePath("/etc/hosts", workspace)).toThrow(/workspace/i);
	});

	it("rejects path traversal attempt (../../etc/passwd)", () => {
		expect(() => checkWorkspacePath(`${workspace}/../../etc/passwd`, workspace)).toThrow(/workspace/i);
	});

	it("rejects path traversal to home directory secrets", () => {
		expect(() => checkWorkspacePath(`${workspace}/../../../.ssh/id_rsa`, workspace)).toThrow(/workspace/i);
	});

	it("rejects path that starts with workspace prefix but escapes via traversal", () => {
		// e.g., /workspace_dir/../other_dir — starts with /workspace_dir but resolves outside
		expect(() => checkWorkspacePath(`${workspace}/../other_workspace/secret.md`, workspace)).toThrow(/workspace/i);
	});

	it("rejects empty path", () => {
		expect(() => checkWorkspacePath("", workspace)).toThrow();
	});

	it("error message includes the rejected path", () => {
		let msg = "";
		try {
			checkWorkspacePath("/etc/passwd", workspace);
		} catch (err: any) {
			msg = err.message;
		}
		expect(msg).toContain("/etc/passwd");
	});
});
