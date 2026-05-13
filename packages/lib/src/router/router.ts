// borrow-from: openclaw/src/router/router.ts (priority-level matching); dropped: guild/team matching, wildcard peers
// priority: peer exact > accountId exact > channel-only; tie-break by config array order

export type { Binding } from "../types/binding.js";
export type { BindingMatch } from "../types/binding.js";
import type { Binding } from "../types/binding.js";

export interface ChannelMessage {
	channel: string;
	accountId: string;
	peer: string;
}

type Priority = 3 | 2 | 1;

function matchPriority(msg: ChannelMessage, binding: Binding): Priority | null {
	const { match } = binding;
	if (match.channel !== msg.channel) return null;

	const hasAccountId = match.accountId !== undefined;
	const hasPeer = match.peer !== undefined;

	if (hasPeer) {
		if (!hasAccountId || match.accountId !== msg.accountId) return null;
		if (match.peer!.id !== msg.peer) return null;
		return 3; // peer exact
	}

	if (hasAccountId) {
		if (match.accountId !== msg.accountId) return null;
		return 2; // accountId exact
	}

	return 1; // channel only
}

export function route(msg: ChannelMessage, bindings: Binding[]): string | null {
	let best: { agentId: string; priority: Priority } | null = null;

	for (const binding of bindings) {
		const p = matchPriority(msg, binding);
		if (p === null) continue;
		if (best === null || p > best.priority) {
			best = { agentId: binding.agentId, priority: p };
		}
	}

	return best?.agentId ?? null;
}

/** Alias for route() with optional defaultAgentId fallback. */
export function resolveAgentId(
	msg: ChannelMessage,
	bindings: Binding[],
	defaultAgentId?: string,
): string | null {
	return route(msg, bindings) ?? defaultAgentId ?? null;
}
