// borrow-from: openclaw/src/channels/channel-message.ts; dropped: media group, voice memo, attachments array type
export interface ChannelMessage {
	channel: string;
	accountId: string;
	peer: { kind: "direct" | "group"; id: string };
	text: string;
	attachments?: Array<{ type: "image"; data: string; mimeType: string }>;
	receivedAt: number;
}
