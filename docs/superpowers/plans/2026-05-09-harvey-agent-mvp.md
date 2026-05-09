# harvey-agent MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a personal multi-agent system on top of Pi-coding-agent: 2-3 isolated agents, dual-layer memory, Telegram channel + stubs for Discord/Feishu, async reflection mechanism with manual CLI curation (auto-nudge code shipped but disabled by default per ADR-001).

**Architecture:** 3-package npm monorepo (`lib`/`agent`/`app`). Single Node process. Pi consumed read-only as `@earendil-works/pi-agent-core` 0.74.0. Memory injected per-turn via `transformContext` (not systemPrompt) for next-turn freshness. Reflection runs on main thread async with p-queue concurrency=1. All file IO single-writer-per-path with `proper-lockfile`.

**Tech Stack:** TypeScript (Node 20+), tsx (no build for dev), vitest, biome, typebox, p-queue, proper-lockfile, telegraf, pino + pino-rotating-file. Pi 0.74.0 as npm dep.

**Spec reference:** `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md` — authoritative on architecture, file formats, error handling. This plan implements that spec faithfully.

**ADR reference:** `docs/superpowers/decisions/2026-05-09-001-nudge-deferred-default-off.md` — records the decision to ship nudge code but default-off in v0.1.

---

## Conventions (read once, apply everywhere)

**Branching**: Each phase on its own `feature/p<N>-<slug>` branch (per `workflow-config.yml`). Merge into `staging` after phase DoD passes; `staging` → `main` on overall MVP DoD.

**Commits**: Conventional commits, max 80 char subject (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`). Co-author trailer on Claude-paired commits.

**TDD**: Write failing test → run → implement minimal → run → commit. Pure config tasks skip the test step.

**Boundaries**:
- `lib` imports only Node stdlib + `typebox` + `proper-lockfile` (no Pi, no IO except files)
- `agent` is the **only** place that imports `@earendil-works/pi-agent-core` and `@earendil-works/pi-ai`
- `app` imports `lib` + `agent` + channel SDKs (`telegraf`)

**Test command**: `npm test` (runs vitest across all workspaces). Single file: `npx vitest run packages/<pkg>/src/<path>.test.ts`.

**Borrow discipline** (per spec §10): each new module's source file head writes a one-line comment naming the upstream reference (Openclaw / Hermes / Pi) and what was deliberately dropped.

---

## Phase 0 — Scaffolding (~0.5 day)

**Branch**: `feature/p0-scaffold`

**Goal**: empty 3-package monorepo runs, `harvey doctor` reports config status.

### Task 0.1: Initialize npm workspaces + root package.json

**Files:**
- Create: `package.json`
- Create: `.nvmrc`
- Create: `.gitignore`

- [ ] **Step 1: Write root package.json**

```json
{
  "name": "harvey-agent",
  "version": "0.1.0-dev",
  "private": true,
  "type": "module",
  "workspaces": [
    "packages/lib",
    "packages/agent",
    "packages/app"
  ],
  "scripts": {
    "test": "vitest --run",
    "test:watch": "vitest",
    "check": "biome check .",
    "check:fix": "biome check --write ."
  },
  "devDependencies": {
    "@biomejs/biome": "^2.3.5",
    "@types/node": "^20.0.0",
    "tsx": "^4.0.0",
    "typescript": "^5.6.0",
    "vitest": "^1.0.0"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

- [ ] **Step 2: Write .nvmrc**

```
v20.18.0
```

- [ ] **Step 3: Write .gitignore**

```gitignore
node_modules/
dist/
*.log
.env
.env.local
.DS_Store
coverage/
```

- [ ] **Step 4: Install**

Run: `npm install`
Expected: workspace symlinks created (no packages exist yet so installer just sets up root deps).

- [ ] **Step 5: Commit**

```bash
git checkout -b feature/p0-scaffold
git add package.json .nvmrc .gitignore
git commit -m "chore: init npm workspaces root"
```

---

### Task 0.2: tsconfig + biome config (mirror Pi conventions)

**Files:**
- Create: `tsconfig.base.json`
- Create: `tsconfig.json`
- Create: `biome.json`

- [ ] **Step 1: Write tsconfig.base.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "lib": ["ES2022"],
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "moduleResolution": "Node16",
    "resolveJsonModule": true,
    "useDefineForClassFields": false,
    "types": ["node"]
  }
}
```

- [ ] **Step 2: Write tsconfig.json (project references)**

```json
{
  "extends": "./tsconfig.base.json",
  "files": [],
  "references": [
    { "path": "./packages/lib" },
    { "path": "./packages/agent" },
    { "path": "./packages/app" }
  ]
}
```

- [ ] **Step 3: Write biome.json (mirrors Pi's style)**

```json
{
  "$schema": "https://biomejs.dev/schemas/2.3.5/schema.json",
  "linter": {
    "enabled": true,
    "rules": {
      "recommended": true,
      "style": { "noNonNullAssertion": "off", "useConst": "error" },
      "suspicious": { "noExplicitAny": "off" }
    }
  },
  "formatter": {
    "enabled": true,
    "indentStyle": "tab",
    "indentWidth": 3,
    "lineWidth": 120
  },
  "files": {
    "includes": ["packages/*/src/**/*.ts", "!**/node_modules/**/*", "!**/dist/**/*"]
  }
}
```

- [ ] **Step 4: Verify biome runs**

Run: `npx biome check .`
Expected: no errors (no source files yet).

- [ ] **Step 5: Commit**

```bash
git add tsconfig.base.json tsconfig.json biome.json
git commit -m "chore: add tsconfig + biome (mirror pi conventions)"
```

---

### Task 0.3: Create 3 empty package skeletons

**Files:**
- Create: `packages/lib/package.json`, `packages/lib/tsconfig.json`, `packages/lib/src/index.ts`
- Create: `packages/agent/package.json`, `packages/agent/tsconfig.json`, `packages/agent/src/index.ts`
- Create: `packages/app/package.json`, `packages/app/tsconfig.json`, `packages/app/src/index.ts`

- [ ] **Step 1: lib package.json**

```json
{
  "name": "@harvey-agent/lib",
  "version": "0.1.0-dev",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "scripts": { "test": "vitest --run" },
  "dependencies": {
    "@sinclair/typebox": "^0.32.0",
    "proper-lockfile": "^4.1.2"
  },
  "devDependencies": {
    "@types/proper-lockfile": "^4.1.4"
  }
}
```

- [ ] **Step 2: lib tsconfig.json**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "./src", "outDir": "./dist", "composite": true },
  "include": ["src/**/*"]
}
```

- [ ] **Step 3: lib src/index.ts (sentinel export)**

```typescript
// @harvey-agent/lib — pure logic layer; no Pi, no network IO
export const LIB_VERSION = "0.1.0-dev";
```

- [ ] **Step 4: agent package.json**

```json
{
  "name": "@harvey-agent/agent",
  "version": "0.1.0-dev",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "scripts": { "test": "vitest --run" },
  "dependencies": {
    "@earendil-works/pi-agent-core": "^0.74.0",
    "@earendil-works/pi-ai": "^0.74.0",
    "@harvey-agent/lib": "*",
    "p-queue": "^8.0.0",
    "shell-quote": "^1.8.1"
  },
  "devDependencies": {
    "@types/shell-quote": "^1.7.5"
  }
}
```

- [ ] **Step 5: agent tsconfig.json + index.ts**

`packages/agent/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "./src", "outDir": "./dist", "composite": true },
  "include": ["src/**/*"],
  "references": [{ "path": "../lib" }]
}
```

`packages/agent/src/index.ts`:
```typescript
// @harvey-agent/agent — Pi integration layer; ONLY package importing pi-agent-core
export const AGENT_VERSION = "0.1.0-dev";
```

- [ ] **Step 6: app package.json**

```json
{
  "name": "@harvey-agent/app",
  "version": "0.1.0-dev",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "bin": {
    "harvey": "./src/bin/harvey.ts"
  },
  "scripts": { "test": "vitest --run" },
  "dependencies": {
    "@harvey-agent/agent": "*",
    "@harvey-agent/lib": "*",
    "pino": "^9.0.0",
    "pino-roll": "^2.0.0",
    "telegraf": "^4.16.0"
  }
}
```

- [ ] **Step 7: app tsconfig.json + index.ts**

`packages/app/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "./src", "outDir": "./dist", "composite": true },
  "include": ["src/**/*"],
  "references": [{ "path": "../lib" }, { "path": "../agent" }]
}
```

`packages/app/src/index.ts`:
```typescript
// @harvey-agent/app — IO + entry point; depends on lib + agent
export const APP_VERSION = "0.1.0-dev";
```

- [ ] **Step 8: Install + verify**

Run: `npm install`
Expected: workspace symlinks under `node_modules/@harvey-agent/`.

Run: `npx tsc --build`
Expected: builds 3 packages without error.

- [ ] **Step 9: Commit**

```bash
git add packages/
git commit -m "chore: scaffold lib agent app packages"
```

---

### Task 0.4: harvey doctor CLI + structured startup error formatter

**Files:**
- Create: `packages/lib/src/diagnose/format-error.ts`
- Create: `packages/lib/src/diagnose/format-error.test.ts`
- Create: `packages/app/src/bin/harvey.ts`

- [ ] **Step 1: Write failing test for error formatter**

`packages/lib/src/diagnose/format-error.test.ts`:
```typescript
import { describe, expect, it } from "vitest";
import { formatStartupError } from "./format-error.js";

describe("formatStartupError", () => {
  it("formats config schema error with field path and suggestion", () => {
    const out = formatStartupError({
      kind: "schema",
      path: "/agents/0/workspace",
      expected: "string (resolvable path)",
      actual: undefined,
      suggestion: "set agents[0].workspace to e.g. ~/.harvey-agent/agents/coding/workspace",
    });
    expect(out).toContain("config error at /agents/0/workspace");
    expect(out).toContain("expected: string");
    expect(out).toContain("Try: harvey doctor");
  });

  it("formats missing env var", () => {
    const out = formatStartupError({
      kind: "env",
      name: "ANTHROPIC_API_KEY",
      suggestion: "export ANTHROPIC_API_KEY=sk-ant-...",
    });
    expect(out).toContain("missing env var: ANTHROPIC_API_KEY");
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run packages/lib/src/diagnose/format-error.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement format-error.ts**

```typescript
// borrow-from: openclaw/src/cli/doctor.ts (structured diagnose); kept simpler
type StartupError =
  | { kind: "schema"; path: string; expected: string; actual: unknown; suggestion: string }
  | { kind: "env"; name: string; suggestion: string }
  | { kind: "path"; path: string; reason: string; suggestion: string };

export function formatStartupError(err: StartupError): string {
  const lines: string[] = ["", "harvey-agent: startup failed", ""];
  if (err.kind === "schema") {
    lines.push(`  config error at ${err.path}`);
    lines.push(`    expected: ${err.expected}`);
    lines.push(`    actual:   ${JSON.stringify(err.actual)}`);
    lines.push(`    fix:      ${err.suggestion}`);
  } else if (err.kind === "env") {
    lines.push(`  missing env var: ${err.name}`);
    lines.push(`    fix: ${err.suggestion}`);
  } else {
    lines.push(`  path error: ${err.path}`);
    lines.push(`    reason: ${err.reason}`);
    lines.push(`    fix:    ${err.suggestion}`);
  }
  lines.push("", "Try: harvey doctor", "");
  return lines.join("\n");
}
```

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run packages/lib/src/diagnose/format-error.test.ts`
Expected: PASS.

- [ ] **Step 5: Implement harvey.ts CLI**

```typescript
#!/usr/bin/env -S npx tsx
// borrow-from: pi/packages/coding-agent/src/cli (Commander-style); kept minimal

const sub = process.argv[2];

async function main() {
  switch (sub) {
    case "doctor": {
      const { runDoctor } = await import("../diagnose/doctor.js");
      await runDoctor();
      return;
    }
    case "start":
    case "memory":
    case "install-service":
    case "restart":
      console.error(`harvey ${sub}: not yet implemented (phase 1+)`);
      process.exit(2);
      return;
    case undefined:
    case "--help":
    case "-h":
      console.log(`usage: harvey <doctor|start|memory|install-service|restart>`);
      return;
    default:
      console.error(`unknown subcommand: ${sub}`);
      process.exit(2);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 6: Stub doctor**

`packages/app/src/diagnose/doctor.ts`:
```typescript
// Phase 0 stub: just verifies node version + reports plan
export async function runDoctor(): Promise<void> {
  const nodeOk = parseInt(process.versions.node.split(".")[0], 10) >= 20;
  console.log(`node:        ${process.versions.node} ${nodeOk ? "OK" : "FAIL (need >= 20)"}`);
  console.log(`config:      not implemented (phase 1)`);
  console.log(`telegram:    not implemented (phase 1)`);
  console.log(`provider:    not implemented (phase 1)`);
  if (!nodeOk) process.exit(1);
}
```

- [ ] **Step 7: Verify CLI runs**

Run: `npx tsx packages/app/src/bin/harvey.ts doctor`
Expected: prints `node: v20.x.x OK` + 3 placeholder lines.

- [ ] **Step 8: Commit**

```bash
git add packages/lib/src/diagnose packages/app/src/bin packages/app/src/diagnose
git commit -m "feat: harvey doctor cli skeleton + error formatter"
```

---

### Task 0.5: Update CLAUDE.md to match final spec (post-OV2)

**Files:**
- Modify: `CLAUDE.md`

The existing CLAUDE.md describes pre-review architecture (mentions `waitForIdle()` death-loop, `structuredClone`). Bring in line with spec final form.

- [ ] **Step 1: Read current CLAUDE.md**

Run: `cat CLAUDE.md` to see exact content.

- [ ] **Step 2: Update reflection description block**

Find: 
```
- `agent_end` → `waitForIdle()` → `structuredClone` 最近 N 条消息 → p-queue（concurrency=1）→ LLM call → 写 `pending/<sessionId>-<ts>.md`
```

Replace with:
```
- `agent.subscribe('agent_end', listener)` listener **synchronously** enqueues with try/catch (NOT `waitForIdle()` — that deadlocks per Pi docs)
- snapshot via `JSON.parse(JSON.stringify(state.messages.slice(-N)))` — `structuredClone` may throw on AbortSignal/Error class instances inside AgentMessage
- listener checks local `sessionState.isAborting` flag (NOT `errorMessage` substring — Pi doesn't document the string)
- p-queue concurrency=1; dedup key = sessionId only; new enqueue replaces queued same-sessionId task
```

- [ ] **Step 3: Add `nudgeEnabled: false` default note in 关键约束 section**

Find the 关键约束 list and append:
```
- v0.1 默认 `config.memory.nudgeEnabled: false` —— auto-nudge 代码 ship 但运行时关，CLI（`harvey memory ...`）是主 curation 入口；启用条件见 ADR-001
```

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md to match post-review spec"
```

---

### Task 0.6: Phase 0 DoD verification

- [ ] **Step 1: Run full check**

Run: `npm run check && npx tsc --build && npx tsx packages/app/src/bin/harvey.ts doctor`
Expected: all pass; doctor prints node version + 3 placeholders.

- [ ] **Step 2: Verify workspace structure**

Run: `ls packages/lib/src packages/agent/src packages/app/src`
Expected: each has `index.ts`.

- [ ] **Step 3: Push branch + open merge to staging**

```bash
git push -u origin feature/p0-scaffold
# manually merge feature/p0-scaffold → staging via PR or fast-forward (per workflow-config.yml)
```

**Phase 0 DoD**: `npm run check` clean; `tsc --build` green; `harvey doctor` runs.

---

## Phase 1 — Single agent + Telegram end-to-end (~2-3 days)

**Branch**: `feature/p1-single-agent`

**Goal**: One hardcoded agent talks to one Telegram peer. Session jsonl persists. `/help` and `/stop` work. Prompt queue serializes concurrent inbound. Restart restores state.

### Task 1.1: Core types in `lib/types`

**Files:**
- Create: `packages/lib/src/types/agent-config.ts`
- Create: `packages/lib/src/types/binding.ts`
- Create: `packages/lib/src/types/channel-message.ts`
- Create: `packages/lib/src/types/candidate.ts`
- Create: `packages/lib/src/types/index.ts`

- [ ] **Step 1: agent-config.ts**

```typescript
import { Type, type Static } from "@sinclair/typebox";

export const AgentConfigSchema = Type.Object({
  id: Type.String(),
  workspace: Type.String(),
  tools: Type.Object({
    allow: Type.Array(Type.String()),
    bash: Type.Optional(Type.Object({ allow: Type.Array(Type.String()) })),
  }),
  memory: Type.Optional(Type.Object({
    nudgeEnabled: Type.Optional(Type.Boolean()),
    nudgeIntervalTurns: Type.Optional(Type.Number()),
    maxPendingShown: Type.Optional(Type.Number()),
    maxPending: Type.Optional(Type.Number()),
    coreMemoryByteCap: Type.Optional(Type.Number()),
    agentMemoryByteCap: Type.Optional(Type.Number()),
  })),
  session: Type.Optional(Type.Object({
    maxInMemoryMessages: Type.Optional(Type.Number()),
    maxLinesPerFile: Type.Optional(Type.Number()),
  })),
  steering: Type.Optional(Type.Object({
    mode: Type.Union([Type.Literal("one-at-a-time"), Type.Literal("all")]),
    followUpMode: Type.Union([Type.Literal("one-at-a-time"), Type.Literal("all")]),
  })),
});

export type AgentConfig = Static<typeof AgentConfigSchema>;

export const RootConfigSchema = Type.Object({
  version: Type.Literal(1),
  defaultAgentId: Type.Optional(Type.String()),
  providers: Type.Object({
    main: Type.Object({
      provider: Type.String(),
      model: Type.String(),
      apiKeyEnv: Type.String(),
    }),
    reflection: Type.Optional(Type.Object({
      provider: Type.String(),
      model: Type.String(),
      apiKeyEnv: Type.String(),
    })),
  }),
  agents: Type.Array(AgentConfigSchema),
  channels: Type.Object({
    telegram: Type.Optional(Type.Any()),
    discord: Type.Optional(Type.Any()),
    feishu: Type.Optional(Type.Any()),
  }),
  bindings: Type.Array(Type.Any()),
  reflection: Type.Optional(Type.Object({
    enabled: Type.Boolean(),
    tokenBudgetPerTask: Type.Number(),
    queueConcurrency: Type.Number(),
  })),
});

export type RootConfig = Static<typeof RootConfigSchema>;
```

- [ ] **Step 2: binding.ts**

```typescript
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
```

- [ ] **Step 3: channel-message.ts**

```typescript
export interface ChannelMessage {
  channel: string;            // "telegram" | "discord" | "feishu"
  accountId: string;          // which bot/account received it
  peer: { kind: "direct" | "group"; id: string };  // sender / chat
  text: string;
  attachments?: Array<{ type: "image"; data: string; mimeType: string }>;
  receivedAt: number;         // ms epoch
}
```

- [ ] **Step 4: candidate.ts**

```typescript
export type CandidateType = "fact" | "preference" | "failure";

export interface CandidateFrontmatter {
  id: string;                 // uuid v4
  text: string;               // <= 80 chars
  type: CandidateType;
  confidence: number;         // 0-1
  createdAt: string;          // ISO 8601
  sourceSessionId: string;
  nextEligibleTurn: number;
  dismissCount: number;
}
```

- [ ] **Step 5: index.ts (barrel)**

```typescript
export * from "./agent-config.js";
export * from "./binding.js";
export * from "./channel-message.js";
export * from "./candidate.js";
```

- [ ] **Step 6: Update lib/src/index.ts to re-export types**

```typescript
// @harvey-agent/lib — pure logic layer; no Pi, no network IO
export const LIB_VERSION = "0.1.0-dev";
export * from "./types/index.js";
```

- [ ] **Step 7: Build + commit**

Run: `npx tsc --build`
Expected: green.

```bash
git checkout -b feature/p1-single-agent
git add packages/lib/src/types packages/lib/src/index.ts
git commit -m "feat(lib): core types (config, binding, message, candidate)"
```

---

### Task 1.2: Path resolver in `lib/paths`

**Files:**
- Create: `packages/lib/src/paths/paths.ts`
- Create: `packages/lib/src/paths/paths.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { paths } from "./paths.js";

describe("paths", () => {
  it("returns abs paths under HARVEY_HOME", () => {
    process.env.HARVEY_HOME = "/tmp/.harvey-agent-test";
    expect(paths.configFile()).toBe("/tmp/.harvey-agent-test/config.json");
    expect(paths.coreMemory()).toBe("/tmp/.harvey-agent-test/core/MEMORY.md");
    expect(paths.agentWorkspace("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/workspace");
    expect(paths.agentMemory("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/workspace/MEMORY.md");
    expect(paths.sessionJsonl("coding", "tg:123")).toBe("/tmp/.harvey-agent-test/agents/coding/sessions/tg:123.jsonl");
    expect(paths.sessionMeta("coding", "tg:123")).toBe("/tmp/.harvey-agent-test/agents/coding/sessions/tg:123.meta.json");
    expect(paths.pendingDir("coding")).toBe("/tmp/.harvey-agent-test/agents/coding/pending");
  });

  it("defaults to ~/.harvey-agent when HARVEY_HOME unset", () => {
    delete process.env.HARVEY_HOME;
    expect(paths.configFile()).toMatch(/\/.harvey-agent\/config\.json$/);
  });
});
```

- [ ] **Step 2: Implement paths.ts**

```typescript
import { homedir } from "node:os";
import { join } from "node:path";

function home(): string {
  return process.env.HARVEY_HOME ?? join(homedir(), ".harvey-agent");
}

export const paths = {
  home,
  configFile: () => join(home(), "config.json"),
  coreMemory: () => join(home(), "core", "MEMORY.md"),
  coreSkills: () => join(home(), "core", "skills"),
  agentDir: (id: string) => join(home(), "agents", id),
  agentWorkspace: (id: string) => join(home(), "agents", id, "workspace"),
  agentMemory: (id: string) => join(home(), "agents", id, "workspace", "MEMORY.md"),
  agentSoul: (id: string) => join(home(), "agents", id, "workspace", "SOUL.md"),
  agentAgents: (id: string) => join(home(), "agents", id, "workspace", "AGENTS.md"),
  sessionsDir: (id: string) => join(home(), "agents", id, "sessions"),
  sessionJsonl: (id: string, peer: string) => join(home(), "agents", id, "sessions", `${peer}.jsonl`),
  sessionJsonlArchive: (id: string, peer: string, n: number) =>
    join(home(), "agents", id, "sessions", `${peer}.${n}.jsonl`),
  sessionMeta: (id: string, peer: string) => join(home(), "agents", id, "sessions", `${peer}.meta.json`),
  pendingDir: (id: string) => join(home(), "agents", id, "pending"),
  pendingFile: (id: string, sessionId: string, ts: number) =>
    join(home(), "agents", id, "pending", `${sessionId}-${ts}.md`),
  pendingBrokenDir: (id: string) => join(home(), "agents", id, "pending", ".broken"),
  logsDir: () => join(home(), "logs"),
  logFile: (subsystem: string) => join(home(), "logs", `${subsystem}.log`),
  crashesDir: () => join(home(), "crashes"),
};
```

- [ ] **Step 3: Run test pass**

Run: `npx vitest run packages/lib/src/paths/paths.test.ts`
Expected: PASS.

- [ ] **Step 4: Update lib/src/index.ts**

Append: `export { paths } from "./paths/paths.js";`

- [ ] **Step 5: Commit**

```bash
git add packages/lib/src/paths packages/lib/src/index.ts
git commit -m "feat(lib): path resolver for ~/.harvey-agent layout"
```

---

### Task 1.3: Config loader + typebox validation

**Files:**
- Create: `packages/lib/src/config/load.ts`
- Create: `packages/lib/src/config/load.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, ConfigLoadError } from "./load.js";

const TEST_HOME = join(tmpdir(), `harvey-test-${Date.now()}`);

describe("loadConfig", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => {
    rmSync(TEST_HOME, { recursive: true, force: true });
  });

  it("loads valid config", () => {
    writeFileSync(join(TEST_HOME, "config.json"), JSON.stringify({
      version: 1,
      providers: { main: { provider: "anthropic", model: "claude-sonnet-4-6", apiKeyEnv: "ANTHROPIC_API_KEY" } },
      agents: [{ id: "coding", workspace: join(TEST_HOME, "agents/coding/workspace"), tools: { allow: ["read_file"] } }],
      channels: {},
      bindings: [],
    }));
    const cfg = loadConfig();
    expect(cfg.agents[0].id).toBe("coding");
  });

  it("throws ConfigLoadError with structured info on missing field", () => {
    writeFileSync(join(TEST_HOME, "config.json"), JSON.stringify({ version: 1, agents: [] }));
    expect(() => loadConfig()).toThrow(ConfigLoadError);
  });

  it("throws when file missing", () => {
    expect(() => loadConfig()).toThrow(/config not found/);
  });
});
```

- [ ] **Step 2: Implement load.ts**

```typescript
import { readFileSync } from "node:fs";
import { Value } from "@sinclair/typebox/value";
import { paths } from "../paths/paths.js";
import { RootConfigSchema, type RootConfig } from "../types/agent-config.js";

export class ConfigLoadError extends Error {
  constructor(public readonly detail: { kind: "missing" | "parse" | "schema"; path?: string; expected?: string; actual?: unknown }) {
    super(`config load failed: ${detail.kind}${detail.path ? ` at ${detail.path}` : ""}`);
    this.name = "ConfigLoadError";
  }
}

export function loadConfig(): RootConfig {
  const file = paths.configFile();
  let raw: string;
  try {
    raw = readFileSync(file, "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ConfigLoadError({ kind: "missing", path: file });
    }
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new ConfigLoadError({ kind: "parse" });
  }
  const errors = [...Value.Errors(RootConfigSchema, parsed)];
  if (errors.length > 0) {
    const e = errors[0];
    throw new ConfigLoadError({ kind: "schema", path: e.path, expected: e.schema.type ?? "<schema>", actual: e.value });
  }
  return parsed as RootConfig;
}
```

- [ ] **Step 3: Test pass**

Run: `npx vitest run packages/lib/src/config/load.test.ts`
Expected: PASS.

- [ ] **Step 4: Update lib barrel + commit**

`lib/src/index.ts` append: `export * from "./config/load.js";`

```bash
git add packages/lib/src/config packages/lib/src/index.ts
git commit -m "feat(lib): typebox-validated config loader"
```

---

### Task 1.4: jsonl session persistence + turn counter meta

**Files:**
- Create: `packages/lib/src/session/jsonl.ts`
- Create: `packages/lib/src/session/jsonl.test.ts`
- Create: `packages/lib/src/session/turn-counter.ts`
- Create: `packages/lib/src/session/turn-counter.test.ts`

- [ ] **Step 1: jsonl test (failing)**

```typescript
import { mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendJsonl, loadRecentMessages } from "./jsonl.js";

const TEST_HOME = join(tmpdir(), `harvey-jsonl-${Date.now()}`);

describe("jsonl session", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("appends each message as one line, locks during write", async () => {
    await appendJsonl("a1", "tg:1", { role: "user", content: "hi", timestamp: 1 });
    await appendJsonl("a1", "tg:1", { role: "assistant", content: "hello", timestamp: 2 });
    const file = join(TEST_HOME, "agents/a1/sessions/tg:1.jsonl");
    const lines = readFileSync(file, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).content).toBe("hi");
  });

  it("loadRecentMessages reads tail of latest file then archives", async () => {
    for (let i = 0; i < 5; i++) {
      await appendJsonl("a1", "tg:1", { role: "user", content: `m${i}`, timestamp: i });
    }
    const msgs = await loadRecentMessages("a1", "tg:1", 3);
    expect(msgs.map((m) => m.content)).toEqual(["m2", "m3", "m4"]);
  });
});
```

- [ ] **Step 2: Implement jsonl.ts**

```typescript
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import lockfile from "proper-lockfile";
import { paths } from "../paths/paths.js";

export interface JsonlMessage {
  role: string;
  content: unknown;
  timestamp: number;
  [k: string]: unknown;
}

const DEFAULT_MAX_LINES_PER_FILE = 1000;

function ensureDir(file: string) {
  mkdirSync(dirname(file), { recursive: true });
}

export async function appendJsonl(agentId: string, peer: string, msg: JsonlMessage, maxLines = DEFAULT_MAX_LINES_PER_FILE): Promise<void> {
  const file = paths.sessionJsonl(agentId, peer);
  ensureDir(file);
  if (!existsSync(file)) appendFileSync(file, "");

  const release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 50 } });
  try {
    // rolling: if file at line cap, rename to next archive number
    const existing = existsSync(file) ? readFileSync(file, "utf-8") : "";
    const lineCount = existing === "" ? 0 : existing.split("\n").filter(Boolean).length;
    if (lineCount >= maxLines) {
      const { renameSync } = await import("node:fs");
      let n = 1;
      while (existsSync(paths.sessionJsonlArchive(agentId, peer, n))) n++;
      renameSync(file, paths.sessionJsonlArchive(agentId, peer, n));
    }
    appendFileSync(file, JSON.stringify(msg) + "\n");
  } finally {
    await release();
  }
}

export async function loadRecentMessages(agentId: string, peer: string, k: number): Promise<JsonlMessage[]> {
  const out: JsonlMessage[] = [];
  // walk current file then archives backwards
  let n = 0;  // 0 = current, 1.. = archives
  while (out.length < k) {
    const file = n === 0 ? paths.sessionJsonl(agentId, peer) : paths.sessionJsonlArchive(agentId, peer, n);
    if (!existsSync(file)) break;
    const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean);
    // prepend in reverse so we keep original order at end
    out.unshift(...lines.map((l) => JSON.parse(l) as JsonlMessage));
    n++;
  }
  return out.slice(-k);
}
```

- [ ] **Step 3: turn-counter test (failing)**

```typescript
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readTurnCount, writeTurnCount, incrementTurnCount } from "./turn-counter.js";

const TEST_HOME = join(tmpdir(), `harvey-turn-${Date.now()}`);

describe("turn counter", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("starts at 0 when meta missing", async () => {
    expect(await readTurnCount("a1", "tg:1", 0)).toBe(0);
  });

  it("write+read round-trip via tmp+rename", async () => {
    await writeTurnCount("a1", "tg:1", 42);
    expect(await readTurnCount("a1", "tg:1", 0)).toBe(42);
  });

  it("increment returns new value", async () => {
    await writeTurnCount("a1", "tg:1", 10);
    const next = await incrementTurnCount("a1", "tg:1");
    expect(next).toBe(11);
  });
});
```

- [ ] **Step 4: Implement turn-counter.ts**

```typescript
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { paths } from "../paths/paths.js";

interface MetaJson {
  turnCount: number;
  lastNudgeTurn?: number;
}

function ensureDir(file: string) {
  mkdirSync(dirname(file), { recursive: true });
}

export async function readTurnCount(agentId: string, peer: string, fallbackInMemory: number): Promise<number> {
  const file = paths.sessionMeta(agentId, peer);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!existsSync(file)) return 0;
    try {
      const raw = readFileSync(file, "utf-8");
      const parsed = JSON.parse(raw) as MetaJson;
      return parsed.turnCount ?? 0;
    } catch {
      // partial JSON during rename; retry once
      await new Promise((r) => setTimeout(r, 5));
    }
  }
  return fallbackInMemory;
}

export async function writeTurnCount(agentId: string, peer: string, turnCount: number, lastNudgeTurn?: number): Promise<void> {
  const file = paths.sessionMeta(agentId, peer);
  ensureDir(file);
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  const current: MetaJson = existsSync(file) ? JSON.parse(readFileSync(file, "utf-8")) : { turnCount: 0 };
  const next: MetaJson = { ...current, turnCount, ...(lastNudgeTurn !== undefined ? { lastNudgeTurn } : {}) };
  writeFileSync(tmp, JSON.stringify(next));
  renameSync(tmp, file);
}

export async function incrementTurnCount(agentId: string, peer: string): Promise<number> {
  const cur = await readTurnCount(agentId, peer, 0);
  await writeTurnCount(agentId, peer, cur + 1);
  return cur + 1;
}
```

- [ ] **Step 5: Run all session tests**

Run: `npx vitest run packages/lib/src/session/`
Expected: PASS.

- [ ] **Step 6: Update barrel + commit**

`lib/src/index.ts` append:
```typescript
export * from "./session/jsonl.js";
export * from "./session/turn-counter.js";
```

```bash
git add packages/lib/src/session packages/lib/src/index.ts
git commit -m "feat(lib): jsonl session persistence + atomic turn counter"
```

---

### Task 1.5: Pi Agent runtime wrapper (minimal — no memory yet)

**Files:**
- Create: `packages/agent/src/runtime/create-agent.ts`
- Create: `packages/agent/src/runtime/system-prompt.ts`
- Create: `packages/agent/src/runtime/system-prompt.test.ts`

- [ ] **Step 1: system-prompt test (failing)**

```typescript
import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "./system-prompt.js";

describe("buildSystemPrompt", () => {
  it("composes SOUL + AGENTS only (no memory in systemPrompt)", () => {
    const out = buildSystemPrompt({
      soul: "You are a coding agent.",
      agentsRules: "Always write tests first.",
    });
    expect(out).toContain("You are a coding agent.");
    expect(out).toContain("Always write tests first.");
    expect(out).toContain("<soul>");
    expect(out).toContain("<agents>");
  });

  it("handles empty SOUL/AGENTS gracefully", () => {
    const out = buildSystemPrompt({ soul: "", agentsRules: "" });
    expect(out.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Implement system-prompt.ts**

```typescript
// borrow-from: openclaw/src/agents/pi-embedded-runner/system-prompt.ts (kept simpler;
// no sandbox info, no model-specific tweaks)

export interface SystemPromptInput {
  soul: string;          // SOUL.md content
  agentsRules: string;   // AGENTS.md content
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const soul = input.soul.trim() || "(no persona configured)";
  const rules = input.agentsRules.trim() || "(no rules configured)";
  return [
    "<soul>",
    soul,
    "</soul>",
    "",
    "<agents>",
    rules,
    "</agents>",
    "",
    "Persistent memory and pending candidates are injected per-turn before the user message.",
  ].join("\n");
}
```

- [ ] **Step 3: Implement create-agent.ts (minimal — no tools, no transformContext yet)**

```typescript
// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
// Phase 1: tools=[], transformContext is identity. Phase 2 wires memory.
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel } from "@earendil-works/pi-ai";
import { readFileSync, existsSync } from "node:fs";
import type { AgentConfig } from "@harvey-agent/lib";
import { paths } from "@harvey-agent/lib";
import { buildSystemPrompt } from "./system-prompt.js";

export interface CreateAgentInput {
  config: AgentConfig;
  provider: string;       // e.g. "anthropic"
  model: string;          // e.g. "claude-sonnet-4-6"
  apiKey: string;
}

export function createAgent(input: CreateAgentInput): Agent {
  const soul = existsSync(paths.agentSoul(input.config.id))
    ? readFileSync(paths.agentSoul(input.config.id), "utf-8")
    : "";
  const agentsRules = existsSync(paths.agentAgents(input.config.id))
    ? readFileSync(paths.agentAgents(input.config.id), "utf-8")
    : "";

  return new Agent({
    initialState: {
      systemPrompt: buildSystemPrompt({ soul, agentsRules }),
      model: getModel(input.provider, input.model),
      tools: [],   // phase 2 wires real tools
    },
    steeringMode: input.config.steering?.mode ?? "one-at-a-time",
    followUpMode: input.config.steering?.followUpMode ?? "one-at-a-time",
    getApiKey: async () => input.apiKey,
  });
}
```

- [ ] **Step 4: Run system-prompt test**

Run: `npx vitest run packages/agent/src/runtime/system-prompt.test.ts`
Expected: PASS. (No test for `createAgent` here — needs faux provider; covered in integration test below.)

- [ ] **Step 5: Update agent barrel**

`packages/agent/src/index.ts`:
```typescript
export const AGENT_VERSION = "0.1.0-dev";
export { createAgent } from "./runtime/create-agent.js";
export { buildSystemPrompt } from "./runtime/system-prompt.js";
```

- [ ] **Step 6: Commit**

```bash
git add packages/agent/src/runtime packages/agent/src/index.ts
git commit -m "feat(agent): minimal pi.Agent wrapper with SOUL+AGENTS prompt"
```

---

### Task 1.6: Per-(agentId,peer) prompt queue

**Files:**
- Create: `packages/agent/src/runtime/prompt-queue.ts`
- Create: `packages/agent/src/runtime/prompt-queue.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { PromptQueueManager } from "./prompt-queue.js";

describe("PromptQueueManager", () => {
  it("serializes calls per (agentId, peer)", async () => {
    const mgr = new PromptQueueManager(10);
    const order: string[] = [];
    const slow = (label: string, ms: number) => () => new Promise<void>((r) => setTimeout(() => { order.push(label); r(); }, ms));

    const p1 = mgr.enqueue("a", "tg:1", slow("a-1", 50));
    const p2 = mgr.enqueue("a", "tg:1", slow("a-2", 10));
    await Promise.all([p1, p2]);
    expect(order).toEqual(["a-1", "a-2"]);  // FIFO despite slower first
  });

  it("different peers run in parallel", async () => {
    const mgr = new PromptQueueManager(10);
    const order: string[] = [];
    const slow = (label: string, ms: number) => () => new Promise<void>((r) => setTimeout(() => { order.push(label); r(); }, ms));

    const p1 = mgr.enqueue("a", "tg:1", slow("peer1", 30));
    const p2 = mgr.enqueue("a", "tg:2", slow("peer2", 5));
    await Promise.all([p1, p2]);
    expect(order).toEqual(["peer2", "peer1"]);  // peer2 not blocked by peer1
  });

  it("rejects when queue full", async () => {
    const mgr = new PromptQueueManager(2);
    const slow = () => new Promise<void>((r) => setTimeout(r, 100));
    mgr.enqueue("a", "tg:1", slow);  // running
    mgr.enqueue("a", "tg:1", slow);  // queued (1)
    mgr.enqueue("a", "tg:1", slow);  // queued (2)
    await expect(mgr.enqueue("a", "tg:1", slow)).rejects.toThrow(/queue full/);
  });
});
```

- [ ] **Step 2: Implement prompt-queue.ts**

```typescript
import PQueue from "p-queue";

export class PromptQueueManager {
  private queues = new Map<string, PQueue>();
  constructor(private readonly maxPerKey = 10) {}

  private key(agentId: string, peer: string): string {
    return `${agentId}::${peer}`;
  }

  private getQueue(agentId: string, peer: string): PQueue {
    const k = this.key(agentId, peer);
    let q = this.queues.get(k);
    if (!q) {
      q = new PQueue({ concurrency: 1 });
      this.queues.set(k, q);
    }
    return q;
  }

  async enqueue<T>(agentId: string, peer: string, task: () => Promise<T>): Promise<T> {
    const q = this.getQueue(agentId, peer);
    if (q.size + q.pending >= this.maxPerKey) {
      throw new Error(`prompt queue full for ${this.key(agentId, peer)} (>= ${this.maxPerKey})`);
    }
    const result = await q.add(task);
    return result as T;
  }
}
```

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/agent/src/runtime/prompt-queue.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/agent/src/runtime/prompt-queue.ts packages/agent/src/runtime/prompt-queue.test.ts
git commit -m "feat(agent): per-(agentId,peer) prompt serialization queue"
```

---

### Task 1.7: Telegram channel adapter (telegraf, long-poll)

**Files:**
- Create: `packages/app/src/channels/channel.ts` (interface)
- Create: `packages/app/src/channels/telegram.ts`
- Create: `packages/app/src/channels/telegram.test.ts`

- [ ] **Step 1: Channel interface**

```typescript
// packages/app/src/channels/channel.ts
import type { ChannelMessage } from "@harvey-agent/lib";

export interface Channel {
  id: string;                                       // "telegram" | "discord" | "feishu"
  start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void>;
  send(peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void>;
  stop(): Promise<void>;
}
```

- [ ] **Step 2: Failing test (telegraf mock)**

```typescript
import { describe, expect, it, vi } from "vitest";
import { TelegramChannel } from "./telegram.js";

describe("TelegramChannel", () => {
  it("normalizes telegraf update to ChannelMessage", async () => {
    const sendMock = vi.fn();
    const onSpy = vi.fn();

    // fake telegraf instance
    const fakeBot = {
      on: onSpy,
      launch: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn(),
      telegram: { sendMessage: sendMock, getMe: vi.fn().mockResolvedValue({ username: "test" }) },
    };

    const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: ["tg:42"] }, fakeBot as any);
    const incoming: any[] = [];
    await ch.start(async (m) => { incoming.push(m); });

    // simulate telegraf 'message' callback
    const cb = onSpy.mock.calls.find((c) => c[0] === "message")[1];
    await cb({
      message: { chat: { id: 42, type: "private" }, text: "hello", from: { id: 42 } },
    });

    expect(incoming).toHaveLength(1);
    expect(incoming[0]).toMatchObject({
      channel: "telegram",
      accountId: "default",
      peer: { kind: "direct", id: "tg:42" },
      text: "hello",
    });
  });

  it("drops messages from peers not in allowlist", async () => {
    const onSpy = vi.fn();
    const fakeBot = { on: onSpy, launch: vi.fn(), stop: vi.fn(), telegram: { sendMessage: vi.fn(), getMe: vi.fn() } };
    const ch = new TelegramChannel({ accountId: "default", botToken: "x", allowFrom: ["tg:42"] }, fakeBot as any);
    const incoming: any[] = [];
    await ch.start(async (m) => { incoming.push(m); });

    const cb = onSpy.mock.calls.find((c) => c[0] === "message")[1];
    await cb({ message: { chat: { id: 999, type: "private" }, text: "spam", from: { id: 999 } } });

    expect(incoming).toHaveLength(0);
  });
});
```

- [ ] **Step 3: Implement telegram.ts**

```typescript
// borrow-from: openclaw/src/channels/telegram (long-poll, allowlist); kept thin
import type { Telegraf } from "telegraf";
import type { ChannelMessage } from "@harvey-agent/lib";
import type { Channel } from "./channel.js";

export interface TelegramAccountConfig {
  accountId: string;
  botToken: string;
  allowFrom: string[];   // ["tg:123", "tg:456"]
}

export class TelegramChannel implements Channel {
  readonly id = "telegram";
  private allow: Set<string>;

  constructor(private cfg: TelegramAccountConfig, private bot: Telegraf | any) {
    this.allow = new Set(cfg.allowFrom);
  }

  async start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void> {
    this.bot.on("message", async (ctx: any) => {
      const m = ctx.message;
      if (!m?.text) return;
      const peerId = m.chat.type === "private" ? `tg:${m.from.id}` : `tg:${m.chat.id}`;
      if (this.allow.size > 0 && !this.allow.has(peerId)) {
        // dropped: not in allowlist
        return;
      }
      const norm: ChannelMessage = {
        channel: "telegram",
        accountId: this.cfg.accountId,
        peer: { kind: m.chat.type === "private" ? "direct" : "group", id: peerId },
        text: m.text,
        receivedAt: Date.now(),
      };
      await onMessage(norm);
    });
    await this.bot.launch();
  }

  async send(peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void> {
    const numericId = parseInt(peer.id.replace(/^tg:/, ""), 10);
    await this.bot.telegram.sendMessage(numericId, text);
  }

  async stop(): Promise<void> {
    this.bot.stop();
  }

  async getMe(): Promise<{ username: string }> {
    return this.bot.telegram.getMe();
  }
}
```

- [ ] **Step 4: Run test**

Run: `npx vitest run packages/app/src/channels/telegram.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/app/src/channels
git commit -m "feat(app): telegram channel via telegraf with allowlist"
```

---

### Task 1.8: Slash command registry + /help + /stop

**Files:**
- Create: `packages/agent/src/commands/registry.ts`
- Create: `packages/agent/src/commands/registry.test.ts`
- Create: `packages/agent/src/commands/help.ts`
- Create: `packages/agent/src/commands/stop.ts`
- Create: `packages/agent/src/commands/index.ts`

- [ ] **Step 1: registry test (failing)**

```typescript
import { describe, expect, it } from "vitest";
import { CommandRegistry } from "./registry.js";

describe("CommandRegistry", () => {
  it("parses /cmd args", () => {
    const r = new CommandRegistry();
    expect(r.parse("/help")).toEqual({ name: "help", args: "" });
    expect(r.parse("/rename my session name")).toEqual({ name: "rename", args: "my session name" });
    expect(r.parse("/Stop")).toEqual({ name: "stop", args: "" });
    expect(r.parse("hello")).toBeNull();
  });

  it("registers and finds commands", () => {
    const r = new CommandRegistry();
    r.register({ name: "help", description: "h", execute: async () => {} });
    expect(r.find("help")).toBeDefined();
    expect(r.find("missing")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Implement registry.ts**

```typescript
import type { Agent } from "@earendil-works/pi-agent-core";
import type { ChannelMessage } from "@harvey-agent/lib";

export interface CommandContext {
  agentId: string;
  agent: Agent;
  channelMsg: ChannelMessage;
  send: (text: string) => Promise<void>;
  args: string;
}

export interface SlashCommand {
  name: string;
  description: string;
  execute(ctx: CommandContext): Promise<void>;
}

export class CommandRegistry {
  private cmds = new Map<string, SlashCommand>();

  register(cmd: SlashCommand): void {
    this.cmds.set(cmd.name.toLowerCase(), cmd);
  }

  find(name: string): SlashCommand | undefined {
    return this.cmds.get(name.toLowerCase());
  }

  list(): SlashCommand[] {
    return [...this.cmds.values()];
  }

  parse(text: string): { name: string; args: string } | null {
    if (!text.startsWith("/")) return null;
    const trimmed = text.slice(1);
    const sp = trimmed.indexOf(" ");
    if (sp < 0) return { name: trimmed.toLowerCase(), args: "" };
    return { name: trimmed.slice(0, sp).toLowerCase(), args: trimmed.slice(sp + 1) };
  }
}
```

- [ ] **Step 3: Implement /help**

```typescript
// packages/agent/src/commands/help.ts
import type { CommandRegistry, SlashCommand } from "./registry.js";

export function helpCommand(registry: CommandRegistry): SlashCommand {
  return {
    name: "help",
    description: "list available commands",
    execute: async (ctx) => {
      const lines = registry.list().map((c) => `/${c.name} — ${c.description}`);
      await ctx.send(lines.join("\n"));
    },
  };
}
```

- [ ] **Step 4: Implement /stop (basic — orphan cleanup arrives in Task 1.10)**

```typescript
// packages/agent/src/commands/stop.ts
import type { SlashCommand } from "./registry.js";

export const stopCommand: SlashCommand = {
  name: "stop",
  description: "interrupt current generation",
  execute: async (ctx) => {
    await ctx.agent.abort();
    await ctx.send("✓ stopped");
  },
};
```

- [ ] **Step 5: Barrel + test pass**

```typescript
// packages/agent/src/commands/index.ts
export * from "./registry.js";
export { helpCommand } from "./help.js";
export { stopCommand } from "./stop.js";
```

Run: `npx vitest run packages/agent/src/commands/registry.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/agent/src/commands
git commit -m "feat(agent): slash command registry + /help /stop"
```

---

### Task 1.9: host wiring (single agent hardcode + jsonl restore)

**Files:**
- Create: `packages/app/src/host/host.ts`
- Modify: `packages/app/src/bin/harvey.ts`

- [ ] **Step 1: Implement host.ts**

```typescript
// borrow-from: openclaw/src/host (config load + channel wire); minimal
import { Telegraf } from "telegraf";
import { createAgent, PromptQueueManager, CommandRegistry, helpCommand, stopCommand } from "@harvey-agent/agent";
import { loadConfig, paths, appendJsonl, loadRecentMessages, incrementTurnCount, type ChannelMessage } from "@harvey-agent/lib";
import { TelegramChannel } from "../channels/telegram.js";

export async function startHost(): Promise<void> {
  const cfg = loadConfig();
  const apiKey = process.env[cfg.providers.main.apiKeyEnv];
  if (!apiKey) {
    console.error(`missing env: ${cfg.providers.main.apiKeyEnv}`);
    process.exit(1);
  }

  // Phase 1: hardcode first agent in config
  const agentCfg = cfg.agents[0];
  const agent = createAgent({
    config: agentCfg,
    provider: cfg.providers.main.provider,
    model: cfg.providers.main.model,
    apiKey,
  });

  // restore recent messages from jsonl
  const tgCfg = cfg.channels.telegram?.accounts?.default;
  if (!tgCfg) {
    console.error("phase 1 expects channels.telegram.accounts.default");
    process.exit(1);
  }
  const allowFrom = tgCfg.allowFrom ?? [];
  const peer = allowFrom[0];  // phase 1: hardcode first allowed peer
  if (peer) {
    const recent = await loadRecentMessages(agentCfg.id, peer, agentCfg.session?.maxInMemoryMessages ?? 100);
    agent.state.messages = recent as any;
  }

  const queue = new PromptQueueManager(10);
  const registry = new CommandRegistry();
  registry.register(helpCommand(registry));
  registry.register(stopCommand);

  const botToken = process.env[tgCfg.botTokenEnv];
  if (!botToken) {
    console.error(`missing env: ${tgCfg.botTokenEnv}`);
    process.exit(1);
  }
  const bot = new Telegraf(botToken);
  const channel = new TelegramChannel({ accountId: "default", botToken, allowFrom }, bot);

  await channel.start(async (msg: ChannelMessage) => {
    // slash intercept
    const parsed = registry.parse(msg.text);
    if (parsed) {
      const cmd = registry.find(parsed.name);
      if (!cmd) {
        await channel.send(msg.peer, "Unknown command. /help to list.");
        return;
      }
      await cmd.execute({
        agentId: agentCfg.id,
        agent,
        channelMsg: msg,
        send: (t) => channel.send(msg.peer, t),
        args: parsed.args,
      });
      return;
    }

    // normal prompt
    await queue.enqueue(agentCfg.id, msg.peer.id, async () => {
      // persist user msg to jsonl first (so it's durable)
      const userMsg = { role: "user", content: msg.text, timestamp: msg.receivedAt };
      await appendJsonl(agentCfg.id, msg.peer.id, userMsg);

      // collect streamed chunks
      const buf: string[] = [];
      const unsub = agent.subscribe((evt) => {
        if (evt.type === "message_update" && evt.assistantMessageEvent?.type === "text_delta") {
          buf.push(evt.assistantMessageEvent.delta);
        }
      });
      try {
        await agent.prompt(msg.text);
      } finally {
        unsub();
      }
      const reply = buf.join("");
      if (reply) await channel.send(msg.peer, reply);

      // persist final assistant msg
      const lastMsg = agent.state.messages[agent.state.messages.length - 1];
      if (lastMsg) {
        await appendJsonl(agentCfg.id, msg.peer.id, lastMsg as any);
      }
      await incrementTurnCount(agentCfg.id, msg.peer.id);
    });
  });

  console.log(`harvey-agent: started, agent=${agentCfg.id}`);

  // graceful shutdown
  process.on("SIGINT", async () => {
    await channel.stop();
    process.exit(0);
  });
}
```

- [ ] **Step 2: Wire harvey.ts start**

Replace the `case "start"` branch in `harvey.ts`:

```typescript
case "start": {
  const { startHost } = await import("../host/host.js");
  await startHost();
  return;
}
```

- [ ] **Step 3: Add example config**

Create `config.example.json` at repo root:
```json
{
  "version": 1,
  "defaultAgentId": "coding",
  "providers": {
    "main": { "provider": "anthropic", "model": "claude-sonnet-4-6", "apiKeyEnv": "ANTHROPIC_API_KEY" }
  },
  "agents": [
    {
      "id": "coding",
      "workspace": "~/.harvey-agent/agents/coding/workspace",
      "tools": { "allow": [] },
      "session": { "maxInMemoryMessages": 100 }
    }
  ],
  "channels": {
    "telegram": {
      "accounts": {
        "default": { "botTokenEnv": "TELEGRAM_BOT_TOKEN", "allowFrom": ["tg:YOUR_ID"] }
      }
    }
  },
  "bindings": [
    { "agentId": "coding", "match": { "channel": "telegram", "accountId": "default" } }
  ]
}
```

- [ ] **Step 4: Manual smoke test**

Set up a real bot (BotFather) + your tg id, copy `config.example.json` to `~/.harvey-agent/config.json` and edit. Then:

Run: `ANTHROPIC_API_KEY=... TELEGRAM_BOT_TOKEN=... npx tsx packages/app/src/bin/harvey.ts start`

Send "hello" via Telegram, expect a reply.

- [ ] **Step 5: Commit**

```bash
git add packages/app/src/host packages/app/src/bin/harvey.ts config.example.json
git commit -m "feat(app): host wiring single-agent telegram end-to-end"
```

---

### Task 1.10: Phase 1 DoD verification + push branch

- [ ] **Step 1: Restart smoke test**

Kill the running process, restart `harvey start`. Send another message in same Telegram chat. Confirm previous turns visible (agent's response references prior context).

- [ ] **Step 2: Slash command smoke test**

Send `/help` — expect command list reply.
Send a message that streams a long reply, send `/stop` mid-stream — expect "✓ stopped".

- [ ] **Step 3: Concurrent message smoke test**

Send 3 messages back-to-back (≤200ms apart). Expect all 3 processed in order, no provider errors.

- [ ] **Step 4: Push branch**

```bash
git push -u origin feature/p1-single-agent
# merge to staging via PR
```

**Phase 1 DoD**: hardcoded agent talks via Telegram, jsonl persistence works through restart, /help /stop work, prompt queue serializes concurrent inbound.

---

## Phase 2 — Dual-layer memory + tools (~2 days)

**Branch**: `feature/p2-memory-tools`

**Goal**: `transformContext` injects core+agent MEMORY.md into user-message prefix every turn (pure function, no mutation, jsonl persistence sees pre-transform state). `remember` tool writes to MEMORY.md and is visible **next turn** (no restart). Workspace-scoped file IO + bash with execFile + allowlist.

### Task 2.1: lib/memory — read MEMORY.md with byte cap + tail truncation

**Files:**
- Create: `packages/lib/src/memory/read.ts`
- Create: `packages/lib/src/memory/read.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readMemoryWithCap } from "./read.js";

const TEST_HOME = join(tmpdir(), `harvey-mem-${Date.now()}`);

describe("readMemoryWithCap", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("returns empty string when file missing", async () => {
    const r = await readMemoryWithCap(join(TEST_HOME, "missing.md"), 1000);
    expect(r.content).toBe("");
    expect(r.truncated).toBe(false);
  });

  it("returns full content when under cap", async () => {
    const file = join(TEST_HOME, "m.md");
    writeFileSync(file, "hello");
    const r = await readMemoryWithCap(file, 1000);
    expect(r.content).toBe("hello");
    expect(r.truncated).toBe(false);
  });

  it("truncates from head when over cap (keeps tail)", async () => {
    const file = join(TEST_HOME, "m.md");
    writeFileSync(file, "OLDOLDOLDNEW");  // 12 bytes
    const r = await readMemoryWithCap(file, 6);   // keep last 6
    expect(r.content).toBe("LDNEW".length === 5 ? r.content : r.content);
    expect(r.content.endsWith("DNEW")).toBe(true);
    expect(r.truncated).toBe(true);
  });

  it("flags warn when at >= 80% cap", async () => {
    const file = join(TEST_HOME, "m.md");
    writeFileSync(file, "x".repeat(85));
    const r = await readMemoryWithCap(file, 100);
    expect(r.warn).toBe(true);
  });
});
```

- [ ] **Step 2: Implement read.ts**

```typescript
import { existsSync, readFileSync, statSync } from "node:fs";

export interface MemoryReadResult {
  content: string;
  truncated: boolean;
  warn: boolean;        // true when >= 80% of cap (encourages compaction)
}

export async function readMemoryWithCap(file: string, byteCap: number): Promise<MemoryReadResult> {
  if (!existsSync(file)) return { content: "", truncated: false, warn: false };
  const buf = readFileSync(file);
  if (buf.byteLength <= byteCap) {
    return {
      content: buf.toString("utf-8"),
      truncated: false,
      warn: buf.byteLength >= byteCap * 0.8,
    };
  }
  // tail: keep last byteCap bytes (latest appends preferred)
  const tail = buf.subarray(buf.byteLength - byteCap);
  return {
    content: tail.toString("utf-8"),
    truncated: true,
    warn: true,
  };
}
```

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/lib/src/memory/read.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git checkout -b feature/p2-memory-tools
git add packages/lib/src/memory
git commit -m "feat(lib): memory read with byte cap + tail truncation"
```

---

### Task 2.2: lib/memory — append MEMORY.md (locked) + injectIntoContext

**Files:**
- Create: `packages/lib/src/memory/append.ts`
- Create: `packages/lib/src/memory/append.test.ts`
- Create: `packages/lib/src/memory/inject.ts`
- Create: `packages/lib/src/memory/inject.test.ts`

- [ ] **Step 1: append test (failing)**

```typescript
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendMemory } from "./append.js";

const TEST_HOME = join(tmpdir(), `harvey-append-${Date.now()}`);

describe("appendMemory", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("appends a line with timestamp prefix", async () => {
    await appendMemory("agent", "coding", "user prefers dark mode");
    const file = join(TEST_HOME, "agents/coding/workspace/MEMORY.md");
    const text = readFileSync(file, "utf-8");
    expect(text).toMatch(/- \[\d{4}-\d{2}-\d{2}T/);
    expect(text).toContain("user prefers dark mode");
  });

  it("appends to core when scope=core", async () => {
    await appendMemory("core", "coding", "fact");
    const file = join(TEST_HOME, "core/MEMORY.md");
    expect(readFileSync(file, "utf-8")).toContain("fact");
  });
});
```

- [ ] **Step 2: Implement append.ts**

```typescript
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import lockfile from "proper-lockfile";
import { paths } from "../paths/paths.js";

export type MemoryScope = "core" | "agent";

export async function appendMemory(scope: MemoryScope, agentId: string, text: string): Promise<void> {
  const file = scope === "core" ? paths.coreMemory() : paths.agentMemory(agentId);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, "");
  const release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 50 } });
  try {
    const ts = new Date().toISOString();
    appendFileSync(file, `- [${ts}] ${text.trim()}\n`);
  } finally {
    await release();
  }
}
```

- [ ] **Step 3: inject test (failing)**

```typescript
import { describe, expect, it } from "vitest";
import { injectPersistentContext } from "./inject.js";
import type { JsonlMessage } from "../session/jsonl.js";

describe("injectPersistentContext", () => {
  it("prepends to last user message, deep-clones (does not mutate)", () => {
    const msgs: JsonlMessage[] = [
      { role: "user", content: "earlier", timestamp: 1 },
      { role: "assistant", content: "ok", timestamp: 2 },
      { role: "user", content: "later", timestamp: 3 },
    ];
    const out = injectPersistentContext(msgs, {
      coreMemory: "fact A",
      agentMemory: "pref B",
      pendingNudge: null,
    });

    // 'later' user message gets prefix
    expect(out[2].content).toContain("<persistent-context>");
    expect(out[2].content).toContain("fact A");
    expect(out[2].content).toContain("later");

    // input not mutated
    expect(msgs[2].content).toBe("later");
    expect(out[2]).not.toBe(msgs[2]);

    // earlier messages unchanged (same reference)
    expect(out[0]).toBe(msgs[0]);
    expect(out[1]).toBe(msgs[1]);
  });

  it("falls back to last role===user even if toolResult is tail", () => {
    const msgs: JsonlMessage[] = [
      { role: "user", content: "q", timestamp: 1 },
      { role: "assistant", content: "calling tool", timestamp: 2 },
      { role: "toolResult", content: "result", timestamp: 3 },
    ];
    const out = injectPersistentContext(msgs, { coreMemory: "M", agentMemory: "", pendingNudge: null });
    expect(out[0].content).toContain("<persistent-context>");
    expect(out[0].content).toContain("M");
    expect(out[0].content).toContain("q");
  });

  it("includes pending-memory-candidates only when nudge passed", () => {
    const msgs: JsonlMessage[] = [{ role: "user", content: "x", timestamp: 1 }];
    const noNudge = injectPersistentContext(msgs, { coreMemory: "", agentMemory: "", pendingNudge: null });
    expect(noNudge[0].content).not.toContain("pending-memory-candidates");

    const withNudge = injectPersistentContext(msgs, {
      coreMemory: "",
      agentMemory: "",
      pendingNudge: ["candidate 1", "candidate 2"],
    });
    expect(withNudge[0].content).toContain("pending-memory-candidates");
    expect(withNudge[0].content).toContain("candidate 1");
  });
});
```

- [ ] **Step 4: Implement inject.ts**

```typescript
// borrow-from: hermes-agent/agent/context_engine.py (concept of per-turn context block)
// Implements spec §3.1 / §3.1.1 invariants: pure function, deep-clone target message
import type { JsonlMessage } from "../session/jsonl.js";

export interface InjectInput {
  coreMemory: string;       // empty string = skip block
  agentMemory: string;
  pendingNudge: string[] | null;   // null = skip block; array = candidate texts
}

export function injectPersistentContext(messages: JsonlMessage[], input: InjectInput): JsonlMessage[] {
  // find last role==="user"
  let idx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") { idx = i; break; }
  }
  if (idx < 0) return messages;   // nothing to prefix

  const block = buildBlock(input);
  if (!block) return messages;    // all empty, no-op

  const target = messages[idx];
  const cloned: JsonlMessage = JSON.parse(JSON.stringify(target));
  if (typeof cloned.content === "string") {
    cloned.content = block + "\n\n<user>\n" + cloned.content + "\n</user>";
  } else {
    // for non-string content (e.g. multipart), prepend a text part
    const arr = Array.isArray(cloned.content) ? cloned.content : [cloned.content];
    cloned.content = [{ type: "text", text: block + "\n\n<user>" }, ...arr, { type: "text", text: "</user>" }];
  }

  // construct new array; keep all other refs
  return messages.map((m, i) => (i === idx ? cloned : m));
}

function buildBlock(input: InjectInput): string {
  const parts: string[] = [];
  if (input.coreMemory.trim()) {
    parts.push(`  <core-memory>\n${input.coreMemory.trim()}\n  </core-memory>`);
  }
  if (input.agentMemory.trim()) {
    parts.push(`  <agent-memory>\n${input.agentMemory.trim()}\n  </agent-memory>`);
  }
  if (input.pendingNudge && input.pendingNudge.length > 0) {
    const lines = input.pendingNudge.map((t, i) => `    (${i + 1}) ${t}`).join("\n");
    parts.push(`  <pending-memory-candidates>\n${lines}\n    Use promote_memory or dismiss_candidate.\n  </pending-memory-candidates>`);
  }
  if (parts.length === 0) return "";
  return `<persistent-context>\n${parts.join("\n")}\n</persistent-context>`;
}
```

- [ ] **Step 5: Run tests pass**

Run: `npx vitest run packages/lib/src/memory/`
Expected: PASS (3 files).

- [ ] **Step 6: Update barrel + commit**

`lib/src/index.ts` append:
```typescript
export * from "./memory/read.js";
export * from "./memory/append.js";
export * from "./memory/inject.js";
```

```bash
git add packages/lib/src/memory packages/lib/src/index.ts
git commit -m "feat(lib): memory append + injectPersistentContext (pure, deep-clone)"
```

---

### Task 2.3: workspace-scoped file IO tools (read_file, write_file, edit_file)

**Files:**
- Create: `packages/agent/src/tools/file-io.ts`
- Create: `packages/agent/src/tools/file-io.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeFileIoTools } from "./file-io.js";

const TEST_WS = join(tmpdir(), `harvey-fileio-${Date.now()}`);

describe("file-io tools", () => {
  beforeEach(() => mkdirSync(TEST_WS, { recursive: true }));
  afterEach(() => rmSync(TEST_WS, { recursive: true, force: true }));

  it("read_file reads inside workspace", async () => {
    writeFileSync(join(TEST_WS, "a.txt"), "hello");
    const { read_file } = makeFileIoTools(TEST_WS);
    const r = await read_file.execute("id1", { path: "a.txt" }, new AbortController().signal);
    expect((r.content[0] as any).text).toBe("hello");
  });

  it("read_file rejects path outside workspace", async () => {
    const { read_file } = makeFileIoTools(TEST_WS);
    await expect(
      read_file.execute("id1", { path: "../../../etc/passwd" }, new AbortController().signal)
    ).rejects.toThrow(/outside workspace/);
  });

  it("write_file creates file inside workspace", async () => {
    const { write_file } = makeFileIoTools(TEST_WS);
    await write_file.execute("id1", { path: "b.txt", content: "world" }, new AbortController().signal);
    expect(require("node:fs").readFileSync(join(TEST_WS, "b.txt"), "utf-8")).toBe("world");
  });

  it("edit_file replaces oldStr with newStr", async () => {
    writeFileSync(join(TEST_WS, "c.txt"), "foo bar");
    const { edit_file } = makeFileIoTools(TEST_WS);
    await edit_file.execute("id1", { path: "c.txt", oldStr: "bar", newStr: "baz" }, new AbortController().signal);
    expect(require("node:fs").readFileSync(join(TEST_WS, "c.txt"), "utf-8")).toBe("foo baz");
  });
});
```

- [ ] **Step 2: Implement file-io.ts**

```typescript
// borrow-from: pi/packages/coding-agent/src/tools (read/write/edit); workspace-scoped
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, normalize, relative, resolve } from "node:path";
import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";

function safeJoin(workspace: string, p: string): string {
  const abs = isAbsolute(p) ? normalize(p) : resolve(workspace, p);
  const rel = relative(workspace, abs);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`path outside workspace: ${p}`);
  }
  return abs;
}

export function makeFileIoTools(workspace: string): {
  read_file: AgentTool<any>;
  write_file: AgentTool<any>;
  edit_file: AgentTool<any>;
} {
  return {
    read_file: {
      name: "read_file",
      label: "Read File",
      description: "Read a text file inside the agent workspace.",
      parameters: Type.Object({ path: Type.String() }),
      execute: async (_id, params: { path: string }) => {
        const file = safeJoin(workspace, params.path);
        const text = readFileSync(file, "utf-8");
        return { content: [{ type: "text", text }] };
      },
    },
    write_file: {
      name: "write_file",
      label: "Write File",
      description: "Write a text file inside the agent workspace (overwrites).",
      parameters: Type.Object({ path: Type.String(), content: Type.String() }),
      execute: async (_id, params: { path: string; content: string }) => {
        const file = safeJoin(workspace, params.path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, params.content);
        return { content: [{ type: "text", text: `wrote ${params.content.length} chars` }] };
      },
    },
    edit_file: {
      name: "edit_file",
      label: "Edit File",
      description: "Replace oldStr with newStr inside the file (must be unique).",
      parameters: Type.Object({ path: Type.String(), oldStr: Type.String(), newStr: Type.String() }),
      execute: async (_id, params: { path: string; oldStr: string; newStr: string }) => {
        const file = safeJoin(workspace, params.path);
        const text = readFileSync(file, "utf-8");
        const occurrences = text.split(params.oldStr).length - 1;
        if (occurrences === 0) throw new Error(`oldStr not found in ${params.path}`);
        if (occurrences > 1) throw new Error(`oldStr matches ${occurrences} times in ${params.path}; not unique`);
        writeFileSync(file, text.replace(params.oldStr, params.newStr));
        return { content: [{ type: "text", text: `replaced 1 occurrence` }] };
      },
    },
  };
}
```

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/agent/src/tools/file-io.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/agent/src/tools
git commit -m "feat(agent): file-io tools with workspace-scoped path guard"
```

---

### Task 2.4: bash tool with execFile + allowlist (no shell)

**Files:**
- Create: `packages/agent/src/tools/bash.ts`
- Create: `packages/agent/src/tools/bash.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { makeBashTool } from "./bash.js";

describe("bash tool", () => {
  it("runs allowed exe", async () => {
    const t = makeBashTool({ allow: ["echo"] });
    const r = await t.execute("id1", { cmd: "echo hello" }, new AbortController().signal);
    expect((r.content[0] as any).text).toContain("hello");
  });

  it("rejects exe not in allowlist", async () => {
    const t = makeBashTool({ allow: ["echo"] });
    await expect(t.execute("id1", { cmd: "rm -rf /" }, new AbortController().signal)).rejects.toThrow(/allowlist/);
  });

  it("rejects shell metacharacters", async () => {
    const t = makeBashTool({ allow: ["echo"] });
    await expect(t.execute("id1", { cmd: "echo hi; rm -rf /" }, new AbortController().signal)).rejects.toThrow(/metachar/);
  });

  it("supports multi-token allowlist entries (git status)", async () => {
    const t = makeBashTool({ allow: ["git status"] });
    // happy path: git status (assumes git installed; just check it doesn't reject on allowlist)
    const r = await t.execute("id1", { cmd: "git status --short" }, new AbortController().signal).catch((e) => e);
    expect(String(r)).not.toMatch(/allowlist/);   // either succeeded or failed for other reason
  });
});
```

- [ ] **Step 2: Implement bash.ts**

```typescript
// borrow-from: openclaw/src/agents/pi-tools.policy.ts (allowlist concept)
// Spec §5: argv array via execFile (no shell), allowlist match on argv[0] or full prefix
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Type } from "@sinclair/typebox";
import { parse as shellParse } from "shell-quote";
import type { AgentTool } from "@earendil-works/pi-agent-core";

const exec = promisify(execFile);

const METACHAR_RE = /[;&|`$<>()*?{}[\]\\]/;

export interface BashConfig {
  allow: string[];   // ["echo", "git status", "git diff"]
}

export function makeBashTool(cfg: BashConfig): AgentTool<any> {
  return {
    name: "bash",
    label: "Bash",
    description: `Run an allowed shell command. Allowlist: ${cfg.allow.join(", ")}. argv form preferred; metacharacters rejected.`,
    parameters: Type.Object({ cmd: Type.String() }),
    execute: async (_id, params: { cmd: string }, signal) => {
      // 1. metachar guard (defense-in-depth before shell-quote parse)
      if (METACHAR_RE.test(params.cmd)) {
        throw new Error(`bash: rejected metachar in cmd: '${params.cmd}'`);
      }
      // 2. parse to argv (shell-quote returns string[] for plain tokens)
      const tokens = shellParse(params.cmd).filter((t) => typeof t === "string") as string[];
      if (tokens.length === 0) throw new Error("bash: empty cmd");

      // 3. allowlist match — try multi-token prefixes longest first
      const matched = cfg.allow
        .slice()
        .sort((a, b) => b.length - a.length)
        .find((entry) => {
          const entryTokens = entry.split(" ");
          return entryTokens.every((t, i) => tokens[i] === t);
        });
      if (!matched) {
        throw new Error(`bash: cmd '${tokens[0]}' not in allowlist (${cfg.allow.join(", ")})`);
      }

      // 4. exec
      const [exe, ...args] = tokens;
      const { stdout, stderr } = await exec(exe, args, { signal, timeout: 30_000, maxBuffer: 1024 * 1024 });
      return { content: [{ type: "text", text: stdout + (stderr ? `\n[stderr]\n${stderr}` : "") }] };
    },
  };
}
```

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/agent/src/tools/bash.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/agent/src/tools/bash.ts packages/agent/src/tools/bash.test.ts
git commit -m "feat(agent): bash tool execFile + allowlist (no shell)"
```

---

### Task 2.5: remember tool + search_memory tool

**Files:**
- Create: `packages/agent/src/tools/remember.ts`
- Create: `packages/agent/src/tools/search-memory.ts`
- Create: `packages/agent/src/tools/memory-tools.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeRememberTool } from "./remember.js";
import { makeSearchMemoryTool } from "./search-memory.js";

const TEST_HOME = join(tmpdir(), `harvey-memtools-${Date.now()}`);

describe("remember + search tools", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("remember writes to agent MEMORY.md when scope=agent", async () => {
    const t = makeRememberTool("coding");
    await t.execute("id1", { scope: "agent", text: "uses dark mode" }, new AbortController().signal);
    const file = join(TEST_HOME, "agents/coding/workspace/MEMORY.md");
    expect(readFileSync(file, "utf-8")).toContain("uses dark mode");
  });

  it("remember writes to core MEMORY.md when scope=core", async () => {
    const t = makeRememberTool("coding");
    await t.execute("id1", { scope: "core", text: "lives in Beijing" }, new AbortController().signal);
    const file = join(TEST_HOME, "core/MEMORY.md");
    expect(readFileSync(file, "utf-8")).toContain("lives in Beijing");
  });

  it("search_memory finds in core + agent memory", async () => {
    mkdirSync(join(TEST_HOME, "core"), { recursive: true });
    writeFileSync(join(TEST_HOME, "core/MEMORY.md"), "- [t] favorite color is blue\n");
    mkdirSync(join(TEST_HOME, "agents/coding/workspace"), { recursive: true });
    writeFileSync(join(TEST_HOME, "agents/coding/workspace/MEMORY.md"), "- [t] uses tabs not spaces\n");

    const t = makeSearchMemoryTool("coding");
    const r = await t.execute("id1", { query: "blue" }, new AbortController().signal);
    expect((r.content[0] as any).text).toContain("favorite color");
  });
});
```

- [ ] **Step 2: Implement remember.ts**

```typescript
import { Type } from "@sinclair/typebox";
import { appendMemory } from "@harvey-agent/lib";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export function makeRememberTool(agentId: string): AgentTool<any> {
  return {
    name: "remember",
    label: "Remember",
    description: "Persist a fact / preference to MEMORY.md. scope=agent for private, core for shared across all agents. Visible next turn.",
    parameters: Type.Object({
      scope: Type.Union([Type.Literal("agent"), Type.Literal("core")]),
      text: Type.String(),
    }),
    execute: async (_id, params: { scope: "agent" | "core"; text: string }) => {
      await appendMemory(params.scope, agentId, params.text);
      return { content: [{ type: "text", text: `remembered (${params.scope}): ${params.text}` }] };
    },
  };
}
```

- [ ] **Step 3: Implement search-memory.ts**

```typescript
import { existsSync, readFileSync } from "node:fs";
import { Type } from "@sinclair/typebox";
import { paths } from "@harvey-agent/lib";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export function makeSearchMemoryTool(agentId: string): AgentTool<any> {
  return {
    name: "search_memory",
    label: "Search Memory",
    description: "Substring search across core + agent MEMORY.md. Returns matching lines.",
    parameters: Type.Object({ query: Type.String() }),
    execute: async (_id, params: { query: string }) => {
      const files = [paths.coreMemory(), paths.agentMemory(agentId)];
      const q = params.query.toLowerCase();
      const hits: string[] = [];
      for (const f of files) {
        if (!existsSync(f)) continue;
        for (const line of readFileSync(f, "utf-8").split("\n")) {
          if (line.toLowerCase().includes(q)) hits.push(`[${f.endsWith("core/MEMORY.md") ? "core" : "agent"}] ${line}`);
        }
      }
      return { content: [{ type: "text", text: hits.join("\n") || "(no matches)" }] };
    },
  };
}
```

- [ ] **Step 4: Run tests**

Run: `npx vitest run packages/agent/src/tools/memory-tools.test.ts`
Expected: PASS.

- [ ] **Step 5: Update agent barrel + commit**

`packages/agent/src/index.ts` append:
```typescript
export { makeFileIoTools } from "./tools/file-io.js";
export { makeBashTool } from "./tools/bash.js";
export { makeRememberTool } from "./tools/remember.js";
export { makeSearchMemoryTool } from "./tools/search-memory.js";
```

```bash
git add packages/agent/src/tools/remember.ts packages/agent/src/tools/search-memory.ts packages/agent/src/tools/memory-tools.test.ts packages/agent/src/index.ts
git commit -m "feat(agent): remember + search_memory tools"
```

---

### Task 2.6: Wire transformContext + tools into create-agent

**Files:**
- Modify: `packages/agent/src/runtime/create-agent.ts`
- Create: `packages/agent/src/runtime/create-agent.test.ts` (integration test with faux provider)

- [ ] **Step 1: Update create-agent.ts**

```typescript
// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel } from "@earendil-works/pi-ai";
import { readFileSync, existsSync } from "node:fs";
import type { AgentConfig } from "@harvey-agent/lib";
import { paths, readMemoryWithCap, injectPersistentContext } from "@harvey-agent/lib";
import { buildSystemPrompt } from "./system-prompt.js";
import { makeFileIoTools } from "../tools/file-io.js";
import { makeBashTool } from "../tools/bash.js";
import { makeRememberTool } from "../tools/remember.js";
import { makeSearchMemoryTool } from "../tools/search-memory.js";

export interface CreateAgentInput {
  config: AgentConfig;
  provider: string;
  model: string;
  apiKey: string;
}

export function createAgent(input: CreateAgentInput): Agent {
  const cfg = input.config;
  const soul = existsSync(paths.agentSoul(cfg.id)) ? readFileSync(paths.agentSoul(cfg.id), "utf-8") : "";
  const agentsRules = existsSync(paths.agentAgents(cfg.id)) ? readFileSync(paths.agentAgents(cfg.id), "utf-8") : "";

  // tools per allowlist
  const allow = new Set(cfg.tools.allow);
  const tools = [];
  if (allow.has("read_file") || allow.has("write_file") || allow.has("edit_file")) {
    const fio = makeFileIoTools(cfg.workspace);
    if (allow.has("read_file")) tools.push(fio.read_file);
    if (allow.has("write_file")) tools.push(fio.write_file);
    if (allow.has("edit_file")) tools.push(fio.edit_file);
  }
  if (allow.has("bash")) tools.push(makeBashTool(cfg.tools.bash ?? { allow: [] }));
  if (allow.has("remember")) tools.push(makeRememberTool(cfg.id));
  if (allow.has("search_memory")) tools.push(makeSearchMemoryTool(cfg.id));

  const coreCap = cfg.memory?.coreMemoryByteCap ?? 32768;
  const agentCap = cfg.memory?.agentMemoryByteCap ?? 32768;

  return new Agent({
    initialState: {
      systemPrompt: buildSystemPrompt({ soul, agentsRules }),
      model: getModel(input.provider, input.model),
      tools,
    },
    transformContext: async (messages) => {
      // each turn: re-read MEMORY files, inject as user-message prefix
      const core = await readMemoryWithCap(paths.coreMemory(), coreCap);
      const ag = await readMemoryWithCap(paths.agentMemory(cfg.id), agentCap);
      // pendingNudge wired in phase 5; phase 2 always null
      return injectPersistentContext(messages as any, {
        coreMemory: core.content,
        agentMemory: ag.content,
        pendingNudge: null,
      }) as any;
    },
    steeringMode: cfg.steering?.mode ?? "one-at-a-time",
    followUpMode: cfg.steering?.followUpMode ?? "one-at-a-time",
    getApiKey: async () => input.apiKey,
  });
}
```

- [ ] **Step 2: Integration test using faux provider**

```typescript
// packages/agent/src/runtime/create-agent.test.ts
// Note: requires Pi's faux provider — verify exact import path during impl.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgent } from "./create-agent.js";
import type { AgentConfig } from "@harvey-agent/lib";

const TEST_HOME = join(tmpdir(), `harvey-agent-int-${Date.now()}`);

describe("createAgent integration", () => {
  beforeEach(() => {
    mkdirSync(join(TEST_HOME, "agents/test/workspace"), { recursive: true });
    mkdirSync(join(TEST_HOME, "core"), { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("transformContext reads MEMORY files written between turns", async () => {
    const cfg: AgentConfig = {
      id: "test",
      workspace: join(TEST_HOME, "agents/test/workspace"),
      tools: { allow: ["remember"] },
    };

    // initial: empty MEMORY
    writeFileSync(join(TEST_HOME, "core/MEMORY.md"), "");
    writeFileSync(join(TEST_HOME, "agents/test/workspace/MEMORY.md"), "");

    // simulate: agent writes to MEMORY between turns
    writeFileSync(join(TEST_HOME, "agents/test/workspace/MEMORY.md"), "- [t] new fact\n");

    // dispatch a transformContext call directly
    const agent = createAgent({ config: cfg, provider: "anthropic", model: "claude-sonnet-4-6", apiKey: "fake" });
    const transformed = await (agent as any).config.transformContext([
      { role: "user", content: "what do you remember?", timestamp: 1 },
    ]);
    expect(transformed[0].content).toContain("new fact");
  });
});
```

> **Note on test**: depending on Pi's actual API surface for accessing `transformContext`, this test may need to invoke through `agent.prompt()` with a faux provider. If `(agent as any).config.transformContext` doesn't exist, restructure to call `injectPersistentContext` directly via the integration boundary. Faux-provider-based test is preferred when feasible.

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/agent/src/runtime/create-agent.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/agent/src/runtime/create-agent.ts packages/agent/src/runtime/create-agent.test.ts
git commit -m "feat(agent): wire transformContext + tools into createAgent"
```

---

### Task 2.7: Phase 2 DoD — manual smoke test

- [ ] **Step 1: Real-bot smoke**

Make sure `~/.harvey-agent/config.json` has `"allow": ["remember", "search_memory", "read_file", "write_file", "edit_file", "bash"]` for the agent. Restart `harvey start`.

Send: `please remember I prefer dark mode IDE themes`. Expect agent to call `remember` tool, MEMORY.md gains a line.

Send next turn: `what do you remember about my preferences?`. Expect agent to reference dark mode (proves transformContext re-read).

Send `/stop` mid-stream: confirms abort still works (orphan cleanup not yet wired — phase 3).

- [ ] **Step 2: Push branch**

```bash
git push -u origin feature/p2-memory-tools
```

**Phase 2 DoD**: remember tool persists; next turn agent recalls without restart; file_io and bash tools work with workspace + allowlist constraints.

---

## Phase 3 — Multi-agent + router + session commands (~1.5 days)

**Branch**: `feature/p3-multi-agent`

**Goal**: Two agents bound to two peers with no crosstalk. `/new`, `/rename`, `/undo` work. `/stop` properly cleans dangling tool-use entries (P0-2 fix).

### Task 3.1: lib/router with bindings most-specific-wins

**Files:**
- Create: `packages/lib/src/router/router.ts`
- Create: `packages/lib/src/router/router.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { createRouter } from "./router.js";
import type { Binding, ChannelMessage } from "../types/index.js";

const msg = (peerId: string, channel = "telegram", account = "default"): ChannelMessage => ({
  channel, accountId: account, peer: { kind: "direct", id: peerId }, text: "x", receivedAt: 0,
});

describe("router", () => {
  it("matches peer most-specific-wins", () => {
    const bindings: Binding[] = [
      { agentId: "coding", match: { channel: "telegram", accountId: "default", peer: { kind: "direct", id: "tg:42" } } },
      { agentId: "life",   match: { channel: "telegram", accountId: "default" } },
    ];
    const r = createRouter(bindings, "fallback");
    expect(r.route(msg("tg:42"))).toBe("coding");
    expect(r.route(msg("tg:99"))).toBe("life");   // falls through to channel-default
  });

  it("config order breaks ties at same specificity", () => {
    const bindings: Binding[] = [
      { agentId: "first",  match: { channel: "telegram", accountId: "default" } },
      { agentId: "second", match: { channel: "telegram", accountId: "default" } },
    ];
    const r = createRouter(bindings, undefined);
    expect(r.route(msg("tg:1"))).toBe("first");
  });

  it("falls back to defaultAgentId when no binding matches", () => {
    const r = createRouter([], "default-agent");
    expect(r.route(msg("tg:1"))).toBe("default-agent");
  });

  it("returns null when no match and no default", () => {
    const r = createRouter([], undefined);
    expect(r.route(msg("tg:1"))).toBeNull();
  });
});
```

- [ ] **Step 2: Implement router.ts**

```typescript
// borrow-from: openclaw/docs/concepts/multi-agent.md (deterministic, most-specific-wins)
// Simplified: only peer / accountId / channel layers
import type { Binding, ChannelMessage } from "../types/index.js";

export interface Router {
  route(msg: ChannelMessage): string | null;
}

interface ScoredBinding {
  binding: Binding;
  specificity: number;   // higher = more specific
  configIndex: number;
}

export function createRouter(bindings: Binding[], defaultAgentId: string | undefined): Router {
  const scored: ScoredBinding[] = bindings.map((binding, configIndex) => ({
    binding,
    specificity: scoreBinding(binding),
    configIndex,
  }));

  return {
    route(msg) {
      // sort by specificity desc, then config order asc
      const candidates = scored
        .filter((s) => matches(s.binding, msg))
        .sort((a, b) => b.specificity - a.specificity || a.configIndex - b.configIndex);
      if (candidates.length > 0) return candidates[0].binding.agentId;
      return defaultAgentId ?? null;
    },
  };
}

function scoreBinding(b: Binding): number {
  let s = 0;
  if (b.match.channel) s += 1;
  if (b.match.accountId) s += 2;
  if (b.match.peer) s += 4;
  return s;
}

function matches(b: Binding, m: ChannelMessage): boolean {
  if (b.match.channel !== m.channel) return false;
  if (b.match.accountId !== undefined && b.match.accountId !== m.accountId) return false;
  if (b.match.peer !== undefined) {
    if (b.match.peer.kind !== m.peer.kind) return false;
    if (b.match.peer.id !== m.peer.id) return false;
  }
  return true;
}
```

- [ ] **Step 3: Run test**

Run: `npx vitest run packages/lib/src/router/router.test.ts`
Expected: PASS.

- [ ] **Step 4: Update barrel + commit**

`lib/src/index.ts` append: `export * from "./router/router.js";`

```bash
git checkout -b feature/p3-multi-agent
git add packages/lib/src/router packages/lib/src/index.ts
git commit -m "feat(lib): bindings router most-specific-wins"
```

---

### Task 3.2: AgentManager (lazy init + cache per agentId)

**Files:**
- Create: `packages/agent/src/runtime/agent-manager.ts`
- Create: `packages/agent/src/runtime/agent-manager.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it, vi } from "vitest";
import { AgentManager } from "./agent-manager.js";

describe("AgentManager", () => {
  it("creates agent on first get, caches subsequent", () => {
    const factory = vi.fn().mockReturnValue({ id: "fake-agent" });
    const mgr = new AgentManager((id) => factory(id));
    const a1 = mgr.get("coding");
    const a2 = mgr.get("coding");
    expect(a1).toBe(a2);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("creates separate agents for different ids", () => {
    let n = 0;
    const mgr = new AgentManager(() => ({ n: n++ }) as any);
    expect(mgr.get("a")).not.toBe(mgr.get("b"));
  });
});
```

- [ ] **Step 2: Implement agent-manager.ts**

```typescript
import type { Agent } from "@earendil-works/pi-agent-core";

export class AgentManager {
  private cache = new Map<string, Agent>();
  constructor(private factory: (agentId: string) => Agent) {}

  get(agentId: string): Agent {
    let a = this.cache.get(agentId);
    if (!a) {
      a = this.factory(agentId);
      this.cache.set(agentId, a);
    }
    return a;
  }

  has(agentId: string): boolean {
    return this.cache.has(agentId);
  }
}
```

- [ ] **Step 3: Test pass + commit**

Run: `npx vitest run packages/agent/src/runtime/agent-manager.test.ts`

```bash
git add packages/agent/src/runtime/agent-manager.ts packages/agent/src/runtime/agent-manager.test.ts
git commit -m "feat(agent): AgentManager lazy init + cache"
```

---

### Task 3.3: Session state map + isAborting flag

**Files:**
- Create: `packages/agent/src/runtime/session-state.ts`
- Create: `packages/agent/src/runtime/session-state.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { SessionStateMap } from "./session-state.js";

describe("SessionStateMap", () => {
  it("returns fresh state on first access", () => {
    const m = new SessionStateMap();
    const s = m.get("a", "p");
    expect(s.isAborting).toBe(false);
    expect(s.turnCount).toBe(0);
  });

  it("preserves state across get calls for same key", () => {
    const m = new SessionStateMap();
    const s1 = m.get("a", "p");
    s1.isAborting = true;
    const s2 = m.get("a", "p");
    expect(s2.isAborting).toBe(true);
    expect(s1).toBe(s2);
  });
});
```

- [ ] **Step 2: Implement session-state.ts**

```typescript
export interface SessionState {
  isAborting: boolean;
  turnCount: number;          // mirror of meta.json, kept fresh in memory
  lastNudgeTurn: number;
}

export class SessionStateMap {
  private map = new Map<string, SessionState>();

  get(agentId: string, peer: string): SessionState {
    const k = `${agentId}::${peer}`;
    let s = this.map.get(k);
    if (!s) {
      s = { isAborting: false, turnCount: 0, lastNudgeTurn: 0 };
      this.map.set(k, s);
    }
    return s;
  }
}
```

- [ ] **Step 3: Test pass + commit**

```bash
git add packages/agent/src/runtime/session-state.ts packages/agent/src/runtime/session-state.test.ts
git commit -m "feat(agent): SessionStateMap with isAborting flag"
```

---

### Task 3.4: /stop with orphan tool-use cleanup (P0-2 fix)

**Files:**
- Modify: `packages/agent/src/commands/stop.ts`
- Create: `packages/agent/src/commands/orphan-cleanup.ts`
- Create: `packages/agent/src/commands/orphan-cleanup.test.ts`

- [ ] **Step 1: Failing test for orphan detection**

```typescript
import { describe, expect, it } from "vitest";
import { findOrphanToolUses, synthesizeOrphanResults } from "./orphan-cleanup.js";

describe("orphan tool-use cleanup", () => {
  it("returns empty when tail is user", () => {
    const msgs = [{ role: "user", content: "hi", timestamp: 1 }];
    expect(findOrphanToolUses(msgs)).toEqual([]);
  });

  it("returns tool_use_ids from trailing assistant with unmatched tool_use", () => {
    const msgs = [
      { role: "user", content: "do X", timestamp: 1 },
      { role: "assistant", content: [
        { type: "text", text: "calling tool" },
        { type: "tool_use", id: "tu_1", name: "read_file", input: { path: "a" } },
        { type: "tool_use", id: "tu_2", name: "read_file", input: { path: "b" } },
      ], timestamp: 2 },
    ];
    expect(findOrphanToolUses(msgs)).toEqual(["tu_1", "tu_2"]);
  });

  it("excludes tool_use_ids that have matching toolResult", () => {
    const msgs = [
      { role: "assistant", content: [{ type: "tool_use", id: "tu_1" }, { type: "tool_use", id: "tu_2" }], timestamp: 1 },
      { role: "toolResult", tool_use_id: "tu_1", content: [{ type: "text", text: "ok" }], timestamp: 2 },
    ];
    expect(findOrphanToolUses(msgs)).toEqual(["tu_2"]);
  });

  it("synthesizeOrphanResults builds toolResult messages with isError=true", () => {
    const synth = synthesizeOrphanResults(["tu_1"]);
    expect(synth).toHaveLength(1);
    expect(synth[0].role).toBe("toolResult");
    expect(synth[0].tool_use_id).toBe("tu_1");
    expect(synth[0].isError).toBe(true);
  });
});
```

- [ ] **Step 2: Implement orphan-cleanup.ts**

```typescript
// Spec §3.5: dangling tool_use without toolResult → provider 400 on next prompt
// Scan tail; for each tool_use without matching toolResult, synthesize a stub.
import type { JsonlMessage } from "@harvey-agent/lib";

export function findOrphanToolUses(messages: JsonlMessage[]): string[] {
  const orphans: string[] = [];
  const matchedIds = new Set<string>();

  // collect resolved ids first (toolResult.tool_use_id)
  for (const m of messages) {
    if (m.role === "toolResult" && typeof m.tool_use_id === "string") {
      matchedIds.add(m.tool_use_id);
    }
  }

  // scan from tail backwards; on assistant with tool_use parts, collect orphans; stop at first non-assistant
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const part of m.content as any[]) {
        if (part?.type === "tool_use" && typeof part.id === "string" && !matchedIds.has(part.id)) {
          orphans.push(part.id);
        }
      }
      // continue scanning further back? No — once we cross the trailing assistant, stop
      break;
    }
    if (m.role === "user" || m.role === "toolResult") break;
  }

  return orphans.reverse();   // chronological order
}

export function synthesizeOrphanResults(orphanIds: string[]): JsonlMessage[] {
  const ts = Date.now();
  return orphanIds.map((id) => ({
    role: "toolResult",
    tool_use_id: id,
    content: [{ type: "text", text: "[aborted by user]" }],
    isError: true,
    timestamp: ts,
  }));
}
```

- [ ] **Step 3: Update stop.ts to use isAborting flag + orphan cleanup**

```typescript
// packages/agent/src/commands/stop.ts
import { appendJsonl } from "@harvey-agent/lib";
import type { SessionState } from "../runtime/session-state.js";
import type { SlashCommand } from "./registry.js";
import { findOrphanToolUses, synthesizeOrphanResults } from "./orphan-cleanup.js";

export function makeStopCommand(getSessionState: (agentId: string, peer: string) => SessionState): SlashCommand {
  return {
    name: "stop",
    description: "interrupt current generation",
    execute: async (ctx) => {
      const session = getSessionState(ctx.agentId, ctx.channelMsg.peer.id);
      session.isAborting = true;
      try {
        await ctx.agent.abort();
        // synthesize orphan results
        const orphans = findOrphanToolUses(ctx.agent.state.messages as any);
        if (orphans.length > 0) {
          const synth = synthesizeOrphanResults(orphans);
          for (const m of synth) {
            (ctx.agent.state.messages as any).push(m);
            await appendJsonl(ctx.agentId, ctx.channelMsg.peer.id, m);
          }
        }
        await ctx.send(`✓ stopped${orphans.length ? ` (cleaned ${orphans.length} dangling tool calls)` : ""}`);
      } finally {
        session.isAborting = false;
      }
    },
  };
}
```

- [ ] **Step 4: Run test**

Run: `npx vitest run packages/agent/src/commands/orphan-cleanup.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/agent/src/commands/orphan-cleanup.ts packages/agent/src/commands/orphan-cleanup.test.ts packages/agent/src/commands/stop.ts
git commit -m "fix(agent): /stop synthesizes orphan tool-result + isAborting flag"
```

---

### Task 3.5: /new, /rename, /undo

**Files:**
- Create: `packages/agent/src/commands/new.ts`
- Create: `packages/agent/src/commands/rename.ts`
- Create: `packages/agent/src/commands/undo.ts`
- Create: `packages/agent/src/commands/session-commands.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paths } from "@harvey-agent/lib";
import { newCommand } from "./new.js";
import { renameCommand } from "./rename.js";
import { undoCommand } from "./undo.js";

const TEST_HOME = join(tmpdir(), `harvey-sessioncmd-${Date.now()}`);

function makeCtx(agentId = "coding", peerId = "tg:1") {
  const messages: any[] = [];
  return {
    ctx: {
      agentId,
      agent: { state: { messages }, abort: vi.fn() } as any,
      channelMsg: { channel: "telegram", accountId: "default", peer: { kind: "direct" as const, id: peerId }, text: "", receivedAt: 0 },
      send: vi.fn(),
      args: "",
    },
    messages,
  };
}

describe("session commands", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("/new archives current jsonl + clears messages", async () => {
    mkdirSync(join(TEST_HOME, "agents/coding/sessions"), { recursive: true });
    writeFileSync(paths.sessionJsonl("coding", "tg:1"), '{"role":"user","content":"old","timestamp":1}\n');

    const { ctx, messages } = makeCtx();
    messages.push({ role: "user", content: "old", timestamp: 1 });
    await newCommand.execute(ctx);
    expect(messages).toHaveLength(0);
    // archive exists
    expect(existsSync(paths.sessionJsonlArchive("coding", "tg:1", 1))).toBe(true);
    // current jsonl gone (or empty)
    expect(existsSync(paths.sessionJsonl("coding", "tg:1"))).toBe(false);
  });

  it("/rename foo renames current jsonl to <foo>.jsonl", async () => {
    mkdirSync(join(TEST_HOME, "agents/coding/sessions"), { recursive: true });
    writeFileSync(paths.sessionJsonl("coding", "tg:1"), '{"r":"u"}\n');

    const { ctx } = makeCtx();
    ctx.args = "important-debug";
    await renameCommand.execute(ctx);
    expect(existsSync(join(TEST_HOME, "agents/coding/sessions/important-debug.jsonl"))).toBe(true);
  });

  it("/undo pops last user+assistant pair from in-memory + jsonl", async () => {
    mkdirSync(join(TEST_HOME, "agents/coding/sessions"), { recursive: true });
    writeFileSync(paths.sessionJsonl("coding", "tg:1"),
      '{"role":"user","content":"q1","timestamp":1}\n' +
      '{"role":"assistant","content":"a1","timestamp":2}\n' +
      '{"role":"user","content":"q2","timestamp":3}\n' +
      '{"role":"assistant","content":"a2","timestamp":4}\n'
    );
    const { ctx, messages } = makeCtx();
    messages.push(
      { role: "user", content: "q1", timestamp: 1 },
      { role: "assistant", content: "a1", timestamp: 2 },
      { role: "user", content: "q2", timestamp: 3 },
      { role: "assistant", content: "a2", timestamp: 4 }
    );
    await undoCommand.execute(ctx);
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toBe("a1");
    const lines = readFileSync(paths.sessionJsonl("coding", "tg:1"), "utf-8").split("\n").filter(Boolean);
    expect(lines).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Implement new.ts**

```typescript
// packages/agent/src/commands/new.ts
import { existsSync, renameSync } from "node:fs";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const newCommand: SlashCommand = {
  name: "new",
  description: "archive current session, start fresh",
  execute: async (ctx) => {
    const peerId = ctx.channelMsg.peer.id;
    const cur = paths.sessionJsonl(ctx.agentId, peerId);
    if (existsSync(cur)) {
      let n = 1;
      while (existsSync(paths.sessionJsonlArchive(ctx.agentId, peerId, n))) n++;
      renameSync(cur, paths.sessionJsonlArchive(ctx.agentId, peerId, n));
    }
    (ctx.agent.state as any).messages = [];
    await ctx.send("✓ session reset");
  },
};
```

- [ ] **Step 3: Implement rename.ts**

```typescript
// packages/agent/src/commands/rename.ts
import { existsSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const renameCommand: SlashCommand = {
  name: "rename",
  description: "rename current session (e.g., /rename feature-debug)",
  execute: async (ctx) => {
    const peerId = ctx.channelMsg.peer.id;
    const newName = ctx.args.trim();
    if (!newName || /[/\\]/.test(newName)) {
      await ctx.send("usage: /rename <name without slashes>");
      return;
    }
    const cur = paths.sessionJsonl(ctx.agentId, peerId);
    if (!existsSync(cur)) {
      await ctx.send("no current session to rename");
      return;
    }
    const dest = join(dirname(cur), `${newName}.jsonl`);
    if (existsSync(dest)) {
      await ctx.send(`session ${newName} already exists`);
      return;
    }
    renameSync(cur, dest);
    await ctx.send(`✓ renamed to ${newName}`);
  },
};
```

- [ ] **Step 4: Implement undo.ts**

```typescript
// packages/agent/src/commands/undo.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import lockfile from "proper-lockfile";
import { paths } from "@harvey-agent/lib";
import type { SlashCommand } from "./registry.js";

export const undoCommand: SlashCommand = {
  name: "undo",
  description: "remove last user+assistant pair",
  execute: async (ctx) => {
    const peerId = ctx.channelMsg.peer.id;
    const msgs = (ctx.agent.state as any).messages as any[];

    // pop in-memory: trailing assistant + preceding user
    let popped = 0;
    if (msgs.length > 0 && msgs[msgs.length - 1].role === "assistant") {
      msgs.pop();
      popped++;
    }
    if (msgs.length > 0 && msgs[msgs.length - 1].role === "user") {
      msgs.pop();
      popped++;
    }
    if (popped === 0) {
      await ctx.send("nothing to undo");
      return;
    }

    // rewrite jsonl: keep all but last `popped` lines (locked)
    const file = paths.sessionJsonl(ctx.agentId, peerId);
    if (existsSync(file)) {
      const release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 50 } });
      try {
        const lines = readFileSync(file, "utf-8").split("\n").filter(Boolean);
        const kept = lines.slice(0, lines.length - popped);
        writeFileSync(file, kept.length > 0 ? kept.join("\n") + "\n" : "");
      } finally {
        await release();
      }
    }

    await ctx.send(`✓ undid ${popped} message(s)`);
  },
};
```

- [ ] **Step 5: Run test**

Run: `npx vitest run packages/agent/src/commands/session-commands.test.ts`
Expected: PASS.

- [ ] **Step 6: Update barrel + commit**

`packages/agent/src/commands/index.ts`:
```typescript
export * from "./registry.js";
export { helpCommand } from "./help.js";
export { makeStopCommand } from "./stop.js";
export { newCommand } from "./new.js";
export { renameCommand } from "./rename.js";
export { undoCommand } from "./undo.js";
```

```bash
git add packages/agent/src/commands
git commit -m "feat(agent): /new /rename /undo session commands"
```

---

### Task 3.6: Update host.ts to use router + AgentManager + new commands

**Files:**
- Modify: `packages/app/src/host/host.ts`

- [ ] **Step 1: Rewrite host.ts**

```typescript
import { Telegraf } from "telegraf";
import {
  createAgent, AgentManager, PromptQueueManager, CommandRegistry,
  helpCommand, makeStopCommand, newCommand, renameCommand, undoCommand,
  SessionStateMap,
} from "@harvey-agent/agent";
import {
  loadConfig, paths, appendJsonl, loadRecentMessages, incrementTurnCount,
  createRouter, type ChannelMessage,
} from "@harvey-agent/lib";
import { TelegramChannel } from "../channels/telegram.js";

export async function startHost(): Promise<void> {
  const cfg = loadConfig();
  const apiKey = process.env[cfg.providers.main.apiKeyEnv];
  if (!apiKey) {
    console.error(`missing env: ${cfg.providers.main.apiKeyEnv}`);
    process.exit(1);
  }

  const sessions = new SessionStateMap();
  const queue = new PromptQueueManager(10);

  // factory: build agent on demand from config
  const agentManager = new AgentManager((id) => {
    const ac = cfg.agents.find((a) => a.id === id);
    if (!ac) throw new Error(`unknown agent: ${id}`);
    return createAgent({
      config: ac,
      provider: cfg.providers.main.provider,
      model: cfg.providers.main.model,
      apiKey,
    });
  });

  // pre-warm + restore each agent's recent messages from jsonl
  // (defer per-peer restore until first inbound, since we don't know which peer until binding routes)

  const registry = new CommandRegistry();
  registry.register(helpCommand(registry));
  registry.register(makeStopCommand((aid, p) => sessions.get(aid, p)));
  registry.register(newCommand);
  registry.register(renameCommand);
  registry.register(undoCommand);

  const router = createRouter(cfg.bindings as any, cfg.defaultAgentId);

  // start telegram
  const tgCfg = cfg.channels.telegram?.accounts?.default;
  if (!tgCfg) {
    console.error("phase 3 expects channels.telegram.accounts.default");
    process.exit(1);
  }
  const botToken = process.env[tgCfg.botTokenEnv];
  if (!botToken) {
    console.error(`missing env: ${tgCfg.botTokenEnv}`);
    process.exit(1);
  }
  const bot = new Telegraf(botToken);
  const channel = new TelegramChannel({ accountId: "default", botToken, allowFrom: tgCfg.allowFrom ?? [] }, bot);

  const restored = new Set<string>();   // (agentId, peer) keys we've already loaded jsonl for

  await channel.start(async (msg: ChannelMessage) => {
    const agentId = router.route(msg);
    if (!agentId) {
      console.warn(`no binding match: ${msg.channel}/${msg.accountId}/${msg.peer.id}`);
      return;
    }
    const agent = agentManager.get(agentId);
    const peerId = msg.peer.id;
    const restoreKey = `${agentId}::${peerId}`;
    if (!restored.has(restoreKey)) {
      const ac = cfg.agents.find((a) => a.id === agentId)!;
      const recent = await loadRecentMessages(agentId, peerId, ac.session?.maxInMemoryMessages ?? 100);
      (agent.state as any).messages = recent;
      restored.add(restoreKey);
    }

    // slash intercept
    const parsed = registry.parse(msg.text);
    if (parsed) {
      const cmd = registry.find(parsed.name);
      if (!cmd) {
        await channel.send(msg.peer, "Unknown command. /help to list.");
        return;
      }
      await cmd.execute({
        agentId,
        agent,
        channelMsg: msg,
        send: (t) => channel.send(msg.peer, t),
        args: parsed.args,
      });
      return;
    }

    // normal prompt — serialized per (agentId, peer)
    await queue.enqueue(agentId, peerId, async () => {
      const userMsg = { role: "user", content: msg.text, timestamp: msg.receivedAt };
      await appendJsonl(agentId, peerId, userMsg);

      const buf: string[] = [];
      const unsub = agent.subscribe((evt: any) => {
        if (evt.type === "message_update" && evt.assistantMessageEvent?.type === "text_delta") {
          buf.push(evt.assistantMessageEvent.delta);
        }
      });
      try {
        await agent.prompt(msg.text);
      } finally {
        unsub();
      }
      const reply = buf.join("");
      if (reply) await channel.send(msg.peer, reply);

      const lastMsg = (agent.state as any).messages[(agent.state as any).messages.length - 1];
      if (lastMsg) await appendJsonl(agentId, peerId, lastMsg);

      const newTurn = await incrementTurnCount(agentId, peerId);
      sessions.get(agentId, peerId).turnCount = newTurn;
    });
  });

  console.log(`harvey-agent: started, agents=${cfg.agents.map((a) => a.id).join(",")}`);

  process.on("SIGINT", async () => {
    await channel.stop();
    process.exit(0);
  });
}
```

- [ ] **Step 2: Update example config to show 2 agents + 2 bindings**

`config.example.json` (replace agents + bindings):

```json
{
  "version": 1,
  "defaultAgentId": "life",
  "providers": {
    "main": { "provider": "anthropic", "model": "claude-sonnet-4-6", "apiKeyEnv": "ANTHROPIC_API_KEY" }
  },
  "agents": [
    {
      "id": "coding",
      "workspace": "~/.harvey-agent/agents/coding/workspace",
      "tools": {
        "allow": ["read_file","write_file","edit_file","bash","remember","search_memory"],
        "bash": { "allow": ["ls","cat","grep","rg","git status","git diff","git log"] }
      },
      "session": { "maxInMemoryMessages": 100, "maxLinesPerFile": 1000 },
      "steering": { "mode": "one-at-a-time", "followUpMode": "one-at-a-time" }
    },
    {
      "id": "life",
      "workspace": "~/.harvey-agent/agents/life/workspace",
      "tools": { "allow": ["read_file","write_file","remember","search_memory"] }
    }
  ],
  "channels": {
    "telegram": {
      "accounts": {
        "default": { "botTokenEnv": "TELEGRAM_BOT_TOKEN", "allowFrom": ["tg:YOUR_ID"] }
      }
    }
  },
  "bindings": [
    { "agentId": "coding", "match": { "channel": "telegram", "accountId": "default", "peer": { "kind": "direct", "id": "tg:YOUR_CODING_PEER" } } },
    { "agentId": "life", "match": { "channel": "telegram", "accountId": "default" } }
  ]
}
```

- [ ] **Step 3: Manual smoke test**

Restart `harvey start`. Expand allowFrom to two peers (or use a group + DM). Send messages to two peers and verify each routes to its agent (different SOUL/AGENTS files in workspace if you've set them up).

- [ ] **Step 4: Commit**

```bash
git add packages/app/src/host/host.ts config.example.json
git commit -m "feat(app): host with router + AgentManager + session commands"
```

---

### Task 3.7: Phase 3 DoD verification + push

- [ ] **Step 1: Multi-agent crosstalk smoke**

Two peers send messages. Tell agent A "remember I am Alice", switch to agent B and ask "who am I". Should NOT know about Alice (different agent, different MEMORY).

- [ ] **Step 2: /new /rename /undo smoke**

Run all three in real Telegram chat. Verify file artifacts in `~/.harvey-agent/agents/<id>/sessions/`.

- [ ] **Step 3: /stop with active tool — verify orphan cleanup works**

Trigger a slow tool (e.g. `bash` with `sleep 5` if allowed, or a long-running edit). Send `/stop` mid-execution. Send another message — should NOT get provider 400.

- [ ] **Step 4: Push branch**

```bash
git push -u origin feature/p3-multi-agent
```

**Phase 3 DoD**: 2 agents, 2 peers, no crosstalk; /new /rename /undo work; /stop cleans dangling tool calls; next prompt does not 400.

---

## Phase 4 — Async reflection (mechanism 1) + EVAL gate (~1.5-2 days)

**Branch**: `feature/p4-reflection`

**Goal**: After every `agent_end`, if not aborted, snapshot recent messages + run reflection LLM call → write `pending/<sessionId>-<ts>.md` candidates with frontmatter+body. p-queue concurrency=1 with sessionId-replace dedup. Manual EVAL on first 20 conversations gates phase 5.

### Task 4.1: lib/memory/candidate IO (frontmatter parse/write, quarantine)

**Files:**
- Create: `packages/lib/src/memory/candidate-io.ts`
- Create: `packages/lib/src/memory/candidate-io.test.ts`
- Add devDep: `gray-matter` (frontmatter parser)

- [ ] **Step 1: Add gray-matter dependency**

Modify `packages/lib/package.json` to add to dependencies:
```json
"gray-matter": "^4.0.3"
```

Run `npm install`.

- [ ] **Step 2: Failing test**

```typescript
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCandidate, readCandidates, quarantineBroken } from "./candidate-io.js";

const TEST_HOME = join(tmpdir(), `harvey-cand-${Date.now()}`);

describe("candidate-io", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("writes candidate file with frontmatter+body", async () => {
    await writeCandidate("coding", {
      id: "uuid-1", text: "user prefers dark mode", type: "preference",
      confidence: 0.85, createdAt: "2026-05-09T10:00:00Z",
      sourceSessionId: "sess-1", nextEligibleTurn: 10, dismissCount: 0,
    });

    const all = await readCandidates("coding");
    expect(all).toHaveLength(1);
    expect(all[0].text).toBe("user prefers dark mode");
    expect(all[0].confidence).toBe(0.85);
  });

  it("quarantines broken frontmatter to .broken/", async () => {
    const dir = join(TEST_HOME, "agents/coding/pending");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "broken-1.md"), "---\nnot valid yaml: : :\n---\nbody");
    await quarantineBroken("coding", "broken-1.md");
    const brokenDir = join(dir, ".broken");
    expect(readFileSync(join(brokenDir, "broken-1.md"), "utf-8")).toContain("body");
  });

  it("readCandidates skips broken files (does not throw)", async () => {
    const dir = join(TEST_HOME, "agents/coding/pending");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "good-1.md"),
      "---\nid: u1\ntext: t\ntype: fact\nconfidence: 0.5\ncreatedAt: 2026-05-09\nsourceSessionId: s\nnextEligibleTurn: 0\ndismissCount: 0\n---\nt"
    );
    writeFileSync(join(dir, "bad-1.md"), "---\n: : :\n---\nx");
    const all = await readCandidates("coding");
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe("u1");
  });
});
```

- [ ] **Step 3: Implement candidate-io.ts**

```typescript
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import matter from "gray-matter";
import lockfile from "proper-lockfile";
import { paths } from "../paths/paths.js";
import type { CandidateFrontmatter } from "../types/candidate.js";

export async function writeCandidate(agentId: string, c: CandidateFrontmatter): Promise<void> {
  const dir = paths.pendingDir(agentId);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${c.sourceSessionId}-${Date.now()}.md`);
  const body = `---\nid: ${c.id}\ntext: ${escapeYaml(c.text)}\ntype: ${c.type}\nconfidence: ${c.confidence}\ncreatedAt: ${c.createdAt}\nsourceSessionId: ${c.sourceSessionId}\nnextEligibleTurn: ${c.nextEligibleTurn}\ndismissCount: ${c.dismissCount}\n---\n\n${c.text}\n`;
  writeFileSync(file, body);
}

function escapeYaml(s: string): string {
  // basic escape: single-line, no special chars; if contains : or # quote it
  if (/[:#\n]/.test(s)) return JSON.stringify(s);
  return s;
}

export async function readCandidates(agentId: string): Promise<Array<CandidateFrontmatter & { _file: string }>> {
  const dir = paths.pendingDir(agentId);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".md") && !f.startsWith("."));
  const out: Array<CandidateFrontmatter & { _file: string }> = [];
  for (const f of files) {
    const full = join(dir, f);
    try {
      const parsed = matter(readFileSync(full, "utf-8"));
      const fm = parsed.data as Partial<CandidateFrontmatter>;
      if (typeof fm.id !== "string" || typeof fm.text !== "string") {
        await quarantineBroken(agentId, f);
        continue;
      }
      out.push({
        id: fm.id,
        text: fm.text,
        type: (fm.type ?? "fact") as any,
        confidence: typeof fm.confidence === "number" ? fm.confidence : 0.5,
        createdAt: fm.createdAt ?? new Date().toISOString(),
        sourceSessionId: fm.sourceSessionId ?? "",
        nextEligibleTurn: fm.nextEligibleTurn ?? 0,
        dismissCount: fm.dismissCount ?? 0,
        _file: full,
      });
    } catch {
      await quarantineBroken(agentId, f);
    }
  }
  return out;
}

export async function quarantineBroken(agentId: string, filename: string): Promise<void> {
  const src = join(paths.pendingDir(agentId), filename);
  const dstDir = paths.pendingBrokenDir(agentId);
  mkdirSync(dstDir, { recursive: true });
  renameSync(src, join(dstDir, filename));
}

export async function deleteCandidate(agentId: string, file: string): Promise<void> {
  if (existsSync(file)) unlinkSync(file);
}

export async function updateCandidateFrontmatter(
  agentId: string,
  file: string,
  patch: Partial<CandidateFrontmatter>
): Promise<void> {
  const release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 50 } });
  try {
    const parsed = matter(readFileSync(file, "utf-8"));
    const merged = { ...(parsed.data as object), ...patch };
    const yaml = Object.entries(merged)
      .map(([k, v]) => `${k}: ${typeof v === "string" && /[:#\n]/.test(v) ? JSON.stringify(v) : v}`)
      .join("\n");
    writeFileSync(file, `---\n${yaml}\n---\n\n${parsed.content.trim()}\n`);
  } finally {
    await release();
  }
}
```

- [ ] **Step 4: Run test + commit**

Run: `npx vitest run packages/lib/src/memory/candidate-io.test.ts`

```bash
git checkout -b feature/p4-reflection
git add packages/lib/src/memory/candidate-io.ts packages/lib/src/memory/candidate-io.test.ts packages/lib/package.json package-lock.json
git commit -m "feat(lib): candidate frontmatter+body file IO with quarantine"
```

---

### Task 4.2: maxPending eviction (confidence asc, then createdAt asc)

**Files:**
- Create: `packages/lib/src/memory/eviction.ts`
- Create: `packages/lib/src/memory/eviction.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { selectForEviction } from "./eviction.js";

describe("selectForEviction", () => {
  it("evicts low-confidence first", () => {
    const cands = [
      { id: "a", confidence: 0.9, createdAt: "2026-01-01" },
      { id: "b", confidence: 0.3, createdAt: "2026-01-02" },
      { id: "c", confidence: 0.8, createdAt: "2026-01-03" },
    ] as any[];
    const out = selectForEviction(cands, 2);   // max 2 → evict 1
    expect(out.map((c) => c.id)).toEqual(["b"]);
  });

  it("ties broken by createdAt asc (older evicts first)", () => {
    const cands = [
      { id: "a", confidence: 0.5, createdAt: "2026-01-03" },
      { id: "b", confidence: 0.5, createdAt: "2026-01-01" },
      { id: "c", confidence: 0.5, createdAt: "2026-01-02" },
    ] as any[];
    const out = selectForEviction(cands, 1);
    expect(out.map((c) => c.id)).toEqual(["b", "c"]);   // oldest two evicted
  });

  it("returns empty when under cap", () => {
    expect(selectForEviction([{ id: "x" } as any], 5)).toEqual([]);
  });
});
```

- [ ] **Step 2: Implement eviction.ts**

```typescript
import type { CandidateFrontmatter } from "../types/candidate.js";

export function selectForEviction<T extends Pick<CandidateFrontmatter, "confidence" | "createdAt">>(
  candidates: T[],
  maxPending: number
): T[] {
  if (candidates.length <= maxPending) return [];
  const evictCount = candidates.length - maxPending;
  const sorted = [...candidates].sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence - b.confidence;   // lower conf first
    return a.createdAt.localeCompare(b.createdAt);                           // older first
  });
  return sorted.slice(0, evictCount);
}
```

- [ ] **Step 3: Test pass + commit**

```bash
git add packages/lib/src/memory/eviction.ts packages/lib/src/memory/eviction.test.ts
git commit -m "feat(lib): maxPending eviction by confidence then createdAt"
```

---

### Task 4.3: Reflection prompt builder + JSON output schema

**Files:**
- Create: `packages/agent/src/reflection/prompt.ts`
- Create: `packages/agent/src/reflection/prompt.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it } from "vitest";
import { buildReflectionPrompt, parseReflectionOutput } from "./prompt.js";

describe("reflection prompt", () => {
  it("includes ≤4K char tail of messages", () => {
    const messages = Array.from({ length: 50 }, (_, i) => ({ role: "user" as const, content: "x".repeat(200), timestamp: i }));
    const p = buildReflectionPrompt(messages as any, 4000);
    expect(p.length).toBeLessThan(4000 + 1000);   // 4K snapshot + ~1K instructions
  });

  it("parses well-formed JSON output", () => {
    const out = parseReflectionOutput(JSON.stringify([
      { text: "user codes in TypeScript", type: "fact", confidence: 0.9 },
      { text: "prefers terse explanations", type: "preference", confidence: 0.7 },
    ]));
    expect(out).toHaveLength(2);
    expect(out[0].text).toBe("user codes in TypeScript");
  });

  it("returns [] on parse failure (no throw)", () => {
    expect(parseReflectionOutput("garbage")).toEqual([]);
    expect(parseReflectionOutput("{}")).toEqual([]);
  });

  it("filters items missing required fields", () => {
    const out = parseReflectionOutput(JSON.stringify([
      { text: "ok", type: "fact", confidence: 0.5 },
      { text: "bad" },   // missing type/confidence
    ]));
    expect(out).toHaveLength(1);
  });

  it("rejects items > 80 chars", () => {
    const out = parseReflectionOutput(JSON.stringify([
      { text: "x".repeat(100), type: "fact", confidence: 0.5 },
    ]));
    expect(out).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Implement prompt.ts**

```typescript
// borrow-from: hermes-agent/agent/curator.py — reflection-as-extraction philosophy
// Phase 4 v1: simple fixed prompt; iterate per EVAL findings before phase 5.
export interface ReflectionItem {
  text: string;
  type: "fact" | "preference" | "failure";
  confidence: number;
}

export function buildReflectionPrompt(messages: Array<{ role: string; content: any; timestamp: number }>, maxChars: number): string {
  // serialize tail of messages, truncate to maxChars
  const serialized = messages.map((m) => `[${m.role}] ${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}`).join("\n");
  const tail = serialized.length > maxChars ? serialized.slice(-maxChars) : serialized;

  return `Analyze the conversation tail below and extract up to 5 candidate memory items worth persisting.

For each item provide:
- text: ≤ 80 characters, plain English (or Chinese — match user's language)
- type: "fact" (objective truth about user), "preference" (user's stated like/dislike), or "failure" (mistake to avoid repeating)
- confidence: 0.0-1.0 — your honest estimate of correctness

Output a JSON array, no prose. If nothing worth recording, output [].

Conversation tail:
---
${tail}
---

Output JSON now:`;
}

export function parseReflectionOutput(raw: string): ReflectionItem[] {
  let parsed: unknown;
  try {
    // tolerate code-fenced output
    const m = raw.match(/```(?:json)?\n?([\s\S]*?)```/);
    parsed = JSON.parse(m ? m[1] : raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((it: any) => typeof it?.text === "string" && it.text.length > 0 && it.text.length <= 80)
    .filter((it: any) => ["fact", "preference", "failure"].includes(it.type))
    .filter((it: any) => typeof it.confidence === "number" && it.confidence >= 0 && it.confidence <= 1)
    .map((it: any) => ({ text: it.text, type: it.type, confidence: it.confidence }));
}
```

- [ ] **Step 3: Test pass + commit**

```bash
git add packages/agent/src/reflection/prompt.ts packages/agent/src/reflection/prompt.test.ts
git commit -m "feat(agent): reflection prompt builder + output parser"
```

---

### Task 4.4: Reflection queue (p-queue, sessionId-replace, isAborting check)

**Files:**
- Create: `packages/agent/src/reflection/queue.ts`
- Create: `packages/agent/src/reflection/queue.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it, vi } from "vitest";
import { ReflectionQueue } from "./queue.js";

describe("ReflectionQueue", () => {
  it("runs tasks in series", async () => {
    const order: number[] = [];
    const q = new ReflectionQueue(() => false);
    const job = (n: number, ms: number) => () => new Promise<void>((r) => setTimeout(() => { order.push(n); r(); }, ms));
    q.enqueue("s1", job(1, 30));
    q.enqueue("s2", job(2, 5));
    await q.idle();
    expect(order).toEqual([1, 2]);
  });

  it("replaces queued task with same sessionId (latest wins for queued)", async () => {
    let counter = 0;
    const q = new ReflectionQueue(() => false);
    // first fills the running slot
    q.enqueue("running", () => new Promise<void>((r) => setTimeout(r, 50)));
    // then queue same sessionId twice — second should replace first queued entry
    q.enqueue("s1", () => { counter += 10; return Promise.resolve(); });
    q.enqueue("s1", () => { counter += 1; return Promise.resolve(); });
    await q.idle();
    expect(counter).toBe(1);   // only the second s1 ran
  });

  it("skips task when isAborting check returns true", async () => {
    const aborting = vi.fn().mockReturnValue(true);
    const q = new ReflectionQueue(aborting);
    const job = vi.fn().mockResolvedValue(undefined);
    q.enqueue("s1", job);
    await q.idle();
    expect(job).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Implement queue.ts**

```typescript
import PQueue from "p-queue";

type Task = () => Promise<void>;
type AbortCheck = (sessionId: string) => boolean;

export class ReflectionQueue {
  private q = new PQueue({ concurrency: 1 });
  private queuedBySession = new Map<string, () => void>();   // sessionId → cancel handle for queued task

  constructor(private isAbortingForSession: AbortCheck) {}

  enqueue(sessionId: string, task: Task): void {
    // if a task with same sessionId is queued (not running), replace
    const prevCancel = this.queuedBySession.get(sessionId);
    if (prevCancel) prevCancel();

    let canceled = false;
    const cancel = () => { canceled = true; };
    this.queuedBySession.set(sessionId, cancel);

    this.q.add(async () => {
      this.queuedBySession.delete(sessionId);   // moving from queued → running
      if (canceled) return;
      if (this.isAbortingForSession(sessionId)) return;
      try {
        await task();
      } catch (err) {
        // upstream caller logs
      }
    });
  }

  async idle(): Promise<void> {
    await this.q.onIdle();
  }
}
```

- [ ] **Step 3: Test pass + commit**

```bash
git add packages/agent/src/reflection/queue.ts packages/agent/src/reflection/queue.test.ts
git commit -m "feat(agent): reflection queue with sessionId-replace + abort skip"
```

---

### Task 4.5: Reflection orchestrator (listener + LLM call + write candidate)

**Files:**
- Create: `packages/agent/src/reflection/run.ts`
- Create: `packages/agent/src/reflection/run.test.ts`

- [ ] **Step 1: Failing test (faux provider)**

```typescript
import { describe, expect, it, vi } from "vitest";
import { runReflectionTask } from "./run.js";

describe("runReflectionTask", () => {
  it("calls LLM, parses output, writes candidates via writeCandidate", async () => {
    const writeSpy = vi.fn().mockResolvedValue(undefined);
    const llmCall = vi.fn().mockResolvedValue(JSON.stringify([
      { text: "user is harvey", type: "fact", confidence: 0.9 },
    ]));

    await runReflectionTask({
      agentId: "coding",
      sessionId: "sess-1",
      messages: [{ role: "user", content: "hi", timestamp: 1 }],
      tokenBudget: 4000,
      llmCall,
      writeCandidate: writeSpy,
    });

    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0][1].text).toBe("user is harvey");
  });

  it("does nothing when LLM returns empty array", async () => {
    const writeSpy = vi.fn().mockResolvedValue(undefined);
    await runReflectionTask({
      agentId: "x", sessionId: "y", messages: [], tokenBudget: 1000,
      llmCall: vi.fn().mockResolvedValue("[]"),
      writeCandidate: writeSpy,
    });
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("swallows LLM errors (does not throw)", async () => {
    const writeSpy = vi.fn();
    await expect(runReflectionTask({
      agentId: "x", sessionId: "y", messages: [], tokenBudget: 1000,
      llmCall: vi.fn().mockRejectedValue(new Error("rate limited")),
      writeCandidate: writeSpy,
    })).resolves.toBeUndefined();
    expect(writeSpy).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Implement run.ts**

```typescript
import { randomUUID } from "node:crypto";
import type { CandidateFrontmatter } from "@harvey-agent/lib";
import type { JsonlMessage } from "@harvey-agent/lib";
import { buildReflectionPrompt, parseReflectionOutput } from "./prompt.js";

export interface RunReflectionInput {
  agentId: string;
  sessionId: string;
  messages: JsonlMessage[];
  tokenBudget: number;       // approximate input cap in chars (≈ tokens × 1-2 depending on language)
  nudgeIntervalTurns?: number;
  llmCall: (prompt: string) => Promise<string>;
  writeCandidate: (agentId: string, c: CandidateFrontmatter) => Promise<void>;
}

export async function runReflectionTask(input: RunReflectionInput): Promise<void> {
  try {
    const prompt = buildReflectionPrompt(input.messages, input.tokenBudget);
    const raw = await input.llmCall(prompt);
    const items = parseReflectionOutput(raw);
    if (items.length === 0) return;
    const now = new Date().toISOString();
    const interval = input.nudgeIntervalTurns ?? 10;
    // get current turnCount from upstream — phase 5 wires this; phase 4 placeholder
    const baseTurn = 0;
    for (const it of items) {
      const c: CandidateFrontmatter = {
        id: randomUUID(),
        text: it.text,
        type: it.type,
        confidence: it.confidence,
        createdAt: now,
        sourceSessionId: input.sessionId,
        nextEligibleTurn: baseTurn + interval,
        dismissCount: 0,
      };
      await input.writeCandidate(input.agentId, c);
    }
  } catch (err) {
    // swallow per spec — caller has logger
  }
}
```

> **Note**: `nextEligibleTurn` initialization references `baseTurn = 0` here. Phase 5 wires `currentTurnCount(agentId, peer)` into the input. The phase 4 stub means new candidates default to `nextEligibleTurn = 10`, fine because nudge isn't running in v0.1 anyway (CLI is the curation surface).

- [ ] **Step 3: Test pass + commit**

```bash
git add packages/agent/src/reflection/run.ts packages/agent/src/reflection/run.test.ts
git commit -m "feat(agent): reflection orchestrator (prompt → llm → candidate)"
```

---

### Task 4.6: Wire reflection into host (agent_end listener with try/catch + isAborting)

**Files:**
- Modify: `packages/app/src/host/host.ts`
- Modify: `packages/agent/src/index.ts` (re-export reflection bits)

- [ ] **Step 1: Update agent barrel**

Append to `packages/agent/src/index.ts`:
```typescript
export { ReflectionQueue } from "./reflection/queue.js";
export { runReflectionTask } from "./reflection/run.js";
```

- [ ] **Step 2: Update host.ts (just the relevant additions)**

Add reflection setup after `const sessions = new SessionStateMap();`:

```typescript
import { writeCandidate, paths } from "@harvey-agent/lib";
import { ReflectionQueue, runReflectionTask } from "@harvey-agent/agent";
import { streamSimple } from "@earendil-works/pi-ai";   // for raw provider call from reflection
import { getModel } from "@earendil-works/pi-ai";
import pino from "pino";

const logger = pino({ level: "info" }, pino.destination(paths.logFile("reflection")));

// reflection provider config (defaults to main if not configured)
const reflectionCfg = cfg.providers.reflection ?? cfg.providers.main;
const reflectionApiKey = process.env[reflectionCfg.apiKeyEnv];
if (!reflectionApiKey && cfg.reflection?.enabled !== false) {
  console.warn(`reflection provider key missing: ${reflectionCfg.apiKeyEnv} — reflection disabled`);
}

const reflectionQueue = new ReflectionQueue((sessionId) => {
  // sessionId encoded as `${agentId}::${peer}` for our usage
  const [aid, peer] = sessionId.split("::");
  return sessions.get(aid, peer).isAborting;
});

let reflectionFailureStreak = 0;

async function llmCallForReflection(prompt: string): Promise<string> {
  const model = getModel(reflectionCfg.provider, reflectionCfg.model);
  const result = await streamSimple({
    model,
    messages: [{ role: "user", content: prompt }],
    apiKey: reflectionApiKey!,
    maxTokens: 400,
  } as any);
  // streamSimple returns a stream/promise depending on Pi shape; collect text
  let full = "";
  for await (const ev of result as any) {
    if (ev.type === "text_delta") full += ev.delta;
  }
  return full;
}
```

Then in the `await queue.enqueue(...)` block, after the agent finishes a turn, subscribe **once per agent instance** to `agent_end`. Add right after `const agent = agentManager.get(agentId);` (and only on first creation — guard via Set):

```typescript
const reflectionSubscribed = new Set<string>();

// inside inbound handler, after agentManager.get:
if (!reflectionSubscribed.has(agentId) && cfg.reflection?.enabled !== false && reflectionApiKey) {
  reflectionSubscribed.add(agentId);
  agent.subscribe((evt: any) => {
    if (evt.type !== "agent_end") return;
    try {
      // determine peer: per-agent we don't have it directly here — track latest active peer per agent in sessions map
      // simplification: encode sessionId as `${agentId}::${currentPeer}`. host tracks "lastActivePeer" per agent.
      const peer = lastActivePeer.get(agentId);
      if (!peer) return;
      const session = sessions.get(agentId, peer);
      if (session.isAborting) return;
      const sessionId = `${agentId}::${peer}`;
      const snapshot = JSON.parse(JSON.stringify((agent.state as any).messages.slice(-30)));
      reflectionQueue.enqueue(sessionId, async () => {
        try {
          await runReflectionTask({
            agentId,
            sessionId,
            messages: snapshot,
            tokenBudget: cfg.reflection?.tokenBudgetPerTask ?? 4000,
            llmCall: llmCallForReflection,
            writeCandidate,
          });
          reflectionFailureStreak = 0;
        } catch (err) {
          reflectionFailureStreak++;
          logger.error({ err, agentId, sessionId }, "reflection task failed");
          if (reflectionFailureStreak >= 5) {
            await channel.send({ kind: "direct", id: peer.replace(/^.*::/, "") }, "[harvey] reflection failed 5x in a row — check provider config");
            reflectionFailureStreak = 0;   // reset to avoid spam
          }
        }
      });
    } catch (err) {
      logger.warn({ err, agentId }, "reflection enqueue failed");
    }
  });
}
```

Track lastActivePeer at the top of `startHost`:
```typescript
const lastActivePeer = new Map<string, string>();
```

And inside the queue.enqueue handler, set it:
```typescript
lastActivePeer.set(agentId, peerId);
```

- [ ] **Step 3: Smoke test reflection produces candidate**

Restart `harvey start`. Have a brief conversation with one agent ("hi I am harvey, I prefer terse responses"). After response, check:

```bash
ls -la ~/.harvey-agent/agents/coding/pending/
```

Expect 1+ `<sessionId>-<ts>.md` files. Open one — verify frontmatter + body.

- [ ] **Step 4: Commit**

```bash
git add packages/app/src/host/host.ts packages/agent/src/index.ts
git commit -m "feat(app): wire reflection listener with isAborting + try/catch"
```

---

### Task 4.7: Manual EVAL gate (≥ 0.8 average to proceed to phase 5)

This is a **process step**, not code. Budget 2-3 hours.

- [ ] **Step 1: Generate ≥ 20 conversations**

Use the running bot for a day or two. Mix:
- 5+ short chats (greetings, small Q&A)
- 5+ tool-use sessions (read_file / bash / edit_file flows)
- 5+ longer task sessions (multi-turn problem solving)
- 5+ "remember X" sessions

Don't curate — let candidates accumulate.

- [ ] **Step 2: Score**

Open every `pending/*.md` file. For each candidate (typically 3-5 per session = ~80 candidates total), score 4 dimensions on 0-1 scale:

- **accuracy**: Was this actually said in the conversation? (LLM didn't hallucinate)
- **type-correct**: Is fact/preference/failure label right?
- **length**: ≤ 80 chars?
- **non-redundant**: Not duplicating an already-promoted MEMORY entry?

Average across all candidates and dimensions. Goal: **≥ 0.8**.

- [ ] **Step 3: Record EVAL in eval/**

Create `docs/superpowers/eval/2026-MM-DD-reflection-v1.md`:

```markdown
# Reflection Prompt EVAL — v1
- Date: ...
- Conversations: N
- Candidates scored: M
- Per-dimension averages:
  - accuracy: X.XX
  - type-correct: X.XX
  - length-compliant: X.XX
  - non-redundant: X.XX
- Overall average: X.XX

## Decisions
- [pass / iterate]
- prompt diff if iterating

## Notable failure cases
- candidate file → score → why
```

- [ ] **Step 4: Iterate prompt if < 0.8**

Edit `packages/agent/src/reflection/prompt.ts`, run another batch (10+ conversations), score, record v2. Repeat until ≥ 0.8.

- [ ] **Step 5: Commit EVAL**

```bash
mkdir -p docs/superpowers/eval
git add docs/superpowers/eval/
git commit -m "docs(eval): reflection prompt v1 EVAL ≥ 0.8 — pass for phase 5"
```

- [ ] **Step 6: Push branch**

```bash
git push -u origin feature/p4-reflection
```

**Phase 4 DoD**: every completed turn produces pending candidate file with valid frontmatter; reflection EVAL average ≥ 0.8 across ≥ 20 conversations recorded in `docs/superpowers/eval/`.

---

## Phase 5 — Nudge code + CLI + promote/dismiss (~1.5 days)

**Branch**: `feature/p5-nudge-cli`

**Goal**: nudge transformContext injection logic exists & unit-tested but `nudgeEnabled: false` by default. CLI `harvey memory list/show/promote/dismiss/search/add/reset-eligibility` is the v0.1 curation entry.

### Task 5.1: lib/memory — promote, dismiss, list-pending API

**Files:**
- Create: `packages/lib/src/memory/curate.ts`
- Create: `packages/lib/src/memory/curate.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeCandidate } from "./candidate-io.js";
import { promote, dismiss, listPending } from "./curate.js";

const TEST_HOME = join(tmpdir(), `harvey-curate-${Date.now()}`);

describe("curate", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  async function seed() {
    await writeCandidate("coding", {
      id: "u1", text: "user uses TypeScript", type: "fact", confidence: 0.9,
      createdAt: "2026-05-09T10:00:00Z", sourceSessionId: "s1",
      nextEligibleTurn: 10, dismissCount: 0,
    });
    await writeCandidate("coding", {
      id: "u2", text: "user codes at night", type: "preference", confidence: 0.6,
      createdAt: "2026-05-09T11:00:00Z", sourceSessionId: "s1",
      nextEligibleTurn: 10, dismissCount: 0,
    });
  }

  it("promote appends body to MEMORY.md and deletes pending file", async () => {
    await seed();
    const list1 = await listPending("coding");
    expect(list1).toHaveLength(2);
    await promote("coding", "u1", "agent", 5);
    const mem = readFileSync(join(TEST_HOME, "agents/coding/workspace/MEMORY.md"), "utf-8");
    expect(mem).toContain("user uses TypeScript");
    const list2 = await listPending("coding");
    expect(list2).toHaveLength(1);
    expect(list2[0].id).toBe("u2");
  });

  it("dismiss increments dismissCount + advances nextEligibleTurn", async () => {
    await seed();
    await dismiss("coding", "u2", 5, 10);
    const all = await listPending("coding");
    const u2 = all.find((c) => c.id === "u2")!;
    expect(u2.dismissCount).toBe(1);
    expect(u2.nextEligibleTurn).toBe(5 + 10 * 2);   // currentTurn + interval * 2^1
  });

  it("dismiss 3 times physically deletes the file", async () => {
    await seed();
    await dismiss("coding", "u2", 5, 10);   // count → 1
    await dismiss("coding", "u2", 5, 10);   // count → 2
    await dismiss("coding", "u2", 5, 10);   // count → 3 → delete
    const all = await listPending("coding");
    expect(all.find((c) => c.id === "u2")).toBeUndefined();
  });
});
```

- [ ] **Step 2: Implement curate.ts**

```typescript
import { appendFileSync, existsSync, unlinkSync } from "node:fs";
import { paths } from "../paths/paths.js";
import { appendMemory } from "./append.js";
import { readCandidates, updateCandidateFrontmatter, deleteCandidate } from "./candidate-io.js";
import type { CandidateFrontmatter } from "../types/candidate.js";

export async function listPending(agentId: string): Promise<Array<CandidateFrontmatter & { _file: string }>> {
  return readCandidates(agentId);
}

export async function promote(agentId: string, candidateId: string, scope: "agent" | "core", currentTurn: number): Promise<void> {
  const all = await readCandidates(agentId);
  const c = all.find((x) => x.id === candidateId);
  if (!c) throw new Error(`candidate not found: ${candidateId}`);
  await appendMemory(scope, agentId, c.text);
  await deleteCandidate(agentId, c._file);
}

export async function dismiss(agentId: string, candidateId: string, currentTurn: number, intervalTurns: number): Promise<void> {
  const all = await readCandidates(agentId);
  const c = all.find((x) => x.id === candidateId);
  if (!c) throw new Error(`candidate not found: ${candidateId}`);
  const newDismissCount = c.dismissCount + 1;
  if (newDismissCount >= 3) {
    await deleteCandidate(agentId, c._file);
    return;
  }
  const nextEligible = currentTurn + intervalTurns * Math.pow(2, newDismissCount);
  await updateCandidateFrontmatter(agentId, c._file, { dismissCount: newDismissCount, nextEligibleTurn: nextEligible });
}
```

- [ ] **Step 3: Test pass + commit**

```bash
git checkout -b feature/p5-nudge-cli
git add packages/lib/src/memory/curate.ts packages/lib/src/memory/curate.test.ts
git commit -m "feat(lib): promote / dismiss / listPending memory API"
```

---

### Task 5.2: nudge gating + injection (gated behind nudgeEnabled)

**Files:**
- Create: `packages/lib/src/memory/nudge-gate.ts`
- Create: `packages/lib/src/memory/nudge-gate.test.ts`
- Modify: `packages/agent/src/runtime/create-agent.ts` (read pending when gate passes)

- [ ] **Step 1: Failing test for gate**

```typescript
import { describe, expect, it } from "vitest";
import { selectNudgeCandidates } from "./nudge-gate.js";
import type { CandidateFrontmatter } from "../types/candidate.js";

const c = (id: string, nextEligible: number): CandidateFrontmatter & { _file: string } => ({
  id, text: id, type: "fact", confidence: 0.5, createdAt: "2026-05-09",
  sourceSessionId: "s", nextEligibleTurn: nextEligible, dismissCount: 0, _file: id,
});

describe("selectNudgeCandidates", () => {
  it("returns [] when nudgeEnabled=false", () => {
    expect(selectNudgeCandidates({
      enabled: false, currentTurn: 100, lastNudgeTurn: 0, intervalTurns: 10,
      candidates: [c("a", 0)],
      maxShown: 5,
    })).toEqual([]);
  });

  it("returns [] when interval not yet elapsed since last nudge", () => {
    expect(selectNudgeCandidates({
      enabled: true, currentTurn: 5, lastNudgeTurn: 0, intervalTurns: 10,
      candidates: [c("a", 0)],
      maxShown: 5,
    })).toEqual([]);
  });

  it("returns candidates with nextEligibleTurn ≤ currentTurn, capped to maxShown, sorted by confidence desc", () => {
    const out = selectNudgeCandidates({
      enabled: true, currentTurn: 100, lastNudgeTurn: 0, intervalTurns: 10,
      candidates: [
        { ...c("low", 50), confidence: 0.3 },
        { ...c("hi", 60), confidence: 0.9 },
        { ...c("mid", 70), confidence: 0.5 },
        { ...c("notyet", 200), confidence: 0.99 },   // ineligible
      ],
      maxShown: 2,
    });
    expect(out.map((c) => c.id)).toEqual(["hi", "mid"]);
  });
});
```

- [ ] **Step 2: Implement nudge-gate.ts**

```typescript
import type { CandidateFrontmatter } from "../types/candidate.js";

export interface NudgeGateInput {
  enabled: boolean;
  currentTurn: number;
  lastNudgeTurn: number;
  intervalTurns: number;
  candidates: Array<CandidateFrontmatter & { _file: string }>;
  maxShown: number;
}

export function selectNudgeCandidates(input: NudgeGateInput): Array<CandidateFrontmatter & { _file: string }> {
  if (!input.enabled) return [];
  if (input.currentTurn - input.lastNudgeTurn < input.intervalTurns) return [];
  const eligible = input.candidates.filter((c) => c.nextEligibleTurn <= input.currentTurn);
  // surface highest-confidence first
  eligible.sort((a, b) => b.confidence - a.confidence);
  return eligible.slice(0, input.maxShown);
}
```

- [ ] **Step 3: Wire into createAgent (transformContext callback)**

Modify `packages/agent/src/runtime/create-agent.ts`. Add to imports:
```typescript
import { listPending, selectNudgeCandidates, readTurnCount } from "@harvey-agent/lib";
```

Replace the `transformContext` body:

```typescript
transformContext: async (messages) => {
  const core = await readMemoryWithCap(paths.coreMemory(), coreCap);
  const ag = await readMemoryWithCap(paths.agentMemory(cfg.id), agentCap);

  // pending nudge — gated by nudgeEnabled flag
  let nudge: string[] | null = null;
  if (cfg.memory?.nudgeEnabled) {
    // peer not known here directly; for phase 5 we read from a host-shared map (see Task 5.5)
    // For createAgent unit purposes: skip pending if no peer hook installed
    nudge = null;
    // Production wiring: host installs a `getCurrentPeer(agentId)` accessor and we use it.
    // See Task 5.5 for the bridge.
  }

  return injectPersistentContext(messages as any, {
    coreMemory: core.content,
    agentMemory: ag.content,
    pendingNudge: nudge,
  }) as any;
},
```

> **Note**: full nudge wiring requires per-(agentId,peer) state which only host has. Createagent stays decoupled; host provides nudge data via a side channel — Task 5.5 implements this. Phase 5 ships nudge code primarily for unit-testing.

- [ ] **Step 4: Run nudge-gate test**

Run: `npx vitest run packages/lib/src/memory/nudge-gate.test.ts`
Expected: PASS.

- [ ] **Step 5: Update lib barrel + commit**

`lib/src/index.ts` append:
```typescript
export * from "./memory/curate.js";
export * from "./memory/candidate-io.js";
export * from "./memory/nudge-gate.js";
export * from "./memory/eviction.js";
```

```bash
git add packages/lib/src/memory/nudge-gate.ts packages/lib/src/memory/nudge-gate.test.ts packages/lib/src/index.ts packages/agent/src/runtime/create-agent.ts
git commit -m "feat(lib,agent): nudge gate selection + transformContext integration"
```

---

### Task 5.3: promote_memory + dismiss_candidate tools

**Files:**
- Create: `packages/agent/src/tools/promote.ts`
- Create: `packages/agent/src/tools/dismiss.ts`
- Create: `packages/agent/src/tools/curation-tools.test.ts`

- [ ] **Step 1: Failing test**

```typescript
import { describe, expect, it, vi } from "vitest";
import { makePromoteTool } from "./promote.js";
import { makeDismissTool } from "./dismiss.js";

describe("promote_memory tool", () => {
  it("calls lib.promote with correct args", async () => {
    const promote = vi.fn().mockResolvedValue(undefined);
    const turnGetter = vi.fn().mockReturnValue(42);
    const t = makePromoteTool({ agentId: "coding", promote: promote as any, getCurrentTurn: turnGetter });
    await t.execute("id1", { id: "u1", scope: "agent" }, new AbortController().signal);
    expect(promote).toHaveBeenCalledWith("coding", "u1", "agent", 42);
  });
});

describe("dismiss_candidate tool", () => {
  it("calls lib.dismiss with current turn + interval", async () => {
    const dismiss = vi.fn().mockResolvedValue(undefined);
    const t = makeDismissTool({ agentId: "coding", dismiss: dismiss as any, getCurrentTurn: () => 100, intervalTurns: 10 });
    await t.execute("id1", { id: "u9" }, new AbortController().signal);
    expect(dismiss).toHaveBeenCalledWith("coding", "u9", 100, 10);
  });
});
```

- [ ] **Step 2: Implement promote.ts + dismiss.ts**

```typescript
// packages/agent/src/tools/promote.ts
import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export interface PromoteToolDeps {
  agentId: string;
  promote: (agentId: string, id: string, scope: "agent" | "core", currentTurn: number) => Promise<void>;
  getCurrentTurn: () => number;
}

export function makePromoteTool(deps: PromoteToolDeps): AgentTool<any> {
  return {
    name: "promote_memory",
    label: "Promote Memory",
    description: "Promote a pending candidate (by id from <pending-memory-candidates>) to permanent MEMORY.",
    parameters: Type.Object({
      id: Type.String(),
      scope: Type.Union([Type.Literal("agent"), Type.Literal("core")]),
    }),
    execute: async (_id, params: { id: string; scope: "agent" | "core" }) => {
      await deps.promote(deps.agentId, params.id, params.scope, deps.getCurrentTurn());
      return { content: [{ type: "text", text: `promoted ${params.id} to ${params.scope} memory` }] };
    },
  };
}
```

```typescript
// packages/agent/src/tools/dismiss.ts
import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";

export interface DismissToolDeps {
  agentId: string;
  dismiss: (agentId: string, id: string, currentTurn: number, intervalTurns: number) => Promise<void>;
  getCurrentTurn: () => number;
  intervalTurns: number;
}

export function makeDismissTool(deps: DismissToolDeps): AgentTool<any> {
  return {
    name: "dismiss_candidate",
    label: "Dismiss Candidate",
    description: "Dismiss a pending candidate (by id). Deferred re-surface; 3 dismisses physically deletes.",
    parameters: Type.Object({ id: Type.String() }),
    execute: async (_id, params: { id: string }) => {
      await deps.dismiss(deps.agentId, params.id, deps.getCurrentTurn(), deps.intervalTurns);
      return { content: [{ type: "text", text: `dismissed ${params.id}` }] };
    },
  };
}
```

- [ ] **Step 3: Wire into createAgent**

In `create-agent.ts`, expand the tool-allowlist switch:

```typescript
import { promote, dismiss } from "@harvey-agent/lib";
import { makePromoteTool } from "../tools/promote.js";
import { makeDismissTool } from "../tools/dismiss.js";

// inside createAgent, after existing tool wiring:
if (allow.has("promote_memory")) {
  tools.push(makePromoteTool({
    agentId: cfg.id,
    promote,
    getCurrentTurn: input.getCurrentTurn ?? (() => 0),
  }));
}
if (allow.has("dismiss_candidate")) {
  tools.push(makeDismissTool({
    agentId: cfg.id,
    dismiss,
    getCurrentTurn: input.getCurrentTurn ?? (() => 0),
    intervalTurns: cfg.memory?.nudgeIntervalTurns ?? 10,
  }));
}
```

Add to `CreateAgentInput`:
```typescript
getCurrentTurn?: () => number;   // host injects; defaults to 0
```

- [ ] **Step 4: Run tests + commit**

Run: `npx vitest run packages/agent/src/tools/curation-tools.test.ts`

```bash
git add packages/agent/src/tools/promote.ts packages/agent/src/tools/dismiss.ts packages/agent/src/tools/curation-tools.test.ts packages/agent/src/runtime/create-agent.ts
git commit -m "feat(agent): promote_memory + dismiss_candidate tools"
```

---

### Task 5.4: harvey memory CLI subcommands

**Files:**
- Create: `packages/app/src/cli/memory.ts`
- Create: `packages/app/src/cli/memory.test.ts`
- Modify: `packages/app/src/bin/harvey.ts` (dispatch `memory` subcommand)

- [ ] **Step 1: Failing test**

```typescript
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runMemoryCommand } from "./memory.js";
import { writeCandidate } from "@harvey-agent/lib";

const TEST_HOME = join(tmpdir(), `harvey-cli-mem-${Date.now()}`);

describe("harvey memory CLI", () => {
  beforeEach(() => {
    mkdirSync(TEST_HOME, { recursive: true });
    process.env.HARVEY_HOME = TEST_HOME;
    // minimal config so loadConfig works
    writeFileSync(join(TEST_HOME, "config.json"), JSON.stringify({
      version: 1, defaultAgentId: "coding",
      providers: { main: { provider: "anthropic", model: "x", apiKeyEnv: "X" } },
      agents: [{ id: "coding", workspace: join(TEST_HOME, "agents/coding/workspace"), tools: { allow: [] }, memory: { nudgeIntervalTurns: 10 } }],
      channels: {}, bindings: [],
    }));
  });
  afterEach(() => rmSync(TEST_HOME, { recursive: true, force: true }));

  it("list shows candidates with index numbers", async () => {
    await writeCandidate("coding", { id: "u1", text: "fact one", type: "fact", confidence: 0.8, createdAt: "2026-05-09", sourceSessionId: "s1", nextEligibleTurn: 0, dismissCount: 0 });
    const lines: string[] = [];
    await runMemoryCommand(["list"], { logLine: (s) => lines.push(s) });
    expect(lines.join("\n")).toContain("fact one");
    expect(lines.join("\n")).toContain("[1]");
  });

  it("promote 1 promotes first candidate to agent scope", async () => {
    await writeCandidate("coding", { id: "u1", text: "fact one", type: "fact", confidence: 0.8, createdAt: "2026-05-09", sourceSessionId: "s1", nextEligibleTurn: 0, dismissCount: 0 });
    await runMemoryCommand(["promote", "1"], { logLine: () => {} });
    expect(readFileSync(join(TEST_HOME, "agents/coding/workspace/MEMORY.md"), "utf-8")).toContain("fact one");
  });

  it("add --scope agent appends to MEMORY.md directly", async () => {
    await runMemoryCommand(["add", "--scope", "agent", "manual entry"], { logLine: () => {} });
    expect(readFileSync(join(TEST_HOME, "agents/coding/workspace/MEMORY.md"), "utf-8")).toContain("manual entry");
  });
});
```

- [ ] **Step 2: Implement memory.ts**

```typescript
import { existsSync, readFileSync } from "node:fs";
import {
  loadConfig, paths, listPending, promote, dismiss, appendMemory,
  readTurnCount,
} from "@harvey-agent/lib";

export interface CliDeps {
  logLine: (s: string) => void;
}

export async function runMemoryCommand(argv: string[], deps: CliDeps = { logLine: console.log }): Promise<void> {
  const cfg = loadConfig();
  // optional --agent <id>
  let agentId = cfg.defaultAgentId ?? cfg.agents[0]?.id;
  const filtered: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--agent" && argv[i + 1]) { agentId = argv[i + 1]; i++; }
    else filtered.push(argv[i]);
  }
  if (!agentId) throw new Error("no defaultAgentId in config; use --agent <id>");

  const sub = filtered[0];
  switch (sub) {
    case "list": return list(agentId, deps);
    case "show": return show(agentId, filtered[1], deps);
    case "promote": return runPromote(agentId, filtered.slice(1), cfg, deps);
    case "dismiss": return runDismiss(agentId, filtered.slice(1), cfg, deps);
    case "search": return search(agentId, filtered[1] ?? "", deps);
    case "add": return add(agentId, filtered.slice(1), deps);
    case "reset-eligibility": return resetEligibility(agentId, cfg, deps);
    default:
      deps.logLine(`usage: harvey memory <list|show|promote|dismiss|search|add|reset-eligibility> [--agent <id>] [args]`);
      process.exit(1);
  }
}

async function list(agentId: string, deps: CliDeps): Promise<void> {
  const items = await listPending(agentId);
  if (items.length === 0) {
    deps.logLine("(no pending candidates)");
    return;
  }
  items.forEach((c, i) => {
    deps.logLine(`[${i + 1}] ${c.type} (conf=${c.confidence.toFixed(2)}, dismissed=${c.dismissCount}) ${c.text}`);
  });
}

async function show(agentId: string, indexOrId: string | undefined, deps: CliDeps): Promise<void> {
  if (!indexOrId) { deps.logLine("usage: harvey memory show <index|id>"); return; }
  const items = await listPending(agentId);
  const target = pickByIndexOrId(items, indexOrId);
  if (!target) { deps.logLine(`not found: ${indexOrId}`); return; }
  deps.logLine(readFileSync(target._file, "utf-8"));
}

function pickByIndexOrId<T extends { id: string }>(items: T[], key: string): T | undefined {
  const idx = parseInt(key, 10);
  if (!Number.isNaN(idx) && idx >= 1 && idx <= items.length) return items[idx - 1];
  return items.find((c) => c.id === key);
}

async function runPromote(agentId: string, args: string[], cfg: any, deps: CliDeps): Promise<void> {
  const idx = args[0];
  let scope: "agent" | "core" = "agent";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--scope" && (args[i + 1] === "agent" || args[i + 1] === "core")) {
      scope = args[i + 1] as "agent" | "core";
      i++;
    }
  }
  if (!idx) { deps.logLine("usage: harvey memory promote <index|id> [--scope agent|core]"); return; }
  const items = await listPending(agentId);
  const t = pickByIndexOrId(items, idx);
  if (!t) { deps.logLine(`not found: ${idx}`); return; }
  // currentTurn from default peer 0; CLI doesn't have peer scope — use 0
  await promote(agentId, t.id, scope, 0);
  deps.logLine(`✓ promoted ${t.id} (${t.text}) to ${scope}`);
}

async function runDismiss(agentId: string, args: string[], cfg: any, deps: CliDeps): Promise<void> {
  if (!args[0]) { deps.logLine("usage: harvey memory dismiss <index|id>"); return; }
  const items = await listPending(agentId);
  const t = pickByIndexOrId(items, args[0]);
  if (!t) { deps.logLine(`not found: ${args[0]}`); return; }
  const interval = cfg.agents.find((a: any) => a.id === agentId)?.memory?.nudgeIntervalTurns ?? 10;
  // CLI dismiss uses MAX known turn across all peers (so future flag flip doesn't surface this immediately)
  const maxTurn = await getMaxTurnAcrossPeers(agentId);
  await dismiss(agentId, t.id, maxTurn, interval);
  deps.logLine(`✓ dismissed ${t.id}`);
}

async function getMaxTurnAcrossPeers(agentId: string): Promise<number> {
  // walk sessions/ for *.meta.json
  const { readdirSync } = await import("node:fs");
  const dir = paths.sessionsDir(agentId);
  if (!existsSync(dir)) return 0;
  const metas = readdirSync(dir).filter((f) => f.endsWith(".meta.json"));
  let max = 0;
  for (const m of metas) {
    const peer = m.replace(/\.meta\.json$/, "");
    const t = await readTurnCount(agentId, peer, 0);
    if (t > max) max = t;
  }
  return max;
}

async function search(agentId: string, query: string, deps: CliDeps): Promise<void> {
  const files = [paths.coreMemory(), paths.agentMemory(agentId)];
  const q = query.toLowerCase();
  for (const f of files) {
    if (!existsSync(f)) continue;
    const lines = readFileSync(f, "utf-8").split("\n");
    for (const line of lines) {
      if (line.toLowerCase().includes(q)) deps.logLine(`[${f.includes("core") ? "core" : "agent"}] ${line}`);
    }
  }
}

async function add(agentId: string, args: string[], deps: CliDeps): Promise<void> {
  let scope: "agent" | "core" = "agent";
  const text: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--scope" && (args[i + 1] === "agent" || args[i + 1] === "core")) {
      scope = args[i + 1] as "agent" | "core"; i++;
    } else {
      text.push(args[i]);
    }
  }
  if (text.length === 0) { deps.logLine("usage: harvey memory add [--scope agent|core] <text>"); return; }
  await appendMemory(scope, agentId, text.join(" "));
  deps.logLine(`✓ added to ${scope} memory: ${text.join(" ")}`);
}

async function resetEligibility(agentId: string, cfg: any, deps: CliDeps): Promise<void> {
  const items = await listPending(agentId);
  const interval = cfg.agents.find((a: any) => a.id === agentId)?.memory?.nudgeIntervalTurns ?? 10;
  const maxTurn = await getMaxTurnAcrossPeers(agentId);
  const { updateCandidateFrontmatter } = await import("@harvey-agent/lib");
  for (const c of items) {
    await updateCandidateFrontmatter(agentId, c._file, { nextEligibleTurn: maxTurn + interval });
  }
  deps.logLine(`✓ reset ${items.length} candidate eligibility (next at turn ${maxTurn + interval})`);
}
```

- [ ] **Step 3: Wire into harvey.ts**

```typescript
case "memory": {
  const { runMemoryCommand } = await import("../cli/memory.js");
  await runMemoryCommand(process.argv.slice(3));
  return;
}
```

- [ ] **Step 4: Run test**

Run: `npx vitest run packages/app/src/cli/memory.test.ts`
Expected: PASS.

- [ ] **Step 5: Manual smoke**

After phase 4 has accumulated some candidates:

```bash
npx tsx packages/app/src/bin/harvey.ts memory list
npx tsx packages/app/src/bin/harvey.ts memory show 1
npx tsx packages/app/src/bin/harvey.ts memory promote 1 --scope agent
npx tsx packages/app/src/bin/harvey.ts memory list
```

- [ ] **Step 6: Commit**

```bash
git add packages/app/src/cli/ packages/app/src/bin/harvey.ts
git commit -m "feat(app): harvey memory CLI subcommands"
```

---

### Task 5.5: Bridge nudge data from host → transformContext (when nudgeEnabled)

**Files:**
- Modify: `packages/agent/src/runtime/create-agent.ts`
- Modify: `packages/app/src/host/host.ts`

- [ ] **Step 1: Update create-agent.ts to accept a per-turn pendingNudge resolver**

Add to `CreateAgentInput`:
```typescript
getPendingNudge?: () => Promise<string[] | null>;
```

In `transformContext`:
```typescript
let nudge: string[] | null = null;
if (cfg.memory?.nudgeEnabled && input.getPendingNudge) {
  nudge = await input.getPendingNudge();
}
```

- [ ] **Step 2: In host.ts, factory passes resolver per (agentId, peer) request**

Because `Agent` is one-per-agentId (cached) but pendingNudge needs current-peer context, host maintains `lastActivePeer.get(agentId)` (already added in Phase 4) and the resolver reads from there:

```typescript
// in agent factory inside startHost
const agentManager = new AgentManager((id) => {
  const ac = cfg.agents.find((a) => a.id === id);
  if (!ac) throw new Error(`unknown agent: ${id}`);
  return createAgent({
    config: ac,
    provider: cfg.providers.main.provider,
    model: cfg.providers.main.model,
    apiKey,
    getCurrentTurn: () => {
      const peer = lastActivePeer.get(id);
      return peer ? sessions.get(id, peer).turnCount : 0;
    },
    getPendingNudge: async () => {
      const peer = lastActivePeer.get(id);
      if (!peer) return null;
      const session = sessions.get(id, peer);
      const all = await listPending(id);
      const selected = selectNudgeCandidates({
        enabled: ac.memory?.nudgeEnabled === true,
        currentTurn: session.turnCount,
        lastNudgeTurn: session.lastNudgeTurn,
        intervalTurns: ac.memory?.nudgeIntervalTurns ?? 10,
        candidates: all,
        maxShown: ac.memory?.maxPendingShown ?? 5,
      });
      if (selected.length === 0) return null;
      // record nudge timestamp
      session.lastNudgeTurn = session.turnCount;
      // persist to meta
      const { writeTurnCount } = await import("@harvey-agent/lib");
      await writeTurnCount(id, peer, session.turnCount, session.turnCount);
      return selected.map((c) => `${c.id}: ${c.text}`);
    },
  });
});
```

Also import `selectNudgeCandidates` and `listPending` at top of host.ts.

- [ ] **Step 3: Manual sanity check (nudgeEnabled=true)**

Set one agent's `nudgeEnabled: true` in config, restart. After candidates exist in `pending/` and turnCount has advanced past `nudgeIntervalTurns`, send a normal message. Expect agent's response references promote_memory / dismiss_candidate concept (saw the nudge block).

This is **not** a MVP DoD requirement — just sanity check that the code path works. Set back to `false` before merging.

- [ ] **Step 4: Commit**

```bash
git add packages/agent/src/runtime/create-agent.ts packages/app/src/host/host.ts
git commit -m "feat(app): wire pending-nudge bridge from host to transformContext"
```

---

### Task 5.6: Phase 5 DoD verification + push

- [ ] **Step 1: CLI flow end-to-end**

```bash
# Have at least 2 candidates in pending/ from phase 4 conversations
npx tsx packages/app/src/bin/harvey.ts memory list
npx tsx packages/app/src/bin/harvey.ts memory promote 1 --scope agent
cat ~/.harvey-agent/agents/coding/workspace/MEMORY.md   # confirm appended
npx tsx packages/app/src/bin/harvey.ts memory dismiss 2
# verify dismissCount/nextEligibleTurn updated in remaining file
ls ~/.harvey-agent/agents/coding/pending/
```

- [ ] **Step 2: Reset eligibility**

```bash
npx tsx packages/app/src/bin/harvey.ts memory reset-eligibility
# verify all pending candidates now have nextEligibleTurn = currentMaxTurn + interval
```

- [ ] **Step 3: Push branch**

```bash
git push -u origin feature/p5-nudge-cli
```

**Phase 5 DoD**: 
- CLI promote/dismiss writes correct file artifacts (MEMORY.md appended; pending file deleted/updated)
- Dismiss 3x physically deletes
- `harvey memory list` numbered output usable
- `nudgeEnabled: false` default — agents don't see `<pending-memory-candidates>` block
- Toggling `nudgeEnabled: true` for sanity check shows agent receives nudge (smoke only, not gated by EVAL)

---

## Phase 6 — Discord/Feishu stub channels (~0.5 day)

**Branch**: `feature/p6-stub-channels`

**Goal**: Channel interface validated by 3 implementations (1 real + 2 stubs). Adding a new real channel later only touches `app/channels/`.

### Task 6.1: Discord stub + Feishu stub

**Files:**
- Create: `packages/app/src/channels/discord.ts`
- Create: `packages/app/src/channels/discord.test.ts`
- Create: `packages/app/src/channels/feishu.ts`
- Create: `packages/app/src/channels/feishu.test.ts`

- [ ] **Step 1: Failing test for discord**

```typescript
import { describe, expect, it, vi } from "vitest";
import { DiscordChannel } from "./discord.js";

describe("DiscordChannel (stub)", () => {
  it("conforms to Channel interface — id is 'discord'", () => {
    const ch = new DiscordChannel({ accountId: "default", botTokenEnv: "X" });
    expect(ch.id).toBe("discord");
  });

  it("start() throws not implemented", async () => {
    const ch = new DiscordChannel({ accountId: "default", botTokenEnv: "X" });
    await expect(ch.start(vi.fn())).rejects.toThrow(/not implemented/i);
  });

  it("send() throws not implemented", async () => {
    const ch = new DiscordChannel({ accountId: "default", botTokenEnv: "X" });
    await expect(ch.send({ kind: "direct", id: "x" }, "hi")).rejects.toThrow(/not implemented/i);
  });
});
```

(Replicate same shape for `feishu.test.ts`.)

- [ ] **Step 2: Implement discord.ts (and feishu.ts identically)**

```typescript
// packages/app/src/channels/discord.ts
// Stub. Adopt discord.js or @discordjs/core when phase 6.1 (post-MVP) implements.
// Borrow shape from openclaw/src/channels/discord/ when ready.
import type { ChannelMessage } from "@harvey-agent/lib";
import type { Channel } from "./channel.js";

export interface DiscordAccountConfig {
  accountId: string;
  botTokenEnv: string;
}

export class DiscordChannel implements Channel {
  readonly id = "discord";
  constructor(private cfg: DiscordAccountConfig) {}

  async start(_onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void> {
    throw new Error(`DiscordChannel: not implemented (PR welcome). cfg=${JSON.stringify(this.cfg)}`);
  }

  async send(_peer: { kind: "direct" | "group"; id: string }, _text: string): Promise<void> {
    throw new Error("DiscordChannel.send: not implemented");
  }

  async stop(): Promise<void> {
    /* no-op */
  }
}
```

```typescript
// packages/app/src/channels/feishu.ts
import type { ChannelMessage } from "@harvey-agent/lib";
import type { Channel } from "./channel.js";

export interface FeishuAccountConfig {
  accountId: string;
  appIdEnv: string;
  appSecretEnv: string;
}

export class FeishuChannel implements Channel {
  readonly id = "feishu";
  constructor(private cfg: FeishuAccountConfig) {}

  async start(_onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void> {
    throw new Error(`FeishuChannel: not implemented (PR welcome). cfg=${JSON.stringify(this.cfg)}`);
  }

  async send(_peer: { kind: "direct" | "group"; id: string }, _text: string): Promise<void> {
    throw new Error("FeishuChannel.send: not implemented");
  }

  async stop(): Promise<void> {
    /* no-op */
  }
}
```

- [ ] **Step 3: Run tests + commit**

Run: `npx vitest run packages/app/src/channels/`
Expected: PASS (telegram + discord + feishu all green; stubs fail-as-designed via reject).

```bash
git checkout -b feature/p6-stub-channels
git add packages/app/src/channels/discord.ts packages/app/src/channels/discord.test.ts packages/app/src/channels/feishu.ts packages/app/src/channels/feishu.test.ts
git commit -m "feat(app): discord + feishu channel stubs (start throws not-implemented)"
```

---

### Task 6.2: Integration test — router + bindings + 1 real + 2 stubs

**Files:**
- Create: `packages/app/src/host/host.integration.test.ts`

- [ ] **Step 1: Write integration test using stubs as real channels**

```typescript
import { describe, expect, it, vi } from "vitest";
import { createRouter, type ChannelMessage } from "@harvey-agent/lib";

describe("router with mixed channel implementations", () => {
  it("routes telegram to coding, discord to life via bindings", () => {
    const r = createRouter([
      { agentId: "coding", match: { channel: "telegram", accountId: "default" } },
      { agentId: "life", match: { channel: "discord", accountId: "default" } },
    ], undefined);

    const tg: ChannelMessage = { channel: "telegram", accountId: "default", peer: { kind: "direct", id: "x" }, text: "", receivedAt: 0 };
    const dc: ChannelMessage = { channel: "discord", accountId: "default", peer: { kind: "direct", id: "y" }, text: "", receivedAt: 0 };

    expect(r.route(tg)).toBe("coding");
    expect(r.route(dc)).toBe("life");
  });
});
```

- [ ] **Step 2: Run + commit**

```bash
git add packages/app/src/host/host.integration.test.ts
git commit -m "test(app): integration test for cross-channel router"
```

---

### Task 6.3: Phase 6 DoD verification + push

- [ ] **Step 1: Full test run**

Run: `npm test`
Expected: all pass.

- [ ] **Step 2: Build check**

Run: `npm run check && npx tsc --build`
Expected: clean.

- [ ] **Step 3: Push branch**

```bash
git push -u origin feature/p6-stub-channels
```

**Phase 6 DoD**: discord/feishu stubs compile and conform to Channel interface; router test exercises all three channel ids; lib/router/app/host needed no changes when adding stubs.

---

## Final MVP DoD (consolidated from spec §9)

Validate end-to-end after all 7 phases merged to `staging`:

- [ ] **DoD 1**: ≥ 2 agents configured. Two Telegram peers route to different agents — confirm by asking each "what's my name" with different `remember`-d info per peer.
- [ ] **DoD 2**: Say "记住我喜欢 X" → agent calls `remember` tool → next turn (without restart) the persistent-context block contains "X".
- [ ] **DoD 3**: After a complete conversation, `pending/<sessionId>-<ts>.md` exists with valid frontmatter. `harvey memory list` shows it. `harvey memory promote 1 --scope agent` appends body to MEMORY.md and removes pending file. `harvey memory dismiss 1` updates frontmatter (dismissCount + nextEligibleTurn).
- [ ] **DoD 4**: Kill `harvey start` mid-streaming, restart. Previous session messages restored. Confirm by asking for context from a prior turn.
- [ ] **DoD 5**: Send `/stop` mid tool-call (e.g., long bash). Send next user message. Provider does NOT return 400 (orphan toolResult synthesized).
- [ ] **DoD 6**: Force LLM error (set bad API key for one turn). Channel doesn't hang; user sees error message.
- [ ] **DoD 7**: Send 3 messages 200ms apart with faux provider's `setStreamDelay(500)` — assert FIFO ordering preserved (covered by `prompt-queue.test.ts` already; manual smoke also OK).

After all 7 pass: merge `staging` → `main` (per workflow-config.yml).

---

## Self-Review Checklist (run after writing this plan)

**Spec coverage**:
- [x] §1 顶层架构 — Phase 0/1 wire it
- [x] §2 组件划分 (3 包) — Phase 0 Task 0.3
- [x] §3.1 transformContext invariants — Task 2.2 inject + Task 2.6 wire
- [x] §3.1.1 (4 invariants) — Task 2.2 inject test enforces them
- [x] §3.1.2 prompt 串行队列 — Task 1.6
- [x] §3.2 remember tool — Task 2.5
- [x] §3.3 reflection (try/catch + isAborting + JSON snapshot + sessionId dedup) — Tasks 4.4 / 4.5 / 4.6
- [x] §3.4 nudge gate (per-(agentId,peer) turn counter, double gate, eviction by confidence+createdAt) — Task 4.2 + 5.2
- [x] §3.5 slash commands (incl. /stop orphan cleanup) — Task 1.8 + 3.4 + 3.5
- [x] §3.6 jsonl rolling + lock — Task 1.4
- [x] §3.7 main-thread async (no worker_threads) — implicit in Task 4.4 design
- [x] §3.8 candidate frontmatter+body — Task 4.1
- [x] §4 config schema (typebox + nudgeEnabled false default + byte caps) — Task 1.3 + 5.1 + 5.5
- [x] §5 tools (incl. bash execFile) — Tasks 2.3 / 2.4 / 2.5 / 5.3
- [x] §5 CLI memory subcommands — Task 5.4
- [x] §6 slash commands set — Tasks 1.8 / 3.4 / 3.5
- [x] §7 error handling (incl. atomic turnCount, frontmatter quarantine) — Tasks 1.4 / 4.1 + ad-hoc
- [x] §8 testing strategy (vitest + faux provider + EVAL) — Task 4.7
- [x] §9 phasing — this plan IS phasing
- [x] §11 non-goals — respected (no auto-compaction, no MCP, no sub-agent, etc.)
- [x] §12 deployment — out of scope of this plan; user follows §12 instructions
- [x] §13 v0.2 roadmap — `harvey memory reset-eligibility` covered (Task 5.4)

**Placeholder scan**: searched plan for "TBD", "TODO", "implement later" — none found.

**Type consistency**:
- `agentId` (string) — consistent
- `peer` always `{kind, id}` — consistent
- `CommandContext` shape — consistent across all command files
- `CandidateFrontmatter` — defined Task 1.1, used Tasks 4.1 / 4.2 / 5.1
- `ChannelMessage` — defined Task 1.1, used everywhere
- `Channel` interface — defined Task 1.7, used by telegram/discord/feishu

**Known gaps / risks recorded inline**:
- Task 2.6: faux-provider integration test for `transformContext` may need restructure if Pi's API doesn't expose config — fallback to direct `injectPersistentContext` test noted.
- Task 4.6: `streamSimple` exact API may differ from Pi 0.74 — verify import path during impl.
- Task 5.5: nudge bridge requires host-side `lastActivePeer` map — established Phase 4, expanded Phase 5.
- Phase 1 will discover empirical Pi `agent.abort()` behavior (errorMessage string, agent_end timing) per spec §3.5; budget 0.5 day extra in Phase 1 for this.

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-05-09-harvey-agent-mvp.md`. Two execution options:**

**1. Subagent-Driven (recommended)** — fresh subagent per task, review between tasks, fast iteration. Best for greenfield with many independent tasks like Phases 0-2.

**2. Inline Execution** — execute tasks in this session using executing-plans, batch with checkpoints. Better when you want to see/intervene every step.

**Which approach?**
