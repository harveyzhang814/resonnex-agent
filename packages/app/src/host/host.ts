// borrow-from: openclaw/src/host/host.ts (config load + channel wire); dropped: multi-agent routing (phase 3)
// Phase 1: thin production entry-point — loads config from file, wires Telegram, delegates to createHarveyApp().
import { loadConfig } from "@harvey-agent/lib";
import { Telegraf } from "telegraf";
import { TelegramChannel } from "../channels/telegram.js";
import { createHarveyApp } from "./app.js";

export async function startHost(): Promise<void> {
	const cfg = loadConfig();

	const apiKey = process.env[cfg.providers.main.apiKeyEnv];
	if (!apiKey) {
		console.error(`harvey: missing env var ${cfg.providers.main.apiKeyEnv}`);
		process.exit(1);
	}

	const tgAccounts = cfg.channels.telegram?.accounts;
	const tgCfg = tgAccounts?.default;
	if (!tgCfg) {
		console.error("harvey: phase 1 requires channels.telegram.accounts.default");
		process.exit(1);
	}

	const botToken = process.env[tgCfg.botTokenEnv];
	if (!botToken) {
		console.error(`harvey: missing env var ${tgCfg.botTokenEnv}`);
		process.exit(1);
	}

	const app = createHarveyApp({
		agents: cfg.agents,
		providers: {
			main: {
				provider: cfg.providers.main.provider,
				model: cfg.providers.main.model,
				apiKey,
			},
		},
		bindings: cfg.bindings,
		defaultAgentId: cfg.defaultAgentId,
	});

	const bot = new Telegraf(botToken);
	const channel = new TelegramChannel(
		{ accountId: "default", botToken, allowFrom: tgCfg.allowFrom ?? [] },
		bot,
	);

	await app.start([channel]);

	console.log(`harvey: started — agents=${cfg.agents.map((a) => a.id).join(",")}`);

	process.on("SIGINT", async () => {
		console.log("\nharvey: shutting down...");
		await app.stop();
		process.exit(0);
	});
}
