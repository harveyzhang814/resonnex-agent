// borrow-from: spec §3.4 meta.json atomic write pattern; no upstream equivalent
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { paths } from "../paths/paths.js";

interface MetaJson {
	turnCount: number;
	lastNudgeTurn?: number;
}

function ensureDir(file: string): void {
	mkdirSync(dirname(file), { recursive: true });
}

export async function readTurnCount(agentId: string, peer: string, fallbackInMemory: number): Promise<number> {
	const file = paths.sessionMeta(agentId, peer);
	for (let attempt = 0; attempt < 2; attempt++) {
		if (!existsSync(file)) return fallbackInMemory === 0 ? 0 : fallbackInMemory;
		try {
			const raw = readFileSync(file, "utf-8");
			const parsed = JSON.parse(raw) as MetaJson;
			return parsed.turnCount ?? 0;
		} catch {
			await new Promise((r) => setTimeout(r, 5));
		}
	}
	return fallbackInMemory;
}

export async function writeTurnCount(
	agentId: string,
	peer: string,
	turnCount: number,
	lastNudgeTurn?: number,
): Promise<void> {
	const file = paths.sessionMeta(agentId, peer);
	ensureDir(file);
	const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
	const current: MetaJson = existsSync(file)
		? (JSON.parse(readFileSync(file, "utf-8")) as MetaJson)
		: { turnCount: 0 };
	const next: MetaJson = { ...current, turnCount, ...(lastNudgeTurn !== undefined ? { lastNudgeTurn } : {}) };
	writeFileSync(tmp, JSON.stringify(next));
	renameSync(tmp, file);
}

export async function incrementTurnCount(agentId: string, peer: string): Promise<number> {
	const cur = await readTurnCount(agentId, peer, 0);
	const next = cur + 1;
	await writeTurnCount(agentId, peer, next);
	return next;
}
