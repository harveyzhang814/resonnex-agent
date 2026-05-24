// chat-host tests — validate agentId resolution and peerId generation.
// Full end-to-end is covered by the integration test.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock StdioChannel so start() never blocks
vi.mock("../channels/stdio.js", () => ({
	StdioChannel: vi.fn().mockImplementation(() => ({
		start: vi.fn().mockResolvedValue(undefined),
		send: vi.fn().mockResolvedValue(undefined),
		stop: vi.fn().mockResolvedValue(undefined),
	})),
}));

// Mock pickSession
vi.mock("./pick-session.js", () => ({
	pickSession: vi.fn().mockResolvedValue("stdio:resumed-session"),
}));

import { startChat } from "./chat-host.js";
import { pickSession } from "./pick-session.js";

let TEST_HOME: string;

function writeConfig(agentId = "default-agent", defaultAgentId?: string) {
	const cfg = {
		version: 1,
		...(defaultAgentId ? { defaultAgentId } : {}),
		providers: {
			main: { provider: "faux", model: "faux-model", apiKeyEnv: "FAUX_API_KEY" },
		},
		agents: [{ id: agentId, workspace: join(TEST_HOME, "agents", agentId, "workspace"), tools: { allow: [] } }],
		channels: {},
		bindings: [],
	};
	mkdirSync(TEST_HOME, { recursive: true });
	writeFileSync(join(TEST_HOME, "config.json"), JSON.stringify(cfg));
	process.env.FAUX_API_KEY = "fake-key";
}

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-chat-host-${Date.now()}`);
	process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
	delete process.env.HARVEY_HOME;
	delete process.env.FAUX_API_KEY;
	vi.clearAllMocks();
});

describe("startChat — agentId resolution", () => {
	it("uses --agent flag when provided", async () => {
		writeConfig("my-agent");
		// StdioChannel.start() is mocked to resolve immediately
		await startChat({ agentId: "my-agent" });
		// If it doesn't throw, agentId was resolved correctly
	});

	it("falls back to defaultAgentId from config", async () => {
		writeConfig("my-agent", "my-agent");
		await startChat({});
	});

	it("falls back to agents[0].id when defaultAgentId absent", async () => {
		writeConfig("first-agent");
		await startChat({});
	});
});

describe("startChat — peerId generation", () => {
	it("generates stdio:<timestamp> for new session (resume=false)", async () => {
		writeConfig("my-agent");
		// Spy on StdioChannel constructor to capture the peerId argument
		const { StdioChannel } = await import("../channels/stdio.js");
		await startChat({ agentId: "my-agent", resume: false });
		const callArg = vi.mocked(StdioChannel).mock.calls[0][0] as string;
		expect(callArg).toMatch(/^stdio:\d{4}-\d{2}-\d{2}/);
	});

	it("calls pickSession and uses returned peerId when resume=true", async () => {
		writeConfig("my-agent");
		const { StdioChannel } = await import("../channels/stdio.js");
		await startChat({ agentId: "my-agent", resume: true });
		expect(pickSession).toHaveBeenCalledWith("my-agent");
		const callArg = vi.mocked(StdioChannel).mock.calls[0][0] as string;
		expect(callArg).toBe("stdio:resumed-session");
	});
});

describe("startChat — slash command dispatch", () => {
	it("executes /help and sends reply via channel", async () => {
		writeConfig("my-agent");
		const { StdioChannel } = await import("../channels/stdio.js");

		const mockSend = vi.fn().mockResolvedValue(undefined);

		// Override mock for this test: start() calls onMessage once with /help then resolves
		vi.mocked(StdioChannel).mockImplementationOnce(() => ({
			id: "stdio",
			start: vi.fn().mockImplementation(async (onMessage: (msg: any) => Promise<void>) => {
				await onMessage({
					channel: "stdio" as const,
					accountId: "local",
					peer: { kind: "direct" as const, id: "stdio:test" },
					text: "/help",
					receivedAt: Date.now(),
				});
			}),
			send: mockSend,
			stop: vi.fn().mockResolvedValue(undefined),
		}));

		await startChat({ agentId: "my-agent" });

		// /help should have caused channel.send to be called with help text
		expect(mockSend).toHaveBeenCalled();
		const helpText = mockSend.mock.calls[0][1] as string;
		expect(helpText).toContain("/help");
	});

	it("outputs 'Unknown command' for unrecognized slash command", async () => {
		writeConfig("my-agent");
		const { StdioChannel } = await import("../channels/stdio.js");

		const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

		vi.mocked(StdioChannel).mockImplementationOnce(() => ({
			id: "stdio",
			start: vi.fn().mockImplementation(async (onMessage: (msg: any) => Promise<void>) => {
				await onMessage({
					channel: "stdio" as const,
					accountId: "local",
					peer: { kind: "direct" as const, id: "stdio:test" },
					text: "/nonexistent-command",
					receivedAt: Date.now(),
				});
			}),
			send: vi.fn().mockResolvedValue(undefined),
			stop: vi.fn().mockResolvedValue(undefined),
		}));

		await startChat({ agentId: "my-agent" });

		const written = writeSpy.mock.calls.map((c) => String(c[0])).join("");
		expect(written).toContain("Unknown command");
	});
});
