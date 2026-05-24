// borrow-from: openclaw/src/crestodian/crestodian.ts (TTY detection pattern)
// Tests use vi.mock("node:readline") to avoid real stdin interaction.
import { EventEmitter } from "node:events";
import * as rlModule from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:readline");

import { StdioChannel } from "./stdio.js";

/** Returns a readline mock that emits "close" when close() is called. */
function makeRlMock() {
  const ee = new EventEmitter() as any;
  ee.prompt = vi.fn();
  ee.pause = vi.fn();
  ee.resume = vi.fn();
  ee.close = vi.fn().mockImplementation(() => ee.emit("close"));
  return ee;
}

let rlMock: ReturnType<typeof makeRlMock>;
let origIsTTY: boolean | undefined;

beforeEach(() => {
  origIsTTY = (process.stdin as any).isTTY;
  rlMock = makeRlMock();
  vi.mocked(rlModule.createInterface).mockReturnValue(rlMock);
});

afterEach(() => {
  (process.stdin as any).isTTY = origIsTTY;
  vi.restoreAllMocks();
});

describe("StdioChannel.start()", () => {
  it("throws when stdin is not a TTY", async () => {
    (process.stdin as any).isTTY = false;
    const ch = new StdioChannel("stdio:test");
    await expect(ch.start(async () => {})).rejects.toThrow(
      "harvey chat requires an interactive TTY",
    );
  });

  it("calls rl.prompt() on startup", async () => {
    (process.stdin as any).isTTY = true;
    const ch = new StdioChannel("stdio:test");
    const startPromise = ch.start(async () => {});
    await ch.stop();
    await startPromise;
    expect(rlMock.prompt).toHaveBeenCalled();
  });

  it("re-prompts on empty line without calling onMessage", async () => {
    (process.stdin as any).isTTY = true;
    const calls: string[] = [];
    const ch = new StdioChannel("stdio:test");
    const startPromise = ch.start(async (msg) => { calls.push(msg.text); });

    rlMock.emit("line", "   ");
    await new Promise((r) => setTimeout(r, 0));

    await ch.stop();
    await startPromise;
    expect(calls).toHaveLength(0);
    expect(rlMock.prompt).toHaveBeenCalled();
  });

  it("delivers correct ChannelMessage shape to onMessage", async () => {
    (process.stdin as any).isTTY = true;
    const received: any[] = [];
    const ch = new StdioChannel("stdio:my-peer");
    const startPromise = ch.start(async (msg) => { received.push(msg); });

    rlMock.emit("line", "hello world");
    await new Promise((r) => setTimeout(r, 10));

    await ch.stop();
    await startPromise;
    expect(received[0]).toMatchObject({
      channel: "stdio",
      accountId: "local",
      peer: { kind: "direct", id: "stdio:my-peer" },
      text: "hello world",
    });
  });

  it("busy flag drops second concurrent line — onMessage called exactly once", async () => {
    (process.stdin as any).isTTY = true;
    let resolveFirst!: () => void;
    const firstHandled = new Promise<void>((r) => { resolveFirst = r; });
    let callCount = 0;

    const ch = new StdioChannel("stdio:test");
    const startPromise = ch.start(async () => {
      callCount++;
      await firstHandled; // block until we resolve
    });

    rlMock.emit("line", "first");
    // While first is blocked, emit second — should be dropped
    rlMock.emit("line", "second");

    resolveFirst();
    await new Promise((r) => setTimeout(r, 20));

    await ch.stop();
    await startPromise;
    expect(callCount).toBe(1);
  });

  it("pauses readline before onMessage and resumes after", async () => {
    (process.stdin as any).isTTY = true;
    const ch = new StdioChannel("stdio:test");
    const startPromise = ch.start(async () => {});

    rlMock.emit("line", "msg");
    await new Promise((r) => setTimeout(r, 10));

    await ch.stop();
    await startPromise;
    expect(rlMock.pause).toHaveBeenCalled();
    expect(rlMock.resume).toHaveBeenCalled();
  });
});

describe("StdioChannel.send()", () => {
  it("writes agent> prefix with surrounding newlines to stdout", async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((s: any) => {
      written.push(String(s));
      return true;
    });
    const ch = new StdioChannel("stdio:test");
    await ch.send({ kind: "direct", id: "stdio:test" }, "hello world");
    expect(written.join("")).toBe("\nagent> hello world\n\n");
  });
});

describe("StdioChannel.stop()", () => {
  it("closes readline and resolves start() promise", async () => {
    (process.stdin as any).isTTY = true;
    const ch = new StdioChannel("stdio:test");
    const startPromise = ch.start(async () => {});
    await ch.stop();
    await expect(startPromise).resolves.toBeUndefined();
    expect(rlMock.close).toHaveBeenCalled();
  });
});
