// borrow-from: host.ts onMessage loop (same logic, extracted to eliminate DRY)
// MUST live in packages/app — calls channel.send() which is an app-layer concern.
// packages/agent must not import Channel types (CLAUDE.md layering constraint).
// dropped: reflection queue (stdio sessions intentionally skip memory accumulation)
import {
  getLastAssistantMessage,
  runTurn,
  synthesizeDanglingToolResults,
} from "@harvey-agent/agent";
import type { Agent } from "@harvey-agent/agent";
import { appendJsonl, incrementTurnCount, type ChannelMessage } from "@harvey-agent/lib";
import type { Channel } from "../channels/channel.js";

export async function runAgentTurn(
  agent: Agent,
  agentId: string,
  peerId: string,
  msg: ChannelMessage,
  channel: Channel,
): Promise<void> {
  try {
    // Persist user message before calling LLM (so it's durable even if runTurn throws)
    await appendJsonl(agentId, peerId, {
      role: "user",
      content: msg.text,
      timestamp: msg.receivedAt,
    });

    // Show activity indicator. rl is paused at call site — stdout write is safe.
    process.stdout.write("agent thinking...\r");

    let replyText = "";
    try {
      replyText = await runTurn(agent, msg.text);
    } catch (err) {
      process.stdout.write("                  \r"); // clear indicator
      console.error(`harvey: runTurn error — agentId=${agentId} peerId=${peerId}`, err);
      await channel.send(msg.peer, "Sorry, something went wrong.");
      return;
    }

    process.stdout.write("                  \r"); // clear indicator

    const synths = synthesizeDanglingToolResults(agent) ?? [];
    for (const s of synths) await appendJsonl(agentId, peerId, s);

    if (replyText) await channel.send(msg.peer, replyText);

    const last = getLastAssistantMessage(agent);
    if (last) await appendJsonl(agentId, peerId, last);

    await incrementTurnCount(agentId, peerId);
  } catch (err) {
    // Secondary I/O failure (appendJsonl, incrementTurnCount, channel.send) — log and surface.
    console.error(`harvey: runAgentTurn I/O error — agentId=${agentId} peerId=${peerId}`, err);
    try {
      await channel.send(msg.peer, "Sorry, something went wrong.");
    } catch {
      // channel.send itself failed — nothing more we can do
    }
  }
}
