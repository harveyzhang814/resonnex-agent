import { describe, expect, it } from "vitest";
import { formatStartupError } from "./format-error.js";

describe("formatStartupError", () => {
	it("formats config schema error with field path and suggestion", () => {
		const out = formatStartupError({
			kind: "schema",
			path: "/agents/0/workspace",
			expected: "string (resolvable path)",
			actual: undefined,
			suggestion: "set agents[0].workspace to e.g. ~/.harvey-agent/agents/coding/workspace",
		});
		expect(out).toContain("config error at /agents/0/workspace");
		expect(out).toContain("expected: string");
		expect(out).toContain("Try: harvey doctor");
	});

	it("formats missing env var", () => {
		const out = formatStartupError({
			kind: "env",
			name: "ANTHROPIC_API_KEY",
			suggestion: "export ANTHROPIC_API_KEY=sk-ant-...",
		});
		expect(out).toContain("missing env var: ANTHROPIC_API_KEY");
	});

	it("formats path error", () => {
		const out = formatStartupError({
			kind: "path",
			path: "~/.harvey-agent",
			reason: "directory does not exist",
			suggestion: "mkdir -p ~/.harvey-agent",
		});
		expect(out).toContain("path error: ~/.harvey-agent");
		expect(out).toContain("directory does not exist");
		expect(out).toContain("Try: harvey doctor");
	});
});
