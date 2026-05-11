// Context scrubber: strips <persistent-context>...</persistent-context> from LLM output
// per testing.md §4.5: must handle cross-chunk boundary case
// spec §4: "channel adapter maintains cross-chunk state machine to drop the block"
import { describe, expect, it } from "vitest";
import { createScrubber } from "./scrubber.js";

describe("createScrubber", () => {
	it("passes through normal text unchanged", () => {
		const scrub = createScrubber();
		expect(scrub("hello world")).toBe("hello world");
		expect(scrub("some more text")).toBe("some more text");
	});

	it("strips an inline <persistent-context> block in a single chunk", () => {
		const scrub = createScrubber();
		const input = "<persistent-context>secret memory</persistent-context>visible text";
		expect(scrub(input)).toBe("visible text");
	});

	it("strips block when it spans two chunks (§4.5 cross-chunk boundary)", () => {
		const scrub = createScrubber();
		// tag opened in chunk 1, closed in chunk 2
		expect(scrub("<persistent-context>secret")).toBe("");
		expect(scrub(" memory</persistent-context>visible")).toBe("visible");
	});

	it("handles tag split across 3+ chunks (very small chunk size)", () => {
		const scrub = createScrubber();
		const chunks = ["<per", "sistent-context>memory", " content<", "/persistent-context>after"];
		const results = chunks.map((c) => scrub(c));
		expect(results.join("")).toBe("after");
	});

	it("passes through text before the opening tag", () => {
		const scrub = createScrubber();
		const result = scrub("before<persistent-context>hidden</persistent-context>after");
		expect(result).toBe("beforeafter");
	});

	it("handles multiple blocks in one stream (reset state after each block)", () => {
		const scrub = createScrubber();
		const result1 = scrub("<persistent-context>block1</persistent-context>between");
		const result2 = scrub("<persistent-context>block2</persistent-context>end");
		expect(result1).toBe("between");
		expect(result2).toBe("end");
	});

	it("does not strip other XML-like tags", () => {
		const scrub = createScrubber();
		const result = scrub("<core-memory>this should pass</core-memory>");
		expect(result).toBe("<core-memory>this should pass</core-memory>");
	});

	it("each scrubber instance has independent state", () => {
		const scrub1 = createScrubber();
		const scrub2 = createScrubber();

		scrub1("<persistent-context>started");
		// scrub2 is fresh, no in-progress block
		expect(scrub2("normal text")).toBe("normal text");
	});

	it("handles empty string chunk", () => {
		const scrub = createScrubber();
		expect(scrub("")).toBe("");
	});

	it("returns empty string for a chunk that is entirely inside the block", () => {
		const scrub = createScrubber();
		scrub("<persistent-context>");
		expect(scrub("this is all hidden")).toBe("");
		expect(scrub("still hidden")).toBe("");
		expect(scrub("</persistent-context>visible")).toBe("visible");
	});

	// Edge: opening tag split across chunk boundary at different positions
	it("handles opening tag split mid-tag (<persistent-co | ntext>...)", () => {
		const scrub = createScrubber();
		expect(scrub("<persistent-co")).toBe("");
		expect(scrub("ntext>secret</persistent-context>visible")).toBe("visible");
	});

	it("closing tag split across chunks", () => {
		const scrub = createScrubber();
		scrub("<persistent-context>hidden");
		expect(scrub("</persistent-co")).toBe("");
		expect(scrub("ntext>visible")).toBe("visible");
	});
});
