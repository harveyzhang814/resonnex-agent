// borrow-from: openclaw/src/config/loader.ts; dropped: config migration, watch mode
import { readFileSync } from "node:fs";
import { Value } from "@sinclair/typebox/value";
import { paths } from "../paths/paths.js";
import { type RootConfig, RootConfigSchema } from "../types/agent-config.js";

export class ConfigLoadError extends Error {
	constructor(
		public readonly detail: {
			kind: "missing" | "parse" | "schema";
			path?: string;
			expected?: string;
			actual?: unknown;
		},
	) {
		super(`config load failed: ${detail.kind}${detail.path ? ` at ${detail.path}` : ""}`);
		this.name = "ConfigLoadError";
	}
}

export function loadConfig(): RootConfig {
	const file = paths.configFile();
	let raw: string;
	try {
		raw = readFileSync(file, "utf-8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") {
			throw new ConfigLoadError({ kind: "missing", path: file });
		}
		throw err;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new ConfigLoadError({ kind: "parse" });
	}
	const errors = [...Value.Errors(RootConfigSchema, parsed)];
	if (errors.length > 0) {
		const e = errors[0];
		throw new ConfigLoadError({
			kind: "schema",
			path: e.path,
			expected: (e.schema as any).type ?? "<schema>",
			actual: e.value,
		});
	}
	return parsed as RootConfig;
}
