# Stdio Channel — Local Terminal REPL

**What:** `harvey chat` — a lightweight local REPL for talking to agents without running the daemon.

**Why:** Two modes of operation give users choice:
- `harvey start` — background daemon, persistent across sessions, connects Telegram and other channels
- `harvey chat` — foreground terminal, standalone, for interactive development and testing

## Design Rationale

### Scope Boundary

`StdioChannel` is **not** a daemon channel that runs parallel to telegram/discord. Instead, it's a **standalone host mode** that starts its own lightweight agent runtime for the duration of the session. When you exit `harvey chat`, the agent shuts down.

This avoids:
- **Lifecycle complexity** — Stdio would have no persistent daemon to reconnect to
- **Session model mismatch** — Terminal readline can't resume interrupted network connections (unlike Telegram)
- **Concurrency** — A single terminal interface cannot multiplex messages from daemon + user input

### Session Identity

Each `harvey chat` session is assigned a unique peer ID in format `stdio:<timestamp>`:

```javascript
"stdio:2026-05-24T17-30-50"  // new session
"stdio:2026-05-23T14-45-12"  // resumed session (--resume)
```

Dashes replace colons in timestamps (for filesystem safety). This is consistent with how Telegram assigns peer IDs (`telegram:123456789`) — the prefix identifies the channel origin.

### Busy Flag Pattern

Terminal input from the OS TTY buffer can flush multiple lines in one tick, triggering multiple `"line"` events concurrently. To prevent race conditions:

```typescript
// In StdioChannel.start()
rl.on("line", async (text: string) => {
  if (this.busy) return;  // Drop concurrent events
  this.busy = true;
  this.rl.pause();
  try {
    await this.onMessage(...);
  } finally {
    this.busy = false;
    this.rl.resume();
    this.rl.prompt();  // Re-show prompt
  }
});
```

This ensures messages are processed **serially**, in order, with exactly one prompt per input.

### Readline Lifecycle

Two readline instances are created sequentially, never concurrently:

1. **`pick-session.ts`** — If `--resume` flag, creates a readline for session selection UI, displays numbered list, closes before returning.
2. **`StdioChannel.start()`** — Creates the main readline for the actual conversation.

The sequential pattern prevents TTY conflicts. Once `pick-session` closes its interface, `StdioChannel` owns the terminal for the rest of the session.

## Architecture

### Layers

```
packages/lib        ← pure logic (Router, Memory, Command Registry, JSONL append)
  ↑
packages/agent      ← Pi integration (Agent, runTurn, Reflection, Tools, Slash Commands)
  ↑
packages/app        ← channels + hosts (StdioChannel, TelegramChannel, startChat, host daemon)
```

**Critical constraint:** `runAgentTurn` must live in `packages/app` (not `packages/agent`) because it calls `channel.send()`, which is an app-layer concern. The flow is:

```
chat-host.ts → StdioChannel.onMessage → runAgentTurn(agent, msg) → channel.send(reply)
```

### Shared Responsibilities

`runAgentTurn` eliminates DRY duplication between `host.ts` (daemon) and `chat-host.ts` (standalone):

Both must:
1. Append user message to JSONL **before** calling LLM (durability first)
2. Show thinking indicator to user
3. Call `runTurn` with error handling
4. Synthesize dangling tool results
5. Send non-empty replies back via channel
6. Append assistant message to JSONL
7. Increment turn count

```typescript
// Used by both daemon and standalone
await runAgentTurn(agent, agentId, peerId, msg, channel);
```

### No Reflection

`StdioChannel` intentionally skips reflection queue integration. Reasoning:
- Reflection is async background task, but stdio session is **foreground interactive**
- When user exits `harvey chat`, the session ends — no persistent agent to store reflection context
- Telegram sessions persist; stdio sessions are ephemeral by design

Future: If users want reflection on terminal, add `--reflect` flag that buffers reflection tasks and prints results before exit.

## Command Line Interface

```bash
# New session with default agent
$ harvey chat

# Resume previous session (interactive picker)
$ harvey chat --resume

# Use specific agent
$ harvey chat --agent my-agent

# Combine
$ harvey chat --agent research --resume
```

Argument resolution:
- `--agent` → explicit agent ID
- `config.defaultAgentId` → fallback if not specified
- `config.agents[0].id` → ultimate fallback

Missing API key → exits 1 with error. This prevents silent failure.

## Slash Command Support

All standard commands work in terminal:

- `/help` — show available commands
- `/new` — start new session (implicit `/stop` first)
- `/undo` — undo last exchange (implicit `/stop` first)
- `/stop` — end current session
- `/rename` — rename current session
- `/memory read <path>` — peek at persistent memory

Commands are registered in `CommandRegistry` (shared with daemon) and dispatched before `runAgentTurn` is called. Unknown commands show friendly error.

## Output Format

Terminal always shows **batch output** (no streaming):

```
user> hello

agent> I'll help you with that. Here's what I found:
- item 1
- item 2

user> 
```

Thinking indicator appears briefly before LLM processes:

```
[  thinking... ]
[                  ]  ← cleared before reply
```

## Error Handling

Two layers:

**Inner (LLM errors):** `runTurn` throws → caught, logged with context (agentId, peerId), user sees "Sorry, something went wrong." User message still appended to JSONL.

**Outer (IO failures):** `appendJsonl`, `channel.send`, `incrementTurnCount` fail → caught, best-effort error reply sent, logged. Prevents silent corruption.

```typescript
try {
  try {
    replyText = await runTurn(...);
  } catch (err) {
    // LLM error
    console.error(`[${agentId}/${peerId}] LLM error:`, err);
    replyText = "Sorry, something went wrong.";
  }
  // Send reply, append JSONL
  if (replyText) await channel.send("direct", replyText);
  await appendJsonl(...);
} catch (err) {
  // IO error
  console.error(`[${agentId}/${peerId}] IO error:`, err);
  await channel.send("direct", "System error. Check logs.").catch(() => {});
}
```

## JSONL Persistence

Identical to daemon mode — each session has a `.jsonl` file:

```
~/.harvey-agent/agents/<agent-id>/sessions/stdio:2026-05-24T17-30-50.jsonl
```

Each line is a JSON object: `{ role, content, timestamp }`. Append-only. No transaction isolation — single-process writes.

## Testing Strategy

Three layers of test coverage:

| Type | File | Purpose |
|------|------|---------|
| **Unit** | `stdio.test.ts` | TTY detection, busy flag, readline lifecycle, send/stop |
| **Unit** | `run-agent-turn.test.ts` | Turn logic — JSONL append, thinking indicator, errors |
| **Unit** | `pick-session.test.ts` | Session picker — list/select/new |
| **Unit** | `chat-host.test.ts` | CLI args, agent resolution, slash command dispatch |
| **Integration** | `stdio-chat.test.ts` | End-to-end with faux provider, one turn, JSONL verify |

All unit tests mock `readline` and `@harvey-agent/agent` to avoid real stdin/LLM calls. Integration test uses real Agent with faux provider.

## Constraints and Invariants

- **Serial message processing** — Busy flag ensures exactly one message in flight. Concurrent events dropped.
- **Foreground-only** — No backgrounding. `SIGINT` → exit cleanly.
- **Single agent per session** — Agent ID is fixed at startup. No switching mid-session.
- **Append-only JSONL** — No transaction rollback on error; best-effort append.
- **No streaming** — All replies are complete text blocks, not streamed chunks.

## Future Extensions

**Reflection on terminal:** Add `--reflect` flag. Buffer reflection tasks in-memory, print results before exit (non-interactive).

**Batch mode:** `echo "hello" | harvey chat --agent research` — read stdin instead of TTY, no prompt.

**Log tailing:** `harvey chat --agent research --tail logs/chat.log` — view live agent decision-making.

**Session export:** `harvey chat --resume --export session.json` — save session as JSON before exit.

**Multi-turn preview:** Show token count estimate before send (requires Pi integration).

## See Also

- [Installation guide](../how-to/runbook.md#local-terminal) — running `harvey chat`
- [ADR-004: Single process, multi-agent](../rfcs/2026-05-09-004-single-process-multi-agent.md) — why one Node process per `harvey start` or `harvey chat`
- [ADR-013: /new and /undo implicit stop](../rfcs/2026-05-11-013-new-undo-implicit-stop.md) — slash command lifecycle
