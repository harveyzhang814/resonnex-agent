#!/usr/bin/env -S npx tsx
// borrow-from: pi/packages/coding-agent/src/cli (subcommand dispatch); dropped: Commander, yargs
// dropped: all subcommands except doctor (phase 1+)
import { loadEnvFile, paths } from "@harvey-agent/lib";

// Load ~/.harvey-agent/.env before any subcommand; shell-set vars take priority.
loadEnvFile(paths.envFile());

const sub = process.argv[2];

async function main() {
	switch (sub) {
		case "doctor": {
			const { runDoctor } = await import("../diagnose/doctor.js");
			await runDoctor();
			return;
		}
		case "start": {
			const { startHost } = await import("../host/host.js");
			await startHost();
			return;
		}
		case "memory": {
			const { runMemory } = await import("./memory.js");
			await runMemory(process.argv.slice(3));
			return;
		}
		case "install-service":
		case "restart":
			console.error(`harvey ${sub}: not yet implemented (phase 1+)`);
			process.exit(2);
			return;
		case undefined:
		case "--help":
		case "-h":
			console.log(`usage: harvey <doctor|start|memory|install-service|restart>`);
			return;
		default:
			console.error(`unknown subcommand: ${sub}`);
			process.exit(2);
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
