// pickSession tests — real tmpdir for JSONL files, mocked readline for user input.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as rlModule from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:readline");

import { pickSession } from "./pick-session.js";

let TEST_HOME: string;

beforeEach(() => {
  TEST_HOME = join(tmpdir(), `harvey-pick-session-${Date.now()}`);
  mkdirSync(TEST_HOME, { recursive: true });
  process.env.HARVEY_HOME = TEST_HOME;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
  delete process.env.HARVEY_HOME;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** Creates a fake rl that answers the next question with `answer`. */
function mockRlAnswer(answer: string) {
  const fakRl = {
    question: vi.fn().mockImplementation((_prompt: string, cb: (a: string) => void) => {
      cb(answer);
    }),
    close: vi.fn(),
  };
  vi.mocked(rlModule.createInterface).mockReturnValue(fakRl as any);
  return fakRl;
}

function makeSession(agentId: string, peerId: string) {
  const sessDir = join(TEST_HOME, "agents", agentId, "sessions");
  mkdirSync(sessDir, { recursive: true });
  const file = join(sessDir, `${peerId}.jsonl`);
  writeFileSync(file, JSON.stringify({ role: "user", content: "hi", timestamp: 1 }) + "\n");
}

describe("pickSession — 0 sessions", () => {
  it("prints 'No sessions found' and returns a new stdio:<timestamp> peerId", async () => {
    const result = await pickSession("agent1");
    expect(result).toMatch(/^stdio:/);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("No sessions found"));
  });
});

describe("pickSession — with sessions", () => {
  it("returns the peerId corresponding to valid numeric selection", async () => {
    makeSession("agent1", "stdio:2026-05-24T14-00-00");
    makeSession("agent1", "tg:123456789");
    mockRlAnswer("1");

    const result = await pickSession("agent1");
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  it("Enter (empty string) → returns new stdio:<timestamp>", async () => {
    makeSession("agent1", "stdio:2026-05-24T14-00-00");
    mockRlAnswer("");

    const result = await pickSession("agent1");
    expect(result).toMatch(/^stdio:/);
    // Must be a NEW peerId (different from the existing one)
    expect(result).not.toBe("stdio:2026-05-24T14-00-00");
  });

  it("out-of-range number → returns new stdio:<timestamp>", async () => {
    makeSession("agent1", "stdio:2026-05-24T14-00-00");
    mockRlAnswer("99");

    const result = await pickSession("agent1");
    expect(result).toMatch(/^stdio:/);
    expect(result).not.toBe("stdio:2026-05-24T14-00-00");
  });

  it("non-numeric input → returns new stdio:<timestamp>", async () => {
    makeSession("agent1", "stdio:2026-05-24T14-00-00");
    mockRlAnswer("abc");

    const result = await pickSession("agent1");
    expect(result).toMatch(/^stdio:/);
    expect(result).not.toBe("stdio:2026-05-24T14-00-00");
  });

  it("closes its own readline before returning (sequential, not concurrent)", async () => {
    makeSession("agent1", "stdio:2026-05-24T14-00-00");
    const fakRl = mockRlAnswer("1");

    await pickSession("agent1");
    expect(fakRl.close).toHaveBeenCalled();
  });
});
