# harvey-agent MVP 设计

- 日期：2026-05-09
- 状态：待评审（独立 review 后进入实现）
- 作者：harveyzhang96 + Claude
- 依据：基于 Pi-coding-agent，借鉴 Openclaw 多 agent / channel 架构、Hermes 自我学习哲学

---

## 1. 顶层架构

`harvey-agent` 是一个 **Node 单进程** 的个人多 agent 系统。所有 agent、所有 channel adapter、所有反思任务在同一进程内运行；agent 之间通过 binding 隔离 workspace 和 session。

```
                   ┌─────────────────────────────────────┐
                   │   harvey-agent (单 Node 进程)        │
                   │                                     │
  Telegram ──┐     │  ┌─────────────┐                    │
  Discord ───┼──▶ Channel Layer                          │
  飞书   ───┘     │  └──────┬──────┘                     │
                   │         │ ChannelMessage             │
                   │         ▼                            │
                   │     Router (bindings) → agentId      │
                   │         │                            │
                   │         ▼                            │
                   │  ┌─────────────────┐                 │
                   │  │  Agent Manager  │ → Pi.Agent      │
                   │  └────────┬────────┘                 │
                   │           │                          │
                   │   slash? ─┼─ yes → Command Registry  │
                   │           │              │           │
                   │           │ no           ▼           │
                   │           │       (operates on agent)│
                   │           ▼                          │
                   │           │                          │
                   │     Agent[coding] / Agent[life] / .. │
                   │       (各持独立 workspace + sessions)│
                   │           │                          │
                   │     agent_end events                 │
                   │           │                          │
                   │           ▼                          │
                   │  p-queue (concurrency=1)             │
                   │           │                          │
                   │           ▼                          │
                   │  Reflection task (主线程 async)      │
                   └─────────────────────────────────────┘
                              │
                              ▼
              ┌──────────────────────────────────┐
              │  ~/.harvey-agent/                │
              │   ├── config.json                │
              │   ├── core/                      │
              │   │    ├── MEMORY.md             │
              │   │    └── skills/  (留空，机制 3 用)
              │   └── agents/<id>/               │
              │        ├── workspace/            │
              │        │    ├── AGENTS.md        │
              │        │    ├── SOUL.md          │
              │        │    └── MEMORY.md        │
              │        ├── sessions/<peer>.jsonl │
              │        └── pending/<sid>-<ts>.md │
              └──────────────────────────────────┘
```

### 关键约束

- Pi 作为 npm 依赖只读消费（`@earendil-works/pi-agent-core`、`@earendil-works/pi-ai`），**禁止修改 Pi 源码**
- 文件系统是唯一权威数据源（重启后从文件恢复 agent state）
- 反思任务跑在主线程异步队列里，不开 worker_threads（详见 §3.7）

---

## 2. 组件划分

monorepo（npm workspaces，仿 Pi 结构）。**MVP 用 3 包**，每包内部按子目录承接 7 个职责单元；达到拆分信号时再切到 8 包。

```
harvey-agent/
├── package.json
└── packages/
    ├── lib/        # 纯逻辑层，不依赖 Pi/不做 IO
    │   ├── types/         # AgentConfig, Binding, ChannelMessage, CommandContext, Candidate
    │   ├── paths/         # 路径常量、~/.harvey-agent/* 解析
    │   ├── config/        # typebox schema + 校验
    │   ├── router/        # bindings 解析（most-specific-wins）
    │   └── memory/        # core+agent MEMORY.md 读写、pending/ CRUD、nudge 门控、文件锁
    ├── agent/      # Pi 耦合层
    │   ├── runtime/       # createAgent(config) → Pi.Agent，tools/hooks 装配
    │   ├── tools/         # read/write/edit/bash/remember/promote/dismiss/search 实装
    │   ├── commands/      # /help /stop /new /rename /undo handler
    │   └── reflection/    # p-queue + dedup + token cap + LLM 调用
    └── app/        # IO + 进程入口
        ├── channels/      # Channel 接口；telegram（telegraf SDK）；discord/feishu stub
        ├── host/          # 装配、生命周期、CLI
        └── bin/           # harvey / harvey-doctor 可执行
```

### 包职责

| 包 | 做什么 | 对外接口 | 依赖 |
|---|---|---|---|
| `lib` | 类型、路径、config schema、router、memory（读写 MEMORY.md + pending/ CRUD + nudge 门控） | `loadMemory`, `injectIntoContext`, `recordCandidate`, `listPending`, `promote`, `dismiss`, `route(msg)→agentId` | 仅标准库 + typebox + proper-lockfile |
| `agent` | Pi 集成、tools 实装、slash command handlers、异步反思 | `createAgent(config)→Pi.Agent`, `enqueueReflection(snapshot)`, `commandRegistry` | `lib`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai` |
| `app` | Channel adapters、host 装配、CLI | bin: `harvey start`, `harvey doctor` | 全部 + `telegraf` |

### 关键边界

1. **`agent` 是唯一直接 import Pi 的地方**——`lib` 与 `app` 都不知道 Pi 存在。Pi 升级影响面锁在 `agent` 包内。
2. **`lib/memory` 写入纪律**：用户态 MEMORY.md 只能由 `agent/tools/remember.ts` 调用 `lib.appendMemory()` 写；反思产物只能由 `agent/reflection` 调用 `lib.recordCandidate()` 写到 `pending/`。两条路径文件路径互不重叠。
3. **`agent/reflection` 不持有 `Pi.Agent` 引用**——只接收 structuredClone 的 message snapshot，不能误改主线程状态。
4. **`agent/commands` 不依赖任何具体 channel**——`app/channels` 负责 `/` 前缀检测和 `setMyCommands` 注册，handler 全在 `agent/commands`。

### 何时拆为 8 包

仅在出现以下任一信号时考虑：

- **memory 后端要换**（jsonl → SQLite/FTS）→ 把 `lib/memory` 拆出独立包，便于隔离迁移
- **channel 适配团队化分人维护** → `app/channels` 拆出，每 channel 独立包独立 release
- **reflection 要发独立 npm**（被其他项目复用）→ `agent/reflection` 拆出
- **router/commands 被外部消费** → 同上

未触发任何信号前，3 包是默认结构。

---

## 3. 数据流与时序

### 3.1 路径 1：用户消息 → agent 回复

```
TelegramChannel.on('message')
   │
   ▼
ChannelMessage{channel, accountId, peer, text, attachments}
   │
   ├─ slash intercept: text.startsWith('/') && command 存在？
   │     yes → 走路径 5
   │     no  → 继续
   ▼
Router.route(msg) → agentId
   │
   ▼
AgentManager.get(agentId) → Pi.Agent
   │
   ▼
agent.prompt(text, attachments)
   │
   ├─ transformContext 钩子触发（**每轮重读，不缓存**）：
   │     1. 读 core/MEMORY.md
   │     2. 读 agents/<id>/MEMORY.md
   │     3. 读 agents/<id>/pending/ 最近 N 条 candidate（如果该 (agentId,peer) 自上次 nudge 已过 ≥ N 轮）
   │     4. 拼成 <persistent-context>...</persistent-context> 块**作为 user message 的前缀注入**（不写入 systemPrompt 字段——systemPrompt 在 Agent 初始化时只设 SOUL+AGENTS，运行时不变）
   │     5. 这意味着 `remember` tool 写完 MEMORY.md 后，**下一轮**就能读到
   │
   ├─ LLM stream → tools execute → ...
   ▼
Channel.send(peer, chunks)   (按 chunk size 边出边发)
```

### 3.2 路径 2：用户说"记住 X" → 同步 memory 写

```
LLM 决定调用 remember({scope: "agent" | "core", text: "..."})
   │
   ▼ pi-agent-core 触发 tool execute
remember tool:
   1. proper-lockfile 文件锁
   2. append 到目标 MEMORY.md
   3. 返回 toolResult
```

### 3.3 路径 3：agent_end → 异步反思

```
agent_end fires
   │
   ▼ agent.waitForIdle() settle 后
   │
ReflectionQueue.enqueue({
   agentId,
   sessionId,
   messageSnapshot: structuredClone(最近 N 条),
   dedupKey: sessionId + lastMessageTimestamp,
})
   │
   ▼ p-queue concurrency=1
   ▼ token budget capped (config.reflection.tokenBudgetPerTask)
LLM call (固定 prompt：「分析这段对话，列出 ≤5 条值得记的事实/偏好/教训，每条 ≤80 字，输出 JSON」)
   │
   ▼
candidates: [{text, type: "fact"|"preference"|"failure", confidence}]
   │
   ▼
写入 agents/<id>/pending/<sessionId>-<ts>.md
   │
   ├─ 失败：catch + 日志
   └─ 成功：done（不会主动通知 agent）
```

### 3.4 路径 4：Memory nudge → user 决定收编

不开独立定时器。沿用路径 1 的 transformContext：

```
transformContext 内：
   if pending/ 有未处理 candidate
      AND lastNudgeTurn[(agentId,peer)] + nudgeIntervalTurns ≤ currentTurn[(agentId,peer)]
      AND candidate.nextEligibleTurn ≤ currentTurn[(agentId,peer)]：
         附加 <pending-memory-candidates>
           (1) "用户上周提到偏好夜间深度工作"
           (2) "上次 telegram bot 配置失败因 webhook 协议..."
           请用 promote_memory 或 dismiss_candidate 处理
         </pending-memory-candidates>
         lastNudgeTurn[(agentId,peer)] = currentTurn[(agentId,peer)]
```

**Turn counter 作用域**：每个 `(agentId, peer)` 独立计数，存于 `agents/<id>/sessions/<peer>.meta.json` 的 `turnCount` 字段，每次 `agent_end` 自增 1。多个 peer 与同一 agent 对话互不打扰彼此的 nudge 节奏。

**nudge 门控的两道闸**：
1. 全局闸：该会话距上次任意 nudge ≥ `nudgeIntervalTurns`
2. 单条闸：该 candidate 的 `nextEligibleTurn` 已到（dismiss 退避用）

agent 拿到 nudge 后，下一轮中可能调用：
- `promote_memory({id, scope: "agent"|"core"})` → 从 pending/ 移到正式 MEMORY.md
- `dismiss_candidate({id})` → candidate 退避：`nextEligibleTurn = currentTurn + nudgeIntervalTurns * 2^dismissCount`，`dismissCount += 1`。连续被 dismiss 3 次后从 pending/ 物理删除
- 不调用 → candidate 留着，下一个 `nudgeIntervalTurns` 周期再次出现

**pending/ 容量上限**：`config.memory.maxPending`（默认 50）。超过时按 `createdAt` 升序丢弃最老的，写入 `~/.harvey-agent/logs/memory.log` warn 一行（含 agentId、被丢弃的 candidate id、当前 pending 数）。这保证用户长期不 curate 时磁盘和 nudge 噪声都有界。

### 3.5 路径 5：Slash 命令

```
slash intercept 命中
   │
   ▼
Router.route(msg) → agentId  (slash 命令仍走 router，作用在该 peer 绑定的 agent)
   │
   ▼
AgentManager.get(agentId) → Pi.Agent
   │
   ▼
CommandRegistry.find(cmdName).execute({agentId, agent, channelMsg, send, args})
   │
   ▼
快速回执 send("✓ session reset") 等
```

**`/stop` 后续语义**：调用 `agent.abort()` 后，下一条 inbound message **走正常 prompt() 路径**（不是 continue）。如果中断时 `state.messages` 留下了部分 assistant 消息，runtime 保留——LLM 下一轮能看到自己说了一半的内容，体验上略奇怪但对个人 agent 可接受；用户可用 `/undo` 清理。**不在 MVP 做自动半消息修复**。

### 3.6 Session 持久化

每个 turn 结束后，整个 message 数组完整写入 `agents/<id>/sessions/<peer>.jsonl`（追加模式，每行一个 message）。重启时按 sessionId 加载最近 `config.session.maxInMemoryMessages` 条还原 `agent.state.messages`。

**Rolling 策略**：单文件超过 `config.session.maxLinesPerFile`（默认 1000 行）时滚到 `<peer>.1.jsonl`、`<peer>.2.jsonl`……重启加载逻辑反向遍历 archive：先读最新 `<peer>.jsonl` 到尾，不够 K 条再读上一个 archive，直到凑齐 `maxInMemoryMessages` 或 archive 用完。这样长期使用（>1000 msgs/peer）的启动时间不退化。

MVP 用 jsonl，不用 SQLite。FTS 留到机制 4。

### 3.7 反思隔离的设计取舍

不用 worker_threads，原因：

| 风险 | worker_threads 解决吗 | 我们的方案 |
|---|---|---|
| 反思 LLM call 阻塞用户对话 | ✅ | I/O bound 任务主线程异步即可，本来不会阻塞 |
| 反思误改主线程 Agent state | ✅ | structuredClone 切片传递，不持引用 |
| 反思崩溃影响主进程 | ⚠️ partial | try/catch + 全局 unhandledRejection handler |
| 反思和用户对话抢 provider 配额 | ❌ | config 允许给 reflection 配独立 provider/api key |
| 反思和主线程同时写同一 memory 文件 | ❌ | single-writer-per-path：用户态 MEMORY.md 只主线程写，反思只写 pending/ |
| 反思读到 session 半成品 | ❌ | 触发点放 `agent_end` 之后 + `waitForIdle()` 之后 |
| 反思 prompt 跑飞→静默烧钱 | ❌ | 每任务 token budget cap + sessionId dedup |

未来如加本地 embedding / FTS 索引重建等 CPU heavy 任务，再引入 worker_threads。

### 3.8 Candidate 文件格式

`agents/<id>/pending/<sessionId>-<ts>.md` 用 frontmatter + body：

```markdown
---
id: <uuid v4>
text: <≤80 字 string，body 也是这个内容方便人编辑>
type: fact | preference | failure
confidence: <0-1 float>
createdAt: <ISO 8601>
sourceSessionId: <string>
nextEligibleTurn: <int>          # 见 §3.4
dismissCount: <int>              # 0 起步
---

<text 同上，markdown body 形式，方便人直接编辑校正>
```

Promotion 时：把 body 文本（不是 frontmatter）追加到目标 MEMORY.md，pending 文件删除。Dismiss 时：仅更新 frontmatter 字段，文件原地保留。物理删除条件：`dismissCount ≥ 3` 或被 maxPending 容量驱逐。

---

## 4. 配置 schema

文件位置：`~/.harvey-agent/config.json`，项目仓里放 `config.example.json`。
格式：JSON（注释靠同名 .md 文档）。
校验：`typebox`（Pi 已依赖），启动时校验失败立即退出。

```jsonc
{
  "version": 1,
  "providers": {
    "main":       { "provider": "anthropic", "model": "claude-sonnet-4-6", "apiKeyEnv": "ANTHROPIC_API_KEY" },
    "reflection": { "provider": "anthropic", "model": "claude-haiku-4-5", "apiKeyEnv": "ANTHROPIC_API_KEY" }
  },
  "agents": [
    {
      "id": "coding",
      "workspace": "~/.harvey-agent/agents/coding/workspace",
      "tools": {
        "allow": ["read_file","write_file","edit_file","bash","remember","promote_memory","dismiss_candidate","search_memory"],
        "bash": { "allow": ["ls","cat","grep","rg","git status","git diff","git log","npm test","npx tsx"] }
      },
      "memory": { "nudgeIntervalTurns": 10, "maxPendingShown": 5, "maxPending": 50 },
      "session": { "maxInMemoryMessages": 100, "maxLinesPerFile": 1000 },
      "steering": { "mode": "one-at-a-time", "followUpMode": "one-at-a-time" }
    },
    {
      "id": "life",
      "workspace": "~/.harvey-agent/agents/life/workspace",
      "tools": { "allow": ["read_file","write_file","remember","promote_memory","dismiss_candidate","search_memory"] }
    }
  ],
  "channels": {
    "telegram": {
      "accounts": {
        "default": { "botTokenEnv": "TELEGRAM_BOT_TOKEN", "allowFrom": ["tg:123456789"] }
      }
    }
  },
  "bindings": [
    { "agentId": "coding", "match": { "channel": "telegram", "accountId": "default", "peer": { "kind": "direct", "id": "tg:123456789" } } },
    { "agentId": "life",   "match": { "channel": "telegram", "accountId": "default" } }
  ],
  "reflection": {
    "enabled": true,
    "tokenBudgetPerTask": 4000,
    "queueConcurrency": 1
  }
}
```

### Bindings 通配符策略（MVP）

- **不支持** `accountId: "*"`、`peer.id: "*"` 等通配字符串。需要 channel 级 fallback 时，用"省略 peer 字段"的 binding 表达（如示例中 `life` agent 的 binding，匹配 telegram/default 账号下任意未被前面 binding 命中的 peer）
- 路由优先级：`peer 精确 > accountId 精确 > 仅 channel 匹配`，同优先级下 config 数组顺序在前者胜
- 全无匹配且 config 顶层未设 `defaultAgentId`：drop + warn log，不进 agent

### Workspace 标准文件（仿 Openclaw）

```
agents/<id>/workspace/
├── AGENTS.md   # 该 agent 的工作准则（system 行为约束）
├── SOUL.md     # 该 agent 的人格设定（说话风格、价值偏好）
└── MEMORY.md   # 该 agent 私有的事实/偏好（运行时 append）
```

`core/MEMORY.md` 是跨 agent 共享的事实层。

### 静态 systemPrompt vs 动态注入（重要）

为了让 `remember` tool 写完文件能在**下一轮**就生效，记忆**不放进** Pi.Agent 的 `systemPrompt` 字段（那个字段一次性设定、运行时不变）。分工：

| 内容 | 注入位置 | 何时刷新 |
|---|---|---|
| SOUL.md（人格） | Pi.Agent.systemPrompt | Agent 初始化时一次（重启或 SOUL 修改才变） |
| AGENTS.md（行为约束） | Pi.Agent.systemPrompt | 同上 |
| core MEMORY.md（共享事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| agent MEMORY.md（私有事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| pending candidate nudge | transformContext 拼到 user message 前缀（命中门控时） | **每轮**判断是否注入 |

注入格式（伪码）：

```
<persistent-context>
  <core-memory>...core/MEMORY.md 全文...</core-memory>
  <agent-memory>...agents/<id>/MEMORY.md 全文...</agent-memory>
  <!-- 若命中 nudge 门控才出现 -->
  <pending-memory-candidates>
    (1) text...
    (2) text...
  </pending-memory-candidates>
</persistent-context>

<user>...用户原始消息...</user>
```

合并到 `user` role 的 message content 前缀，不创建额外 message。这避免污染 Pi 的 message 数组结构。

---

## 5. MVP Tool 集

| Tool | 状态 | 说明 |
|---|---|---|
| `read_file(path)` | MVP | workspace 路径白名单 |
| `write_file(path, content)` | MVP | workspace 路径白名单 |
| `edit_file(path, oldStr, newStr)` | MVP | workspace 路径白名单 |
| `bash(cmd)` | MVP，allowlist 模式 | 借鉴 Openclaw `tools.allow`。匹配规则：用 `cmd.split(' ')[0]` 取首个 token 与 `tools.bash.allow` 比对（也支持完整前缀串 `git status`）。未命中时 **`throw new Error("Command not in allowlist: <cmd>. Allowed: <list>")`**——按 Pi 约定让 toolResult 标记 isError=true，由 LLM 决定下一步（通常是告知用户并放弃）。**不要**返回带错误内容的成功 toolResult |
| `remember(scope, text)` | MVP | scope ∈ {"agent", "core"}，落对应 MEMORY.md |
| `promote_memory(id, scope)` | MVP | 从 pending/ 提升到正式 MEMORY.md |
| `dismiss_candidate(id)` | MVP | 删除 pending/ 中的 candidate |
| `search_memory(query)` | MVP | grep -r 实现，未来换 FTS |
| `web_search` | 非 MVP | 后续接 MCP server |
| `delegate_to_agent` | 非 MVP，接口预留 | 单 agent 跑顺再加 |

---

## 6. Slash 命令

文件位置：`packages/commands/`。每个 channel 适配层在 inbound 路径检测 `/` 前缀并先于 router 处理。

### 6.1 命令集

| 命令 | 阶段 | 行为 |
|---|---|---|
| `/help` | 1 | 列出已注册命令及说明 |
| `/stop` | 1 | 调用 `agent.abort()` |
| `/new` | 3 | 归档当前 sessions/<peer>.jsonl → 重置 `agent.state.messages` |
| `/rename <name>` | 3 | sessions/<peer>.jsonl → sessions/<name>.jsonl，更新 session pointer |
| `/undo` | 3 | pop 最后一对 user+assistant 消息 + 从 jsonl 删除 |

### 6.2 解析规则

- `/cmd args...`：按首个空格切，args 为剩余字符串（不再切）
- 大小写不敏感（toLowerCase 后匹配）
- 未识别命令：回复 `Unknown command. /help to list.`，**不进 agent**
- 注册：Telegram 启动时调 `setMyCommands` API；其他 channel stub 各自实现

### 6.3 接口

```typescript
type CommandContext = {
  agentId: string;
  agent: Agent;
  channelMsg: ChannelMessage;
  send: (text: string) => Promise<void>;
  args: string;
};

interface SlashCommand {
  name: string;
  description: string;
  execute(ctx: CommandContext): Promise<void>;
}
```

---

## 7. 错误处理

| 层 | 失败模式 | 策略 |
|---|---|---|
| 启动配置 | typebox 校验失败 / 必需 env 缺失 / 路径不存在 | 打印结构化诊断（出错字段路径 + 期望 + 实际 + 修复建议）+ 提示 `harvey doctor` + `process.exit(1)`。**不抛裸 stack** |
| Channel inbound | 网络抖动、SDK 异常 | retry + exponential backoff；连续 5 次失败标记 channel 降级，写 dead-letter 日志（`~/.harvey-agent/logs/channel.log`） |
| Router | 没有匹配 binding | fallback 到 `defaultAgentId`；未配也没 default → drop + warn log |
| Agent loop | LLM 5xx / rate limit | 复用 Pi failover/retry，最多 1 次；最终失败发回 channel 给用户 |
| Tool execute | 工具内部 throw | Pi 自动包成 toolResult error，LLM 自决继续 |
| Memory 文件 IO | 锁失败 / 磁盘满 / 文件损坏 | tool 抛错 → LLM 收到 → 告诉用户；frontmatter parse 失败时 candidate 视作 dismiss=3（物理删除）+ log error |
| Reflection | LLM 失败 / token 超 / parse 失败 | try/catch + 写 `~/.harvey-agent/logs/reflection.log`；丢弃这次反思；连续 5 次失败时**主动给用户一条 channel 通知**："反思任务连续失败，请检查 reflection provider 配置"——避免静默失效（critical gap 修复） |
| 进程崩溃 | OOM / panic / unhandledRejection | 顶层 handler 写 `~/.harvey-agent/crashes/<ts>.log`；进程退出，由外部 supervisor（§12）自启 |
| 进程启动后 | 重启时从 jsonl 加载 session、turn counter 从 `<peer>.meta.json` 加载 | **进行中的 reflection 任务丢失，不补跑**（下次任意 turn 会自然产生新 candidate） |

---

## 8. 测试策略

| 层 | 工具 | 范围 |
|---|---|---|
| 单元 | vitest | 每包 src/ 旁 `*.test.ts`：router 路由、memory 读写、nudge 注入、reflection prompt 拼装、command handler |
| Agent 端到端 | vitest + Pi `faux provider` | 起 Agent，喂消息→验证 transformContext 注入、tool 调用、memory 文件副作用 |
| Channel | vitest + Telegram SDK mock | TelegramChannel 收到 update → ChannelMessage 形状校验 |
| Whole 集成 | vitest + faux provider + temp fs + stub channels | 从 stub channel 注入消息 → assert agent 回复 + memory 文件状态 |
| 手测 | 真实 Telegram bot + Anthropic key | 部署本地，跑一周日常对话验证反思/nudge 实际质量 |

**禁止**：CI 跑真实 LLM call。所有自动化测试用 faux provider。

### 每阶段先列 test case，再写代码

每个实施阶段（§9）的 plan（writing-plans 阶段产出）必须先以"file:line 级别"列出该阶段的全部测试用例（happy + edge + error），让代码和测试同步出生。spec 不在此处枚举具体 case（避免膨胀）；plan 阶段补齐。

**Reflection prompt EVAL（机制 1 验收硬门槛）**

阶段 4 跑通后、合并到阶段 5 之前，必须做一次手工 EVAL：

1. 用真实 Anthropic key 跑 ≥ 20 次完整对话（含工具调用 / 短闲聊 / 长任务 各 ≥ 5 次）
2. 对产出的每个 candidate 按以下评分（每条 0-1）：
   - **准确性**：text 是不是真的从对话出现过的内容？还是 LLM 编的？
   - **类型正确**：fact / preference / failure 分类对吗？
   - **字数合规**：≤ 80 字？
   - **非冗余**：和已有 MEMORY.md 内容重复吗？
3. 通过线：累计平均分 ≥ 0.8 才进阶段 5；未达标先迭代 prompt 再 EVAL
4. EVAL 记录写到 `docs/superpowers/eval/2026-MM-DD-reflection-v1.md`（人工评分 + prompt 版本对比）

不做这一步直接上 nudge，垃圾候选会污染 MEMORY 永久存在。

---

## 9. 分阶段实施

预计总工时：**8-11 天**满负荷工作（各阶段 0.5+2~3+2+1~1.5+1~2+1+0.5 = 8~10.5 天，预留 ~10% buffer）。

### 阶段 0：脚手架（半天）
- npm workspaces 初始化 **3 个包骨架**（lib / agent / app）
- 复刻 Pi 的 tsconfig/biome
- vitest workspace 配置
- `harvey doctor` CLI（验证 node 版本/路径/config schema dry-run）
- 启动失败友好诊断（F2.2）的错误格式化工具
- 直接 `tsx` 跑源码，release 再加 build pipeline

### 阶段 1：单 agent 单 channel 端到端（2-3 天）
- `lib/types`、`lib/paths`、`lib/config`：types、路径常量、typebox schema
- `agent/runtime`：最简 `createAgent(config)`，仅塞 SOUL+AGENTS 到 systemPrompt
- `app/channels/telegram`：基于 **`telegraf` SDK**（不要自卷 Telegram Bot API）做 long-poll inbound + send
- `app/host`：load config → 起 channel → hardcode 单 agent → stream 转发
- jsonl session 持久化（含 `<peer>.meta.json` turn counter）
- `agent/commands` 骨架 + `/help` + `/stop`
- **steering 模式设为 `one-at-a-time`**（用户在 agent 忙时再发，自动排队）

**验收**：能跟一个 hardcoded agent 在 Telegram 对话，session 重启可恢复，发完一句话立刻再发不会丢；`/stop` 能中断流式输出。

### 阶段 2：双层 memory + 基础 tools（2 天）
- `lib/memory`：read 路径（每轮重读 → user message 前缀注入）+ write 路径（remember tool 调用 appendMemory）
- `agent/tools`：`read_file` / `write_file` / `edit_file`（workspace 白名单）、`bash`（allowlist + throw 形式）、`remember`、`search_memory`
- 文件锁用 `proper-lockfile`

**验收**：用户在对话里说"记住我喜欢 X"，**同一会话下一轮**就能在 persistent-context 看到（不必重启）；bash 不在 allowlist 时 LLM 收到 toolResult error 并告知用户。

### 阶段 3：多 agent + router + 会话命令（1-1.5 天）
- `lib/router`：bindings 解析，peer > accountId > channel-default 三层
- `app/host`：单 agent → AgentManager（lazy init + 缓存）
- channel allowlist 在 channel 层强制（消息进 router 前过滤）
- `/new` + `/rename` + `/undo`

**验收**：config 写两个 agent，两个 peer 路由到不同 agent 不串；turn counter per-(agentId,peer) 独立；slash 命令能正常控制 session。

### 阶段 4：异步反思（机制 1）（1-2 天）
- `agent/reflection`：p-queue（concurrency=1） + dedup + token budget cap
- `agent_end` 订阅 + `waitForIdle()` 等齐 + structuredClone 切片
- 反思 prompt 初版（手写）
- candidate frontmatter+body 文件格式（§3.8）落盘
- pending/ 容量上限（maxPending=50）+ 容量驱逐逻辑
- Reflection 连续失败检测（5 次）→ 主动 channel 通知

**验收 1（功能）**：每次完整 turn 结束后 `pending/` 长出 candidate 文件，frontmatter 字段齐全。

**验收 2（质量门槛）**：完成 §8 反思 prompt EVAL，平均分 ≥ 0.8。未达标不进阶段 5。

### 阶段 5：Memory nudge（机制 2）+ promotion（1 天）
- `lib/memory.injectIntoContext` 加 nudge 注入（双闸门控：全局 turn 间隔 + 单条 nextEligibleTurn）
- `promote_memory` / `dismiss_candidate` tools（含退避计算）
- frontmatter 字段更新 + 物理删除条件（dismiss=3 或容量驱逐）

**验收**：下次新对话开头看到 nudge；用自然语言说"留第一条丢第二条" → 第一条 body 内容追加到 MEMORY.md + pending 删除；第二条 frontmatter `dismissCount` +1 + `nextEligibleTurn` 翻倍。

### 阶段 6：Discord/飞书 stub（0.5 天）
- `app/channels/discord/index.ts` + `app/channels/feishu/index.ts` 各一个空 class
- 接口完全实装但 `start()` 抛 `Error("not implemented; PR welcome")`
- 集成测试覆盖 router/binding 逻辑（用 stub 模拟两个 channel 同时存在）

**验收**：channel 抽象经过两个实装（telegram 真 + stub）的检验，无需改动 lib/router 或 app/host。

### MVP 退出标准（DoD）

1. ≥2 个 agent，Telegram 两个 peer 路由到不同 agent，对话不串
2. 对话中说"记住我喜欢 X"，下次新会话 system context 能看到
3. 一次完整对话结束后 `pending/` 出现 candidate；下次对话开头看到 nudge；自然语言决定 promote/dismiss 后文件正确变化
4. 关进程重启，session 历史恢复
5. 模拟 LLM 失败（faux provider 抛错），channel 不卡住，错误反馈到用户

---

## 10. 借鉴对照表

| 设计点 | 来源 | 做了什么调整 |
|---|---|---|
| Pi.Agent 嵌入方式 | Openclaw `pi-embedded-runner` | 简化：去掉 multi-account auth profile rotation、context-pruning extension（MVP 不需要） |
| 多 agent + workspace 隔离 | Openclaw `agentDir` 模型 | 简化：不实现 sandbox（个人本机不需要 docker 隔离） |
| Bindings 路由 | Openclaw bindings 优先级算法 | 简化：只实现 peer / accountId / channel 三层（不实现 guildId/teamId）；不支持通配符 |
| Workspace 标准文件 AGENTS.md/SOUL.md/MEMORY.md | Openclaw / Hermes | 直接采用；但 MEMORY.md 改为每轮注入而非 systemPrompt（§4） |
| 异步反思（机制 1） | Hermes curator 设计哲学 | TS 重写，prompt 自己设计；不复用 Hermes Python 代码；加前 20 次手工 EVAL 硬门槛 |
| Memory nudge（机制 2） | Hermes memory_manager 设计哲学 | TS 重写，触发改为 transformContext 拉式而非 cron 推式；turn counter per-(agentId,peer) |
| Skill 抽取（机制 3） | Hermes 自动 skill 创建 | 非 MVP，留接口（pending/ frontmatter+body 数据格式可被未来 skill 抽取消费） |
| 跨会话检索（机制 4） | Hermes FTS5 + LLM 摘要 | 非 MVP，MVP 用 grep |
| Slash 命令架构 | Hermes / Openclaw `/new` `/stop` | 命令集精简到 5 个 MVP 必备 |
| Telegram SDK | npm `telegraf` | 直接用，不自卷 Bot API |

### 实施期借鉴纪律

写每个新模块前，**先打开 Openclaw 同名功能的源码**对比一遍——这是项目方法论"借鉴 → 简化"的关键执行环节，不是 spec 完成后就忘掉的事。具体：

- 写 `lib/router` 前看 `openclaw/src/agents/auth-profiles.ts` 的 binding 解析风格、`docs/concepts/multi-agent.md` 的优先级逻辑
- 写 `agent/runtime` 前看 `openclaw/src/agents/pi-embedded-runner/` 整套
- 写 `agent/reflection` 前看 `hermes-agent/agent/curator.py` 和 `memory_manager.py`（理解算法，不复制代码）
- 写 `app/channels/telegram` 前看 `openclaw/src/channels/telegram/` 和 telegraf 官方文档

每个模块的 source file 头部写一行注释说明对照过哪个上游 + 主动放弃了哪些特性。这让未来回看代码能立刻 trace 决策。

---

## 11. 非目标（明确不做的）

**功能层面**：
- 不做 sandbox / docker 隔离：个人本机使用，bash allowlist 已足够
- 不做 multi-account auth rotation
- 不做 OAuth 流：所有 channel 用 bot token / API key
- 不做 voice 输入输出
- 不做 web UI / TUI（MVP 通过 channel 使用）
- 不做 RL trajectory export / batch runner
- 不做 sub-agent spawn（接口预留）
- 不做 context auto-compaction（让消息自然增长，超过 provider 限制再说）
- 不做 cron scheduling（机制 2 用 transformContext 拉式）
- 不做 MCP 集成（用 npm 直接装工具）

**运行时层面**（详见 §12）：
- 不做云端托管 / 不做监控告警 / 不做 SLO
- 不做跨设备 memory 同步（用户用 git/iCloud/Syncthing 自行解决）
- 不做 webhook 终结、HTTPS、域名（MVP 全 long-poll）

---

## 12. 运行时部署（个人本机 MVP）

| 维度 | MVP 决定 | 备注 |
|---|---|---|
| 启动命令 | `harvey start`（pkg/app/bin 下的 tsx 包装） | 等价于 `tsx packages/app/host/src/index.ts` |
| 进程托管 | macOS：`launchd` plist；Linux：`systemd` user unit | 用户首次安装后跑 `harvey install-service` 生成 plist/unit |
| 自启 / 自重启 | 由 launchd / systemd 处理（`KeepAlive=true` / `Restart=on-failure`） | 进程崩溃后 `crashes/<ts>.log` 已写入，可事后排查 |
| 日志位置 | `~/.harvey-agent/logs/{channel,memory,reflection,host}.log` | 用 `pino` + 按天 rotate（`pino-rotating-file`），保留 14 天 |
| 崩溃日志 | `~/.harvey-agent/crashes/<ts>.log` | 由顶层 unhandledRejection/uncaughtException handler 写入 |
| 升级 | `cd <repo> && git pull && npm install && harvey restart` | MVP 不做自动升级；release 阶段考虑 `harvey upgrade` 子命令 |
| 配置变更生效 | 改 `~/.harvey-agent/config.json` 后 `harvey restart`（不做热加载） | 改 SOUL.md / AGENTS.md 也需要重启（systemPrompt 静态） |
| 备份建议 | 用户自定（`~/.harvey-agent/` 整个目录可 rsync 到外部存储或 commit 到 private git repo） | spec 不规定 |

**最小 install 流程（首次设置）**：

```bash
git clone <harvey-agent-repo> ~/projects/harvey-agent
cd ~/projects/harvey-agent && npm install
cp config.example.json ~/.harvey-agent/config.json
# 编辑 config.json 填 botToken/apiKey 的 env 名
echo 'export ANTHROPIC_API_KEY=...' >> ~/.zshrc
echo 'export TELEGRAM_BOT_TOKEN=...' >> ~/.zshrc
harvey doctor                    # 校验 config + 路径 + env
harvey install-service           # 安装 launchd plist
launchctl load ~/Library/LaunchAgents/com.harvey-agent.plist
```

至此 agent 长驻后台，重启 mac 自动起。
