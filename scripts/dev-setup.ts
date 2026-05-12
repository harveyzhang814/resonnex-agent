#!/usr/bin/env -S npx tsx
// dev-setup: bootstrap ~/.harvey-agent/ config and .env for local development.
// Run once before the first `harvey start` or `harvey doctor`.
// All values can be overridden by editing the generated files afterwards.
// Interaction model: @clack/prompts (TTY) | readline numbered list (non-TTY/pipe).
// Ref: hermes-agent/hermes_cli/setup.py + curses_ui.py — arrow-key select in TTY,
//      numbered fallback in non-TTY. Omits curses custom rendering (clack handles it).
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getModels } from "@earendil-works/pi-ai";
import { cancel, intro, isCancel, outro, select, text } from "@clack/prompts";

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

function isTTY(): boolean {
	return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

function checkCancel<T>(value: T | symbol): T {
	if (isCancel(value)) {
		cancel("Setup cancelled.");
		process.exit(0);
	}
	return value as T;
}

// ── TTY helpers (use @clack/prompts) ─────────────────────────────────────────

async function ttyAsk(message: string, defaultValue = ""): Promise<string> {
	const result = await text({
		message,
		defaultValue: defaultValue || undefined,
		placeholder: defaultValue || undefined,
	});
	return checkCancel(result) as string;
}

async function ttySelect<T>(
	message: string,
	items: T[],
	display: (item: T) => string,
	defaultIdx = 0,
): Promise<T> {
	const result = await select({
		message,
		options: items.map((item, i) => ({ value: i, label: display(item) })),
		initialValue: defaultIdx,
	});
	return items[checkCancel(result) as number];
}

// ── non-TTY helpers (readline + numbered list) ────────────────────────────────

// In piped/non-TTY mode readline closes after processing all buffered input,
// so sequential rl.question() calls fail to register their listeners in time.
// Pre-buffer all lines upfront and replay them for each question.
async function makePipedAsker(): Promise<(question: string) => Promise<string>> {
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

// Show a numbered list and return the selected item. Empty input or out-of-range -> default.
async function pipeSelect<T>(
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

// ─────────────────────────────────────────────────────────────────────────────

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

// ── shared config write ───────────────────────────────────────────────────────

async function writeConfig(opts: {
	agentId: string;
	provider: string;
	model: string;
	apiKeyEnv: string;
	botTokenEnv: string;
	allowFrom: string[];
}) {
	const { agentId, provider, model, apiKeyEnv, botTokenEnv, allowFrom } = opts;

	console.log("\ncreating directories...");
	ensureDir(HARVEY_HOME);
	ensureDir(join(HARVEY_HOME, "agents", agentId, "workspace"));
	ensureDir(join(HARVEY_HOME, "agents", agentId, "sessions"));
	ensureDir(join(HARVEY_HOME, "logs"));
	ensureDir(join(HARVEY_HOME, "core"));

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

	writeIfAbsent(
		join(HARVEY_HOME, "core", "MEMORY.md"),
		"# Core Memory\n\n(shared facts across all agents)\n",
		"core/MEMORY.md",
	);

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
}

// ── TTY interactive flow ──────────────────────────────────────────────────────

async function runTTY() {
	intro("harvey dev-setup");
	console.log(`home: ${HARVEY_HOME}\n`);

	const agentId = (await ttyAsk("Agent ID", "harvey")) || "harvey";

	const selectedProvider = await ttySelect(
		"LLM provider",
		[...CURATED_PROVIDERS],
		(p) => p.name,
	);
	const provider = selectedProvider.name;
	const apiKeyEnvDefault = selectedProvider.defaultKeyEnv;

	const apiKeyEnv = (await ttyAsk(`API key env var`, apiKeyEnvDefault)) || apiKeyEnvDefault;

	const apiKeyValue = (await ttyAsk("API key value (to fetch live models; Enter to skip)")).trim();

	const piModels = getModels(provider as Parameters<typeof getModels>[0]);
	let modelIds: string[] = piModels.map((m) => m.id);
	if (apiKeyValue) {
		const firstModel = piModels[0];
		if (firstModel) {
			process.stdout.write("  Fetching model list from provider API... ");
			const live = await fetchLiveModelIds(firstModel.baseUrl, firstModel.api, apiKeyValue);
			if (live) {
				modelIds = live;
				process.stdout.write(`OK ${live.length} models\n`);
			} else {
				process.stdout.write("failed, falling back to bundled list\n");
			}
		}
	}

	let model: string;
	if (modelIds.length === 0) {
		model = await ttyAsk("Model ID (free text)");
	} else {
		const modelIdx = checkCancel(await select({
			message: "Model",
			options: modelIds.map((id, i) => ({ value: i, label: id })),
			initialValue: 0,
		})) as number;
		model = modelIds[modelIdx];
	}

	const botTokenEnv = (await ttyAsk("Telegram bot token env", "TELEGRAM_BOT_TOKEN")) || "TELEGRAM_BOT_TOKEN";

	const allowFromRaw = await ttyAsk("Telegram peer IDs to allow (comma-sep, e.g. tg:123456)");
	const allowFrom = allowFromRaw.split(",").map((s) => s.trim()).filter(Boolean);

	await writeConfig({ agentId, provider, model, apiKeyEnv, botTokenEnv, allowFrom });

	outro("Setup complete!");
	console.log(`\n  1. Edit ${HARVEY_HOME}/.env -- fill in real API key and bot token`);
	console.log(`  2. npx tsx packages/app/src/bin/harvey.ts doctor   # verify`);
	console.log(`  3. npx tsx packages/app/src/bin/harvey.ts start    # run`);
}

// ── non-TTY piped flow (used by tests and CI) ─────────────────────────────────

async function runPiped() {
	console.log("harvey dev-setup");
	console.log(`home: ${HARVEY_HOME}\n`);

	const ask = await makePipedAsker();

	const agentId = (await ask("Agent ID [harvey]: ")).trim() || "harvey";

	console.log("\nLLM provider:");
	const selectedProvider = await pipeSelect(ask, [...CURATED_PROVIDERS], (p) => p.name);
	const provider = selectedProvider.name;

	const apiKeyEnvDefault = selectedProvider.defaultKeyEnv;
	const apiKeyEnv =
		(await ask(`\nAPI key env var [${apiKeyEnvDefault}]: `)).trim() || apiKeyEnvDefault;

	const apiKeyValue = (
		await ask("API key value (to fetch live models; Enter to skip): ")
	).trim();

	const piModels = getModels(provider as Parameters<typeof getModels>[0]);
	let modelIds: string[] = piModels.map((m) => m.id);

	if (apiKeyValue) {
		const firstModel = piModels[0];
		if (firstModel) {
			process.stdout.write("  Fetching model list from provider API... ");
			const live = await fetchLiveModelIds(firstModel.baseUrl, firstModel.api, apiKeyValue);
			if (live) {
				modelIds = live;
				process.stdout.write(`OK ${live.length} models\n`);
			} else {
				process.stdout.write("failed, falling back to bundled list\n");
			}
		}
	}

	let model: string;
	if (modelIds.length === 0) {
		model = (await ask("  Model ID (free text): ")).trim();
	} else {
		console.log("\nAvailable models:");
		model = await pipeSelect(ask, modelIds, (id) => id);
	}

	const botTokenEnv =
		(await ask("\nTelegram bot token env [TELEGRAM_BOT_TOKEN]: ")).trim() ||
		"TELEGRAM_BOT_TOKEN";

	const allowFromRaw = await ask(
		"Telegram peer IDs to allow (comma-sep, e.g. tg:123456): ",
	);
	const allowFrom = allowFromRaw.split(",").map((s) => s.trim()).filter(Boolean);

	await writeConfig({ agentId, provider, model, apiKeyEnv, botTokenEnv, allowFrom });

	console.log(`\nSetup complete. Next steps:`);
	console.log(`  1. Edit ${HARVEY_HOME}/.env -- fill in real API key and bot token`);
	console.log(`  2. npx tsx packages/app/src/bin/harvey.ts doctor   # verify`);
	console.log(`  3. npx tsx packages/app/src/bin/harvey.ts start    # run`);
}

// ─────────────────────────────────────────────────────────────────────────────

async function main() {
	if (isTTY()) {
		await runTTY();
	} else {
		await runPiped();
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
