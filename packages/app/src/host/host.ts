// borrow-from: openclaw/src/host/host.ts (config load + channel wire); dropped: discord/feishu (phase 6)
// Phase 3: multi-agent routing via bindings, lazy AgentManager, new commands.ts API
import {
	createAgent,
	getLastAssistantMessage,
	handleHelp,
	handleNew,
	handleRename,
	handleStop,
	handleUndo,
	handleUnknownCommand,
	type CommandContext,
	PromptQueueManager,
	restoreSession,
	runTurn,
} from "@harvey-agent/agent";
import {
	appendJsonl,
	type ChannelMessage,
	incrementTurnCount,
	loadConfig,
	loadRecentMessages,
	paths,
	route,
} from "@harvey-agent/lib";
import type { Agent } from "@harvey-agent/agent";
import { Telegraf } from "telegraf";
import { TelegramChannel } from "../channels/telegram.js";

function parseSlash(text: string): { name: string; args: string[] } | null {
	if (!text.startsWith("/")) return null;
	const parts = text.slice(1).split(/\s+/);
	return { name: parts[0].toLowerCase(), args: parts.slice(1) };
}

export async function startHost(): Promise<void> {
	const cfg = loadConfig();

	const apiKey = process.env[cfg.providers.main.apiKeyEnv];
	if (!apiKey) {
		console.error(`harvey: missing env var ${cfg.providers.main.apiKeyEnv}`);
		process.exit(1);
	}

	const queue = new PromptQueueManager(10);

	// lazy agent cache
	const agents = new Map<string, Agent>();
	function getAgent(agentId: string): Agent {
		let a = agents.get(agentId);
		if (!a) {
			const ac = cfg.agents.find((x) => x.id === agentId);
			if (!ac) throw new Error(`unknown agent: ${agentId}`);
			a = createAgent({
				config: ac,
				provider: cfg.providers.main.provider,
				model: cfg.providers.main.model,
				apiKey: apiKey as string,
			});
			agents.set(agentId, a);
		}
		return a;
	}

	// lazy session restore cache — key = "agentId::peerId"
	const restored = new Set<string>();
	async function ensureRestored(agentId: string, peerId: string): Promise<void> {
		const k = `${agentId}::${peerId}`;
		if (restored.has(k)) return;
		restored.add(k);
		const ac = cfg.agents.find((x) => x.id === agentId);
		const maxIn = ac?.session?.maxInMemoryMessages ?? 100;
		const recent = await loadRecentMessages(agentId, peerId, maxIn);
		restoreSession(getAgent(agentId), recent);
	}

	const tgAccounts = cfg.channels.telegram?.accounts;
	const tgCfg = tgAccounts?.default;
	if (!tgCfg) {
		console.error("harvey: requires channels.telegram.accounts.default");
		process.exit(1);
	}
	const botToken = process.env[tgCfg.botTokenEnv];
	if (!botToken) {
		console.error(`harvey: missing env var ${tgCfg.botTokenEnv}`);
		process.exit(1);
	}

	const bot = new Telegraf(botToken);
	const channel = new TelegramChannel(
		{ accountId: "default", botToken, allowFrom: tgCfg.allowFrom ?? [] },
		bot,
	);

	await channel.start(async (msg: ChannelMessage) => {
		const agentId = route(
			{ channel: msg.channel, accountId: msg.accountId, peer: msg.peer.id },
			cfg.bindings as any,
		) ?? cfg.defaultAgentId ?? cfg.agents[0]?.id;

		if (!agentId) {
			console.warn(`harvey: no binding match for ${msg.peer.id}`);
			return;
		}

		await ensureRestored(agentId, msg.peer.id);
		const agent = getAgent(agentId);

		const parsed = parseSlash(msg.text);
		if (parsed) {
			const ctx: CommandContext = {
				agentId,
				peer: msg.peer.id,
				sessionDir: paths.sessionsDir(agentId),
				args: parsed.args,
				send: (t) => channel.send(msg.peer, t),
				abortCurrentRun: () => agent.abort(),
				getMessages: () => (agent.state as any).messages ?? [],
			};
			switch (parsed.name) {
				case "help": await handleHelp(ctx); break;
				case "stop": await handleStop(ctx); break;
				case "new": await handleNew(ctx); break;
				case "undo": await handleUndo(ctx); break;
				case "rename": await handleRename(ctx); break;
				default: await handleUnknownCommand(ctx);
			}
			return;
		}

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
				await channel.send(msg.peer, "Sorry, something went wrong.");
				return;
			}

			if (replyText) await channel.send(msg.peer, replyText);

			const last = getLastAssistantMessage(agent);
			if (last) await appendJsonl(agentId, msg.peer.id, last);

			await incrementTurnCount(agentId, msg.peer.id);
		});
	});

	console.log(`harvey: started — agents=${cfg.agents.map((a) => a.id).join(",")}`);

	process.on("SIGINT", async () => {
		console.log("\nharvey: shutting down...");
		await channel.stop();
		process.exit(0);
	});
}
