// borrow-from: openclaw/src/memory/memory-store.ts (append + dedup pattern); dropped: SQLite backend, embeddings
// ADR-011 Strategy C: tail-truncate on overflow, pressure note at 80%

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";

const PRESSURE_THRESHOLD = 0.8;

export interface MemoryLoad {
	text: string;
	bytes: number;
	cap: number;
	pct: number;
	pressureNote?: string;
	truncated?: boolean;
}

export interface PersistentContextOpts {
	coreMemPath: string;
	agentMemPath: string;
	coreMemCap: number;
	agentMemCap: number;
}

export async function appendMemory(memPath: string, text: string): Promise<void> {
	mkdirSync(dirname(memPath), { recursive: true });
	const line = text.trimEnd().endsWith("\n") ? text.trimEnd() : `${text.trimEnd()}\n`;
	const existing = existsSync(memPath) ? readFileSync(memPath, "utf8") : "";
	const tmpPath = `${memPath}.tmp.${randomBytes(4).toString("hex")}`;
	writeFileSync(tmpPath, existing + line, "utf8");
	renameSync(tmpPath, memPath);
}

export async function isDuplicate(memPath: string, text: string): Promise<boolean> {
	if (!existsSync(memPath)) return false;
	const content = readFileSync(memPath, "utf8");
	const needle = text.trim();
	return content
		.split("\n")
		.map((l) => l.trim())
		.includes(needle);
}

export async function loadMemory(memPath: string, cap: number): Promise<MemoryLoad> {
	if (!existsSync(memPath)) {
		return { text: "", bytes: 0, cap, pct: 0 };
	}

	const raw = readFileSync(memPath, "utf8");
	const bytes = Buffer.byteLength(raw, "utf8");
	const pct = Math.round((bytes / cap) * 100);

	if (bytes <= cap) {
		const result: MemoryLoad = { text: raw, bytes, cap, pct };
		if (pct >= PRESSURE_THRESHOLD * 100) {
			result.pressureNote = `memory usage: ${pct}% of ${cap}B cap — consider promoting or dismissing candidates`;
		}
		return result;
	}

	// tail-truncate: keep last `cap` bytes
	const buf = Buffer.from(raw, "utf8");
	const tail = buf.slice(buf.length - cap).toString("utf8");
	const result: MemoryLoad = { text: tail, bytes, cap, pct, truncated: true };
	if (pct >= PRESSURE_THRESHOLD * 100) {
		result.pressureNote = `memory usage: ${pct}% of ${cap}B cap — consider promoting or dismissing candidates`;
	}
	return result;
}

export async function buildPersistentContext(opts: PersistentContextOpts): Promise<string> {
	const { coreMemPath, agentMemPath, coreMemCap, agentMemCap } = opts;

	const core = await loadMemory(coreMemPath, coreMemCap);
	const agent = await loadMemory(agentMemPath, agentMemCap);

	const coreTag = `<core-memory bytes="${core.bytes}" cap="${core.cap}" pct="${core.pct}">\n${core.text}</core-memory>`;
	const agentTag = `<agent-memory bytes="${agent.bytes}" cap="${agent.cap}" pct="${agent.pct}">\n${agent.text}</agent-memory>`;

	return `<persistent-context>\n${coreTag}\n${agentTag}\n</persistent-context>`;
}
