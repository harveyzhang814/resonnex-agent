// T-stdio-1: runAgentTurn with faux provider writes user + assistant JSONL entries
// T-stdio-2: runTurn throw → error reply, no assistant JSONL entry
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@earendil-works/pi-agent-core";
import {
  fauxAssistantMessage,
  registerFauxProvider,
  streamSimple,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAgentTurn } from "../../packages/app/src/host/run-agent-turn.js";

const suiteName = "stdio-chat";
let TEST_HOME: string;

beforeEach(() => {
  TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
  mkdirSync(TEST_HOME, { recursive: true });
  process.env.HARVEY_HOME = TEST_HOME;
  // Suppress thinking indicator output in tests
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
  delete process.env.HARVEY_HOME;
  vi.restoreAllMocks();
});

function makeAgent(reply: string) {
  const faux = registerFauxProvider();
  faux.setResponses([fauxAssistantMessage(reply)]);
  const agent = new Agent({
    streamFn: streamSimple,
    getApiKey: () => undefined,
    initialState: {
      systemPrompt: "You are a test agent.",
      model: faux.getModel(),
      tools: [],
    },
    steeringMode: "one-at-a-time",
    followUpMode: "one-at-a-time",
  });
  return { agent, faux };
}

function makeChannel(sent: string[] = []) {
  return {
    id: "test",
    start: async () => {},
    send: async (_: unknown, text: string) => {
      sent.push(text);
    },
    stop: async () => {},
  };
}

const AGENT_ID = "coding";
const PEER_ID = "stdio:it-test";
const BASE_MSG = {
  channel: "stdio" as const,
  accountId: "local",
  peer: { kind: "direct" as const, id: PEER_ID },
  text: "hello from integration test",
  receivedAt: Date.now(),
};

// ─── T-stdio-1: full turn — faux provider + real JSONL ────────────────────────

describe("T-stdio-1: full turn — faux provider + real JSONL", () => {
  it("user message and assistant reply both written to JSONL", async () => {
    const { agent, faux } = makeAgent("integration reply");
    const sent: string[] = [];

    await runAgentTurn(agent, AGENT_ID, PEER_ID, BASE_MSG, makeChannel(sent));

    // Channel received the reply
    expect(sent).toEqual(["integration reply"]);

    // Both user and assistant rows appear in JSONL
    const file = join(TEST_HOME, "agents", AGENT_ID, "sessions", `${PEER_ID}.jsonl`);
    expect(existsSync(file)).toBe(true);
    const lines = readFileSync(file, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[0]).toMatchObject({ role: "user", content: "hello from integration test" });

    const assistantLine = lines.find((l: { role: string }) => l.role === "assistant");
    expect(assistantLine).toBeDefined();
    expect(assistantLine).toMatchObject({ role: "assistant", content: "integration reply" });

    faux.unregister();
  });
});

// ─── T-stdio-2: empty LLM reply → no channel.send, user JSONL still written ───
//
// Pi Agent never throws from prompt() on LLM error — it emits agent_end with
// errorMessage set and empty content. runTurn returns "" → channel.send is
// skipped. The user JSONL entry must still have been persisted before runTurn
// was called (durable write-before-call guarantee).

describe("T-stdio-2: empty reply from provider → no channel.send, user JSONL persisted", () => {
  it("when faux provider has no responses queued, reply is empty → nothing sent, user row in JSONL", async () => {
    // Register a faux provider with no responses — Pi will emit an error agent_end
    // with content: [], causing runTurn to return "".
    const faux = registerFauxProvider({ models: [{ id: "faux-empty" }] });
    // Intentionally do NOT call faux.setResponses()
    const agent = new Agent({
      streamFn: streamSimple,
      getApiKey: () => undefined,
      initialState: {
        systemPrompt: "You are a test agent.",
        model: faux.getModel(),
        tools: [],
      },
      steeringMode: "one-at-a-time",
      followUpMode: "one-at-a-time",
    });

    const sent: string[] = [];
    await runAgentTurn(agent, AGENT_ID, PEER_ID, BASE_MSG, makeChannel(sent));

    // Empty reply → channel.send not called
    expect(sent).toHaveLength(0);

    // User message must still be persisted (written before runTurn call)
    const file = join(TEST_HOME, "agents", AGENT_ID, "sessions", `${PEER_ID}.jsonl`);
    expect(existsSync(file)).toBe(true);
    const lines = readFileSync(file, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    const userLine = lines.find((l: { role: string }) => l.role === "user");
    expect(userLine).toMatchObject({ role: "user", content: "hello from integration test" });

    faux.unregister();
  });
});
