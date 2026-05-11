// borrow-from: openclaw/src/channels/channel.ts (Channel interface); dropped: media group, reaction, inline keyboard
import type { ChannelMessage } from "@harvey-agent/lib";

export interface Channel {
	id: string;
	start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void>;
	send(peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void>;
	stop(): Promise<void>;
}
