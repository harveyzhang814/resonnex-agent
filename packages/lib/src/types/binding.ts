// borrow-from: openclaw/src/bindings/binding.ts; dropped: guildId, teamId, roles, wildcards
export type PeerKind = "direct" | "group";

export interface BindingMatch {
	channel: string;
	accountId?: string;
	peer?: { kind: PeerKind; id: string };
}

export interface Binding {
	agentId: string;
	match: BindingMatch;
}
