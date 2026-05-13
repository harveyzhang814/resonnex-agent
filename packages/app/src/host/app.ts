// borrow-from: none (P1 testable app factory; host.ts was Telegram-coupled)
// dropped: multi-agent routing (P3), AgentManager, channel adapter wiring
import {
	CommandRegistry,
	getLastAssistantMessage,
	helpCommand,
	newCommand,
	PromptQueueManager,
	renameCommand,
	restoreSession,
	runTurn,
	stopCommand,
	synthesizeDanglingToolResults,
	undoCommand,
} from "@harvey-agent/agent";
import type { Agent, ReflectionQueue } from "@harvey-agent/agent";
import {
	appendJsonl,
	type AgentConfig,
	type ChannelMessage,
	incrementTurnCount,
	loadRecentMessages,
} from "@harvey-agent/lib";

export interface HarveyAppConfig {
	agentId: string;
	agentConfig: AgentConfig;
	agent: Agent;
	allowFrom?: string[];
	/** Optional reflection queue — when set, enqueues a reflection task after each successful turn. */
	reflectionQueue?: ReflectionQueue;
}

export interface HarveyApp {
	/** Inject a message directly (used by tests and stub channel). Returns first reply or null. */
	simulateInbound(opts: {
		peer: string;
		text: string;
		channel?: string;
		accountId?: string;
	}): Promise<string | null>;
	/** Process a ChannelMessage through the queue (production use). */
	processMessage(msg: ChannelMessage): Promise<string | null>;
	/** Wait until all queued turns finish. */
	waitForIdle(): Promise<void>;
	/** Register a listener that fires for every outbound reply. */
	onReply(cb: (evt: { peer: string; text: string }) => void): void;
	/** Restore session history from JSONL into agent state (call once at startup). */
	restoreSessionForPeer(peerId: string): Promise<void>;
	stop(): void;
}

export function createHarveyApp(config: HarveyAppConfig): HarveyApp {
	const { agentId, agentConfig, agent } = config;
	const queue = new PromptQueueManager(10);
	const registry = new CommandRegistry();
	registry.register(helpCommand(registry));
	registry.register(stopCommand);
	registry.register(newCommand);
	registry.register(undoCommand);
	registry.register(renameCommand);

	const replyListeners: Array<(evt: { peer: string; text: string }) => void> = [];

	function emit(peer: string, text: string): void {
		for (const cb of replyListeners) cb({ peer, text });
	}

	async function processMessage(msg: ChannelMessage): Promise<string | null> {
		// allowFrom filter
		if (config.allowFrom && config.allowFrom.length > 0) {
			if (!config.allowFrom.includes(msg.peer.id)) return null;
		}

		const replies: string[] = [];
		const send = async (text: string): Promise<void> => {
			replies.push(text);
			emit(msg.peer.id, text);
		};

		// Slash command dispatch (not queued — runs immediately)
		const parsed = registry.parse(msg.text);
		if (parsed) {
			const cmd = registry.find(parsed.name);
			if (cmd) {
				await cmd.execute({ agentId, agent, channelMsg: msg, send, args: parsed.args });
			} else {
				await send("Unknown command. /help to list.");
			}
			return replies[replies.length - 1] ?? null;
		}

		// Normal prompt — serialised per (agentId, peer)
		try {
			await queue.enqueue(agentId, msg.peer.id, async () => {
				await appendJsonl(agentId, msg.peer.id, {
					role: "user",
					content: msg.text,
					timestamp: msg.receivedAt,
				});

				let reply = "";
				try {
					reply = await runTurn(agent, msg.text);
				} catch {
					await send("Sorry, something went wrong.");
					return;
				}

				// Synthesize toolResult stubs for any tool calls that were mid-flight during abort
				const synths = synthesizeDanglingToolResults(agent);
				for (const s of synths) {
					await appendJsonl(agentId, msg.peer.id, s);
				}

				if (reply) {
					await send(reply);
				}

				const last = getLastAssistantMessage(agent);
				if (last) {
					await appendJsonl(agentId, msg.peer.id, last);
				}

				await incrementTurnCount(agentId, msg.peer.id);

				// Enqueue reflection synchronously (fire-and-forget — must NOT await to avoid deadlock)
				if (config.reflectionQueue) {
					const snapshot = JSON.parse(JSON.stringify(agent.state.messages));
					config.reflectionQueue.enqueue(
						{
							agentId,
							sessionId: msg.peer.id,
							messageSnapshot: snapshot,
							dedupKey: msg.peer.id,
						},
						{ isAborting: false },
					);
				}
			});
		} catch (err) {
			if (err instanceof Error && err.message.includes("queue full")) {
				await send("还在处理之前的消息，请稍候...");
			} else {
				throw err;
			}
		}

		return replies[replies.length - 1] ?? null;
	}

	return {
		processMessage,

		simulateInbound(opts) {
			const msg: ChannelMessage = {
				channel: opts.channel ?? "stub",
				accountId: opts.accountId ?? "default",
				peer: { kind: "direct", id: opts.peer },
				text: opts.text,
				receivedAt: Date.now(),
			};
			return processMessage(msg);
		},

		async waitForIdle() {
			await queue.waitForIdle();
		},

		onReply(cb) {
			replyListeners.push(cb);
		},

		async restoreSessionForPeer(peerId: string) {
			const max = agentConfig.session?.maxInMemoryMessages ?? 100;
			const recent = await loadRecentMessages(agentId, peerId, max);
			restoreSession(agent, recent);
		},

		stop() {
			// No-op for P1; future: agent.abort() + channel.stop()
		},
	};
}
