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

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const HARVEY_HOME = process.env.HARVEY_HOME ?? join(homedir(), ".harvey-agent");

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

async function main() {
	console.log("harvey dev-setup");
	console.log(`home: ${HARVEY_HOME}\n`);

	const ask = await makeAsker();

	// ── collect values ────────────────────────────────────────────────────────
	const agentId = (await ask("Agent ID          [harvey]: ")).trim() || "harvey";
	const provider = (await ask("LLM provider      [minimax]: ")).trim() || "minimax";
	const model = (await ask("LLM model         [MiniMax-Text-01]: ")).trim() || "MiniMax-Text-01";
	const apiKeyEnv = (await ask("API key env var   [MINIMAX_API_KEY]: ")).trim() || "MINIMAX_API_KEY";
	const botTokenEnv =
		(await ask("Telegram token env [TELEGRAM_BOT_TOKEN]: ")).trim() || "TELEGRAM_BOT_TOKEN";
	const allowFromRaw = await ask("Telegram peer IDs to allow (comma-sep, e.g. tg:123456): ");
	const allowFrom = allowFromRaw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);

	// ── create directory structure ────────────────────────────────────────────
	console.log("\ncreating directories…");
	ensureDir(HARVEY_HOME);
	ensureDir(join(HARVEY_HOME, "agents", agentId, "workspace"));
	ensureDir(join(HARVEY_HOME, "agents", agentId, "sessions"));
	ensureDir(join(HARVEY_HOME, "logs"));
	ensureDir(join(HARVEY_HOME, "core"));

	// ── config.json ───────────────────────────────────────────────────────────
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

	console.log("writing files…");
	writeIfAbsent(
		join(HARVEY_HOME, "config.json"),
		JSON.stringify(config, null, 2) + "\n",
		"config.json",
	);

	// ── .env ──────────────────────────────────────────────────────────────────
	const envContent = [
		`# harvey-agent environment variables`,
		`# harvey start / harvey doctor auto-load this file.`,
		`# Shell-exported vars take priority over values here.`,
		``,
		`${apiKeyEnv}=YOUR_API_KEY_HERE`,
		`${botTokenEnv}=YOUR_TELEGRAM_BOT_TOKEN_HERE`,
		``,
	].join("\n");

	writeIfAbsent(join(HARVEY_HOME, ".env"), envContent, ".env");

	// ── core/MEMORY.md ────────────────────────────────────────────────────────
	writeIfAbsent(
		join(HARVEY_HOME, "core", "MEMORY.md"),
		"# Core Memory\n\n(shared facts across all agents)\n",
		"core/MEMORY.md",
	);

	// ── agents/<id>/workspace/SOUL.md ─────────────────────────────────────────
	writeIfAbsent(
		join(HARVEY_HOME, "agents", agentId, "workspace", "SOUL.md"),
		`# ${agentId}\n\nYou are a helpful personal assistant.\n`,
		`agents/${agentId}/workspace/SOUL.md`,
	);

	// ── run doctor ────────────────────────────────────────────────────────────
	console.log("\nrunning harvey doctor…\n");
	try {
		execSync(`npx tsx ${join(__dirname, "..", "packages", "app", "src", "bin", "harvey.ts")} doctor`, {
			stdio: "inherit",
			cwd: join(__dirname, ".."),
			env: process.env,
		});
	} catch {
		// doctor exits 1 when env vars aren't set yet — expected at setup time.
		console.log(
			"\n⚠ doctor reported issues (probably missing env vars). " +
				`Edit ${HARVEY_HOME}/.env and re-run: harvey doctor`,
		);
	}

	console.log(`\nSetup complete. Next steps:`);
	console.log(`  1. Edit ${HARVEY_HOME}/.env — fill in real API key and bot token`);
	console.log(`  2. npx tsx packages/app/src/bin/harvey.ts doctor   # verify`);
	console.log(`  3. npx tsx packages/app/src/bin/harvey.ts start    # run`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
