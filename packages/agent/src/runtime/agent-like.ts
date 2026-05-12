// borrow-from: pi/packages/agent-core Agent interface (structural subset)
// Defines the minimal duck-type that app/host needs from a Pi Agent.
// Keeping this in the agent package means app never imports Pi types directly.
export interface AgentLike {
	subscribe(cb: (evt: unknown) => void): () => void;
	prompt(text: string): Promise<void>;
	abort(): Promise<void>;
	readonly state: { messages: unknown[] };
}
