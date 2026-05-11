// borrow-from: openclaw/src/channels/telegram/ (telegraf, allowlist); dropped: media group, voice memo, reaction
import type { ChannelMessage } from "@harvey-agent/lib";
import type { Telegraf } from "telegraf";
import type { Channel } from "./channel.js";

export interface TelegramAccountConfig {
	accountId: string;
	botToken: string;
	allowFrom: string[];
}

export class TelegramChannel implements Channel {
	readonly id = "telegram";
	private allow: Set<string>;

	constructor(
		private cfg: TelegramAccountConfig,
		private bot: Telegraf | any,
	) {
		this.allow = new Set(cfg.allowFrom);
	}

	async start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void> {
		this.bot.on("message", async (ctx: any) => {
			const m = ctx.message;
			if (!m?.text) return;
			const isPrivate = m.chat.type === "private";
			const peerId = isPrivate ? `tg:${m.from.id}` : `tg:${m.chat.id}`;
			if (this.allow.size > 0 && !this.allow.has(peerId)) return;
			const norm: ChannelMessage = {
				channel: "telegram",
				accountId: this.cfg.accountId,
				peer: { kind: isPrivate ? "direct" : "group", id: peerId },
				text: m.text,
				receivedAt: Date.now(),
			};
			await onMessage(norm);
		});
		await this.bot.launch();
	}

	async send(peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void> {
		const numericId = Number.parseInt(peer.id.replace(/^tg:/, ""), 10);
		await this.bot.telegram.sendMessage(numericId, text);
	}

	async stop(): Promise<void> {
		this.bot.stop();
	}

	async getMe(): Promise<{ username: string }> {
		return this.bot.telegram.getMe() as Promise<{ username: string }>;
	}
}
