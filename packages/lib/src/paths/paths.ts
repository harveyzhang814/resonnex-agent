// borrow-from: pi/packages/coding-agent/src/paths (home dir convention); dropped: xdg compliance
import { homedir } from "node:os";
import { join } from "node:path";

function home(): string {
	return process.env.HARVEY_HOME ?? join(homedir(), ".harvey-agent");
}

export const paths = {
	home,
	configFile: () => join(home(), "config.json"),
	coreMemory: () => join(home(), "core", "MEMORY.md"),
	coreSkills: () => join(home(), "core", "skills"),
	agentDir: (id: string) => join(home(), "agents", id),
	agentWorkspace: (id: string) => join(home(), "agents", id, "workspace"),
	agentMemory: (id: string) => join(home(), "agents", id, "workspace", "MEMORY.md"),
	agentSoul: (id: string) => join(home(), "agents", id, "workspace", "SOUL.md"),
	agentAgents: (id: string) => join(home(), "agents", id, "workspace", "AGENTS.md"),
	sessionsDir: (id: string) => join(home(), "agents", id, "sessions"),
	sessionJsonl: (id: string, peer: string) => join(home(), "agents", id, "sessions", `${peer}.jsonl`),
	sessionJsonlArchive: (id: string, peer: string, n: number) =>
		join(home(), "agents", id, "sessions", `${peer}.${n}.jsonl`),
	sessionMeta: (id: string, peer: string) => join(home(), "agents", id, "sessions", `${peer}.meta.json`),
	pendingDir: (id: string) => join(home(), "agents", id, "pending"),
	pendingFile: (id: string, sessionId: string, ts: number) =>
		join(home(), "agents", id, "pending", `${sessionId}-${ts}.md`),
	pendingBrokenDir: (id: string) => join(home(), "agents", id, "pending", ".broken"),
	logsDir: () => join(home(), "logs"),
	logFile: (subsystem: string) => join(home(), "logs", `${subsystem}.log`),
	crashesDir: () => join(home(), "crashes"),
	envFile: () => join(home(), ".env"),
};
