import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendJsonl, loadRecentMessages } from "./jsonl.js";

const TEST_HOME = join(tmpdir(), `harvey-jsonl-${Date.now()}`);

describe("jsonl session", () => {
	beforeEach(() => {
		mkdirSync(TEST_HOME, { recursive: true });
		process.env.HARVEY_HOME = TEST_HOME;
	});
	afterEach(() => {
		rmSync(TEST_HOME, { recursive: true, force: true });
		delete process.env.HARVEY_HOME;
	});

	it("appends each message as one JSON line", async () => {
		await appendJsonl("a1", "tg:1", { role: "user", content: "hi", timestamp: 1 });
		await appendJsonl("a1", "tg:1", { role: "assistant", content: "hello", timestamp: 2 });
		const file = join(TEST_HOME, "agents/a1/sessions/tg:1.jsonl");
		const lines = readFileSync(file, "utf-8").trim().split("\n");
		expect(lines).toHaveLength(2);
		expect(JSON.parse(lines[0]).content).toBe("hi");
		expect(JSON.parse(lines[1]).content).toBe("hello");
	});

	it("loadRecentMessages returns tail K messages", async () => {
		for (let i = 0; i < 5; i++) {
			await appendJsonl("a1", "tg:1", { role: "user", content: `m${i}`, timestamp: i });
		}
		const msgs = await loadRecentMessages("a1", "tg:1", 3);
		expect(msgs.map((m) => m.content)).toEqual(["m2", "m3", "m4"]);
	});

	it("returns empty array when no session file", async () => {
		const msgs = await loadRecentMessages("a1", "tg:none", 10);
		expect(msgs).toEqual([]);
	});
});
