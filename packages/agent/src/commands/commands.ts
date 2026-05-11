// borrow-from: hermes-agent /new /undo /rename; openclaw /stop; dropped: /retry /model /compress
import { appendFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";

export interface CommandContext {
	agentId: string;
	peer: string;
	sessionDir: string;
	args: string[];
	send: (msg: string) => Promise<void>;
	abortCurrentRun: () => Promise<void>;
	getMessages: () => unknown[];
}

function peerToFile(peer: string): string {
	return `${peer.replace(/:/g, "-")}.jsonl`;
}

export async function handleHelp(ctx: CommandContext): Promise<void> {
	await ctx.send(
		"/help — show this message\n" +
			"/stop — interrupt current generation\n" +
			"/new — start a new session\n" +
			"/undo — remove last exchange\n" +
			"/rename <name> — rename this session",
	);
}

export async function handleUnknownCommand(ctx: CommandContext): Promise<void> {
	await ctx.send("Unknown command. /help to list.");
}

export async function handleStop(ctx: CommandContext): Promise<void> {
	await ctx.abortCurrentRun();
	await ctx.send("✓ Stopped");
}

export async function handleNew(ctx: CommandContext): Promise<void> {
	await ctx.abortCurrentRun();
	const file = join(ctx.sessionDir, peerToFile(ctx.peer));
	if (existsSync(file)) {
		const base = peerToFile(ctx.peer).replace(/\.jsonl$/, "");
		renameSync(file, join(ctx.sessionDir, `${base}.${Date.now()}.jsonl`));
	}
	await ctx.send("✓ New session started");
}

export async function handleUndo(ctx: CommandContext): Promise<void> {
	const messages = ctx.getMessages();
	if (messages.length === 0) {
		await ctx.send("Nothing to undo");
		return;
	}
	await ctx.abortCurrentRun();
	const file = join(ctx.sessionDir, peerToFile(ctx.peer));
	const tombstone = JSON.stringify({ role: "tombstone", pairsToRemove: 1, ts: new Date().toISOString() });
	appendFileSync(file, `${tombstone}\n`);
	await ctx.send("✓ Last exchange removed");
}

export async function handleRename(ctx: CommandContext): Promise<void> {
	const newName = ctx.args[0];
	if (!newName) {
		await ctx.send("Usage: /rename <name> — missing name argument");
		return;
	}
	const file = join(ctx.sessionDir, peerToFile(ctx.peer));
	const newFile = join(ctx.sessionDir, `${newName}.jsonl`);
	if (existsSync(file)) {
		renameSync(file, newFile);
	}
	await ctx.send(`✓ Renamed to ${newName}`);
}
