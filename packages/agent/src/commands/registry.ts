// borrow-from: hermes-agent slash command dispatch; dropped: argsSchema validation, Telegram @botname strip (app layer)
import type { ChannelMessage } from "@harvey-agent/lib";
import type { AgentLike } from "../runtime/agent-like.js";

export interface CommandContext {
	agentId: string;
	agent: AgentLike;
	channelMsg: ChannelMessage;
	send: (text: string) => Promise<void>;
	args: string;
}

export interface SlashCommand {
	name: string;
	description: string;
	execute(ctx: CommandContext): Promise<void>;
}

export class CommandRegistry {
	private cmds = new Map<string, SlashCommand>();

	register(cmd: SlashCommand): void {
		this.cmds.set(cmd.name.toLowerCase(), cmd);
	}

	find(name: string): SlashCommand | undefined {
		return this.cmds.get(name.toLowerCase());
	}

	list(): SlashCommand[] {
		return [...this.cmds.values()];
	}

	parse(text: string): { name: string; args: string } | null {
		if (!text.startsWith("/")) return null;
		const trimmed = text.slice(1);
		const sp = trimmed.indexOf(" ");
		if (sp < 0) return { name: trimmed.toLowerCase(), args: "" };
		return { name: trimmed.slice(0, sp).toLowerCase(), args: trimmed.slice(sp + 1) };
	}
}
