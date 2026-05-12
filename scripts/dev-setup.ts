#!/usr/bin/env -S npx tsx
// dev-setup: bootstrap ~/.harvey-agent/ config and .env for local development.
// Run once before the first `harvey start` or `harvey doctor`.
// All values can be overridden by editing the generated files afterwards.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getModels } from "@earendil-works/pi-ai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const HARVEY_HOME = process.env.HARVEY_HOME ?? join(homedir(), ".harvey-agent");

// Curated provider list; order determines the default (item 1 = minimax).
const CURATED_PROVIDERS = [
	{ name: "minimax",    defaultKeyEnv: "MINIMAX_API_KEY" },
	{ name: "minimax-cn", defaultKeyEnv: "MINIMAX_API_KEY" },
	{ name: "openai",     defaultKeyEnv: "OPENAI_API_KEY" },
	{ name: "anthropic",  defaultKeyEnv: "ANTHROPIC_API_KEY" },
	{ name: "google",     defaultKeyEnv: "GEMINI_API_KEY" },
	{ name: "groq",       defaultKeyEnv: "GROQ_API_KEY" },
	{ name: "deepseek",   defaultKeyEnv: "DEEPSEEK_API_KEY" },
	{ name: "mistral",    defaultKeyEnv: "MISTRAL_API_KEY" },
	{ name: "xai",        defaultKeyEnv: "XAI_API_KEY" },
	{ name: "openrouter", defaultKeyEnv: "OPENROUTER_API_KEY" },
] as const;

// In piped/non-TTY mode readline closes after processing all buffered input,
// so sequential rl.question() calls fail to register their listeners in time.
// Pre-buffer all lines upfront and replay them for each question.
async function makeAsker(): Promise<(question: string) => Promise<string>> {
	if (process.stdin.isTTY) {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		return (q) => new Promise((resolve) => rl.question(q, (answer) => { resolve(answer); }));
	}
	const lines: string[] = [];
	await new Promise<void>((resolve) => {
		const rl = createInterface({ input: process.stdin });
		rl.on("line", (l) => lines.push(l));
		rl.on("close", resolve);
	});
	let idx = 0;
	return (q) => {
		process.stdout.write(q);
		return Promise.resolve(lines[idx++] ?? "");
	};
}

function ensureDir(p: string): void {
	mkdirSync(p, { recursive: true });
}

function writeIfAbsent(file: string, content: string, label: string): void {
	if (existsSync(file)) {
		console.log(`  skipped ${label} (already exists)`);
	} else {
		writeFileSync(file, content, "utf8");
		console.log(`  wrote   ${label}`);
	}
}

// Show a numbered list and return the selected item. Empty input or out-of-range -> default (index 0).
async function selectFromList<T>(
	ask: (q: string) => Promise<string>,
	items: T[],
	display: (item: T) => string,
	defaultIdx = 0,
): Promise<T> {
	items.forEach((item, i) => {
		const marker = i === defaultIdx ? " <- default" : "";
		process.stdout.write(`  ${String(i + 1).padStart(2)}) ${display(item)}${marker}\n`);
	});
	const raw = (await ask(`  Select [${defaultIdx + 1}]: `)).trim();
	if (raw === "") return items[defaultIdx];
	const n = parseInt(raw, 10);
	if (!Number.isNaN(n) && n >= 1 && n <= items.length) return items[n - 1];
	// Also accept exact string match (useful for scripting / tests passing the name directly).
	const byName = items.find((item) => display(item) === raw);
	return byName ?? items[defaultIdx];
}

// Try to fetch model IDs from the provider's /v1/models endpoint.
// Returns null on any failure (network error, auth error, unexpected format).
async function fetchLiveModelIds(baseUrl: string, apiType: string, apiKey: string): Promise<string[] | null> {
	const url = `${baseUrl}/v1/models`;
	const headers: Record<string, string> = {};
	if (apiType === "anthropic-messages") {
		headers["x-api-key"] = apiKey;
		headers["anthropic-version"] = "2023-06-01";
	} else {
		headers["Authorization"] = `Bearer ${apiKey}`;
	}
	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 8000);
		const resp = await fetch(url, { headers, signal: controller.signal });
		clearTimeout(timer);
		if (!resp.ok) return null;
		const data = (await resp.json()) as { data?: { id: string }[]; models?: { id: string }[] };
		const list = data.data ?? data.models ?? [];
		const ids = list.map((m) => m.id).filter(Boolean);
		return ids.length > 0 ? ids : null;
	} catch {
		return null;
	}
}

// Build model selection list for a provider. Tries live fetch if apiKey is provided;
// falls back to Pi's bundled list; final fallback is free-text entry.
async function pickModel(
	ask: (q: string) => Promise<string>,
	providerName: string,
	apiKey: string,
): Promise<string> {
	const piModels = getModels(providerName as Parameters<typeof getModels>[0]);
	let modelIds: string[] = piModels.map((m) => m.id);

	if (apiKey) {
		const firstModel = piModels[0];
		if (firstModel) {
			process.stdout.write("  Fetching model list from provider API... ");
			const live = await fetchLiveModelIds(firstModel.baseUrl, firstModel.api, apiKey);
			if (live) {
				modelIds = live;
				process.stdout.write(`OK ${live.length} models\n`);
			} else {
				process.stdout.write("failed, falling back to bundled list\n");
			}
		}
	}

	if (modelIds.length === 0) {
		return (await ask("  Model ID (free text): ")).trim();
	}

	console.log("\nAvailable models:");
	return selectFromList(ask, modelIds, (id) => id);
}

async function main() {
	console.log("harvey dev-setup");
	console.log(`home: ${HARVEY_HOME}\n`);

	const ask = await makeAsker();

	// agent ID
	const agentId = (await ask("Agent ID [harvey]: ")).trim() || "harvey";

	// provider selection
	console.log("\nLLM provider:");
	const selectedProvider = await selectFromList(ask, [...CURATED_PROVIDERS], (p) => p.name);
	const provider = selectedProvider.name;

	// API key env var
	const apiKeyEnvDefault = selectedProvider.defaultKeyEnv;
	const apiKeyEnv =
		(await ask(`\nAPI key env var [${apiKeyEnvDefault}]: `)).trim() || apiKeyEnvDefault;

	// optional API key value (only for model fetching, never stored)
	const apiKeyValue = (
		await ask("API key value (to fetch live models; Enter to skip): ")
	).trim();

	// model selection
	const model = await pickModel(ask, provider, apiKeyValue);

	// bot token env var
	const botTokenEnv =
		(await ask("\nTelegram bot token env [TELEGRAM_BOT_TOKEN]: ")).trim() ||
		"TELEGRAM_BOT_TOKEN";

	// allowFrom
	const allowFromRaw = await ask(
		"Telegram peer IDs to allow (comma-sep, e.g. tg:123456): ",
	);
	const allowFrom = allowFromRaw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);

	// create directory structure
	console.log("\ncreating directories...");
	ensureDir(HARVEY_HOME);
	ensureDir(join(HARVEY_HOME, "agents", agentId, "workspace"));
	ensureDir(join(HARVEY_HOME, "agents", agentId, "sessions"));
	ensureDir(join(HARVEY_HOME, "logs"));
	ensureDir(join(HARVEY_HOME, "core"));

	// config.json
	const config = {
		version: 1,
		defaultAgentId: agentId,
		providers: {
			main: { provider, model, apiKeyEnv },
		},
		agents: [
			{
				id: agentId,
				workspace: join(HARVEY_HOME, "agents", agentId, "workspace"),
				tools: { allow: ["remember", "search_memory"] },
				memory: {
					nudgeEnabled: false,
					coreMemoryByteCap: 32768,
					agentMemoryByteCap: 32768,
				},
				session: { maxInMemoryMessages: 100, maxLinesPerFile: 1000 },
			},
		],
		channels: {
			telegram: {
				accounts: {
					default: { botTokenEnv, allowFrom },
				},
			},
		},
		bindings: [{ agentId, match: { channel: "telegram", accountId: "default" } }],
	};

	console.log("writing files...");
	writeIfAbsent(
		join(HARVEY_HOME, "config.json"),
		JSON.stringify(config, null, 2) + "\n",
		"config.json",
	);

	// .env
	const envContent = [
		"# harvey-agent environment variables",
		"# harvey start / harvey doctor auto-load this file.",
		"# Shell-exported vars take priority over values here.",
		"",
		`${apiKeyEnv}=YOUR_API_KEY_HERE`,
		`${botTokenEnv}=YOUR_TELEGRAM_BOT_TOKEN_HERE`,
		"",
	].join("\n");

	writeIfAbsent(join(HARVEY_HOME, ".env"), envContent, ".env");

	// core/MEMORY.md
	writeIfAbsent(
		join(HARVEY_HOME, "core", "MEMORY.md"),
		"# Core Memory\n\n(shared facts across all agents)\n",
		"core/MEMORY.md",
	);

	// agents/<id>/workspace/SOUL.md
	writeIfAbsent(
		join(HARVEY_HOME, "agents", agentId, "workspace", "SOUL.md"),
		`# ${agentId}\n\nYou are a helpful personal assistant.\n`,
		`agents/${agentId}/workspace/SOUL.md`,
	);

	// run doctor
	console.log("\nrunning harvey doctor...\n");
	try {
		execSync(
			`npx tsx ${join(__dirname, "..", "packages", "app", "src", "bin", "harvey.ts")} doctor`,
			{
				stdio: "inherit",
				cwd: join(__dirname, ".."),
				env: process.env,
			},
		);
	} catch {
		console.log(
			"\n⚠ doctor reported issues (probably missing env vars). " +
				`Edit ${HARVEY_HOME}/.env and re-run: harvey doctor`,
		);
	}

	console.log(`\nSetup complete. Next steps:`);
	console.log(`  1. Edit ${HARVEY_HOME}/.env -- fill in real API key and bot token`);
	console.log(`  2. npx tsx packages/app/src/bin/harvey.ts doctor   # verify`);
	console.log(`  3. npx tsx packages/app/src/bin/harvey.ts start    # run`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
