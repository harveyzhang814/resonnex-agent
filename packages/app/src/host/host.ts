// borrow-from: openclaw/src/host/host.ts (config load + channel wire); dropped: multi-agent routing (phase 3), AgentManager
// Phase 1: hardcode first agent + first telegram account + first allowed peer
// Pi API: agent.subscribe() for AgentEvent stream; agent.prompt(text) returns Promise<void>;
//         agent.state.messages[] for transcript; assistant message content is TextContent[].
import type { AgentEvent } from "@earendil-works/pi-agent-core";
import { CommandRegistry, createAgent, helpCommand, PromptQueueManager, stopCommand } from "@harvey-agent/agent";
import {
	appendJsonl,
	type ChannelMessage,
	incrementTurnCount,
	loadConfig,
	loadRecentMessages,
} from "@harvey-agent/lib";
import { Telegraf } from "telegraf";
import { TelegramChannel } from "../channels/telegram.js";

export async function startHost(): Promise<void> {
	const cfg = loadConfig();

	const apiKey = process.env[cfg.providers.main.apiKeyEnv];
	if (!apiKey) {
		console.error(`harvey: missing env var ${cfg.providers.main.apiKeyEnv}`);
		process.exit(1);
	}

	// Phase 1: use first agent in config
	const agentCfg = cfg.agents[0];
	if (!agentCfg) {
		console.error("harvey: no agents in config");
		process.exit(1);
	}

	const agent = createAgent({
		config: agentCfg,
		provider: cfg.providers.main.provider,
		model: cfg.providers.main.model,
		apiKey,
	});

	// Restore session from jsonl for hardcoded peer
	const tgAccounts = cfg.channels.telegram?.accounts;
	const tgCfg = tgAccounts?.default;
	if (!tgCfg) {
		console.error("harvey: phase 1 requires channels.telegram.accounts.default");
		process.exit(1);
	}

	const allowFrom = tgCfg.allowFrom ?? [];
	if (allowFrom.length > 0) {
		const peer = allowFrom[0];
		const recent = await loadRecentMessages(agentCfg.id, peer, agentCfg.session?.maxInMemoryMessages ?? 100);
		if (recent.length > 0) {
			// Restore messages into agent state via the AgentState setter
			agent.state.messages = recent as any;
		}
	}

	const queue = new PromptQueueManager(10);
	const registry = new CommandRegistry();
	registry.register(helpCommand(registry));
	registry.register(stopCommand);

	const botToken = process.env[tgCfg.botTokenEnv];
	if (!botToken) {
		console.error(`harvey: missing env var ${tgCfg.botTokenEnv}`);
		process.exit(1);
	}

	const bot = new Telegraf(botToken);
	const channel = new TelegramChannel({ accountId: "default", botToken, allowFrom }, bot);

	await channel.start(async (msg: ChannelMessage) => {
		// slash intercept
		const parsed = registry.parse(msg.text);
		if (parsed) {
			const cmd = registry.find(parsed.name);
			if (!cmd) {
				await channel.send(msg.peer, "Unknown command. /help to list.");
				return;
			}
			await cmd.execute({
				agentId: agentCfg.id,
				agent,
				channelMsg: msg,
				send: (t) => channel.send(msg.peer, t),
				args: parsed.args,
			});
			return;
		}

		// normal prompt — serialize per peer
		await queue.enqueue(agentCfg.id, msg.peer.id, async () => {
			// persist user message
			await appendJsonl(agentCfg.id, msg.peer.id, {
				role: "user",
				content: msg.text,
				timestamp: msg.receivedAt,
			});

			// Collect the final assistant message via agent_end event.
			// Pi API: subscribe returns an unsubscribe fn; agent_end carries messages[].
			let replyText = "";
			const unsubscribe = agent.subscribe((event: AgentEvent) => {
				if (event.type === "agent_end") {
					const msgs = event.messages;
					// Find the last assistant message in this turn's output
					for (let i = msgs.length - 1; i >= 0; i--) {
						const m = msgs[i] as any;
						if (m.role === "assistant") {
							// content is (TextContent | ThinkingContent | ToolCall)[]
							const parts: string[] = [];
							for (const block of m.content ?? []) {
								if (block.type === "text" && typeof block.text === "string") {
									parts.push(block.text);
								}
							}
							replyText = parts.join("");
							break;
						}
					}
				}
			});

			try {
				await agent.prompt(msg.text);
			} catch (err) {
				unsubscribe();
				await channel.send(msg.peer, "Sorry, something went wrong.");
				throw err;
			}

			unsubscribe();

			if (replyText) {
				await channel.send(msg.peer, replyText);
				// persist assistant message
				await appendJsonl(agentCfg.id, msg.peer.id, {
					role: "assistant",
					content: replyText,
					timestamp: Date.now(),
				});
			}

			await incrementTurnCount(agentCfg.id, msg.peer.id);
		});
	});

	console.log(`harvey: started — agent=${agentCfg.id}`);

	process.on("SIGINT", async () => {
		console.log("\nharvey: shutting down...");
		await channel.stop();
		process.exit(0);
	});
}
