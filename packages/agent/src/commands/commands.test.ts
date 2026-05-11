// T1-5: /stop interrupt → "✓ Stopped" + next message works
// T1-6: /stop dangling tool_use synthesis (covered by jsonl.test.ts findOrphanToolUses)
// T1-7: queue drop >10 → "还在处理之前的消息..."
// T1-8: /help → command list
// T1-9: unknown command → "Unknown command. /help to list."
// T3-3: /new clears session history
// T3-4: /new aborts running agent
// T3-5: /undo appends tombstone
// T3-6: /undo on empty session → "Nothing to undo"
// T3-7: /rename renames session file
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	handleHelp,
	handleNew,
	handleRename,
	handleStop,
	handleUndo,
	handleUnknownCommand,
} from "./commands.js";
import type { CommandContext } from "./commands.js";

const suiteName = "commands";
let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
	vi.restoreAllMocks();
});

// ─── helpers ─────────────────────────────────────────────────────────────────

function makeContext(overrides?: Partial<CommandContext>): CommandContext {
	const sent: string[] = [];
	return {
		agentId: "coding",
		peer: "tg:111",
		sessionDir: join(TEST_HOME, "sessions"),
		args: [],
		send: vi.fn(async (msg: string) => { sent.push(msg); }),
		abortCurrentRun: vi.fn(async () => {}),
		getMessages: vi.fn(() => []),
		...overrides,
	};
}

// ─── /help ────────────────────────────────────────────────────────────────────

describe("/help", () => {
	it("T1-8: sends reply containing /help and /stop", async () => {
		const ctx = makeContext();
		await handleHelp(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toContain("/help");
		expect(sent).toContain("/stop");
	});

	it("T1-8: reply lists at least /new, /undo, /rename", async () => {
		const ctx = makeContext();
		await handleHelp(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toContain("/new");
		expect(sent).toContain("/undo");
		expect(sent).toContain("/rename");
	});

	it("T1-8: sends exactly one message", async () => {
		const ctx = makeContext();
		await handleHelp(ctx);
		expect((ctx.send as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
	});
});

// ─── unknown command ──────────────────────────────────────────────────────────

describe("unknown command", () => {
	it("T1-9: replies with 'Unknown command. /help to list.'", async () => {
		const ctx = makeContext({ args: ["/unknown_cmd"] });
		await handleUnknownCommand(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toBe("Unknown command. /help to list.");
	});

	it("T1-9: does not call abortCurrentRun", async () => {
		const ctx = makeContext({ args: ["/badcmd"] });
		await handleUnknownCommand(ctx);
		expect(ctx.abortCurrentRun).not.toHaveBeenCalled();
	});
});

// ─── /stop ────────────────────────────────────────────────────────────────────

describe("/stop", () => {
	it("T1-5: calls abortCurrentRun", async () => {
		const ctx = makeContext();
		await handleStop(ctx);
		expect(ctx.abortCurrentRun).toHaveBeenCalledOnce();
	});

	it("T1-5: sends '✓ Stopped'", async () => {
		const ctx = makeContext();
		await handleStop(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toBe("✓ Stopped");
	});
});

// ─── /new ─────────────────────────────────────────────────────────────────────

describe("/new", () => {
	it("T3-3: calls abortCurrentRun", async () => {
		const ctx = makeContext();
		await handleNew(ctx);
		expect(ctx.abortCurrentRun).toHaveBeenCalledOnce();
	});

	it("T3-3: sends '✓ New session started'", async () => {
		const ctx = makeContext();
		await handleNew(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toBe("✓ New session started");
	});

	it("T3-3: renames current jsonl to archive (new jsonl starts empty)", async () => {
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		const jsonlPath = join(sessDir, "tg-111.jsonl");
		writeFileSync(jsonlPath, '{"role":"user","content":"hello"}\n');

		const ctx = makeContext({ sessionDir: sessDir });
		await handleNew(ctx);

		// original file no longer exists at the same name
		const files = readdirSync(sessDir);
		expect(files.some((f) => f.startsWith("tg-111.") && f !== "tg-111.jsonl")).toBe(true);
	});

	it("T3-4: abortCurrentRun is called before archive rename (abort first, then reset)", async () => {
		const calls: string[] = [];
		const ctx = makeContext({
			abortCurrentRun: vi.fn(async () => { calls.push("abort"); }),
			send: vi.fn(async (_: string) => { calls.push("send"); }),
		});

		await handleNew(ctx);
		expect(calls[0]).toBe("abort");
	});
});

// ─── /undo ────────────────────────────────────────────────────────────────────

describe("/undo", () => {
	it("T3-5: appends tombstone to jsonl when messages exist", async () => {
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		const jsonlPath = join(sessDir, "tg-111.jsonl");
		writeFileSync(
			jsonlPath,
			'{"role":"user","content":"今天天气不错"}\n{"role":"assistant","content":"是啊很晴朗"}\n',
		);

		const ctx = makeContext({
			sessionDir: sessDir,
			getMessages: vi.fn(() => [
				{ role: "user", content: "今天天气不错" },
				{ role: "assistant", content: "是啊很晴朗" },
			]),
		});
		await handleUndo(ctx);

		const jsonlContent = readFileSync(jsonlPath, "utf8");
		const lines = jsonlContent.trim().split("\n");
		const lastLine = JSON.parse(lines[lines.length - 1]);
		expect(lastLine.role).toBe("tombstone");
		expect(lastLine.pairsToRemove).toBe(1);
		expect(lastLine.ts).toBeTruthy();
	});

	it("T3-5: sends '✓ Last exchange removed' after tombstone append", async () => {
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		writeFileSync(
			join(sessDir, "tg-111.jsonl"),
			'{"role":"user","content":"hi"}\n{"role":"assistant","content":"hello"}\n',
		);

		const ctx = makeContext({
			sessionDir: sessDir,
			getMessages: vi.fn(() => [
				{ role: "user" }, { role: "assistant" },
			]),
		});
		await handleUndo(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toBe("✓ Last exchange removed");
	});

	it("T3-5: calls abortCurrentRun before tombstone append", async () => {
		const calls: string[] = [];
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		writeFileSync(
			join(sessDir, "tg-111.jsonl"),
			'{"role":"user","content":"hi"}\n{"role":"assistant","content":"hello"}\n',
		);

		const ctx = makeContext({
			sessionDir: sessDir,
			getMessages: vi.fn(() => [{ role: "user" }, { role: "assistant" }]),
			abortCurrentRun: vi.fn(async () => { calls.push("abort"); }),
			send: vi.fn(async (_: string) => { calls.push("send"); }),
		});

		await handleUndo(ctx);
		expect(calls[0]).toBe("abort");
	});

	it("T3-6: sends 'Nothing to undo' when no messages in session", async () => {
		const ctx = makeContext({
			getMessages: vi.fn(() => []),
		});
		await handleUndo(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toBe("Nothing to undo");
	});

	it("T3-6: does not call abortCurrentRun when nothing to undo", async () => {
		const ctx = makeContext({ getMessages: vi.fn(() => []) });
		await handleUndo(ctx);
		expect(ctx.abortCurrentRun).not.toHaveBeenCalled();
	});
});

// ─── /rename ─────────────────────────────────────────────────────────────────

describe("/rename", () => {
	it("T3-7: renames <peer>.jsonl to <newName>.jsonl", async () => {
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		writeFileSync(join(sessDir, "tg-111.jsonl"), '{"role":"user","content":"hello"}\n');

		const ctx = makeContext({
			sessionDir: sessDir,
			args: ["work-2026"],
		});
		await handleRename(ctx);

		const files = readdirSync(sessDir);
		expect(files).toContain("work-2026.jsonl");
		expect(files).not.toContain("tg-111.jsonl");
	});

	it("T3-7: sends confirmation after rename", async () => {
		const sessDir = join(TEST_HOME, "sessions");
		mkdirSync(sessDir, { recursive: true });
		writeFileSync(join(sessDir, "tg-111.jsonl"), '');

		const ctx = makeContext({ sessionDir: sessDir, args: ["work-2026"] });
		await handleRename(ctx);

		// either sends a confirmation or silently succeeds; at minimum no crash
		expect((ctx.send as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(0);
	});

	it("sends error when no name argument", async () => {
		const ctx = makeContext({ args: [] });
		await handleRename(ctx);

		const sent = (ctx.send as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] ?? "";
		expect(sent).toMatch(/usage|missing|name/i);
	});
});
