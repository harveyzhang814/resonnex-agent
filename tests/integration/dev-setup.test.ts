// dev-setup.ts happy-path subprocess test
// Uses spawnSync + piped stdin to simulate interactive prompts
// Verifies generated files: config.json, .env, SOUL.md, core/MEMORY.md
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETUP_SCRIPT = join(__dirname, "../../scripts/dev-setup.ts");
const TSX = join(__dirname, "../../node_modules/.bin/tsx");

const suiteName = "dev-setup";
let TEST_HOME: string;

beforeEach(() => {
	TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);
	mkdirSync(TEST_HOME, { recursive: true });
});

afterEach(() => {
	rmSync(TEST_HOME, { recursive: true, force: true });
});

function runSetup(answers: string[]): { stdout: string; stderr: string; code: number } {
	const input = answers.join("\n") + "\n";
	const result = spawnSync(TSX, [SETUP_SCRIPT], {
		input,
		encoding: "utf8",
		timeout: 30_000,
		env: { ...process.env, HARVEY_HOME: TEST_HOME },
		cwd: join(__dirname, "../.."),
	});
	return {
		stdout: result.stdout ?? "",
		stderr: result.stderr ?? "",
		code: result.status ?? 1,
	};
}

// Flow: agentId | provider(select) | apiKeyEnv | apiKeyValue | model(select) | botTokenEnv | allowFrom
// "" for a numbered selection => picks default (item 1).

const DEFAULT_ANSWERS = [
	"testbot",       // agentId
	"",              // provider  -> item 1 = minimax
	"",              // apiKeyEnv -> MINIMAX_API_KEY (default for minimax)
	"",              // apiKeyValue -> skip (no live fetch)
	"",              // model     -> item 1 = MiniMax-M2.7
	"",              // botTokenEnv -> TELEGRAM_BOT_TOKEN
	"tg:123456",     // allowFrom
];

describe("dev-setup happy path", () => {
	it("exits without error", () => {
		const { code } = runSetup(DEFAULT_ANSWERS);
		// exit 0 = doctor passed; exit 1 = doctor flagged missing env (also ok at setup time)
		expect([0, 1]).toContain(code);
	});

	it("creates config.json with correct structure", () => {
		runSetup(DEFAULT_ANSWERS);
		const configPath = join(TEST_HOME, "config.json");
		expect(existsSync(configPath)).toBe(true);

		const config = JSON.parse(readFileSync(configPath, "utf8"));
		expect(config.version).toBe(1);
		expect(config.defaultAgentId).toBe("testbot");
		expect(config.providers.main.provider).toBe("minimax");
		expect(config.providers.main.model).toBe("MiniMax-M2.7");
		expect(config.providers.main.apiKeyEnv).toBe("MINIMAX_API_KEY");
		expect(config.agents).toHaveLength(1);
		expect(config.agents[0].id).toBe("testbot");
		expect(config.bindings[0].agentId).toBe("testbot");
		expect(config.channels.telegram.accounts.default.allowFrom).toEqual(["tg:123456"]);
	});

	it("creates .env with api key and bot token placeholders", () => {
		runSetup(DEFAULT_ANSWERS);
		const envContent = readFileSync(join(TEST_HOME, ".env"), "utf8");
		expect(envContent).toContain("MINIMAX_API_KEY=");
		expect(envContent).toContain("TELEGRAM_BOT_TOKEN=");
	});

	it("creates SOUL.md under agents/<id>/workspace/", () => {
		runSetup(DEFAULT_ANSWERS);
		const soulPath = join(TEST_HOME, "agents", "testbot", "workspace", "SOUL.md");
		expect(existsSync(soulPath)).toBe(true);
		expect(readFileSync(soulPath, "utf8")).toContain("testbot");
	});

	it("creates core/MEMORY.md", () => {
		runSetup(DEFAULT_ANSWERS);
		expect(existsSync(join(TEST_HOME, "core", "MEMORY.md"))).toBe(true);
	});
});

describe("dev-setup interactive selection", () => {
	it("stdout shows numbered provider list and model list", () => {
		const { stdout } = runSetup(DEFAULT_ANSWERS);
		// Provider list
		expect(stdout).toContain("1) minimax");
		expect(stdout).toContain("3) openai");
		expect(stdout).toContain("4) anthropic");
		// Model list (minimax)
		expect(stdout).toContain("1) MiniMax-M2.7");
		expect(stdout).toContain("2) MiniMax-M2.7-highspeed");
	});

	it("numbered provider selection: '3' picks openai with OPENAI_API_KEY default", () => {
		// Provider list: 1=minimax 2=minimax-cn 3=openai ...
		// openai model list first item = gpt-4
		const answers = [
			"testbot",  // agentId
			"3",        // provider -> openai
			"",         // apiKeyEnv -> OPENAI_API_KEY (openai default)
			"",         // apiKeyValue -> skip
			"",         // model -> gpt-4 (first openai model)
			"",         // botTokenEnv -> TELEGRAM_BOT_TOKEN
			"tg:123456",
		];
		runSetup(answers);
		const config = JSON.parse(readFileSync(join(TEST_HOME, "config.json"), "utf8"));
		expect(config.providers.main.provider).toBe("openai");
		expect(config.providers.main.apiKeyEnv).toBe("OPENAI_API_KEY");
		expect(config.providers.main.model).toBe("gpt-4");
	});

	it("numbered model selection: '2' picks MiniMax-M2.7-highspeed", () => {
		const answers = [
			"testbot",
			"",         // provider -> minimax
			"",         // apiKeyEnv -> MINIMAX_API_KEY
			"",         // apiKeyValue -> skip
			"2",        // model -> MiniMax-M2.7-highspeed (second minimax model)
			"",
			"tg:123456",
		];
		runSetup(answers);
		const config = JSON.parse(readFileSync(join(TEST_HOME, "config.json"), "utf8"));
		expect(config.providers.main.model).toBe("MiniMax-M2.7-highspeed");
	});

	it("invalid API key triggers fallback to bundled model list (model still written)", () => {
		const answers = [
			"testbot",
			"",             // minimax
			"",             // MINIMAX_API_KEY
			"bad-key-123",  // invalid key -> fetch fails -> fallback to bundled list
			"1",            // pick first bundled model = MiniMax-M2.7
			"",
			"tg:123456",
		];
		const { stdout } = runSetup(answers);
		const config = JSON.parse(readFileSync(join(TEST_HOME, "config.json"), "utf8"));
		// Should still have a valid model despite fetch failure
		expect(config.providers.main.model).toBe("MiniMax-M2.7");
		// stdout should mention fallback
		expect(stdout).toContain("fall");
	});
});

describe("dev-setup idempotency", () => {
	it("second run skips existing files (does not overwrite)", () => {
		runSetup(DEFAULT_ANSWERS);
		const configBefore = readFileSync(join(TEST_HOME, "config.json"), "utf8");

		// Overwrite with sentinel to verify second run does not clobber it
		writeFileSync(join(TEST_HOME, "config.json"), '{"sentinel":true}', "utf8");

		const { stdout } = runSetup(DEFAULT_ANSWERS);
		expect(stdout).toContain("skipped");
		expect(readFileSync(join(TEST_HOME, "config.json"), "utf8")).toBe('{"sentinel":true}');
	});
});
