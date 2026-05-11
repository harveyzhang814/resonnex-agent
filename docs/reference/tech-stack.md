# 技术栈 — harvey-agent

> 文档类型：参考 / Reference
> 受众：未来的我 + 协作 agent
> 关联：[../explanation/architecture.md](../explanation/architecture.md) · [../rfcs/](../rfcs/)

## 1. Runtime

| 项 | 决定 | 版本 | 理由 |
|---|---|---|---|
| 语言 | TypeScript | 5.6+ | [ADR-003](../rfcs/2026-05-09-003-typescript-monolingual.md) — 全 TS，不混 Python |
| Node | Node.js | ≥ 20 LTS | Pi 0.74 要求；`structuredClone`、原生 fetch、ES2022 |
| 模块 | ESM (`"type": "module"`) | — | 跟 Pi 一致；避免 dual-package hazard |
| 编译 | 开发 `tsx`，发布 `tsgo` | — | 开发期不打包提速；release 再编译 |
| Lint/Format | biome | ^2.3 | 抄 Pi；indentStyle=tab indentWidth=3 lineWidth=120 |
| Test | vitest | ^1.0 | Pi 用，社区主流 |
| 包管理 | npm workspaces | npm 10+ | 三包之间符号链接，无第三方依赖 |

## 2. 核心依赖（按包）

```mermaid
graph TD
    subgraph lib["packages/lib — 纯逻辑层"]
        L1["types / paths / config\ntypebox schema"]
        L2["router / memory\ninjection-patterns"]
    end

    subgraph agent["packages/agent — Pi 集成层"]
        A1["runtime / tools\ncommands / reflection"]
        Pi["@earendil-works/pi-agent-core"]
    end

    subgraph app["packages/app — IO 入口"]
        AP1["channels / host\ncli / bin"]
        TG["telegraf"]
    end

    lib --> agent
    lib --> app
    agent --> app
    Pi --> agent
    TG --> app

    note1["⚠️ 唯一允许 import Pi 的包"]
    Pi -. ADR-002 .-> note1
```

### 2.1 `packages/lib` — 纯逻辑层

| 依赖 | 版本 | 用途 | 替代方案 |
|---|---|---|---|
| `@sinclair/typebox` | ^0.32 | config schema 校验 | zod / valibot — typebox 是 Pi 已用，零额外依赖 |
| `proper-lockfile` | ^4.1 | MEMORY.md / sessions 文件锁 | lockfile / fs-ext — proper-lockfile 跨平台、无原生模块 |
| `gray-matter` | ^4.0 | candidate frontmatter parse | js-yaml + 手写 — gray-matter 一站式 |

### 2.2 `packages/agent` — Pi 集成 + tools + 反思

| 依赖 | 版本 | 用途 | 备注 |
|---|---|---|---|
| `@earendil-works/pi-agent-core` | ^0.74 | Agent runtime（state、tools、streaming、hooks）；含主对话 agent 和 reflection-agent | **唯一允许 import Pi 的包**（[ADR-002](../rfcs/2026-05-09-002-build-on-pi.md)） |
| `@earendil-works/pi-ai` | ^0.74 | LLM provider 抽象（含 MiniMax、OpenAI 兼容格式）；reflection-agent 通过 Pi 复用，无需另写 HTTP client | Pi 一起 |
| `p-queue` | ^8.0 | reflection queue + prompt-queue 串行 | 成熟、无依赖 |
| `shell-quote` | ^1.8 | bash tool: 拒绝带 metachar 输入 | 仅做 parse，不做 exec |

### 2.3 `packages/app` — Channel + 进程入口

| 依赖 | 版本 | 用途 | 备注 |
|---|---|---|---|
| `telegraf` | ^4.16 | Telegram bot SDK | [ADR-008](../rfcs/2026-05-09-008-channel-abstraction-telegram-first.md) — 不自卷 Bot API |
| `pino` | ^9.0 | 结构化日志 | 比 console.log 强；Hermes 也用 |
| `pino-roll` | ^2.0 | 按天 rotate 日志 | logs/ 不无界增长 |

### 2.4 不引入的依赖（明确）

| 不用 | 替代 / 理由 |
|---|---|
| `axios` / `got` | Node 20+ 原生 fetch |
| `dotenv` | 环境变量直接 `process.env`，启动文档让用户自己 export |
| `commander` / `yargs` | `harvey` CLI 子命令少（doctor / start / memory / install-service / restart），手写 switch-case 即可 |
| `winston` | pino 更快 |
| `chalk` | CLI 输出极少，手写 ANSI 码够用 |
| `lodash` | ES2022 原生方法够 |
| `date-fns` / `dayjs` | `new Date().toISOString()` 够 |
| `uuid` | Node 19+ `crypto.randomUUID()` |
| MCP SDK | 非 MVP；用 npm 装工具直接 |

## 3. 可选 / 实施期评估

| 项 | 触发条件 | 候选 |
|---|---|---|
| Process supervisor | 安装到本机 | `launchd`（macOS 自带）/ `systemd`（Linux）— 均不引入 npm 依赖 |
| Local embedding | 机制 4 上 | `@xenova/transformers`（Transformers.js） |
| FTS 索引 | 机制 4 上 | `better-sqlite3` + FTS5 — 同步 API 简单 |
| Worker threads | 加 CPU bound 任务（embedding / FTS rebuild） | Node 内置 `worker_threads` |
| Discord 实装 | v1.0+ | `discord.js` v14 |
| 飞书实装 | v1.0+ | `@larksuiteoapi/node-sdk` |

## 4. 配置 schema

完整 schema 用 `typebox` 定义在 `packages/lib/src/types/agent-config.ts`。最小可用配置：

```jsonc
{
  "version": 1,                                    // schema 版本，用于未来迁移
  "defaultAgentId": "life",                         // 路由 fallback
  "providers": {
    "main": {
      "provider": "minimax",                        // Pi 内置支持 MiniMax
      "model": "MiniMax-M2.7",
      "apiKeyEnv": "MINIMAX_API_KEY"
    }
    // reflection-agent 可在 agent 级别配独立 provider，或复用 main
  },
  "agents": [
    {
      "id": "_reflection",                          // 专用反思 agent，无 channel binding
      "workspace": "~/.harvey-agent/agents/_reflection/workspace",
      "tools": { "allow": ["read_file", "search_memory", "remember"] },
      "memory": { "nudgeEnabled": false }
    },
    {
      "id": "coding",
      "workspace": "~/.harvey-agent/agents/coding/workspace",
      "tools": {
        "allow": [                                  // tool 名白名单
          "read_file", "write_file", "edit_file",
          "bash", "remember", "promote_memory",
          "dismiss_candidate", "search_memory"
        ],
        "bash": {                                   // bash 子命令 allowlist
          "allow": [
            "ls", "cat", "grep", "rg",
            "git status", "git diff", "git log",
            "npm test", "npx tsx"
          ]
        }
      },
      "memory": {
        "nudgeEnabled": false,                      // v0.1 默认关 (ADR-001)
        "nudgeIntervalTurns": 10,
        "maxPendingShown": 5,
        "maxPending": 50,                           // 上限，超出按 confidence/createdAt 双键驱逐
        "coreMemoryByteCap": 32768,                 // 32KB ≈ 8K tokens
        "agentMemoryByteCap": 32768
      },
      "session": {
        "maxInMemoryMessages": 100,                 // 重启加载条数
        "maxLinesPerFile": 1000                     // jsonl rolling 阈值
      },
      "steering": {
        "mode": "one-at-a-time",                    // Pi.Agent steering
        "followUpMode": "one-at-a-time"
      }
    }
  ],
  "channels": {
    "telegram": {
      "accounts": {
        "default": {
          "botTokenEnv": "TELEGRAM_BOT_TOKEN",
          "allowFrom": ["tg:123456789"]             // peer id 严格白名单
        }
      }
    }
  },
  "bindings": [
    {
      "agentId": "coding",
      "match": {
        "channel": "telegram",
        "accountId": "default",
        "peer": { "kind": "direct", "id": "tg:123456789" }
      }
    },
    {
      "agentId": "life",
      "match": { "channel": "telegram", "accountId": "default" }
    }
  ],
  "reflection": {
    "enabled": true,
    "queueConcurrency": 1                           // 不动；spec 必须 1
    // token 深度由 _reflection agent 的 SOUL.md 约束，不再用 tokenBudgetPerTask 硬 cap
  }
}
```

字段语义见 [glossary.md](glossary.md) 和 [架构 §4.3](../explanation/architecture.md#43-配置-schema)。

## 5. 文件系统布局

```
~/.harvey-agent/                          # HARVEY_HOME 默认值
├── config.json
├── core/
│   ├── MEMORY.md                         # 跨 agent 事实
│   └── skills/                            # 占位（机制 3）
├── agents/<agentId>/
│   ├── workspace/                         # 仿 Openclaw
│   │   ├── SOUL.md                        # 静态进 systemPrompt
│   │   ├── AGENTS.md                      # 静态进 systemPrompt
│   │   └── MEMORY.md                      # 每轮动态注入
│   ├── sessions/
│   │   ├── <peer>.jsonl                   # 当前
│   │   ├── <peer>.<n>.jsonl               # archive (rolling)
│   │   └── <peer>.meta.json               # turnCount + lastNudgeTurn
│   └── pending/
│       ├── <sessionId>-<ts>.md            # candidate
│       └── .broken/                        # frontmatter quarantine
├── logs/
│   ├── channel.log
│   ├── memory.log
│   ├── reflection.log
│   └── host.log
└── crashes/<ts>.log
```

```mermaid
graph LR
    subgraph root["~/.harvey-agent/"]
        CFG[config.json]
        subgraph core["core/"]
            CM[MEMORY.md\n跨agent共享事实]
            SK[skills/\n占位 机制3]
        end
        subgraph agents["agents/agentId/"]
            subgraph ws["workspace/"]
                SOUL[SOUL.md\n→ systemPrompt 静态]
                AG[AGENTS.md\n→ systemPrompt 静态]
                MEM[MEMORY.md\n→ transformContext 动态]
            end
            subgraph sess["sessions/"]
                JSONL[peer.jsonl\nappend-only]
                META[peer.meta.json\nturnCount原子写]
                ARC[peer.N.jsonl\nrolling archive]
            end
            subgraph pend["pending/"]
                CAND[sessionId-ts.md\nfrontmatter+body]
                BRK[.broken/\nquarantine]
            end
        end
        subgraph logs["logs/"]
            L1[channel.log]
            L2[memory.log]
            L3[reflection.log]
            L4[host.log]
        end
    end
```

环境变量 `HARVEY_HOME` 覆盖根路径（测试用）。

### 5.1 路径解析

`packages/lib/src/paths/paths.ts` 暴露纯函数：

```typescript
paths.configFile()                             // ~/.harvey-agent/config.json
paths.coreMemory()                             // ~/.harvey-agent/core/MEMORY.md
paths.agentWorkspace(id)                       // .../agents/<id>/workspace
paths.agentMemory(id)                          // .../agents/<id>/workspace/MEMORY.md
paths.sessionJsonl(id, peer)                   // .../sessions/<peer>.jsonl
paths.sessionJsonlArchive(id, peer, n)         // .../sessions/<peer>.<n>.jsonl
paths.sessionMeta(id, peer)                    // .../sessions/<peer>.meta.json
paths.pendingDir(id)                           // .../pending
paths.pendingFile(id, sessionId, ts)           // .../pending/<sid>-<ts>.md
paths.pendingBrokenDir(id)                     // .../pending/.broken
paths.logFile(subsystem)                       // .../logs/<sub>.log
paths.crashesDir()                             // .../crashes
```

## 6. 文件格式

### 6.1 jsonl session

每行一条 message，原 Pi `AgentMessage` 形态（含 role / content / timestamp 等字段）。Append-only，超 1000 行 rename 到 `<peer>.<n>.jsonl`。

### 6.2 candidate frontmatter+body

```markdown
---
id: <uuid v4>
text: <≤80 字>
type: fact | preference | failure
confidence: <0-1 float>
scope: core | agent              # reflection 建议的写入层
scopeReason: <≤40 字理由>        # CLI list 时展示，供用户校核
createdAt: <ISO 8601>
sourceSessionId: <string>
nextEligibleTurn: <int>
dismissCount: <int>
---

<text 同上，body 形式方便人编辑>
```

Promote = 取 body 追加到目标 MEMORY.md + 删 pending 文件。  
Dismiss = 更新 frontmatter 字段。  
连续 3 次 dismiss 或被驱逐 = 物理删除。  
Frontmatter parse 失败 = 移到 `.broken/`。

### 6.3 turn counter meta.json

```json
{
  "turnCount": 47,
  "lastNudgeTurn": 30
}
```

写入用 tmp + rename 原子模式。读失败 retry 一次再 fallback 到内存值（不 fallback 到 0）。

## 7. 上游借鉴对照

每个新模块写代码前先看上游同名功能。

| 模块 | 上游参考 | 主动放弃的特性 |
|---|---|---|
| `agent/runtime/create-agent.ts` | `openclaw/src/agents/pi-embedded-runner/run/attempt.ts` | multi-account auth profile rotation、context-pruning extension、image injection、Google turn ordering fixes |
| `agent/runtime/system-prompt.ts` | `openclaw/src/agents/pi-embedded-runner/system-prompt.ts` | sandbox info、model-specific tweaks |
| `lib/router` | `openclaw/docs/concepts/multi-agent.md` 的 binding 算法 | guildId / teamId / roles 三层；通配符 |
| `lib/memory/inject` | `hermes-agent/agent/context_engine.py` 的 per-turn context block 概念 | Honcho 集成、复杂 trajectory 压缩 |
| `agent/reflection` | `hermes-agent/agent/curator.py` `memory_manager.py` | Python 实现细节、scheduler / cron 推式；我们用 transformContext 拉式；反思执行层改用 Pi.Agent（ADR-010） |
| `agent/tools/file-io.ts` | `pi/packages/coding-agent/src/tools/{read,write,edit}` | 多 hunk edit、MultiEdit 工具、path 智能补全 |
| `agent/tools/bash.ts` | `openclaw/src/agents/pi-tools.policy.ts` allowlist 概念 | 复杂的 sandbox 集成、容器执行 |
| `agent/commands` | `hermes-agent` `/new` `/stop` `/retry`；Openclaw slash | `/retry` `/model` `/usage` `/personality` `/compress`（v0.1 不需要） |
| `app/channels/telegram.ts` | `openclaw/src/channels/telegram/` | media group merge、voice memo、inline keyboard、reaction |

每个源文件头部加注释：

```typescript
// borrow-from: <上游路径>
// dropped: <主动放弃的特性，逗号分隔>
```

## 8. 版本固定策略

| 类别 | 策略 |
|---|---|
| `@earendil-works/pi-*` | `^0.74` — Pi 还在快速迭代，跟次版本；breaking change 时人工评估升级 |
| 其他 dev/runtime deps | `^x.y` 常规 caret |
| `node` | `>= 20.0.0`，`.nvmrc` 钉具体小版本（如 `v20.18.0`）方便复现 |

升级前跑完整 vitest + 跑 `harvey doctor` + 真实 bot 烟测。
