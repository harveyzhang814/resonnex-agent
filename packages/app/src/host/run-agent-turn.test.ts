// Unit tests for runAgentTurn — mocks @harvey-agent/agent functions, uses real tmpdir for JSONL.
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@harvey-agent/agent", async (importOriginal) => {
  const original = await importOriginal<typeof import("@harvey-agent/agent")>();
  return {
    ...original,
    runTurn: vi.fn(),
    synthesizeDanglingToolResults: vi.fn().mockReturnValue([]),
    getLastAssistantMessage: vi.fn().mockReturnValue(null),
  };
});

import {
  getLastAssistantMessage,
  runTurn,
  synthesizeDanglingToolResults,
} from "@harvey-agent/agent";

import { runAgentTurn } from "./run-agent-turn.js";

let TEST_HOME: string;

beforeEach(() => {
  TEST_HOME = join(tmpdir(), `harvey-run-agent-turn-${Date.now()}`);
  mkdirSync(TEST_HOME, { recursive: true });
  process.env.HARVEY_HOME = TEST_HOME;
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
  delete process.env.HARVEY_HOME;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function makeAgent() {
  return {
    subscribe: vi.fn().mockReturnValue(() => {}),
    async prompt(_: string) {},
    state: { messages: [] },
    abort: vi.fn(),
  } as any;
}

function makeChannel(sent: string[] = []) {
  return {
    id: "test",
    start: vi.fn(),
    send: vi.fn().mockImplementation(async (_: any, text: string) => { sent.push(text); }),
    stop: vi.fn(),
  };
}

const PEER = { kind: "direct" as const, id: "stdio:test" };
const BASE_MSG = {
  channel: "stdio" as const,
  accountId: "local",
  peer: PEER,
  text: "hello",
  receivedAt: 1000,
};

describe("runAgentTurn — success path", () => {
  it("appends user message to JSONL, sends reply, appends assistant message", async () => {
    vi.mocked(runTurn).mockResolvedValue("world");
    vi.mocked(getLastAssistantMessage).mockReturnValue({
      role: "assistant",
      content: "world",
      timestamp: 2000,
    });

    const sent: string[] = [];
    await runAgentTurn(makeAgent(), "agent1", "stdio:test", BASE_MSG, makeChannel(sent));

    // reply was sent
    expect(sent).toEqual(["world"]);

    // JSONL file has user + assistant rows
    const file = join(TEST_HOME, "agents", "agent1", "sessions", "stdio:test.jsonl");
    expect(existsSync(file)).toBe(true);
    const lines = readFileSync(file, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    expect(lines[0]).toMatchObject({ role: "user", content: "hello" });
    expect(lines[1]).toMatchObject({ role: "assistant", content: "world" });
  });

  it("does not call channel.send when replyText is empty", async () => {
    vi.mocked(runTurn).mockResolvedValue("");

    const sent: string[] = [];
    await runAgentTurn(makeAgent(), "agent1", "stdio:test", BASE_MSG, makeChannel(sent));

    expect(sent).toHaveLength(0);
  });

  it("shows thinking indicator before runTurn and clears it after", async () => {
    vi.mocked(runTurn).mockResolvedValue("reply");
    const writes: string[] = [];
    vi.mocked(process.stdout.write).mockImplementation((s: any) => {
      writes.push(String(s));
      return true;
    });

    await runAgentTurn(makeAgent(), "agent1", "stdio:test", BASE_MSG, makeChannel());

    expect(writes[0]).toContain("thinking");
    // A clearing write (spaces + \r) must appear after the thinking write
    const clearIdx = writes.findIndex((w, i) => i > 0 && /^\s+\r$/.test(w));
    expect(clearIdx).toBeGreaterThan(0);
  });
});

describe("runAgentTurn — error path", () => {
  it("runTurn throws → sends error message, does not append assistant to JSONL", async () => {
    vi.mocked(runTurn).mockRejectedValue(new Error("LLM boom"));

    const sent: string[] = [];
    await runAgentTurn(makeAgent(), "agent1", "stdio:test", BASE_MSG, makeChannel(sent));

    expect(sent).toEqual(["Sorry, something went wrong."]);

    // Only user message in JSONL
    const file = join(TEST_HOME, "agents", "agent1", "sessions", "stdio:test.jsonl");
    const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(lines[0].role).toBe("user");
  });
});
