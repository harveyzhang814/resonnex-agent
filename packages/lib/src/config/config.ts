// borrow-from: openclaw/src/config/validator.ts; dropped: migration helpers, schema versioning
import { Value } from "@sinclair/typebox/value";
import { RootConfigSchema } from "../types/agent-config.js";

export function validateConfig(raw: unknown): void {
	const errors = [...Value.Errors(RootConfigSchema, raw)];
	if (errors.length > 0) {
		const e = errors[0];
		const err = new Error(`Config validation failed at ${e.path}: ${e.message}`);
		(err as any).path = e.path;
		throw err;
	}

	const cfg = raw as any;

	// duplicate agent ids
	const ids: string[] = (cfg.agents ?? []).map((a: any) => a.id as string);
	const seen = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) {
			throw new Error(`Config validation failed: duplicate agent id "${id}"`);
		}
		seen.add(id);
	}

	// _reflection must not appear in bindings (it is internal-only)
	for (const binding of cfg.bindings ?? []) {
		if (binding.agentId === "_reflection") {
			throw new Error("Config validation failed: _reflection must not appear in bindings");
		}
	}
}
