// borrow-from: openclaw/src/host/host.ts (config load + channel wire)
// Phase 3: AgentManager + router; all session commands registered.
// dropped: guild routing, multi-channel fan-out
// Pi API: all Pi types encapsulated in @harvey-agent/agent; host has zero Pi imports.
import {
	CommandRegistry,
	createReflectionQueue,
	createReflectionTaskRunner,
	createWriteCandidateTool,
	getLastAssistantMessage,
	helpCommand,
	newCommand,
	PromptQueueManager,
	REFLECTION_SOUL,
	renameCommand,
	restoreSession,
	runTurn,
	stopCommand,
	synthesizeDanglingToolResults,
	undoCommand,
} from "@harvey-agent/agent";
import {
	appendJsonl,
	type ChannelMessage,
	incrementTurnCount,
	loadConfig,
	loadRecentMessages,
	route,
} from "@harvey-agent/lib";
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel, streamSimple } from "@earendil-works/pi-ai";
import { Telegraf } from "telegraf";
import { TelegramChannel } from "../channels/telegram.js";
import { AgentManager } from "./agent-manager.js";

export async function startHost(): Promise<void> {
	const cfg = loadConfig();

	const apiKey = process.env[cfg.providers.main.apiKeyEnv];
	if (!apiKey) {
		console.error(`harvey: missing env var ${cfg.providers.main.apiKeyEnv}`);
		process.exit(1);
	}

	if (!cfg.agents.length) {
		console.error("harvey: no agents in config");
		process.exit(1);
	}

	const agentManager = new AgentManager(cfg.agents, {
		provider: cfg.providers.main.provider,
		model: cfg.providers.main.model,
		apiKey,
	});

	const queue = new PromptQueueManager(10);

	// Reflection queue — optional; only created if reflection config is present
	const reflCfg = cfg.reflection?.enabled ? cfg.providers.reflection ?? cfg.providers.main : null;
	const reflApiKey = reflCfg ? process.env[reflCfg.apiKeyEnv] : undefined;
	const reflectionQueue = reflCfg && reflApiKey
		? createReflectionQueue({
				concurrency: cfg.reflection?.queueConcurrency ?? 1,
				runReflectionTask: createReflectionTaskRunner((task) =>
					new Agent({
						streamFn: streamSimple,
						getApiKey: (p) => (p === reflCfg.provider ? reflApiKey : undefined),
						// eslint-disable-next-line @typescript-eslint/no-explicit-any
						initialState: { systemPrompt: REFLECTION_SOUL, model: getModel(reflCfg.provider as any, reflCfg.model as any),
							tools: [createWriteCandidateTool(task.agentId, task.sessionId)] },
						steeringMode: "one-at-a-time",
						followUpMode: "one-at-a-time",
					})
				),
				onFailure: ({ agentId, consecutiveFailures }) => {
					console.error(`harvey: reflection failure — agent=${agentId} consecutive=${consecutiveFailures}`);
				},
			})
		: null;

	const registry = new CommandRegistry();
	registry.register(helpCommand(registry));
	registry.register(stopCommand);
	registry.register(newCommand);
	registry.register(undoCommand);
	registry.register(renameCommand);

	const tgAccounts = cfg.channels.telegram?.accounts;
	if (!tgAccounts) {
		console.error("harvey: no telegram accounts in config");
		process.exit(1);
	}

	const channels: TelegramChannel[] = [];

	for (const [accountId, tgCfg] of Object.entries(tgAccounts)) {
		const botToken = process.env[tgCfg.botTokenEnv];
		if (!botToken) {
			console.error(`harvey: missing env var ${tgCfg.botTokenEnv}`);
			process.exit(1);
		}

		const allowFrom = tgCfg.allowFrom ?? [];
		const bot = new Telegraf(botToken);
		const channel = new TelegramChannel({ accountId, botToken, allowFrom }, bot);
		channels.push(channel);

		await channel.start(async (msg: ChannelMessage) => {
			const agentId = route(
				{ channel: msg.channel, accountId: msg.accountId, peer: msg.peer.id },
				cfg.bindings,
			);
			if (!agentId) return; // no binding matched

			const agentCfg = cfg.agents.find((c) => c.id === agentId);
			if (!agentCfg) return;

			const agent = agentManager.get(agentId);
			await agentManager.ensureSessionRestored(agentId, msg.peer.id);

			const send = (text: string) => channel.send(msg.peer, text);

			// slash intercept — runs immediately, not queued
			const parsed = registry.parse(msg.text);
			if (parsed) {
				const cmd = registry.find(parsed.name);
				if (!cmd) { await send("Unknown command. /help to list."); return; }
				await cmd.execute({ agentId, agent, channelMsg: msg, send, args: parsed.args });
				return;
			}

			// normal prompt — serialised per (agentId, peer)
			try {
				await queue.enqueue(agentId, msg.peer.id, async () => {
					await appendJsonl(agentId, msg.peer.id, {
						role: "user",
						content: msg.text,
						timestamp: msg.receivedAt,
					});

					let replyText = "";
					try {
						replyText = await runTurn(agent, msg.text);
					} catch {
						await send("Sorry, something went wrong.");
						return;
					}

					const synths = synthesizeDanglingToolResults(agent);
					for (const s of synths) await appendJsonl(agentId, msg.peer.id, s);

					if (replyText) await send(replyText);

					const last = getLastAssistantMessage(agent);
					if (last) await appendJsonl(agentId, msg.peer.id, last);

					await incrementTurnCount(agentId, msg.peer.id);

					// Enqueue reflection synchronously (fire-and-forget — must NOT await)
					if (reflectionQueue) {
						const snapshot = JSON.parse(JSON.stringify(agent.state.messages));
						reflectionQueue.enqueue(
							{ agentId, sessionId: msg.peer.id, messageSnapshot: snapshot, dedupKey: msg.peer.id },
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
		});
	}

	console.log(`harvey: started — agents=${cfg.agents.map((a) => a.id).join(",")}`);

	process.on("SIGINT", async () => {
		console.log("\nharvey: shutting down...");
		await Promise.all(channels.map((c) => c.stop()));
		process.exit(0);
	});
}
