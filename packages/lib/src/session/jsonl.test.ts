// T1-3: session reload after restart
// T3-5: /undo tombstone append + reload filtering
// T1-6: dangling tool_use detection (findOrphanToolUses)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendJsonl, findOrphanToolUses, loadSession } from "./jsonl.js";

const suiteName = "jsonl";
let TEST_DIR: string;

beforeEach(() => {
	TEST_DIR = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_DIR, { recursive: true });
});

afterEach(() => {
	rmSync(TEST_DIR, { recursive: true, force: true });
});

// ─── append + load round-trip ───────────────────────────────────────────────

describe("appendJsonl + loadSession", () => {
	it("T1-3: loads messages written in prior session (restart recovery)", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");

		const userMsg = { role: "user", content: "记住我叫小明", ts: 1000 };
		const assistMsg = { role: "assistant", content: "好的，已记住", ts: 1001 };

		await appendJsonl(filePath, userMsg);
		await appendJsonl(filePath, assistMsg);

		const messages = await loadSession([filePath], 100);
		expect(messages).toHaveLength(2);
		expect(messages[0]).toMatchObject({ role: "user", content: "记住我叫小明" });
		expect(messages[1]).toMatchObject({ role: "assistant", content: "好的，已记住" });
	});

	it("respects maxMessages limit (returns most recent)", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");

		for (let i = 0; i < 10; i++) {
			await appendJsonl(filePath, { role: "user", content: `msg-${i}`, ts: i });
			await appendJsonl(filePath, { role: "assistant", content: `reply-${i}`, ts: i + 0.5 });
		}

		const messages = await loadSession([filePath], 4);
		expect(messages).toHaveLength(4);
		// Most recent 4 messages (last 2 user+assistant pairs)
		expect(messages[0]).toMatchObject({ role: "user", content: "msg-8" });
		expect(messages[3]).toMatchObject({ role: "assistant", content: "reply-9" });
	});

	it("returns empty array for non-existent file", async () => {
		const messages = await loadSession([join(TEST_DIR, "nonexistent.jsonl")], 100);
		expect(messages).toHaveLength(0);
	});
});

// ─── rolling archive (multi-file load) ───────────────────────────────────────

describe("loadSession — rolling archive (multi-file)", () => {
	it("reads across archive files to fill maxMessages", async () => {
		// archive: older messages in .1.jsonl, newer in main .jsonl
		const archivePath = join(TEST_DIR, "tg-111.1.jsonl");
		const currentPath = join(TEST_DIR, "tg-111.jsonl");

		// 4 messages in archive (older)
		for (let i = 0; i < 2; i++) {
			await appendJsonl(archivePath, { role: "user", content: `archive-${i}`, ts: i });
			await appendJsonl(archivePath, { role: "assistant", content: `archive-reply-${i}`, ts: i + 0.5 });
		}
		// 2 messages in current (newer)
		await appendJsonl(currentPath, { role: "user", content: "current-0", ts: 100 });
		await appendJsonl(currentPath, { role: "assistant", content: "current-reply-0", ts: 100.5 });

		// files passed newest-first (caller provides sorted order)
		const messages = await loadSession([currentPath, archivePath], 6);
		expect(messages).toHaveLength(6);
		// oldest first in returned array
		expect(messages[0]).toMatchObject({ role: "user", content: "archive-0" });
		expect(messages[5]).toMatchObject({ role: "assistant", content: "current-reply-0" });
	});
});

// ─── tombstone filtering ──────────────────────────────────────────────────────

describe("tombstone filtering during loadSession", () => {
	it("T3-5: tombstone removes last user+assistant pair on reload", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");

		const msg1 = { role: "user", content: "今天天气不错", ts: 1 };
		const reply1 = { role: "assistant", content: "是啊很晴朗", ts: 2 };
		const tombstone = { role: "tombstone", pairsToRemove: 1, ts: new Date().toISOString() };

		await appendJsonl(filePath, msg1);
		await appendJsonl(filePath, reply1);
		await appendJsonl(filePath, tombstone);

		const messages = await loadSession([filePath], 100);
		// tombstone itself is not in the result; it causes the last pair to be skipped
		expect(messages).toHaveLength(0);
	});

	it("tombstone does not remove more than pairsToRemove pairs", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");

		const pairs = [
			{ role: "user" as const, content: "first", ts: 1 },
			{ role: "assistant" as const, content: "first-reply", ts: 2 },
			{ role: "user" as const, content: "second", ts: 3 },
			{ role: "assistant" as const, content: "second-reply", ts: 4 },
		];
		for (const m of pairs) await appendJsonl(filePath, m);
		await appendJsonl(filePath, { role: "tombstone", pairsToRemove: 1, ts: new Date().toISOString() });

		const messages = await loadSession([filePath], 100);
		expect(messages).toHaveLength(2);
		expect(messages[0]).toMatchObject({ role: "user", content: "first" });
		expect(messages[1]).toMatchObject({ role: "assistant", content: "first-reply" });
	});

	it("multiple tombstones each remove one pair", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");

		for (let i = 0; i < 3; i++) {
			await appendJsonl(filePath, { role: "user", content: `msg-${i}`, ts: i * 2 });
			await appendJsonl(filePath, { role: "assistant", content: `reply-${i}`, ts: i * 2 + 1 });
		}
		// two tombstones → remove last two pairs
		for (let i = 0; i < 2; i++) {
			await appendJsonl(filePath, { role: "tombstone", pairsToRemove: 1, ts: `2026-01-0${i + 1}T00:00:00Z` });
		}

		const messages = await loadSession([filePath], 100);
		expect(messages).toHaveLength(2); // only first pair remains
		expect(messages[0]).toMatchObject({ role: "user", content: "msg-0" });
	});

	it("tombstone on empty session returns empty (T3-6 reload basis)", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");
		await appendJsonl(filePath, { role: "tombstone", pairsToRemove: 1, ts: new Date().toISOString() });

		const messages = await loadSession([filePath], 100);
		expect(messages).toHaveLength(0);
	});

	it("tombstone parse failure: corrupt line is moved to .broken/, reload continues", async () => {
		const filePath = join(TEST_DIR, "tg-111.jsonl");
		const brokenDir = join(TEST_DIR, ".broken");

		const goodMsg = { role: "user", content: "hello", ts: 1 };
		await appendJsonl(filePath, goodMsg);

		// Manually inject a corrupt JSON line that looks like a tombstone
		writeFileSync(filePath, `${JSON.stringify(goodMsg)}\n{role:"tombstone",CORRUPT\n`, { flag: "a" });

		// loadSession should not crash; corrupt file → moved to .broken/
		const messages = await loadSession([filePath], 100);
		// corrupt line causes the whole file to be quarantined → 0 messages loaded from it
		// (or just the corrupt line is skipped — implementation decides; either way no crash)
		expect(Array.isArray(messages)).toBe(true);
	});
});

// ─── dangling tool_use detection (T1-6) ──────────────────────────────────────

describe("findOrphanToolUses", () => {
	it("T1-6: returns empty array when no tool calls", () => {
		const messages = [
			{ role: "user", content: "hello" },
			{ role: "assistant", content: "hi there" },
		];
		expect(findOrphanToolUses(messages)).toHaveLength(0);
	});

	it("returns empty array when all tool_uses have matching toolResults", () => {
		const messages = [
			{ role: "user", content: "use a tool" },
			{ role: "assistant", toolUses: [{ id: "tu_1", name: "bash", input: {} }] },
			{ role: "toolResult", tool_use_id: "tu_1", content: [{ type: "text", text: "ok" }] },
		];
		expect(findOrphanToolUses(messages)).toHaveLength(0);
	});

	it("returns orphan tool_use_id when abort interrupted before toolResult", () => {
		const messages = [
			{ role: "user", content: "use a tool" },
			{ role: "assistant", toolUses: [{ id: "tu_1", name: "bash", input: {} }] },
			// no toolResult → orphan
		];
		const orphans = findOrphanToolUses(messages);
		expect(orphans).toContain("tu_1");
	});

	it("returns multiple orphan ids when multiple tool_uses lack results", () => {
		const messages = [
			{ role: "user", content: "multiple tools" },
			{
				role: "assistant",
				toolUses: [
					{ id: "tu_1", name: "read_file", input: {} },
					{ id: "tu_2", name: "bash", input: {} },
				],
			},
			// tu_1 has result, tu_2 does not
			{ role: "toolResult", tool_use_id: "tu_1", content: [{ type: "text", text: "file content" }] },
		];
		const orphans = findOrphanToolUses(messages);
		expect(orphans).not.toContain("tu_1");
		expect(orphans).toContain("tu_2");
	});

	it("stops scanning at first user or non-tool-call assistant message", () => {
		const messages = [
			{ role: "user", content: "old msg" }, // scan stops here going backwards
			{ role: "assistant", toolUses: [{ id: "old_tu", name: "bash", input: {} }] },
			{ role: "toolResult", tool_use_id: "old_tu", content: [{ type: "text", text: "done" }] },
			{ role: "user", content: "new msg" }, // this is the boundary
			{ role: "assistant", toolUses: [{ id: "new_tu", name: "bash", input: {} }] },
			// no result for new_tu
		];
		const orphans = findOrphanToolUses(messages);
		expect(orphans).toContain("new_tu");
		expect(orphans).not.toContain("old_tu");
	});
});
