// borrow-from: none (P6 placeholder); dropped: full Discord/Feishu implementation

export function createDiscordStubChannel(opts: { guildId: string }) {
	return {
		guildId: opts.guildId,
		async start(): Promise<never> {
			throw new Error("not implemented; PR welcome");
		},
	};
}

export function createFeishuStubChannel(opts: { appId: string }) {
	return {
		appId: opts.appId,
		async start(): Promise<never> {
			throw new Error("not implemented; PR welcome");
		},
	};
}
