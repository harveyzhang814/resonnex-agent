// borrow-from: host.ts (AgentManager init, CommandRegistry setup)
// dropped: Telegram channel, multi-account, reflection queue
// Reflection skipped intentionally — stdio sessions do not accumulate memory candidates.
import {
  CommandRegistry,
  helpCommand,
  newCommand,
  renameCommand,
  stopCommand,
  undoCommand,
} from "@harvey-agent/agent";
import { loadConfig } from "@harvey-agent/lib";
import { StdioChannel } from "../channels/stdio.js";
import { AgentManager } from "./agent-manager.js";
import { pickSession } from "./pick-session.js";
import { runAgentTurn } from "./run-agent-turn.js";

export interface ChatOptions {
  agentId?: string;
  resume?: boolean;
}

function newPeerId(): string {
  return `stdio:${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
}

export async function startChat(opts: ChatOptions = {}): Promise<void> {
  const cfg = loadConfig();
  const agentId = opts.agentId ?? cfg.defaultAgentId ?? cfg.agents[0]?.id;
  if (!agentId) {
    console.error("harvey chat: no agent configured");
    process.exit(1);
  }

  const apiKey = process.env[cfg.providers.main.apiKeyEnv];
  if (!apiKey) {
    console.error(`harvey chat: missing env var ${cfg.providers.main.apiKeyEnv}`);
    process.exit(1);
  }

  // pickSession creates its OWN readline and closes it before returning.
  // StdioChannel.start() then creates a second readline — sequential, never concurrent.
  const peerId = opts.resume ? await pickSession(agentId) : newPeerId();

  const agentManager = new AgentManager(cfg.agents, {
    provider: cfg.providers.main.provider,
    model: cfg.providers.main.model,
    apiKey,
  });
  // ensureSessionRestored no-ops gracefully for a brand-new peerId (JSONL absent → empty restore)
  await agentManager.ensureSessionRestored(agentId, peerId);

  const registry = new CommandRegistry();
  registry.register(helpCommand(registry));
  registry.register(stopCommand);
  registry.register(newCommand);
  registry.register(undoCommand);
  registry.register(renameCommand);

  const channel = new StdioChannel(peerId);

  process.once("SIGINT", async () => {
    console.log("\nharvey: bye");
    await channel.stop();
    process.exit(0);
  });

  console.log(`harvey chat — agent: ${agentId}  session: ${peerId}`);
  console.log("Type your message and press Enter. /help for commands. Ctrl+C to exit.\n");

  await channel.start(async (msg) => {
    const parsed = registry.parse(msg.text);
    if (parsed) {
      const cmd = registry.find(parsed.name);
      if (!cmd) {
        process.stdout.write("Unknown command. /help to list.\n");
        return;
      }
      await cmd.execute({
        agentId,
        agent: agentManager.get(agentId),
        channelMsg: msg,
        send: (t) => channel.send(msg.peer, t),
        args: parsed.args,
      });
      return;
    }

    await runAgentTurn(agentManager.get(agentId), agentId, peerId, msg, channel);
  });
}
