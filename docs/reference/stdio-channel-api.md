# StdioChannel API Reference

Formal API specification for `harvey chat` — local terminal REPL mode.

## Overview

| Aspect | Details |
|--------|---------|
| **Module** | `packages/app/src/channels/stdio.ts` |
| **Type** | Channel implementation (implements `Channel` interface) |
| **Runtime** | Node.js (readline stdlib), TTY-only |
| **Session lifetime** | Foreground process; exits on Ctrl+C |

## File Map

| File | Purpose | Type |
|------|---------|------|
| `packages/app/src/channels/stdio.ts` | StdioChannel class | Implementation |
| `packages/app/src/channels/stdio.test.ts` | Unit tests (8 cases) | Unit test |
| `packages/app/src/host/run-agent-turn.ts` | Shared turn helper | Implementation |
| `packages/app/src/host/run-agent-turn.test.ts` | Unit tests (4 cases) | Unit test |
| `packages/app/src/host/pick-session.ts` | Session picker for --resume | Implementation |
| `packages/app/src/host/pick-session.test.ts` | Unit tests (6 cases) | Unit test |
| `packages/app/src/host/chat-host.ts` | Chat host assembler | Implementation |
| `packages/app/src/host/chat-host.test.ts` | Unit tests (5 cases) | Unit test |
| `packages/app/src/bin/harvey.ts` | CLI entry point (modified) | Implementation |
| `packages/app/src/host/host.ts` | Daemon host (modified, DRY refactor) | Implementation |
| `tests/integration/stdio-chat.test.ts` | E2E with faux provider | Integration test |

---

## API Signatures

### StdioChannel

```typescript
export class StdioChannel implements Channel {
  readonly id = "stdio";

  constructor(peerId: string);

  /**
   * Start listening for user input.
   * Throws if stdin is not a TTY.
   * Blocks until stop() is called.
   * @param onMessage Called for each non-empty line user enters
   * @throws Error("harvey chat requires an interactive TTY")
   */
  async start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void>;

  /**
   * Send a message to stdout with "agent> " prefix.
   * @param peer { kind: "direct" | "group"; id: string }
   * @param text Reply text
   */
  async send(
    peer: { kind: "direct" | "group"; id: string },
    text: string,
  ): Promise<void>;

  /**
   * Close readline interface and resolve start() promise.
   */
  async stop(): Promise<void>;
}
```

**Invariants:**
- `id` is always `"stdio"`
- `peerId` is assigned at construction and immutable
- `start()` blocks forever until `stop()` is called
- `send()` is async but fires synchronously (no I/O wait)
- Readline is paused during `onMessage`, resumed after
- Concurrent line events are dropped (busy flag guard)

---

### runAgentTurn

```typescript
export async function runAgentTurn(
  agent: Agent,
  agentId: string,
  peerId: string,
  msg: ChannelMessage,
  channel: Channel,
): Promise<void>;
```

**Responsibility:** Single turn of agent inference with persistence.

**Flow:**
1. Append user message to JSONL (durable even if LLM fails)
2. Show thinking indicator: `"agent thinking...\r"`
3. Call `runTurn(agent, msg.text)` with error handling
4. Clear thinking indicator: `"                  \r"`
5. Synthesize dangling tool results (if any) → append to JSONL
6. If reply non-empty, call `channel.send(msg.peer, replyText)`
7. Append last assistant message to JSONL (if present)
8. Increment turn count

**Error Handling:**
- **LLM error** → Log to console, send "Sorry, something went wrong.", return early (no assistant JSONL)
- **IO error** (appendJsonl/channel.send/incrementTurnCount) → Log, send system error, return

**Parameters:**
- `agent` — Pi Agent instance with state.messages, tools, etc.
- `agentId` — Used for JSONL path: `~/.harvey-agent/agents/<agentId>/sessions/`
- `peerId` — Session identity: `stdio:<timestamp>` or `stdio:resumed` etc.
- `msg` — ChannelMessage from user input
- `channel` — Channel instance (StdioChannel in standalone, TelegramChannel in daemon)

**Returns:** void. All state persisted as side effects.

---

### pickSession

```typescript
export async function pickSession(agentId: string): Promise<string>;
```

**Responsibility:** Interactive session selector for `--resume` flag.

**Flow:**
1. Scan `~/.harvey-agent/agents/<agentId>/sessions/`
2. Filter primary JSONL files (exclude archives: `*.1.jsonl`, `*.2.jsonl`, etc.)
3. Sort by mtime descending (most recent first)
4. Create own readline interface
5. Display numbered list with timestamps
6. Prompt: `"Select [1-N] or Enter to start new: "`
7. Close own readline before returning
8. Return selected peerId or new `stdio:<timestamp>`

**Return Cases:**
- **No sessions exist** → `"No sessions found, starting new session."` → new peerId
- **Valid selection (1-N)** → return peerId at that index
- **Empty input (Enter)** → new peerId
- **Out-of-range or non-numeric** → new peerId

**Generated peerId format:**
```javascript
`stdio:${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`
// Example: "stdio:2026-05-24T17-30-50"
```

**Important:** pickSession creates and closes its own readline interface before returning, ensuring sequential (never concurrent) with StdioChannel.start().

---

### startChat

```typescript
export interface ChatOptions {
  agentId?: string;
  resume?: boolean;
}

export async function startChat(opts: ChatOptions = {}): Promise<void>;
```

**Responsibility:** Assemble all components and start interactive session.

**Flow:**
1. Load config from `~/.harvey-agent/config.json`
2. Resolve agentId: `opts.agentId ?? cfg.defaultAgentId ?? cfg.agents[0]?.id`
3. Validate apiKey from env: `process.env[cfg.providers.main.apiKeyEnv]`
4. Call pickSession if `opts.resume`, else generate newPeerId
5. Create AgentManager, restore session from JSONL
6. Create CommandRegistry, register 5 built-in commands
7. Create StdioChannel with peerId
8. Set up SIGINT handler: log "harvey: bye", stop channel, exit(0)
9. Print banner: `"harvey chat — agent: X  session: Y"`
10. Call `channel.start(onMessage)` (blocks until exit)

**onMessage handler:**
- Parse input for slash commands via registry.parse()
- If command: dispatch via cmd.execute()
- If unknown command: print "Unknown command. /help to list."
- Else: call `runAgentTurn(...)`

**Exit codes:**
- **0** — Normal exit (Ctrl+C or /stop)
- **1** — Config error (missing agentId or apiKey)
- **2** — CLI error (see harvey.ts below)

---

### harvey.ts — chat subcommand

```typescript
case "chat": {
  const { startChat } = await import("../host/chat-host.js");
  const agentIdx = process.argv.indexOf("--agent");
  const agentId = agentIdx !== -1 ? process.argv[agentIdx + 1] : undefined;
  const resume = process.argv.includes("--resume");
  await startChat({ agentId, resume });
  return;
}
```

**CLI:**
```bash
$ harvey chat                      # new session, default agent
$ harvey chat --agent research     # new session, specified agent
$ harvey chat --resume             # resume session, pick from list
$ harvey chat --agent r --resume   # resume session with specific agent
```

**Exit codes:**
- **2** — `--agent` flag without value: `"harvey chat: --agent requires a value"`

---

## Data Models

### ChannelMessage

```typescript
interface ChannelMessage {
  channel: "stdio" | "telegram" | ...;  // always "stdio" for StdioChannel
  accountId: string;                     // always "local" for stdio
  peer: {
    kind: "direct" | "group";           // always "direct" for stdio
    id: string;                          // peerId: "stdio:..."
  };
  text: string;                          // user input (trimmed)
  receivedAt: number;                    // Date.now()
}
```

### JSONL Format

Session storage at: `~/.harvey-agent/agents/<agentId>/sessions/<peerId>.jsonl`

Each line is a JSON object:

```json
{
  "role": "user" | "assistant",
  "content": "text",
  "timestamp": 1234567890
}
```

**Write order:**
1. User message appended immediately
2. Tool result messages appended (if dangling)
3. Assistant message appended after LLM reply
4. Turn count incremented

**Invariant:** append-only. Errors do not roll back partial writes.

---

## Error Codes & Messages

| Scenario | Message | Exit Code | JSONL State |
|----------|---------|-----------|-------------|
| stdin not TTY | `"harvey chat requires an interactive TTY"` | throws | — |
| missing agentId | `"harvey chat: no agent configured"` | 1 | — |
| missing API key | `"harvey chat: missing env var {ENV_VAR}"` | 1 | — |
| --agent no value | `"harvey chat: --agent requires a value"` | 2 | — |
| LLM error | `"Sorry, something went wrong."` | — (sent to channel) | user only |
| IO error | `"System error. Check logs."` | — (best-effort) | partial (user + some tools) |
| unknown command | `"Unknown command. /help to list."` | — (printed, session continues) | — |

---

## Test Coverage

| Layer | File | Count | Focus |
|-------|------|-------|-------|
| **Unit: StdioChannel** | `stdio.test.ts` | 8 | TTY check, busy flag, prompt, send format, stop |
| **Unit: runAgentTurn** | `run-agent-turn.test.ts` | 4 | success path, empty reply, thinking indicator, error path |
| **Unit: pickSession** | `pick-session.test.ts` | 6 | 0 sessions, valid selection, Enter, invalid range, non-numeric, readline close |
| **Unit: startChat** | `chat-host.test.ts` | 5 | agentId resolution (flag, default, fallback), peerId generation, resume flow |
| **Integration** | `stdio-chat.test.ts` | 2 | faux provider turn, JSONL structure |
| **Total** | — | **25** | — |

**All tests use faux provider (no real LLM in CI).**

---

## Constraints & Invariants

### Design Constraints

1. **TTY-only** — Requires `process.stdin.isTTY === true`. Fails fast rather than hanging on pipe.
2. **Single readline** — One instance per session (StdioChannel creates after pickSession closes).
3. **Serial processing** — Busy flag drops concurrent line events from TTY buffer flush.
4. **Foreground process** — No daemon mode. Exits completely on Ctrl+C.
5. **Single agent** — Agent ID fixed at startup. No switching mid-session.
6. **No reflection** — Intentionally skips reflection queue (stdio sessions are ephemeral).
7. **Batch output** — No streaming. All replies are complete text blocks.

### Data Invariants

1. **Peering model** — All messages use `peer: { kind: "direct", id: "stdio:..." }`
2. **Account** — Always `accountId: "local"` (not Telegram ID or Discord handle)
3. **Channel ID** — Always `channel: "stdio"` (immutable at class level)
4. **JSONL append-only** — Never read/modify/truncate existing entries
5. **Turn order** — User message always appended before LLM reply (ensures durability)

---

## Dependencies

### Internal
- `@harvey-agent/lib` — Config, JSONL, paths, Router, Registry
- `@harvey-agent/agent` — Agent, CommandRegistry, runTurn, tools, slash commands
- `packages/app` — Channel interface, AgentManager, host utilities

### External
- `node:readline` — Stdlib, no npm dependency
- `node:fs`, `node:path`, `node:events` — Stdlib
- `@earendil-works/pi-agent-core` — Agent runtime (via @harvey-agent/agent)

### Test only
- `vitest` — Test runner
- `vi.mock("node:readline")` — Mock readline for unit tests
- `@earendil-works/pi-ai` — Faux provider for integration tests

---

## Future Extensions

**Reflection on terminal:** Add `--reflect` flag. Buffer reflection tasks in-memory, flush before exit.

**Batch mode:** `echo "hello" | harvey chat` → read stdin (no TTY check), no prompt.

**Log following:** `--tail logs/chat.log` → stream live decisions.

**Session export:** `--export session.json` → save JSONL as JSON before exit.

---

## See Also

- [explanation/stdio-channel.md](../explanation/stdio-channel.md) — Why and how (design rationale)
- [ADR-004: Single process, multi-agent](../../rfcs/2026-05-09-004-single-process-multi-agent.md) — Architecture
- [ADR-013: /new and /undo implicit stop](../../rfcs/2026-05-11-013-new-undo-implicit-stop.md) — Command lifecycle
