// borrow-from: hermes-agent /stop; dropped: 3s hard-kill timeout (phase 1 basic), isAborting guard (phase 1)
// NOTE: orphan tool_use cleanup added in Task 1.10 (abortCurrentRun)
import type { SlashCommand } from "./registry.js";

export const stopCommand: SlashCommand = {
	name: "stop",
	description: "interrupt current generation",
	execute: async (ctx) => {
		await ctx.agent.abort();
		await ctx.send("✓ stopped");
	},
};
