// borrow-from: hermes-agent /rename; dropped: name sanitization (caller controls peer ids)
import { existsSync, renameSync } from "node:fs";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const renameCommand: SlashCommand = {
	name: "rename",
	description: "rename this session",
	execute: async (ctx) => {
		const newName = ctx.args.trim();
		if (!newName) {
			await ctx.send("Usage: /rename <name>");
			return;
		}
		const peerId = ctx.channelMsg.peer.id;
		const current = paths.sessionJsonl(ctx.agentId, peerId);
		const renamed = paths.sessionJsonl(ctx.agentId, newName);
		if (existsSync(current)) {
			renameSync(current, renamed);
		}
		await ctx.send(`✓ Renamed to ${newName}`);
	},
};
