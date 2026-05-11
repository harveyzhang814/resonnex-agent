import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "./system-prompt.js";

describe("buildSystemPrompt", () => {
	it("composes SOUL + AGENTS with XML tags", () => {
		const out = buildSystemPrompt({ soul: "You are a coding agent.", agentsRules: "Always write tests first." });
		expect(out).toContain("You are a coding agent.");
		expect(out).toContain("Always write tests first.");
		expect(out).toContain("<soul>");
		expect(out).toContain("<agents>");
	});

	it("handles empty SOUL/AGENTS gracefully", () => {
		const out = buildSystemPrompt({ soul: "", agentsRules: "" });
		expect(out.length).toBeGreaterThan(0);
	});
});
