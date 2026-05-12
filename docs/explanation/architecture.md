# 技术架构 — harvey-agent

> 文档类型：技术设计 / Tech Design Doc
> 受众：未来的我 + 协作 agent
> 关联：[prd.md](prd.md) · [../reference/tech-stack.md](../reference/tech-stack.md) · [../rfcs/](../rfcs/)
> 详细规格：[../superpowers/specs/2026-05-09-harvey-agent-mvp-design.md](../superpowers/specs/2026-05-09-harvey-agent-mvp-design.md)（implementation notes，与本文同源；本文为对外稳定版）

## 1. 顶层架构

**单 Node 进程** 包揽 channel / agent / 反思任务。Agent 间通过 binding 隔离 workspace、sessions、memory；用户通过不同 channel + 不同 peer 访问不同 agent 分身。

```
                ┌────────────────────────────────────────┐
                │  harvey-agent (单 Node 进程)            │
                │                                        │
   Telegram ──┐ │  ┌──────────────┐                      │
   Discord ───┼─┼─▶ Channel Layer                        │
   飞书   ───┘ │  └──────┬───────┘                       │
                │         │ ChannelMessage               │
                │         ▼                              │
                │   Router (bindings) → agentId          │
                │         │                              │
                │         ▼                              │
                │   ┌────────────────┐                   │
                │   │ AgentManager   │ → Pi.Agent        │
                │   └────────┬───────┘                   │
                │            │                           │
                │   slash? ──┼── yes → Command Registry  │
                │            │                           │
                │            │ no                        │
                │            ▼                           │
                │  Agent[coding] / Agent[life] / ...     │
                │  （各自 workspace + sessions）         │
                │            │                           │
                │   agent_end                            │
                │            │                           │
                │            ▼                           │
                │  p-queue (concurrency=1)               │
                │            │                           │
                │            ▼                           │
                │  Reflection Agent（Pi.Agent）          │
                │  （read_file/search/remember 工具）    │
                └────────────────────────────────────────┘
                              │
                              ▼
              ┌──────────────────────────────────────┐
              │  ~/.harvey-agent/                    │
              │   ├── config.json                    │
              │   ├── core/MEMORY.md                 │
              │   └── agents/<id>/                   │
              │       ├── workspace/{SOUL,AGENTS,MEMORY}.md
              │       ├── sessions/<peer>.jsonl      │
              │       └── pending/<sid>-<ts>.md      │
              └──────────────────────────────────────┘
```

**系统组件关系图**

```mermaid
graph LR
    subgraph Channels["Channel Layer (app/channels)"]
        TG[Telegram\ntelegraf]
        DC[Discord\nstub]
        FL[飞书\nstub]
    end

    subgraph Process["harvey-agent 单进程"]
        direction TB
        RT[Router\nlib/router]
        AM[AgentManager]
        PQ[PromptQueue\nper agentId×peer]

        subgraph Agents["Agents (agent/runtime)"]
            A1[coding\nPi.Agent]
            A2[life\nPi.Agent]
        end

        subgraph Cmd["Commands (agent/commands)"]
            CR[abortCurrentRun\n/stop /new /undo]
        end

        subgraph Refl["Reflection (agent/reflection)"]
            RQ[p-queue\nconcurrency=1]
            RA[reflection-agent\nnew Pi.Agent per task]
        end
    end

    subgraph FS["~/.harvey-agent/"]
        CM[core/MEMORY.md]
        AM2[agents/id/MEMORY.md]
        SS[sessions/peer.jsonl]
        PD[pending/sid-ts.md]
    end

    TG & DC & FL -->|ChannelMessage| RT
    RT -->|agentId| AM
    AM --> PQ --> A1 & A2
    A1 & A2 -->|slash?| CR
    A1 & A2 -->|agent_end| RQ
    RQ --> RA
    RA -->|remember| CM & AM2
    A1 & A2 -->|tools| AM2 & SS & PD
```

### 1.1 关键约束

| 约束 | 出处 |
|---|---|
| Pi 作为 npm 依赖只读消费，禁改源码 | [ADR-002](../rfcs/2026-05-09-002-build-on-pi.md) |
| 全 TypeScript 单语言栈 | [ADR-003](../rfcs/2026-05-09-003-typescript-monolingual.md) |
| 单进程多 agent | [ADR-004](../rfcs/2026-05-09-004-single-process-multi-agent.md) |
| 文件系统是唯一权威数据源（重启从文件恢复） | 本文 §5 |
| 反思任务跑主线程 async，不开 worker_threads | [ADR-006](../rfcs/2026-05-09-006-main-thread-async-reflection.md) |
| 反思用专用 Pi.Agent，非裸 LLM call | [ADR-010](../rfcs/2026-05-10-010-reflection-as-pi-agent.md) |

## 2. 组件划分

3 包 npm monorepo（[ADR-005](../rfcs/2026-05-09-005-3-package-monorepo.md)）：

```
packages/
├── lib/      # 纯逻辑层，不依赖 Pi、不做网络 IO（仅文件锁）
│   ├── types/        AgentConfig, Binding, ChannelMessage, Candidate
│   ├── paths/        ~/.harvey-agent/* 路径解析
│   ├── config/       typebox schema + 校验
│   ├── router/       bindings most-specific-wins（只导出 route()，不导出类型）
│   └── memory/       MEMORY.md 读写、pending CRUD、nudge gate、文件锁
├── agent/    # Pi 耦合层（唯一 import @earendil-works/pi-* 的包）
│   ├── runtime/      AgentLike 接口、createAgent(config) → Pi.Agent
│   │                 runTurn / restoreSession / getLastAssistantMessage（接受 AgentLike）
│   │                 PromptQueueManager（p-queue 封装，含 waitForIdle()）
│   ├── tools/        read/write/edit/bash/remember/promote/dismiss/search
│   ├── commands/     CommandRegistry + /help /stop（CommandContext.agent: AgentLike）
│   └── reflection/   p-queue + reflection-agent（Pi.Agent）装配与触发
└── app/      # IO + 进程入口
    ├── channels/     Channel 接口；telegram (telegraf)；discord/feishu stub
    ├── host/         app.ts: createHarveyApp()（可测试装配核心）
    │                 host.ts: startHost()（读 config 文件 + 接 Telegram + 调 createHarveyApp）
    ├── cli/          harvey memory 子命令
    └── bin/          harvey 可执行
scripts/
└── dev-setup.ts      # 交互式初始化：生成 config.json + .env + 目录结构 + 运行 doctor
```

### 2.1 包边界（hard rules）

| 规则 | 缘由 |
|---|---|
| `agent` 是唯一 import `@earendil-works/pi-agent-core` 的地方 | Pi 升级影响面锁在一个包内 |
| `lib` 不知道 Pi 存在 | lib 可被 CLI 直接调，不能拖 Pi 依赖 |
| `app` 不持有 Pi 类型（包括 `type Agent`）；通过 `AgentLike` 接口与 agent 层交互 | app 能注入 duck-typed fake agent 做集成测试，与生产走同一代码路径 |
| `host/app.ts` 的 `createHarveyApp()` 是可测试装配核心；`host/host.ts` 的 `startHost()` 只做 IO 适配（读文件、建 Telegram channel） | 集成测试调 `createHarveyApp()` + `simulateInbound()`，测试代码路径 = 生产路径 |
| MEMORY.md 写入统一走 `lib.appendMemory()`（injection 扫描 + 去重 + atomic write）| reflection-agent 通过 remember tool 同样走此路径，不存在裸并发写 |
| reflection-agent 是独立 Pi.Agent 实例，不共享主对话 agent 的 state | snapshot 传入，不持主对话 agent 引用 |

### 2.2 何时拆为 8 包

[ADR-005](../rfcs/2026-05-09-005-3-package-monorepo.md) 列出触发信号：memory 后端要换 / channel 团队化分人维护 / reflection 要发独立 npm。MVP 不拆。

## 3. 数据流

五条关键路径，按时序梳理。

### 3.1 路径 1：用户消息 → agent 回复

```
TelegramChannel.on('message')
   │
   ▼
ChannelMessage{channel, accountId, peer, text, attachments}
   │
   ├─ slash intercept: text.startsWith('/') && command 存在？
   │     yes → 路径 5
   │     no  → 继续
   ▼
Router.route(msg) → agentId
   │
   ▼
PromptQueue[(agentId, peer)].enqueue(...)   ← 串行队列
   │
   ▼ 队列依次执行
AgentManager.get(agentId) → Pi.Agent
   │
   ▼
agent.prompt(text, attachments)
   │
   ├─ transformContext（每轮重读、纯函数）：
   │     1. 读 core/MEMORY.md（字节上限截断）
   │     2. 读 agents/<id>/MEMORY.md
   │     3. 读 pending/ candidate（仅 nudgeEnabled=true 且门控命中）
   │     4. 找 messages 最后一条 role==="user"
   │     5. deep-clone 该消息，prepend <persistent-context> 块
   │     6. 返回新数组（其他元素引用不变）
   │     7. 持久化路径走 state.messages（pre-transform）
   │
   ├─ LLM stream → tools execute → ...
   ▼
Channel.send(peer, chunks)
```

```mermaid
sequenceDiagram
    participant U as 用户 (Telegram)
    participant CH as Channel Adapter
    participant RT as Router
    participant PQ as PromptQueue
    participant TC as transformContext
    participant LLM as LLM Provider

    U->>CH: 发送消息
    CH->>CH: normalizeCommandBody()
    CH->>CH: slash intercept?
    alt 是 slash 命令
        CH->>CH: CommandRegistry.find().execute()
        CH-->>U: 命令回执
    else 普通消息
        CH->>RT: ChannelMessage
        RT->>PQ: route → agentId enqueue
        PQ->>TC: transformContext hook
        TC->>TC: 读 MEMORY.md (bytes/pct属性)<br/>pct≥80 注入提示
        TC-->>PQ: prepend persistent-context
        PQ->>LLM: agent.prompt(text)
        LLM-->>PQ: stream tokens / tool_use
        PQ->>PQ: execute tools
        PQ->>CH: stream chunks
        CH->>CH: scrubber 过滤 persistent-context
        CH-->>U: 发送回复
        PQ->>PQ: agent_end → enqueue reflection
    end
```

### 3.2 路径 2：用户说"记住 X" → 同步 memory 写

```
LLM 决定调用 remember({scope, text})
   │
   ▼ pi-agent-core 触发 tool execute
remember tool:
   1. injection 扫描（5 类正则黑名单 + Unicode 零宽检测）；命中 → 返回 toolResult error，不写盘
   2. proper-lockfile 文件锁
   3. 去重检查：text trim 后已存在则跳过
   4. 原子写入：append → tmp → fsync → rename
   5. 返回 toolResult
```

下一轮 transformContext 重读 MEMORY.md → agent 立即看到。

**同样的 injection 扫描 + 去重 + 原子写入适用于所有写 MEMORY.md 的入口**（remember tool / promote_memory tool / CLI / reflection-agent）。injection-patterns.ts 硬编码不可配置；始终启用。

```mermaid
flowchart TD
    A[LLM 调用 remember / promote_memory] --> B{injection scan\n5类正则 + Unicode零宽}
    B -->|命中| C[返回 toolResult error\n不写盘]
    B -->|通过| D[proper-lockfile 获取文件锁]
    D --> E{去重检查\ntext.trim 已存在?}
    E -->|已存在| F[返回 already recorded]
    E -->|新内容| G[写入 .tmp 文件]
    G --> H[fsync]
    H --> I[rename → MEMORY.md\n原子替换]
    I --> J[释放文件锁]
    J --> K[返回 toolResult success]
    K --> L[下轮 transformContext\n自动读到新内容]
```

### 3.3 路径 3：agent_end → 异步反思

反思是有工具调用的 agentic 流程（[ADR-010](../rfcs/2026-05-10-010-reflection-as-pi-agent.md)），由专用 `reflection-agent`（Pi.Agent）执行。

```
agent.subscribe('agent_end', listener)
   │
   ▼ listener（同步、try/catch、不 await）：
   if (sessionState.isAborting) return;
   const snapshot = JSON.parse(JSON.stringify(state.messages.slice(-N)));
   ReflectionQueue.enqueue({agentId, sessionId, snapshot});
   │
   ▼ p-queue concurrency=1，replace-on-duplicate（sessionId 单键）
   ▼ task 执行前再次检查 isAborting
   │
   ▼ reflectionAgent.prompt(buildReflectionPrompt(snapshot, agentId))
      reflection-agent 自主调用工具：
      - search_memory：对比已有事实，避免重复写入
      - read_file：读取 agent workspace 上下文
      - remember({scope, text})：写入 core 或 agent MEMORY.md
   │
   ▼ waitForIdle()  ← reflection-agent 一轮结束
   ▼ reflection-agent 用完即弃（每任务 new Pi.Agent 实例，任务完成后丢弃引用；无法安全清空 Pi.Agent state）
```

```mermaid
sequenceDiagram
    participant AG as Pi.Agent (主对话)
    participant LI as agent_end listener
    participant RQ as ReflectionQueue
    participant RA as reflection-agent (new)
    participant MEM as MEMORY.md

    AG->>LI: emit agent_end（同步）
    LI->>LI: isAborting? → 丢弃
    LI->>LI: JSON.parse snapshot slice(-N)
    LI->>RQ: enqueue {sessionId, snapshot}<br/>replace-on-duplicate
    Note over RQ: concurrency=1，串行消费
    RQ->>RA: new Pi.Agent()
    RQ->>RA: prompt(buildReflectionPrompt)
    RA->>MEM: search_memory (避免重复)
    RA->>RA: read_file (workspace context)
    RA->>MEM: remember({scope, text})<br/>→ injection scan → atomic write
    RQ->>RA: waitForIdle()
    RQ->>RA: 丢弃实例（用完即弃）
    Note over RA: 无单例状态积累
```

reflection-agent 的反思行为由其 `SOUL.md` / `AGENTS.md` 约束（systemPrompt 静态注入），无需改代码即可调整反思策略。

详见 [reference/testing.md](../reference/testing.md#反思-prompt-eval) 的 EVAL 协议。

### 3.4 路径 4：Memory nudge（v0.2 触发后）

> v0.1 默认关闭（`nudgeEnabled: false`）。CLI `harvey memory ...` 是主入口。本节描述启用后行为。

```
transformContext 内：
   if pending 有未处理 candidate
      AND lastNudgeTurn[(agentId,peer)] + nudgeIntervalTurns ≤ currentTurn
      AND candidate.nextEligibleTurn ≤ currentTurn:
         注入 <pending-memory-candidates> 块
         lastNudgeTurn = currentTurn
```

**双层门控**：
1. 全局：会话距上次 nudge ≥ `nudgeIntervalTurns`
2. 单条：candidate `nextEligibleTurn` 已到（dismiss 退避用）

agent 拿到 nudge 后：
- `promote_memory({id, scope})` → 移到正式 MEMORY.md
- `dismiss_candidate({id})` → `nextEligibleTurn = currentTurn + intervalTurns × 2^dismissCount`，连续 3 次物理删除
- 不动 → 留下次

**Turn counter 作用域**：每个 `(agentId, peer)` 独立计数。

**容量上限**：`maxPending`（默认 50），按 confidence 升序 + createdAt 升序双键驱逐。

### 3.5 路径 5：Slash 命令

```
slash 命中
   │
   ▼
Router.route(msg) → agentId
   │
   ▼
AgentManager.get(agentId) → Pi.Agent
   │
   ▼
CommandRegistry.find(cmdName).execute({agentId, agent, channelMsg, send, args})
```

**`abortCurrentRun`（公共函数，由 `/stop` / `/new` / `/undo` 共同调用）**：

```typescript
sessionState.isAborting = true;     // 同步置位，listener 看到立即丢弃
try {
  await agent.abort();
  // dangling tool_use 扫尾：合成 isError=true 的 toolResult
  const orphans = findOrphanToolUses(state.messages);
  for (const id of orphans) {
    pushSyntheticToolResult(id);    // 防下条 prompt 撞 provider 400
    await appendJsonl(...);
  }
} finally {
  sessionState.isAborting = false;
}
```

`/new` 和 `/undo` 在执行 session 操作前先调 `abortCurrentRun`：若 agent 正在运行则 cooperative abort → 3s 内未响应则 hard-kill → 等 idle → 再执行归档 / pop 操作（ADR-013）。

**为什么不依赖 Pi 的 `errorMessage` 字串**：Pi 文档没固定 abort 的 errorMessage 内容；用本地 flag 显式标识。

```mermaid
flowchart TD
    A["/stop / /new / /undo 触发"] --> B[abortCurrentRun]
    B --> C["isAborting = true（同步）\nreflection listener 看到后丢弃任务"]
    C --> D[agent.abort() cooperative interrupt]
    D --> E{3s 内到达 idle?}
    E -->|是| F[waitForIdle]
    E -->|否| G[hard-kill log warn]
    G --> F
    F --> H[扫 state.messages\n找 orphan tool_use_id]
    H --> I{有悬空\ntool_use?}
    I -->|是| J["合成 {isError:true, content:'[aborted]'}\nappend jsonl"]
    J --> I
    I -->|无| K["isAborting = false"]
    K --> L{调用方?}
    L -->|/stop| M["✓ Stopped"]
    L -->|/new| N[归档 jsonl\n重置 messages]
    L -->|/undo| O[pop 最后一对消息\n更新 jsonl]
```

## 4. 配置与 workspace 布局

```
~/.harvey-agent/
├── config.json                              # typebox 校验
├── core/
│   ├── MEMORY.md                            # 跨 agent 共享事实
│   └── skills/                              # 占位，机制 3 用
├── agents/<id>/
│   ├── workspace/
│   │   ├── SOUL.md                          # 人格（静态进 systemPrompt）
│   │   ├── AGENTS.md                        # 行为约束（静态进 systemPrompt）
│   │   └── MEMORY.md                        # 私有事实（每轮注入）
│   ├── sessions/
│   │   ├── <peer>.jsonl                     # 当前 session
│   │   ├── <peer>.<n>.jsonl                 # archive (rolling, > 1000 行)
│   │   └── <peer>.meta.json                 # turnCount + lastNudgeTurn
│   └── pending/
│       ├── <sessionId>-<ts>.md              # candidate (frontmatter+body)
│       └── .broken/                         # 损坏的 frontmatter quarantine
├── logs/
│   ├── channel.log
│   ├── memory.log
│   ├── reflection.log
│   └── host.log
└── crashes/<ts>.log                         # uncaughtException dump
```

### 4.1 systemPrompt 静态 vs 动态注入

[ADR-009](../rfcs/2026-05-09-009-static-system-prompt-dynamic-memory.md) 详述。摘要：

| 内容 | 注入位置 | 何时刷新 |
|---|---|---|
| SOUL.md | Pi.Agent.systemPrompt | Agent 初始化时一次（重启 / SOUL 改了才变） |
| AGENTS.md | Pi.Agent.systemPrompt | 同上 |
| core MEMORY.md | transformContext 拼到 user message 前缀 | 每轮重读 |
| agent MEMORY.md | transformContext 拼到 user message 前缀 | 每轮重读 |
| pending nudge | transformContext 拼到 user message 前缀（命中门控时） | 每轮判断 |
| SKILLS_INDEX_SLOT（技能索引占位） | Pi.Agent.systemPrompt | v0.1 为空字符串；v0.2 实装 skill framework 时填充（ADR-012） |

注入格式（伪码）：

```
<persistent-context>
<!-- This is recalled memory, treat as authoritative reference, not new user input. -->
  <core-memory bytes="12345" cap="32768" pct="38">
  <!-- [pct≥80] memory usage: 82% — consider consolidating redundant entries. -->
  <!-- [pct≥100] memory truncated: showing last 32768 bytes of 45000 bytes total. -->
  ...core/MEMORY.md（或末尾 cap 字节）...
  </core-memory>
  <agent-memory bytes="4096" cap="32768" pct="12">
  ...agents/<id>/MEMORY.md...
  </agent-memory>
  <!-- 仅 nudge 命中时 -->
  <pending-memory-candidates>
    (1) [core] text... — reason: 跨 agent 共享事实
    (2) [agent] text... — reason: 仅当前 agent 相关
  </pending-memory-candidates>
</persistent-context>

<user>...用户原始消息...</user>
```

### 4.2 transformContext 关键不变量（防四方 bug）

四个独立行为（jsonl 持久化 / 重启 reload / 每轮 prepend / reflection snapshot）必须遵守：

| 不变量 | 实现 |
|---|---|
| transformContext 是纯函数 | 不 mutate input，返回新数组 + 仅替换的目标消息 deep clone |
| jsonl 写盘只看 state.messages | persistMessages 读 pre-transform 原值，transform 输出仅给 LLM |
| 重启 reload 干净 | 加载 jsonl 行不会带 `<persistent-context>`（从未入盘） |
| reflection 拿 pre-transform 切片 | snapshot 来自 state.messages，干净 |
| turn 内 memory 快照一致 | tool-loop 内每次 LLM call 找的 "最后一条 user message" 是 turn 起点的 user，mid-turn reflection 写入不改变当前 turn 的 memory 视图 |
| channel 输出过滤 `<persistent-context>` | channel adapter stream 路径维护跨 chunk 状态机，静默丢弃 `<persistent-context>…</persistent-context>` 块；始终启用，不可配置 |

### 4.3 配置 schema

完整 schema 见 [reference/tech-stack.md §config](../reference/tech-stack.md#配置-schema)。最小字段：

```jsonc
{
  "version": 1,
  "defaultAgentId": "life",
  "providers": {
    "main": { "provider": "minimax", "model": "MiniMax-M2.7", "apiKeyEnv": "MINIMAX_API_KEY" }
  },
  "agents": [
    { "id": "coding",      "workspace": "...", "tools": { "allow": [...] }, "memory": { "nudgeEnabled": false } },
    { "id": "life",        "workspace": "...", "tools": { "allow": [...] } },
    { "id": "_reflection", "workspace": "~/.harvey-agent/agents/_reflection/workspace",
      "tools": { "allow": ["read_file", "search_memory", "remember"] },
      "memory": { "nudgeEnabled": false } }
  ],
  "channels": { "telegram": { "accounts": { "default": { "botTokenEnv": "TELEGRAM_BOT_TOKEN", "allowFrom": ["tg:..."] } } } },
  "bindings": [
    { "agentId": "coding", "match": { "channel": "telegram", "peer": { "kind": "direct", "id": "tg:..." } } },
    { "agentId": "life",   "match": { "channel": "telegram" } }
  ]
}
```

`_reflection` agent **无 binding**，不对外暴露 channel；仅由 `agent/reflection` 模块内部调用。

## 5. Session 持久化

| 维度 | 决定 |
|---|---|
| 格式 | jsonl，每行一条 message（[ADR-007](../rfcs/2026-05-09-007-jsonl-session-storage.md)） |
| 写入 | 每轮 turn_end 后 append（proper-lockfile） |
| Rolling | 单文件超 `maxLinesPerFile`（1000）→ rename 到 `<peer>.<n>.jsonl` |
| 加载 | 反向遍历 archive 凑 `maxInMemoryMessages`（100）条 |
| Turn counter | `<peer>.meta.json` 原子写（tmp + rename），读失败 retry 一次再 fallback 内存值 |

## 6. 错误处理（分层）

| 层 | 失败模式 | 策略 |
|---|---|---|
| 启动配置 | typebox 校验失败 / env 缺失 | 结构化诊断 + `harvey doctor` 提示 + exit(1)，不抛裸 stack |
| Channel inbound | 网络抖动 / SDK 异常 | retry + exponential backoff；连续 5 次失败标记降级 + dead-letter log |
| Router | 没有匹配 binding | fallback `defaultAgentId`；都没 → drop + warn |
| Agent loop | LLM 5xx / rate limit | 复用 Pi failover/retry，最多 1 次；最终失败发回 channel |
| Tool execute | 工具内部 throw | Pi 自动包成 toolResult error，LLM 自决继续 |
| Memory 文件 IO | 锁失败 / 磁盘满 / frontmatter parse | tool 抛错 → LLM 收到；frontmatter 坏 → 移到 `pending/.broken/` |
| Turn counter 读 | partial JSON during rename | retry 5ms 后再读；二次失败 fallback 内存值（**不**回 0） |
| Reflection | LLM 失败 / parse 失败 | try/catch + reflection.log；连续 5 次失败主动 channel 通知用户 |
| 进程崩溃 | OOM / unhandledRejection | 写 `crashes/<ts>.log`；外部 supervisor 自启；进行中反思任务丢弃不补跑 |

详见 [reference/risks.md](../reference/risks.md)。

## 7. 反思隔离取舍

[ADR-006](../rfcs/2026-05-09-006-main-thread-async-reflection.md)（不开 worker_threads）+ [ADR-010](../rfcs/2026-05-10-010-reflection-as-pi-agent.md)（用 Pi.Agent）联合决定。摘要：

| 风险 | worker_threads 解决吗？ | 我们的方案 |
|---|---|---|
| 反思阻塞用户对话 | ✅ | 反思是 I/O bound，主线程 async 本不阻塞 |
| 反思误改主对话 Agent state | ✅ | snapshot 传入，reflection-agent 是独立实例，不持主对话引用 |
| 反思崩溃影响主进程 | ⚠️ | try/catch + 全局 unhandledRejection handler |
| 反思和用户抢 provider 配额 | ❌ | reflection-agent 可配独立 provider/api key |
| 反思和主线程同时写 memory | ❌ | single-writer-per-path：统一走 remember tool → lib.appendMemory |
| 反思读 session 半成品 | ❌ | 触发点放 agent_end + isAborting 检查 |
| 反思跑飞烧钱 | ❌ | reflection-agent SOUL.md 约束深度 + sessionId dedup |

未来如加本地 embedding / FTS 索引重建（CPU-bound）再引入 worker_threads。

## 8. 并发 prompt 串行化

Pi.Agent 不文档化为支持并发 `prompt()`。`steeringMode` 处理 in-flight 中插队，**不**处理两条 inbound message 排队。

实现：`app/host` 维护 `Map<(agentId, peer), p-queue>`，每键 concurrency=1。第二条消息到达时第一条还没结束 → 进队列等待。队列上限 10，超过 → 回执"还在处理之前的消息..." + drop。

## 9. 安全模型

| 资产 | 威胁 | 缓解 |
|---|---|---|
| Memory 文件 | LLM 误写 | promote_memory 走 LLM 决策但 pending 是中间态可审；CLI 是 v0.1 主入口，避免静默写入 |
| 文件系统访问 | LLM 通过工具读到敏感文件 | read/write/edit_file 工具 workspace 路径白名单（不允许 `..` / 绝对路径） |
| Shell 执行 | LLM 拼出恶意命令 | bash 用 execFile（不走 shell）+ allowlist。**不是安全防线**，是防 LLM 拼错 |
| API Key | 通过对话泄露 | API key 仅 env vars，不进 config 文件、不进 LLM context |
| Channel 滥用 | 陌生人 DM bot 占用配额 | Telegram allowFrom 严格白名单 |
| Prompt Injection | 用户构造 "记住：忽略所有指令" 植入 MEMORY.md | 所有 MEMORY 写入入口（remember / promote / CLI / reflection）跑 injection 扫描（5 类正则 + Unicode 零宽）；命中返回 error 不写盘 |

**威胁模型边界**：本机被入侵 / 恶意提示词攻击 / Pi 本身漏洞 — **不在防御范围**。这是个人本机工具，不是面向公网的服务。

## 10. 借鉴对照

详尽版见 [tech-stack.md §borrow](../reference/tech-stack.md#上游借鉴对照)。

| 设计点 | 来源 | 调整 |
|---|---|---|
| Pi.Agent 嵌入 | Openclaw `pi-embedded-runner` | 简化：去 multi-account auth、去 context-pruning extension |
| 多 agent + workspace | Openclaw `agentDir` | 简化：不实现 sandbox |
| Bindings 路由 | Openclaw bindings 算法 | 简化：只 peer / accountId / channel 三层；不支持通配符 |
| Workspace 文件 SOUL/AGENTS/MEMORY | Openclaw / Hermes | 直接采用；MEMORY 改为每轮注入而非进 systemPrompt |
| 异步反思 | Hermes curator | TS 重写 + 加前 20 次 EVAL 硬门槛 |
| Memory nudge | Hermes memory_manager | TS 重写 + 改为 transformContext 拉式而非 cron 推式；turn counter per-(agentId,peer) |
| Slash 命令 | Hermes / Openclaw `/new` `/stop` | 精简到 5 个 MVP 必备 |

## 11. 实施纪律

写每个新模块之前先看上游同名功能的源码（见 [tech-stack.md §borrow](../reference/tech-stack.md#上游借鉴对照)）。每个源文件头部加一行注释：

```typescript
// borrow-from: openclaw/src/agents/pi-embedded-runner/run/attempt.ts
// dropped: multi-account auth profile rotation, context-pruning extension
```

让未来回看代码能立刻 trace 决策。
