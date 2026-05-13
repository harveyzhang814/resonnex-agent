// borrow-from: none (CLI adapter, no hermes/openclaw equivalent); dropped: interactive TUI, paging
// harvey memory <list|show|promote|add|reset-eligibility> — manual curation entry point (ADR-001)

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendMemory, listCandidates, paths, promoteCandidate } from "@harvey-agent/lib";

function allAgentIds(): string[] {
	const agentsDir = join(paths.home(), "agents");
	if (!existsSync(agentsDir)) return [];
	return readdirSync(agentsDir, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name);
}

async function collectAllCandidates() {
	const all = [];
	for (const agentId of allAgentIds()) {
		const pendingDir = paths.pendingDir(agentId);
		const cs = await listCandidates(pendingDir);
		for (const c of cs) all.push({ ...c, _agentId: agentId });
	}
	return all;
}

export async function runMemory(argv: string[]): Promise<void> {
	const sub = argv[0];

	switch (sub) {
		case "list": {
			const candidates = await collectAllCandidates();
			if (candidates.length === 0) {
				console.log("No pending candidates");
				return;
			}
			for (const c of candidates) {
				const prefix = c.id.slice(0, 8);
				console.log(
					`${prefix}  ${c.type}  conf=${c.confidence}  dismissed=${c.dismissCount}  ${c.text}`,
				);
			}
			return;
		}

		case "show": {
			const idPrefix = argv[1];
			if (!idPrefix) {
				console.error("usage: harvey memory show <id-prefix>");
				process.exit(1);
			}
			const candidates = await collectAllCandidates();
			const match = candidates.find((c) => c.id.startsWith(idPrefix));
			if (!match) {
				console.error(`No candidate matching prefix: ${idPrefix}`);
				process.exit(1);
			}
			const raw = readFileSync(match.filePath, "utf8");
			console.log(raw);
			return;
		}

		case "promote": {
			const idPrefix = argv[1];
			const scopeIdx = argv.indexOf("--scope");
			const scope = scopeIdx >= 0 ? argv[scopeIdx + 1] : undefined;
			if (!idPrefix || !scope) {
				console.error("usage: harvey memory promote <id-prefix> --scope agent|core");
				process.exit(1);
			}
			const candidates = await collectAllCandidates();
			const match = candidates.find((c) => c.id.startsWith(idPrefix));
			if (!match) {
				console.error(`No candidate matching prefix: ${idPrefix}`);
				process.exit(1);
			}

			let memoryPath: string;
			if (scope === "core") {
				memoryPath = paths.coreMemory();
			} else {
				const agentId = (match as any)._agentId as string;
				memoryPath = paths.agentMemory(agentId);
			}

			const agentId = (match as any)._agentId as string;
			const pendingDir = paths.pendingDir(agentId);
			await promoteCandidate(pendingDir, match.id, { scope, memoryPath });
			console.log(`Promoted ${idPrefix} → ${scope} memory`);
			return;
		}

		case "add": {
			const scopeIdx = argv.indexOf("--scope");
			const scope = scopeIdx >= 0 ? argv[scopeIdx + 1] : undefined;
			const agentIdx = argv.indexOf("--agent");
			const agentId = agentIdx >= 0 ? argv[agentIdx + 1] : undefined;

			// Text is remaining positional arg (skip flags)
			const text = argv
				.filter((_, i) => {
					if (argv[i - 1] === "--scope" || argv[i - 1] === "--agent") return false;
					if (argv[i] === "--scope" || argv[i] === "--agent") return false;
					if (i === 0) return false; // sub command
					return true;
				})
				.join(" ");

			if (!scope || !text) {
				console.error("usage: harvey memory add --scope agent|core [--agent <id>] <text>");
				process.exit(1);
			}

			let memoryPath: string;
			if (scope === "core") {
				memoryPath = paths.coreMemory();
			} else {
				if (!agentId) {
					console.error("--agent <id> required when --scope agent");
					process.exit(1);
				}
				memoryPath = paths.agentMemory(agentId);
			}

			await appendMemory(memoryPath, text);
			console.log(`Added to ${scope} memory`);
			return;
		}

		case "reset-eligibility": {
			const agentIdx = argv.indexOf("--agent");
			const agentId = agentIdx >= 0 ? argv[agentIdx + 1] : undefined;
			if (!agentId) {
				console.error("usage: harvey memory reset-eligibility --agent <id>");
				process.exit(1);
			}

			const pendingDir = paths.pendingDir(agentId);
			const candidates = await listCandidates(pendingDir);

			if (candidates.length === 0) {
				console.log(`No pending candidates for agent: ${agentId}`);
				return;
			}

			for (const c of candidates) {
				const raw = readFileSync(c.filePath, "utf8");
				const updated = raw.replace(
					/^nextEligibleTurn: .+$/m,
					"nextEligibleTurn: 0",
				);
				writeFileSync(c.filePath, updated, "utf8");
			}
			console.log(`Reset eligibility for ${candidates.length} candidate(s)`);
			return;
		}

		default:
			console.error(
				`unknown memory subcommand: ${sub ?? "(none)"}\nusage: harvey memory <list|show|promote|add|reset-eligibility>`,
			);
			process.exit(1);
	}
}
