// borrow-from: openclaw/src/crestodian/crestodian.ts (TTY check, readline loop)
// dropped: streaming tokens, approval modal, prompt_toolkit TUI
import * as readline from "node:readline";
import type { ChannelMessage } from "@harvey-agent/lib";
import type { Channel } from "./channel.js";

export class StdioChannel implements Channel {
  readonly id = "stdio";
  private rl: readline.Interface | null = null;
  private busy = false; // mutex: prevents concurrent line handling on OS TTY buffer flush

  constructor(private readonly peerId: string) {}

  async start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void> {
    if (!process.stdin.isTTY) {
      throw new Error("harvey chat requires an interactive TTY");
    }

    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: "you> ",
    });

    this.rl.prompt();

    this.rl.on("line", async (line: string) => {
      const text = line.trim();
      if (!text) { this.rl?.prompt(); return; }

      // Drop if still processing previous message (OS TTY buffer may flush multiple lines).
      if (this.busy) { return; }
      this.busy = true;
      this.rl?.pause();

      try {
        await onMessage({
          channel: "stdio",
          accountId: "local",
          peer: { kind: "direct", id: this.peerId },
          text,
          receivedAt: Date.now(),
        });
      } catch (err) {
        process.stdout.write(`\nerror> ${(err as Error).message ?? String(err)}\n`);
      } finally {
        this.busy = false;
        this.rl?.resume();
        this.rl?.prompt();
      }
    });

    await new Promise<void>((resolve) => this.rl!.on("close", resolve));
  }

  async send(_peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void> {
    // rl is paused at call site — safe to write stdout directly.
    process.stdout.write(`\nagent> ${text}\n\n`);
  }

  async stop(): Promise<void> {
    this.rl?.close();
  }
}
