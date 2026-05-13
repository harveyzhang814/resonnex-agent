// borrow-from: hermes-agent /new; dropped: history compaction before archive
import { existsSync, renameSync } from "node:fs";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const newCommand: SlashCommand = {
	name: "new",
	description: "start a new session",
	execute: async (ctx) => {
		ctx.agent.abort();
		const peerId = ctx.channelMsg.peer.id;
		const current = paths.sessionJsonl(ctx.agentId, peerId);
		if (existsSync(current)) {
			renameSync(current, paths.sessionJsonlArchive(ctx.agentId, peerId, Date.now()));
		}
		// Reset in-memory transcript so next turn starts fresh
		ctx.agent.state.messages = [];
		await ctx.send("✓ New session started");
	},
};
