// borrow-from: openclaw/src/agents/agent-manager.ts (lazy-init + Map cache); dropped: hot-reload, health-check pings
import { createAgent, restoreSession } from "@harvey-agent/agent";
import type { Agent } from "@harvey-agent/agent";
import { type AgentConfig, loadRecentMessages } from "@harvey-agent/lib";

export interface ProviderConfig {
	provider: string;
	model: string;
	apiKey: string;
}

export class AgentManager {
	private readonly agents = new Map<string, Agent>();
	private readonly restoredSessions = new Set<string>();

	constructor(
		private readonly agentConfigs: AgentConfig[],
		private readonly providerConfig: ProviderConfig,
	) {}

	get(agentId: string): Agent {
		let agent = this.agents.get(agentId);
		if (!agent) {
			const config = this.agentConfigs.find((c) => c.id === agentId);
			if (!config) throw new Error(`No agent config for id: ${agentId}`);
			agent = createAgent({ config, ...this.providerConfig });
			this.agents.set(agentId, agent);
		}
		return agent;
	}

	async ensureSessionRestored(agentId: string, peerId: string): Promise<void> {
		const key = `${agentId}:${peerId}`;
		if (this.restoredSessions.has(key)) return;
		this.restoredSessions.add(key);
		const config = this.agentConfigs.find((c) => c.id === agentId);
		const max = config?.session?.maxInMemoryMessages ?? 100;
		const messages = await loadRecentMessages(agentId, peerId, max);
		restoreSession(this.get(agentId), messages);
	}
}
