// borrow-from: hermes-agent /help; dropped: slash command Telegram registration (app layer handles setMyCommands)
import type { CommandRegistry, SlashCommand } from "./registry.js";

export function helpCommand(registry: CommandRegistry): SlashCommand {
	return {
		name: "help",
		description: "list available commands",
		execute: async (ctx) => {
			const lines = registry.list().map((c) => `/${c.name} — ${c.description}`);
			await ctx.send(lines.join("\n"));
		},
	};
}
