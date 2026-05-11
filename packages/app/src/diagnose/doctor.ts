// borrow-from: openclaw/src/cli/doctor.ts (structured diagnose); dropped: full provider ping (needs real API call)
import { ConfigLoadError, loadConfig, paths } from "@harvey-agent/lib";

export async function runDoctor(): Promise<void> {
	let allOk = true;

	// 1. Node version
	const nodeVersion = process.versions.node;
	const nodeOk = Number.parseInt(nodeVersion.split(".")[0], 10) >= 20;
	console.log(`node:        ${nodeVersion} ${nodeOk ? "✓" : "✗ (need >= 20)"}`);
	if (!nodeOk) allOk = false;

	// 2. Config file + schema
	let cfg: ReturnType<typeof loadConfig> | null = null;
	try {
		cfg = loadConfig();
		console.log(`config:      ${paths.configFile()} ✓`);
	} catch (err) {
		if (err instanceof ConfigLoadError) {
			console.log(`config:      ✗ ${err.message}`);
		} else {
			console.log(`config:      ✗ unexpected error`);
		}
		allOk = false;
	}

	// 3. Env vars (from config)
	if (cfg) {
		const envVars: string[] = [cfg.providers.main.apiKeyEnv];
		const tgAccounts = cfg.channels.telegram?.accounts ?? {};
		for (const acc of Object.values(tgAccounts)) {
			envVars.push(acc.botTokenEnv);
		}
		const missing = envVars.filter((v) => !process.env[v]);
		if (missing.length === 0) {
			console.log(`env vars:    ✓ (${envVars.join(", ")})`);
		} else {
			console.log(`env vars:    ✗ missing: ${missing.join(", ")}`);
			allOk = false;
		}
	} else {
		console.log(`env vars:    skipped (config failed)`);
	}

	// 4. Telegram bot token (getMe ping) — requires real network, marked as skip in automated tests
	if (cfg) {
		const tgAccounts = cfg.channels.telegram?.accounts ?? {};
		const tokens = Object.values(tgAccounts)
			.map((a) => process.env[a.botTokenEnv])
			.filter(Boolean) as string[];
		if (tokens.length > 0) {
			try {
				const { Telegraf } = await import("telegraf");
				const bot = new Telegraf(tokens[0]);
				const me = await bot.telegram.getMe();
				console.log(`telegram:    @${me.username} ✓`);
			} catch {
				console.log(`telegram:    ✗ getMe failed — check TELEGRAM_BOT_TOKEN`);
				allOk = false;
			}
		} else {
			console.log(`telegram:    skipped (no token in env)`);
		}
	} else {
		console.log(`telegram:    skipped (config failed)`);
	}

	// 5. Provider API key (existence only, no network call in doctor)
	if (cfg) {
		const apiKey = process.env[cfg.providers.main.apiKeyEnv];
		if (apiKey) {
			console.log(`provider:    ${cfg.providers.main.provider}/${cfg.providers.main.model} key present ✓`);
		} else {
			console.log(`provider:    ✗ ${cfg.providers.main.apiKeyEnv} not set`);
			allOk = false;
		}
	} else {
		console.log(`provider:    skipped (config failed)`);
	}

	if (!allOk) process.exit(1);
}
