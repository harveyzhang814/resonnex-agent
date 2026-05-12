// borrow-from: openclaw/src/bindings/ (most-specific-wins scoring); dropped: guild/team/role layers
export interface ChannelMessage {
	channel: string;
	accountId: string;
	peer: string; // peer id string for routing (e.g. "tg:111")
}

export interface BindingMatch {
	channel: string;
	accountId?: string;
	peer?: { kind: string; id: string };
}

export interface Binding {
	agentId: string;
	match: BindingMatch;
}

function score(b: Binding): number {
	let s = 0;
	if (b.match.channel) s += 1;
	if (b.match.accountId !== undefined) s += 2;
	if (b.match.peer !== undefined) s += 4;
	return s;
}

function matches(b: Binding, msg: ChannelMessage): boolean {
	if (b.match.channel !== msg.channel) return false;
	if (b.match.accountId !== undefined && b.match.accountId !== msg.accountId) return false;
	if (b.match.peer !== undefined && b.match.peer.id !== msg.peer) return false;
	return true;
}

export function route(msg: ChannelMessage, bindings: Binding[]): string | null {
	let best: { agentId: string; score: number; index: number } | null = null;
	for (let i = 0; i < bindings.length; i++) {
		const b = bindings[i];
		if (!matches(b, msg)) continue;
		const s = score(b);
		if (!best || s > best.score || (s === best.score && i < best.index)) {
			best = { agentId: b.agentId, score: s, index: i };
		}
	}
	return best ? best.agentId : null;
}

/** route() with defaultAgentId fallback — mirrors config.defaultAgentId behaviour. */
export function resolveAgentId(
	msg: ChannelMessage,
	bindings: Binding[],
	defaultAgentId?: string,
): string | null {
	return route(msg, bindings) ?? defaultAgentId ?? null;
}
