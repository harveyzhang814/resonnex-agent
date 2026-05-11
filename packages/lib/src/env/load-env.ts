// dropped: dotenv dependency — hand-rolled parser covers the subset we need
// Loads ~/.harvey-agent/.env into process.env on startup (existing vars take priority).
import { existsSync, readFileSync } from "node:fs";

export function loadEnvFile(filePath: string): { loaded: number; skipped: number } {
	if (!existsSync(filePath)) return { loaded: 0, skipped: 0 };

	let loaded = 0;
	let skipped = 0;

	for (const raw of readFileSync(filePath, "utf8").split("\n")) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;

		const eq = line.indexOf("=");
		if (eq < 1) continue;

		const key = line.slice(0, eq).trim();
		let val = line.slice(eq + 1).trim();

		// strip surrounding quotes (single or double)
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}

		if (!key) continue;

		if (key in process.env) {
			// existing env var wins — don't overwrite
			skipped++;
		} else {
			process.env[key] = val;
			loaded++;
		}
	}

	return { loaded, skipped };
}
