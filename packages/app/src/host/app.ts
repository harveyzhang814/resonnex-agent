// borrow-from: openclaw/src/host/host.ts (config + channel wire); dropped: multi-agent routing (phase 3)
// Programmatic host assembly — usable from tests (simulateInbound) and production (start + real channels).
// Pi types are fully encapsulated in @harvey-agent/agent; app.ts has zero direct Pi imports.
import {
	type AgentLike,
	CommandRegistry,
	createAgent,
	getLastAssistantMessage,
	helpCommand,
	PromptQueueManager,
	restoreSession,
	runTurn,
	stopCommand,
} from "@harvey-agent/agent";
import {
	appendJsonl,
	type AgentConfig,
	type Binding,
	type ChannelMessage,
	incrementTurnCount,
	loadRecentMessages,
	resolveAgentId,
} from "@harvey-agent/lib";
import type { Channel } from "../channels/channel.js";

export type { AgentLike } from "@harvey-agent/agent";

export interface HarveyAppConfig {
	agents: AgentConfig[];
	providers: {
		main: { provider: string; model: string; apiKey: string; piModelOverride?: unknown };
	};
	bindings: Binding[];
	/** Fallback agentId when no binding matches — mirrors config.defaultAgentId. */
	defaultAgentId?: string;
	/**
	 * Testing hook: pre-built agent instances keyed by agentId.
	 * When present for an agent, createAgent() is skipped for that id.
	 */
	_agentInstances?: Record<string, AgentLike>;
}

export interface HarveyApp {
	/** Start real channels (Telegram etc). Not required for test use. */
	start(channels: Channel[]): Promise<void>;
	stop(): Promise<void>;
	/**
	 * Route and process an inbound ChannelMessage through the full pipeline:
	 * router → session restore → command intercept → queue → runTurn → jsonl.
	 * Returns the agent reply text, or null if routing produced no match.
	 */
	handleMessage(msg: ChannelMessage): Promise<string | null>;
	/**
	 * Inject a message without a real channel. Used by integration tests.
	 * Returns the agent reply text, or null if the peer is not allowed.
	 */
	simulateInbound(opts: {
		channel: string;
		accountId?: string;
		peer: string;
		text: string;
	}): Promise<string | null>;
	/** Wait for all per-peer prompt queues to finish. */
	waitForIdle(): Promise<void>;
}

export function createHarveyApp(cfg: HarveyAppConfig): HarveyApp {
	// Build agent map: use _agentInstances override for testing, otherwise createAgent().
	const agents = new Map<string, AgentLike>();
	for (const ac of cfg.agents) {
		const override = cfg._agentInstances?.[ac.id];
		if (override) {
			agents.set(ac.id, override);
		} else {
			// createAgent() returns Pi's Agent; cast to AgentLike (structural subset).
			agents.set(ac.id, createAgent({
				config: ac,
				provider: cfg.providers.main.provider,
				model: cfg.providers.main.model,
				apiKey: cfg.providers.main.apiKey,
				piModelOverride: cfg.providers.main.piModelOverride,
			}) as AgentLike);
		}
	}

	const queue = new PromptQueueManager(10);

	const registry = new CommandRegistry();
	registry.register(helpCommand(registry));
	registry.register(stopCommand);

	const restoredSessions = new Set<string>();
	let channelStopFns: Array<() => Promise<void>> = [];

	async function handleMessage(msg: ChannelMessage): Promise<string | null> {
		const agentId = resolveAgentId(
			{ channel: msg.channel, accountId: msg.accountId, peer: msg.peer.id },
			cfg.bindings as Parameters<typeof resolveAgentId>[1],
			cfg.defaultAgentId,
		);
		if (!agentId) return null;

		const agent = agents.get(agentId);
		const agentCfg = cfg.agents.find((a) => a.id === agentId);
		if (!agent || !agentCfg) return null;

		const peerId = msg.peer.id;
		const sessionKey = `${agentId}::${peerId}`;

		if (!restoredSessions.has(sessionKey)) {
			restoredSessions.add(sessionKey);
			const maxInMemory = agentCfg.session?.maxInMemoryMessages ?? 100;
			const recent = await loadRecentMessages(agentId, peerId, maxInMemory);
			restoreSession(agent, recent);
		}

		const parsed = registry.parse(msg.text);
		if (parsed) {
			const cmd = registry.find(parsed.name);
			if (!cmd) return "Unknown command. /help to list.";
			let cmdReply = "";
			await cmd.execute({
				agentId,
				agent,
				channelMsg: msg,
				send: async (t) => { cmdReply = t; },
				args: parsed.args,
			});
			return cmdReply || null;
		}

		return queue.enqueue(agentId, peerId, async () => {
			await appendJsonl(agentId, peerId, {
				role: "user",
				content: msg.text,
				timestamp: msg.receivedAt,
			});

			const replyText = await runTurn(agent, msg.text);

			const last = getLastAssistantMessage(agent);
			if (last) {
				await appendJsonl(agentId, peerId, last);
			}

			await incrementTurnCount(agentId, peerId);
			return replyText || null;
		});
	}

	return {
		async start(channels) {
			for (const ch of channels) {
				await ch.start(async (msg) => { await handleMessage(msg); });
				channelStopFns.push(() => ch.stop());
			}
		},

		async stop() {
			await Promise.all(channelStopFns.map((fn) => fn()));
			channelStopFns = [];
		},

		handleMessage,

		async simulateInbound(opts) {
			const msg: ChannelMessage = {
				channel: opts.channel,
				accountId: opts.accountId ?? "default",
				peer: { kind: "direct", id: opts.peer },
				text: opts.text,
				receivedAt: Date.now(),
			};
			return handleMessage(msg);
		},

		async waitForIdle() {
			await queue.waitForIdle();
		},
	};
}
