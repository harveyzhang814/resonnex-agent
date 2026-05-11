// borrow-from: openclaw/src/session/jsonl-persistence.ts; dropped: multi-file archive (rolling), compression
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import lockfile from "proper-lockfile";
import { paths } from "../paths/paths.js";

export interface JsonlMessage {
	role: string;
	content: unknown;
	timestamp: number;
	[k: string]: unknown;
}

const DEFAULT_MAX_LINES = 1000;

function ensureDir(file: string): void {
	mkdirSync(dirname(file), { recursive: true });
}

export async function appendJsonl(
	agentId: string,
	peer: string,
	msg: JsonlMessage,
	maxLines = DEFAULT_MAX_LINES,
): Promise<void> {
	const file = paths.sessionJsonl(agentId, peer);
	ensureDir(file);
	if (!existsSync(file)) appendFileSync(file, "");

	const release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 50 } });
	try {
		const existing = readFileSync(file, "utf-8");
		const lineCount = existing === "" ? 0 : existing.split("\n").filter(Boolean).length;
		if (lineCount >= maxLines) {
			let n = 1;
			while (existsSync(paths.sessionJsonlArchive(agentId, peer, n))) n++;
			renameSync(file, paths.sessionJsonlArchive(agentId, peer, n));
			appendFileSync(file, "");
		}
		appendFileSync(file, `${JSON.stringify(msg)}\n`);
	} finally {
		await release();
	}
}

export async function loadRecentMessages(agentId: string, peer: string, k: number): Promise<JsonlMessage[]> {
	const out: JsonlMessage[] = [];
	let n = 0;
	while (out.length < k) {
		const file = n === 0 ? paths.sessionJsonl(agentId, peer) : paths.sessionJsonlArchive(agentId, peer, n);
		if (!existsSync(file)) break;
		const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean);
		const parsed: JsonlMessage[] = [];
		for (const l of lines) {
			try {
				parsed.push(JSON.parse(l) as JsonlMessage);
			} catch {
				// skip corrupt lines rather than crashing the whole session load
			}
		}
		out.unshift(...parsed);
		n++;
	}
	return out.slice(-k);
}
