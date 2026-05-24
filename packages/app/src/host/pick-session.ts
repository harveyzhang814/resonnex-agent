// pick-session.ts — interactive session selector for --resume.
// Creates its OWN readline, closes it before returning.
// StdioChannel.start() then creates a second interface sequentially — never concurrent.
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as readline from "node:readline";
import { paths } from "@harvey-agent/lib";

function newPeerId(): string {
  return `stdio:${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
}

export async function pickSession(agentId: string): Promise<string> {
  const sessionsDir = paths.sessionsDir(agentId);

  if (!existsSync(sessionsDir)) {
    console.log("No sessions found, starting new session.");
    return newPeerId();
  }

  // Primary JSONL files only — exclude archives (*.1.jsonl, *.2.jsonl …)
  const files = readdirSync(sessionsDir).filter(
    (f) => f.endsWith(".jsonl") && !/\.\d+\.jsonl$/.test(f),
  );

  if (files.length === 0) {
    console.log("No sessions found, starting new session.");
    return newPeerId();
  }

  // Sort by mtime descending (most-recent first)
  const sessions = files
    .map((f) => ({
      peerId: f.replace(/\.jsonl$/, ""),
      mtime: statSync(join(sessionsDir, f)).mtime,
    }))
    .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

  console.log(`\nAvailable sessions for agent "${agentId}":`);
  sessions.forEach(({ peerId, mtime }, i) => {
    const date = mtime.toISOString().slice(0, 16).replace("T", " ");
    console.log(`  ${i + 1}. ${peerId}  (${date})`);
  });
  console.log();

  // Own temporary readline — closed before returning so StdioChannel can open its own.
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => {
    rl.question("Select [1-N] or Enter to start new: ", resolve);
  });
  rl.close();

  const idx = parseInt(answer.trim(), 10) - 1;
  if (Number.isNaN(idx) || idx < 0 || idx >= sessions.length) {
    return newPeerId();
  }
  return sessions[idx].peerId;
}
