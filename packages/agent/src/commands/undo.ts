// borrow-from: hermes-agent /undo; dropped: pair-counting heuristic (uses tombstone instead)
import { appendFileSync } from "node:fs";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const undoCommand: SlashCommand = {
	name: "undo",
	description: "remove last exchange",
	execute: async (ctx) => {
		if (ctx.agent.state.messages.length === 0) {
			await ctx.send("Nothing to undo");
			return;
		}
		ctx.agent.abort();
		const peerId = ctx.channelMsg.peer.id;
		const jsonlPath = paths.sessionJsonl(ctx.agentId, peerId);
		const tombstone = JSON.stringify({
			role: "tombstone",
			pairsToRemove: 1,
			ts: new Date().toISOString(),
		});
		appendFileSync(jsonlPath, `${tombstone}\n`);
		await ctx.send("✓ Last exchange removed");
	},
};
