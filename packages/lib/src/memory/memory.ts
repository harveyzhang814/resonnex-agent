// borrow-from: hermes-agent concept of persistent memory appends; dropped: SQLite backend
// spec §3.2: locked append + dedup is caller's responsibility; §3.1 buildPersistentContext for transformContext
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import lockfile from "proper-lockfile";

export interface MemoryLoadResult {
	text: string;
	bytes: number;
	cap: number;
	pct: number;
	pressureNote?: string;
	truncated?: boolean;
}

export interface BuildContextInput {
	coreMemPath: string;
	agentMemPath: string;
	coreMemCap: number;
	agentMemCap: number;
	pendingNudge?: string[] | null;
}

export async function appendMemory(filePath: string, text: string): Promise<void> {
	mkdirSync(dirname(filePath), { recursive: true });
	if (!existsSync(filePath)) writeFileSync(filePath, "");
	const release = await lockfile.lock(filePath, { retries: { retries: 5, minTimeout: 50 } });
	try {
		const line = `- [${new Date().toISOString()}] ${text.trim()}\n`;
		writeFileSync(filePath, readFileSync(filePath, "utf8") + line);
	} finally {
		await release();
	}
}

export async function isDuplicate(filePath: string, text: string): Promise<boolean> {
	if (!existsSync(filePath)) return false;
	const needle = text.trim();
	return readFileSync(filePath, "utf8")
		.split("\n")
		.some((line) => line.trim() === needle || line.includes(needle));
}

export async function loadMemory(filePath: string, byteCap: number): Promise<MemoryLoadResult> {
	if (!existsSync(filePath)) return { text: "", bytes: 0, cap: byteCap, pct: 0 };
	const bytes = statSync(filePath).size;
	const pct = Math.round((bytes / byteCap) * 100);
	const pressureNote =
		pct >= 80 ? `memory usage: ${pct}% of ${byteCap} byte cap — consider compacting MEMORY.md` : undefined;

	if (bytes <= byteCap) {
		return { text: readFileSync(filePath, "utf8"), bytes, cap: byteCap, pct, pressureNote };
	}
	// tail truncation: keep last byteCap bytes
	const buf = readFileSync(filePath);
	const tail = buf.subarray(buf.byteLength - byteCap);
	return { text: tail.toString("utf8"), bytes, cap: byteCap, pct, pressureNote, truncated: true };
}

export async function buildPersistentContext(input: BuildContextInput): Promise<string> {
	const core = await loadMemory(input.coreMemPath, input.coreMemCap);
	const agent = await loadMemory(input.agentMemPath, input.agentMemCap);

	const parts: string[] = [];
	if (core.text.trim()) {
		parts.push(
			`  <core-memory bytes="${core.bytes}" cap="${core.cap}" pct="${core.pct}">\n${core.text.trim()}\n  </core-memory>`,
		);
	}
	if (agent.text.trim()) {
		parts.push(
			`  <agent-memory bytes="${agent.bytes}" cap="${agent.cap}" pct="${agent.pct}">\n${agent.text.trim()}\n  </agent-memory>`,
		);
	}
	if (input.pendingNudge && input.pendingNudge.length > 0) {
		const lines = input.pendingNudge.map((t, i) => `    (${i + 1}) ${t}`).join("\n");
		parts.push(
			`  <pending-memory-candidates>\n${lines}\n    Use promote_memory or dismiss_candidate.\n  </pending-memory-candidates>`,
		);
	}
	if (parts.length === 0) return "";
	return `<persistent-context>\n${parts.join("\n")}\n</persistent-context>`;
}
