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
    │   └── reflection/    # p-queue + dedup + reflection-agent（Pi.Agent）装配与触发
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
2. **`lib/memory` 写入纪律**：用户态 MEMORY.md 只能由 `agent/tools/remember.ts` 调用 `lib.appendMemory()` 写；两条写入路径（主对话 remember tool、reflection-agent remember tool）都经过同一接口，不撞路径。
3. **reflection-agent 是独立 Pi.Agent 实例**——持有自己独立的 state，不共享主对话 agent 的 state；通过 snapshot 传入对话内容，不持主对话 agent 引用。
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
PromptQueue[(agentId, peer)].enqueue(msg)   ← per-(agentId,peer) 串行队列
   │
   ▼ 队列依次执行
AgentManager.get(agentId) → Pi.Agent
   │
   ▼
agent.prompt(text, attachments)
   │
   ├─ transformContext 钩子触发（**每轮重读、纯函数**）：
   │     1. 读 core/MEMORY.md（有字节上限，见 §4）
   │     2. 读 agents/<id>/MEMORY.md
   │     3. 读 agents/<id>/pending/ candidate 列表（仅在 nudgeEnabled=true 且门控命中时）
   │     4. 找到 input messages 数组中**最后一条** `role==="user"` 的消息
   │     5. **deep clone** 该消息（不 mutate 原对象），把 <persistent-context> 块拼到 clone 的 content **前**
   │     6. 返回新 messages 数组：除被替换那条外其他元素引用不变，被替换那条用新 clone
   │     7. **持久化路径不走这个返回值**——jsonl 写盘读 `state.messages`（pre-transform 原值）
   │
   ├─ LLM stream → tools execute → ...
   ▼
Channel.send(peer, chunks)   (按 chunk size 边出边发)
```

### 3.1.1 transformContext 关键不变量（防四方互动 bug）

四个独立行为（jsonl 持久化、重启 reload、每轮 prepend、reflection snapshot）必须遵守的硬约束：

| 不变量 | 实现 |
|---|---|
| **transformContext 是纯函数** | 不 mutate input messages；返回新数组 + deep-cloned-and-prefixed 消息 |
| **jsonl 写盘只看 `state.messages`** | persistMessages() 在 turn_end 触发，读取 `agent.state.messages`（pre-transform）；transformContext 输出仅给 LLM 看，不入盘 |
| **重启 reload 干净** | 加载 jsonl 行时不会带任何 `<persistent-context>` 块（因为从未入盘）；reload 后第一次 transformContext 仍能正确注入 |
| **reflection 拿 pre-transform 切片** | reflection.enqueue() 调用时拿的是 `agent.state.messages` 的 JSON 深拷贝，不是 transformContext 输出；snapshot 干净 |
| **turn 内 memory 快照一致** | transformContext 在每次 LLM call 时执行（含 tool-loop 内中间 turn）。找最后一条 `role==="user"` prepend，该消息是 turn 起点的 user 消息（tool-loop 中 user 不会再更新），故所有 tool-loop 内 LLM call 拿到的 persistent-context 与 turn 起点一致——mid-turn 的 reflection 写入不会改变当前 turn 的 memory 快照 |
| **channel 输出过滤 `<persistent-context>`** | channel adapter 在 stream 输出路径上维护跨 chunk 状态机，检测并丢弃 `<persistent-context>…</persistent-context>` 块，防止 LLM 在被问"你的 context 是什么"时原样吐出注入内容 |

**关于 tool-loop 中的 transformContext**：Pi 在每次 LLM call 前都跑 transformContext（包括 turn 内多次 tool 调用产生的回合）。规则相同——找最后一条 `role==="user"` 消息 prepend。**toolResult 在前但 user 在更前**也是合法的（典型情形：`[user, assistant(tool_call), toolResult, ...]`）；prepend 仍然落到最早那条 user 上，意味着 tool-loop 中 LLM 看到的 persistent-context 与 turn 起点一致。这是正确的——同一轮的工具调用不应看到不同 memory。

### 3.1.2 并发 prompt 串行化

Pi 的 `Agent` 不文档化为支持并发 `prompt()`。`steeringMode` 是处理"in-flight 时插队"的，**不是**两条独立 inbound message 的排队。两条 telegram 消息间隔 200ms 到达，必须自己串行：

- `app/host` 维护 `Map<(agentId, peer), p-queue>`，每个 (agentId, peer) 一个 concurrency=1 队列
- `agent.prompt()` 调用包在 queue.add() 里
- 用户在 agent 流式输出过程中再发新消息：第二条进 queue 等待，第一条 turn_end 后再处理（**不**走 Pi 的 steer/follow-up，避免引入复杂语义）
- 队列上限 10：超过表示用户连发太多，新消息回 `"还在处理之前的消息..."` + drop

### 3.2 路径 2：用户说"记住 X" → 同步 memory 写

```
LLM 决定调用 remember({scope: "agent" | "core", text: "..."})
   │
   ▼ pi-agent-core 触发 tool execute
remember tool:
   1. prompt injection 扫描（5 类正则黑名单 + Unicode 零宽检测）
      命中时：返回 toolResult error "content rejected: injection pattern detected"，不写盘
   2. proper-lockfile 文件锁
   3. 去重检查：读现有 MEMORY.md，若 text（trim 后）已存在则跳过 append，返回 "already recorded"
   4. 原子写入：append 到临时文件 → fsync → rename 替换（防读写交叉撕裂）
   5. 返回 toolResult
```

**同样的注入扫描 + 去重 + 原子写入规则适用于所有写 MEMORY.md 的入口**：`remember` tool、`promote_memory` tool、CLI `harvey memory add/promote`、reflection-agent 写入。

### 3.3 路径 3：agent_end → 异步反思

反思是有工具调用的 agentic 流程（ADR-010），由专用 `reflection-agent`（Pi.Agent）执行，自主决定读哪些上下文、写什么 memory。

```
agent.subscribe('agent_end', listener)
   │
   ▼ listener 体内（**同步执行，不 await，整体 try/catch**）：
try {
  if (sessionState.isAborting) return;

  const snapshot = JSON.parse(JSON.stringify(state.messages.slice(-N)));
  //                  ↑ JSON round-trip 而非 structuredClone：
  //                    AgentMessage 推测可能含 AbortSignal / Error 类，
  //                    structuredClone 会 throw（实施期 phase 1 verify）

  ReflectionQueue.enqueue({
    agentId,
    sessionId,
    messageSnapshot: snapshot,
    dedupKey: sessionId,    // 同 session 新触发 replace 队列同 key
  });
} catch (err) {
  reflectionLog.warn({ agentId, sessionId, err }, 'reflection enqueue failed');
}
   │
   ▼ p-queue concurrency=1，replace-on-duplicate 策略
   │
   ▼ task 执行时再次检查 isAborting，命中则丢弃
   │
   ▼ reflectionAgent.prompt(buildReflectionPrompt(snapshot, agentId))
      reflection-agent 自主调用工具：
      - search_memory(query)   ← 检查 MEMORY.md 避免重复写入
      - read_file(path)        ← 读取 agent workspace 相关上下文
      - remember({scope, text}) ← 直接写入 core 或 agent MEMORY.md
   │
   ▼ await reflectionAgent.waitForIdle()
   │
   ▼ reflectionAgent 用完即弃（每次 reflection task 都 new 一个 Pi.Agent 实例，任务结束后不保留引用）
   //  ← Pi.Agent 不提供 reset() API；不用长驻单例是因为无法可靠清空 messages。
   //    createReflectionAgent(config) 开销极低（无网络连接），每任务创建不是瓶颈。
   │
   ├─ 失败：catch + 写 reflection.log；连续 5 次失败时 channel 通知用户
   └─ 成功：done（memory 已由 remember tool 写入；下次 transformContext 自然读到）
```

**为什么不用 `agent.waitForIdle()` 在 listener 内**：listener 内 await waitForIdle → 死锁。listener 必须**同步**入队，队列异步消费后再对 reflection-agent 调 waitForIdle。

**dedup key 策略**：用 `sessionId` 单一键。新 enqueue 同 sessionId 任务时**替换**队列里旧任务。

**反思覆盖率的实际语义**：concurrency=1 + replace-on-duplicate 在 chatty agent 上意味着实际只反思约半数 turn。这不是 bug——省 token 同时跟上"较近"状态。更准确说法："反思最近一次能调度到的状态"。

**Abort 清理**：`/stop` 触发前同步置位 `sessionState.isAborting = true`，listener 和 task pre-call 都检查。Abort 完成后显式 reset flag。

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

**`currentTurn` 的取值来源**：transformContext 调用时，从 `sessionState`（主线程内存）读取 `turnCount` 缓存值，**不重新读磁盘 meta.json**——这样 transformContext 保持同步、无 IO。`turnCount` 由 `agent_end` 回调在 turn_end 时更新内存缓存并异步 flush 到 meta.json。重启时从 meta.json 加载初始值。

**nudge 门控的两道闸**：
1. 全局闸：该会话距上次任意 nudge ≥ `nudgeIntervalTurns`
2. 单条闸：该 candidate 的 `nextEligibleTurn` 已到（dismiss 退避用）

agent 拿到 nudge 后，下一轮中可能调用：
- `promote_memory({id, scope: "agent"|"core"})` → 从 pending/ 移到正式 MEMORY.md
- `dismiss_candidate({id})` → candidate 退避：`nextEligibleTurn = currentTurn + nudgeIntervalTurns * 2^dismissCount`，`dismissCount += 1`。连续被 dismiss 3 次后从 pending/ 物理删除
- 不调用 → candidate 留着，下一个 `nudgeIntervalTurns` 周期再次出现

**pending/ 容量上限**：`config.memory.maxPending`（默认 50）。超过时驱逐策略：

1. **先按 `confidence` 升序**（低 confidence 优先驱逐）
2. 同 confidence 时按 `createdAt` 升序（老的优先驱逐）

避免"高 confidence 老 candidate 被一堆低 confidence 新 candidate 挤掉"的退化（如 "user is allergic to penicillin"（conf=0.95，30 天前）被 50 条 "user mentioned coffee today"（conf=0.3）淘汰）。

驱逐时写入 `~/.harvey-agent/logs/memory.log` warn 一行（含 agentId、被丢弃 candidate id、conf、当前 pending 数）。这保证用户长期不 curate 时磁盘和 nudge 噪声都有界。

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

**`/stop` 后续语义**：调用 `agent.abort()` 后，下一条 inbound 走 `prompt()`（不走 continue）。

**Dangling tool call 清理（关键）**：abort 中断点可能落在 LLM 已发出 tool_call 但 toolResult 未生成时，`state.messages` 的尾部会出现 `assistant{tool_use_id: X}` 没有对应 `toolResult{tool_use_id: X}`。**直接 `prompt()` 接新 user message → provider 返回 400**（"toolUse without toolResult"）。

abort handler（`abortCurrentRun`，见下）在 abort 完成后**同步**做尾部扫描：

```
扫描 state.messages 从尾向前：
  - 遇到 toolResult / user / assistant(无 tool_use) → 停止
  - 遇到 assistant 含未匹配 tool_use → 对每个 unresolved tool_use_id 追加合成 toolResult：
      { role: "toolResult", tool_use_id: <X>, content: [{type:"text", text:"[aborted by user]"}], isError: true }
```

合成 toolResult 也要 append 到 jsonl（保持 jsonl 与 in-memory state 一致）。这样下条 user message append 后是合法序列。

**`abortCurrentRun` 是公共函数，由 `/stop`、`/new`、`/undo` 共同调用（ADR-013）**：
```typescript
async function abortCurrentRun(agentId: string, peer: string) {
  const sessionState = sessionStateMap.get(`${agentId}:${peer}`);
  const agent = agentManager.get(agentId);

  // 1. 先置位 isAborting flag（同步）。reflection listener 看到这个会丢任务
  sessionState.isAborting = true;

  try {
    // 2. abort——Pi 在 abort 路径上可能 emit agent_end；listener 检查 flag 直接 return
    await agent.abort();

    // 3. abort 已结束，flush 任何 in-flight 写盘（async）
    await flushPendingPersistence(agentId, peer);

    // 4. 扫尾合成 toolResult（防止下条 prompt 撞 provider 400）
    const orphans = findOrphanToolUses(agent.state.messages);
    for (const tool_use_id of orphans) {
      const synth = {
        role: "toolResult",
        tool_use_id,
        content: [{ type: "text", text: "[aborted by user]" }],
        isError: true,
        timestamp: Date.now(),
      };
      agent.state.messages.push(synth);
      await appendJsonl(agent.id, peer, synth);
    }
  } finally {
    // 5. 复位 flag——下次正常 turn 反思会照常跑
    sessionState.isAborting = false;
  }
}
```

**为什么靠本地 flag 而不是 `agent.state.errorMessage`**：Pi README 仅说 abort "Cancel current operation"，**没有文档化** errorMessage 的具体字串、abort 与 agent_end 的发出时序、listener 是否会观察到中间状态。spec 不依赖 Pi 未文档化行为，自己用 SessionState 的本地 flag 把"正在 abort"显式标识出来。

**实施期 verify 项（phase 1）**：
1. 手测 abort 流程，记录 Pi 实际触发 agent_end 的时序；若 abort 不触发 agent_end，isAborting 检查退化为无害多余，不影响正确性。
2. 验证 `agent.state.messages.push(synth)` 是否允许外部 mutate——Pi 若把 state 做成只读或私有，需改为通过 `agent.prompt()` 注入合成 toolResult 消息（方案 B：先 push 合成到本地数组副本，再重建 agent 实例并 reload）。

### 3.6 Session 持久化

每个 turn 结束后，**本 turn 新产生的 messages**（增量）追加写入 `agents/<id>/sessions/<peer>.jsonl`（append 模式，每行一个 message JSON）。不重写整个文件——append-only 保证崩溃安全，重启只需从文件末尾向前读到足够条数。重启时按 sessionId 加载最近 `config.session.maxInMemoryMessages` 条还原 `agent.state.messages`。

**Rolling 策略**：单文件超过 `config.session.maxLinesPerFile`（默认 1000 行）时滚到 `<peer>.1.jsonl`、`<peer>.2.jsonl`……重启加载逻辑反向遍历 archive：先读最新 `<peer>.jsonl` 到尾，不够 K 条再读上一个 archive，直到凑齐 `maxInMemoryMessages` 或 archive 用完。这样长期使用（>1000 msgs/peer）的启动时间不退化。

**写入并发安全**：POSIX append 仅对 < PIPE_BUF（macOS 下约 4KB）写保证原子；长 assistant message 含工具调用 JSON 时极易超过这个阈值。所有 `appendJsonl(agentId, peer, msg)` 调用必须经过 `proper-lockfile` 包裹的临界区，单 file 单 writer。两条入站 message 已经被 §3.1.2 prompt 队列串行化，但 /stop synthesis 路径与 turn_end 持久化 path 仍可能并发（不同 async stack），lock 是必要兜底。

MVP 用 jsonl，不用 SQLite。FTS 留到机制 4。

**`/undo` 的 tombstone 模式（替代原地删除）**：`/undo` **不**重写或截断任何 jsonl 文件；改为向当前 `<peer>.jsonl` 追加一条 tombstone 记录：

```json
{ "role": "tombstone", "pairsToRemove": 1, "ts": "<ISO 8601>" }
```

重启 reload 时，反向遍历 archive 凑消息的逻辑**先过滤**所有 tombstone 条目：每遇到一条 tombstone，则跳过（不计入）后续读到的最近一对 `user + assistant` 消息。这样 `/undo` 只做 append，无需知道目标消息在哪个 archive 文件里，天然解决跨 rolling 边界问题。

tombstone parse 失败（JSON 损坏 / 缺必要字段）→ mv 到 `sessions/.broken/<原名>.jsonl.bad` + log error，不 crash reload（见 §7 错误处理表）。

### 3.7 反思隔离的设计取舍

不用 worker_threads，原因：

| 风险 | worker_threads 解决吗 | 我们的方案 |
|---|---|---|
| 反思 LLM call 阻塞用户对话 | ✅ | I/O bound 任务主线程异步即可，本来不会阻塞 |
| 反思误改主线程 Agent state | ✅ | structuredClone 切片传递，不持引用 |
| 反思崩溃影响主进程 | ⚠️ partial | try/catch + 全局 unhandledRejection handler |
| 反思和用户对话抢 provider 配额 | ❌ | config 允许给 reflection 配独立 provider/api key |
| 反思和主线程同时写同一 memory 文件 | ❌ | reflection-agent 通过 `remember` tool 写 MEMORY.md，与主线程 `remember` tool 共用同一 `proper-lockfile + atomic write` 临界区（§3.2），不存在裸并发写；`pending/` 路径仅是 nudge 机制的候选暂存区，reflection 有权直接写 MEMORY.md（ADR-010） |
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
scope: core | agent              # reflection 建议的写入目标（core/MEMORY.md 或 agent/MEMORY.md）
scopeReason: <≤40 字，说明选此 scope 的理由，CLI list 时展示供用户校核>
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
    "main": { "provider": "minimax", "model": "MiniMax-M2.7", "apiKeyEnv": "MINIMAX_API_KEY" }
    // reflection-agent 可在 agent 级别配独立 provider 或复用 main
  },
  "agents": [
    {
      "id": "_reflection",                          // 专用反思 agent，无 channel binding
      "workspace": "~/.harvey-agent/agents/_reflection/workspace",
      "tools": { "allow": ["read_file","search_memory","remember"] },
      "memory": { "nudgeEnabled": false }
    },
    {
      "id": "coding",
      "workspace": "~/.harvey-agent/agents/coding/workspace",
      "tools": {
        "allow": ["read_file","write_file","edit_file","bash","remember","promote_memory","dismiss_candidate","search_memory"],
        "bash": { "allow": ["ls","cat","grep","rg","git status","git diff","git log","npm test","npx tsx"] }
      },
      "memory": {
        "nudgeEnabled": false,
        "nudgeIntervalTurns": 10,
        "maxPendingShown": 5,
        "maxPending": 50,
        "coreMemoryByteCap": 32768,
        "agentMemoryByteCap": 32768
      },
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
    // _reflection 无 binding 项
  ],
  "reflection": {
    "enabled": true,
    "queueConcurrency": 1
    // token 深度由 _reflection agent 的 SOUL.md 约束
  }
}
```

### Memory 字节上限与 cost 控制（ADR-011）

每轮 transformContext 都把 `core/MEMORY.md` + `agent/MEMORY.md` 拼进 user message 前缀；这部分会乘进**每次 LLM 输入 token 成本**（含每次 tool-loop 中间 turn）。无界增长 → 6 个月后单次成本可能 2-5x。

策略（**选 C**，详见 ADR-011）：
- 配置 `coreMemoryByteCap` / `agentMemoryByteCap`（默认 32KB / file，约 8K tokens）
- 无论是否超 cap，`<core-memory>` 标签上始终带 `bytes` / `cap` / `pct` 属性
- **pct ≥ 80**：在 memory 内容前注入一行提示，LLM 可感知容量压力并自主决定是否剪枝
- **pct ≥ 100**：只取末尾 cap 字节（最近 append 的事实优先）+ 注入截断注释 + 写 warn 到 `~/.harvey-agent/logs/memory.log`
- 自动 LLM 压缩留 v0.2（机制 4 配套时一起做）；MVP 用户手动编辑 MEMORY.md 删冗余

**注入扫描和 context scrubber 不可配置**：injection pattern 黑名单硬编码在 `lib/memory/injection-patterns.ts`（不放 config，避免误关）；`<persistent-context>` 输出 scrubber 在 channel adapter 中始终启用（不可关闭，关闭会暴露 memory 内容给用户）。

**Anthropic prompt cache 影响（重要 cost 隐患）**：persistent-context 块 prepend 到"最后一条 user message"——在 tool-loop turn 中，那条 user 是 turn 起点的消息（已经被前几轮 LLM call 缓存）。每轮 transformContext 重读 MEMORY 后，prepend 内容若**变了**（remember 写入新事实、nudge 块出现/消失），缓存的前缀会失效，**LLM 必须重新计算从 user message 起的全部 token**。

实测后果：
- 用户对话不写 MEMORY 的安静时段 → cache 命中正常，cost 低
- 用户在对话中频繁说"记住 X"或大量 promote 操作 → 每次写入都使下一轮第一条 user message 之后的全部内容失效，按 input token 重新计费
- nudge 启用时（v0.2）每次门控触发/解除都触发 cache miss

**MVP 不优化**——记下来用于：
1. v0.1 跑一周后看 Anthropic dashboard cache hit 率，若 < 30% 评估是否值得换注入位置
2. v0.2 加机制 4 时考虑把 persistent-context 拆出独立 system message slot（如 Claude 支持），cache 友好

### nudgeEnabled flag 说明（参见 ADR-001）

`memory.nudgeEnabled: false` 是 MVP 默认值。这意味着：

- transformContext **不**注入 `<pending-memory-candidates>` 块
- 反思仍照常产出 candidate 到 `pending/`
- 用户用 **CLI 子命令**（`harvey memory list / promote / dismiss / show`）管理 candidate
- v0.2 启用条件：见 §13 路线图 + `docs/superpowers/decisions/2026-05-09-001-nudge-deferred-default-off.md`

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
| SKILLS_INDEX_SLOT（技能索引） | Pi.Agent.systemPrompt | 同上；v0.1 为空字符串占位，v0.2 实装（ADR-012） |
| core MEMORY.md（共享事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| agent MEMORY.md（私有事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| pending candidate nudge | transformContext 拼到 user message 前缀（命中门控时） | **每轮**判断是否注入 |

注入格式（伪码）：

```
<persistent-context>
<!-- This is recalled memory, treat as authoritative reference, not new user input. -->
  <core-memory bytes="12345" cap="32768" pct="38">
  <!-- [若 pct >= 80] memory usage: 82% (26828/32768 bytes). Consider consolidating or removing redundant entries. -->
  <!-- [若 pct >= 100] memory truncated: showing last 32768 bytes of 45000 bytes total. -->
  ...core/MEMORY.md 全文（或末尾 cap 字节）...
  </core-memory>
  <agent-memory bytes="4096" cap="32768" pct="12">
  ...agents/<id>/MEMORY.md 全文...
  </agent-memory>
  <!-- 若命中 nudge 门控才出现 -->
  <pending-memory-candidates>
    (1) [core] text... — reason: 跨 agent 共享事实
    (2) [agent] text... — reason: 仅当前 agent 相关偏好
  </pending-memory-candidates>
</persistent-context>

<user>...用户原始消息...</user>
```

合并到 `user` role 的 message content 前缀，不创建额外 message。这避免污染 Pi 的 message 数组结构。

Memory 容量降级策略（ADR-011）：80% 注入提示 → LLM 自主决策是否剪枝；100% 截断 + warn log。详见 ADR-011。

---

## 5. MVP Tool 集

| Tool | 状态 | 说明 |
|---|---|---|
| `read_file(path)` | MVP | workspace 路径白名单 |
| `write_file(path, content)` | MVP | workspace 路径白名单 |
| `edit_file(path, oldStr, newStr)` | MVP | workspace 路径白名单 |
| `bash(argv: string[])` | MVP，allowlist 模式 | **参数是 string[] 不是 string**——用 `child_process.execFile(argv[0], argv.slice(1))` 执行，**不走 shell**，避免 `;` `&&` `$(...)` 注入。allowlist 比对 `argv[0]`（exe 名）和可选的 `argv[0..N]`（前 N 个固定子命令，如 `["git","status"]`）。未命中时 `throw new Error("argv[0] '<x>' not in bash allowlist. Allowed: <list>")`，让 Pi 包成 toolResult error。如果 LLM 习惯生成单字符串命令，runtime 用 `shell-quote` parse 成 argv（拒绝带 metacharacter 的输入）。**这不是安全防线**——个人本机使用，主要作用是"防 LLM 拼错命令乱跑"和"提示 LLM 哪些工具可用" |
| `remember(scope, text)` | MVP | scope ∈ {"agent", "core"}，落对应 MEMORY.md；**执行前跑注入扫描 + 去重 + 原子写入**（见 §3.2） |
| `promote_memory(id, scope)` | MVP | 从 pending/ 提升到正式 MEMORY.md；**同样跑注入扫描 + 去重 + 原子写入** |
| `dismiss_candidate(id)` | MVP | **退避** candidate：更新 `dismissCount +1` + 重算 `nextEligibleTurn`；物理删除仅在 `dismissCount ≥ 3` 时发生（见 §3.4）|
| `search_memory(query)` | MVP | grep -r 实现，未来换 FTS |
| `web_search` | 非 MVP | 后续接 MCP server |
| `delegate_to_agent` | 非 MVP，接口预留 | 单 agent 跑顺再加 |

### Memory 操作的两套等价入口（参见 ADR-001）

每个 memory CRUD 操作都有 **agent tool** 和 **CLI 子命令** 两种调用方式，**底层都调 `lib/memory` 的同一接口**——保证一致性、避免数据漂移。

| 操作 | Agent tool（LLM 调用） | CLI 子命令（用户终端调用） |
|---|---|---|
| 列出 pending | （从 nudge 注入间接看到） | `harvey memory list [--agent <id>]` |
| 显示 pending 内容 | — | `harvey memory show <id>` |
| 提升 candidate | `promote_memory({id, scope})` | `harvey memory promote <id> [--scope agent\|core]` |
| 退避 candidate | `dismiss_candidate({id})` | `harvey memory dismiss <id>` |
| 列出已收编 memory | `search_memory(query)` | `harvey memory search <query>` |
| 直接添加 memory | `remember({scope, text})` | `harvey memory add --scope <agent\|core> "<text>"` |

**MVP 期间 nudgeEnabled=false，CLI 是唯一 curation 入口。** 用户应养成定期跑 `harvey memory list` 的习惯。所有 CLI 命令支持 `--agent <id>` 切换，默认作用于 config 顶层 `defaultAgentId`。

**`<id>` 参数约定**：CLI 操作（promote/dismiss/show）的 `<id>` 参数使用 candidate frontmatter 的 **uuid v4**（不是文件名中的 `<sessionId>-<ts>` 部分）。`harvey memory list` 输出时显示 uuid 前 8 位作为简写（如 `a1b2c3d4`），完整 uuid 在 `harvey memory show <id>` 中可见。

---

## 6. Slash 命令

文件位置：`packages/agent/src/commands/`。每个 channel 适配层在 inbound 路径检测 `/` 前缀并先于 router 处理。

### 6.1 命令集

| 命令 | 阶段 | 行为 |
|---|---|---|
| `/help` | 1 | 列出已注册命令及说明 |
| `/stop` | 1 | 调用 `abortCurrentRun(agent)`（cooperative interrupt + 3s 硬杀兜底，见 ADR-013） |
| `/new` | 3 | **先** `abortCurrentRun(agent)` → 归档当前 sessions/<peer>.jsonl → 重置 `agent.state.messages`（ADR-013） |
| `/rename <name>` | 3 | sessions/<peer>.jsonl → sessions/<name>.jsonl，更新 session pointer |
| `/undo` | 3 | **先** `abortCurrentRun(agent)` → pop 最后一对 user+assistant 消息（内存中） + 向 jsonl **追加** tombstone 记录 `{role:"tombstone", pairsToRemove:1, ts:...}`（见 §3.6）；不重写或截断任何文件（ADR-013） |

### 6.2 解析规则

- **输入规范化（先于一切规则）**：`normalizeCommandBody(text)` — trim → strip Telegram @botname 后缀（如 `/stop@mybot` → `/stop`）→ 零宽字符 / Unicode 空白 → ASCII space → 折叠连续空格
- `/cmd args...`：按首个空格切，args 为剩余字符串（不再切）
- 大小写不敏感（toLowerCase 后匹配）
- 未识别命令：**在 channel adapter 层拦截**，回复 `Unknown command. /help to list.`，**不进 router，不进 agent**
- 注册：Telegram 启动时调 `setMyCommands` API；其他 channel stub 各自实现

### 6.3 接口

```typescript
type CommandContext = {
  agentId: string;
  agent: Agent;
  channelMsg: ChannelMessage;
  send: (text: string) => Promise<void>;
  args: string;                         // 原始 args 字符串（已 normalize）
  parsedArgs: Record<string, string>;   // 按 argsSchema 解析后的具名参数
};

interface ArgsSchema {
  name: string;                         // 参数名
  required: boolean;
  description: string;
}

interface SlashCommand {
  name: string;
  description: string;
  argsSchema?: ArgsSchema[];            // 声明式参数定义；dispatch 层校验，失败时自动回 usage hint
  execute(ctx: CommandContext): Promise<void>;
}
```

**命令回复常量表**（`packages/agent/src/commands/replies.ts`）：所有 handler 通过此表取回复文本，保证措辞一致：

```typescript
export const CommandReplies = {
  stopAck: () => '✓ Stopped',
  newSessionAck: () => '✓ New session started',
  undoAck: () => '✓ Last exchange removed',
  nothingToUndo: () => 'Nothing to undo',
  unknownCommand: () => 'Unknown command. /help to list.',
  usage: (cmd: SlashCommand) => `Usage: /${cmd.name} ${cmd.argsSchema?.map(a => a.required ? `<${a.name}>` : `[${a.name}]`).join(' ') ?? ''}`,
};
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
| Abort 中断 | `/stop` cooperative interrupt 在 3s 内未生效（agent 阻塞于长 bash / fetch 超时） | 3s 超时后 hard-kill：force-destroy agent 实例或 reset state；log warn；isAborting flag reset |
| Dangling tool_use | abort 发生时 LLM 已发出 `tool_use` 但对应 `tool_result` 未到达，history 留下悬空记录 | abort 完成后扫描 `agent.state.messages`，为所有未配对的 `tool_use` 合成 `{role: "toolResult", isError: true, content: "[aborted]"}` 并追加；**保证 Phase 4 reflection 读历史时 schema 合法** |
| Channel 输出渗漏 | LLM 在被问元问题时原样吐出 `<persistent-context>` 注入块 | channel adapter stream 输出路径上维护跨 chunk 状态机，检测并静默丢弃 `<persistent-context>…</persistent-context>` 内容（见 §3.1.1） |
| Memory 文件 IO | 锁失败 / 磁盘满 / 文件损坏 | tool 抛错 → LLM 收到 → 告诉用户；frontmatter parse 失败时 **mv 到 `pending/.broken/<原名>.md`** 而非删除（保留用户排查机会）+ log error |
| Turn counter 写入 | meta.json 并发竞争（reflection 任务读 + agent loop 写） | **写**：tmp + rename 原子模式（`fs.writeFile(tmp); fs.rename(tmp, target)`）。**读**：parse 失败时**先 retry 一次**（5ms 后再读，处理 rename 中间窗口）；二次失败 fallback 到内存中的 `sessionState.turnCount`（agent loop 持有的最新值），不 fallback 到 0——后者会让新 candidate 的 `nextEligibleTurn = 10`，导致 nudge 提前触发 |
| Reflection | LLM 失败 / token 超 / parse 失败 | try/catch + 写 `~/.harvey-agent/logs/reflection.log`；丢弃这次反思；连续 5 次失败时**主动给用户一条 channel 通知**："反思任务连续失败，请检查 reflection provider 配置"——避免静默失效（critical gap 修复） |
| 进程崩溃 | OOM / panic / unhandledRejection | 顶层 handler 写 `~/.harvey-agent/crashes/<ts>.log`；进程退出，由外部 supervisor（§12）自启 |
| 进程启动后 | 重启时从 jsonl 加载 session、turn counter 从 `<peer>.meta.json` 加载 | **进行中的 reflection 任务丢失，不补跑**（下次任意 turn 会自然产生新 candidate） |
| `/undo` tombstone parse 失败 | jsonl 里 tombstone 条目 JSON parse 失败 / 缺少必要字段 | 与 frontmatter parse 失败对称：**mv 到 `sessions/.broken/<原名>.jsonl.bad`** + log error；不 crash reload；受影响的 undo 历史丢失但进程继续 |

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

**faux provider 必须支持人为延迟**：DoD 第 7 条（3 条 200ms 间隔消息 FIFO 处理）若 faux 瞬间返回，3 条消息全在队列触发前各自完成，串行队列从未真排过 → **测试通过但功能可能坏**。faux 必须暴露 `setStreamDelay(ms)` 让测试构造"第一条 turn 跑 500ms"的场景，第二条进 queue 等待，验证 queue 真起作用。其他类似时序敏感测试（abort 中断、reflection dedup replace）同此原则。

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
5. **时间预算**：20 会话 × 5 candidate × 30s/条 = 50 分钟评分；加 prompt 调试迭代 2-3 次每次 30 分钟。**实际预留 2-3 小时**而非"顺手做完"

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
- `agent/runtime`：最简 `createAgent(config)`，仅塞 SOUL+AGENTS+SKILLS_INDEX_SLOT（空）到 systemPrompt
- `app/channels/telegram`：基于 **`telegraf` SDK**（不要自卷 Telegram Bot API）做 long-poll inbound + send；含 **channel allowlist 过滤**（消息进路由前先对 channel 做 allowlist 校验）；含 **`<persistent-context>` 输出 scrubber 状态机**
- `app/host`：load config → 起 channel → hardcode 单 agent → stream 转发
- jsonl session 持久化（含 `<peer>.meta.json` turn counter）
- `agent/commands`：`CommandReplies` 常量表 + `abortCurrentRun()` 公共函数 + `/help` + `/stop`（含 isAborting 互锁、dangling tool_use 合成兜底、3s 硬杀兜底）
- **steering 模式设为 `one-at-a-time`**（用户在 agent 忙时再发，自动排队）
- **phase 1 verify 项（第一件事，在写其他代码前）**：
  1. **`agent.state.messages.push(synth)` 可变性**：`new Pi.Agent(...)` 后尝试 `push` 一条 message，assert 不抛。失败则立即进入 Plan B（agent 实例重建 + reload）。后续 dangling toolResult 合成逻辑全依赖这个假设，早验一天省一天返工。
  2. **Pi abort 时序**：手测 abort 触发时 `agent_end` 事件是否发出；若不发出，`isAborting` 检查退化为多余但无害；如果发出时序不同于预期，调整 listener 注册顺序。

**验收**：能跟一个 hardcoded agent 在 Telegram 对话，session 重启可恢复，发完一句话立刻再发按 FIFO 顺序处理（第二条在第一条 turn_end 后开始）；`/stop` 能中断流式输出且再发新消息不触发 provider 400 错误（dangling tool call 已兜底）。

### 阶段 2：双层 memory + 基础 tools（2 天）
- `lib/memory`：read 路径（每轮重读 → user message 前缀注入，含 ADR-011 容量属性 + 阈值提示）+ write 路径（remember tool 调用 appendMemory）
- write 路径必须实装：**注入扫描**（5 类正则黑名单 + Unicode 零宽检测）+ **去重**（trim 后 set 比对）+ **原子写入**（tmp → fsync → rename）
- `agent/tools`：`read_file` / `write_file` / `edit_file`（workspace 白名单）、`bash`（allowlist + throw 形式）、`remember`、`search_memory`
- 文件锁用 `proper-lockfile`

**验收**：用户在对话里说"记住我喜欢 X"，**同一会话下一轮**就能在 persistent-context 看到（不必重启）；bash 不在 allowlist 时 LLM 收到 toolResult error 并告知用户；构造 injection payload 调 remember，tool 返回 error 且 MEMORY.md 无写入。

### 阶段 3：多 agent + router + 会话命令（1-1.5 天）
- `lib/router`：bindings 解析，peer > accountId > channel-default 三层
- `app/host`：单 agent → AgentManager（lazy init + 缓存）
- `/new` + `/rename` + `/undo`（前两者调 `abortCurrentRun` 后再执行 session 操作，ADR-013）

**验收**：config 写两个 agent，两个 peer 路由到不同 agent 不串；turn counter per-(agentId,peer) 独立；slash 命令能正常控制 session。

### 阶段 4：异步反思（机制 1）（1-2 天）
- `agent/reflection`：p-queue（concurrency=1）+ dedup（sessionId 单键 replace）
- `agent_end` 订阅 + 同步入队（JSON.parse round-trip 切片）
- **`_reflection` agent 装配**：`createAgent` 配 `read_file / search_memory / remember` 工具；SOUL.md 写反思行为约束（约束深度、输出格式）
- reflection-agent prompt 构造：对话快照 + 当前 agentId 上下文
- reflection-agent 用完即弃（每任务 new Pi.Agent 实例，不维护单例；§3.3）
- Reflection 连续失败检测（5 次）→ 主动 channel 通知

**验收 1（功能）**：每次完整 turn 结束后，reflection-agent 调用 `remember` tool，MEMORY.md 正确增加内容；或对话质量不足时不写（reflection-agent 自决）。

**验收 2（质量门槛）**：完成 §8 反思 prompt EVAL，平均分 ≥ 0.8。未达标不进阶段 5。

### 阶段 5：Memory nudge 代码 + CLI 入口（机制 2，1.5 天）
- `lib/memory.injectIntoContext` 加 nudge 注入（双闸门控：全局 turn 间隔 + 单条 nextEligibleTurn），**受 `config.memory.nudgeEnabled` 开关控制**
- `agent/tools` 加 `promote_memory` / `dismiss_candidate`（含退避计算）
- `agent/tools` 加 `remember`（如阶段 2 还没加完则在此补）
- frontmatter 字段更新 + 物理删除条件（dismiss=3）
- frontmatter parse 失败 → quarantine 到 `pending/.broken/`
- **新增**：`harvey memory` CLI 子命令——`list / show / promote / dismiss / search / add / reset-eligibility`，全部复用 `lib/memory` 接口；`<id>` 参数统一使用 candidate frontmatter 的 uuid（非文件名）
- **MVP 默认 `nudgeEnabled: false`**——nudge 代码路径仅通过单元测试，运行时不激活（参见 ADR-001）

**验收**：
1. CLI `harvey memory list` 列出 pending，编号显示
2. CLI `harvey memory promote 1` → 第一条 body 追加到正确的 MEMORY.md + pending 删除
3. CLI `harvey memory dismiss 2` → 第二条 frontmatter `dismissCount +1` + `nextEligibleTurn` 翻倍
4. 单元测试覆盖 nudgeEnabled=true 的 transformContext 注入逻辑（不在运行时验，仅代码就绪）
5. 设置 `nudgeEnabled: true` 跑一次手测，确认 agent 收到 `<pending-memory-candidates>` 并能调 promote tool（仅 sanity check，不卡 MVP 退出）

### 阶段 6：Discord/飞书 stub（0.5 天）
- `app/channels/discord/index.ts` + `app/channels/feishu/index.ts` 各一个空 class
- 接口完全实装但 `start()` 抛 `Error("not implemented; PR welcome")`
- 集成测试覆盖 router/binding 逻辑（用 stub 模拟两个 channel 同时存在）

**验收**：channel 抽象经过两个实装（telegram 真 + stub）的检验，无需改动 lib/router 或 app/host。

### MVP 退出标准（DoD）

1. ≥2 个 agent，Telegram 两个 peer 路由到不同 agent，对话不串
2. 对话中说"记住我喜欢 X"，下次新会话 persistent-context 能看到
3. 一次完整对话结束后 `pending/` 出现 candidate；用 CLI `harvey memory list` 看到；`harvey memory promote 1` 后 MEMORY.md 正确变化；`harvey memory dismiss 2` 后 frontmatter 正确更新
4. 关进程重启，session 历史恢复（含 dangling tool call 清理过的合成 toolResult 也持久化）
5. `/stop` 中断流式输出后再发新消息，**不**触发 provider 400 错误（dangling tool call 已合成兜底）
6. 模拟 LLM 失败（faux provider 抛错），channel 不卡住，错误反馈到用户
7. 模拟用户连发 3 条消息（200ms 间隔），按 FIFO 顺序处理，无丢消息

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
| 备份建议 | 用户自定（`~/.harvey-agent/` 整个目录可 rsync 到外部存储或 commit 到 private git repo） | **不要** sync 到 iCloud Drive / Syncthing / Dropbox——这些会破坏 `proper-lockfile` 锁文件并产生 `.icloud` 占位符使 `fs.read` 失败。同步用 git private repo（push/pull 显式控制）；commit 前留意 `pending/*.md` 与 sessions jsonl 可能含敏感对话内容（工作机密、家人信息）——使用下述 `.gitignore` 模板 |
| `harvey doctor` 检查项 | typebox config 校验 / env vars 存在 / 路径可写 / **telegram bot getMe ping** / **config.providers.main 指定的 provider API key validate**（廉价 list models 调用，provider-aware：minimax、codex、openai 各用对应 endpoint） | 90% 的"装完跑不起来"是 token/key 拼错；getMe + validate 早于真实使用前 surface 出来 |

**最小 install 流程（首次设置）**：

```bash
git clone <harvey-agent-repo> ~/projects/harvey-agent
cd ~/projects/harvey-agent && npm install
cp config.example.json ~/.harvey-agent/config.json
# 编辑 config.json 填 botToken/apiKey 的 env 名
echo 'export ANTHROPIC_API_KEY=...' >> ~/.zshrc
echo 'export TELEGRAM_BOT_TOKEN=...' >> ~/.zshrc
harvey doctor                    # 校验 config + 路径 + env + telegram getMe ping
harvey install-service           # 安装 launchd plist
launchctl load ~/Library/LaunchAgents/com.harvey-agent.plist
```

至此 agent 长驻后台，重启 mac 自动起。

**`~/.harvey-agent/.gitignore` 模板**（如选择 git 同步）：

```gitignore
# 敏感运行时数据 —— 默认全部排除
sessions/
pending/
crashes/
logs/
*.lock
*.tmp

# 反过来，显式同步的内容（取消注释你愿意 commit 的）
# !core/MEMORY.md          # 共享事实——通常想跨设备同步
# !agents/*/workspace/MEMORY.md  # agent 私有事实——同上
# !agents/*/workspace/SOUL.md    # 人格设定——通常想跨设备同步
# !agents/*/workspace/AGENTS.md  # 行为约束——通常想跨设备同步
# !config.json             # ⚠️ 注意：不要 commit 含 botToken 明文的 config

# Provider 配置（永远不 commit，只用 env vars）
.env
.env.local
```

默认策略：**只同步 MEMORY/SOUL/AGENTS 文件**，sessions+pending+crashes+logs 留本机。这避免无意中把对话历史推到 git。

---

## 13. v0.2 路线图（启用条件）

v0.1（MVP）刻意把 auto-nudge 默认关闭，CLI 作为 v0.1 期间的主 curation 入口。**启用 nudge 不是按时间表，按数据/质量信号触发**——见 `docs/superpowers/decisions/2026-05-09-001-nudge-deferred-default-off.md`。

### Nudge 启用前置条件

- [ ] **数据**：`pending/` 累积 ≥ 50 条真实 candidate（覆盖 fact/preference/failure 三种类型各 ≥ 5 条）
- [ ] **反思 prompt**：阶段 4 EVAL 已通过 ≥ 0.8（前提条件，MVP 已验过）
- [ ] **Nudge prompt**：基于真实 pending 样本设计 ≥ 2-3 版迭代
- [ ] **Nudge EVAL**：在 ≥ 20 次模拟会话上，nudge 注入 + LLM promote 决策与人工判断一致率 ≥ 80%
- [ ] **MEMORY 字节预算**：core/agent MEMORY 大小 < 0.5 × byteCap（确保启用后增长还有空间）

### Nudge 启用步骤

1. **预迁移：reset 所有 pending candidate 的 `nextEligibleTurn`**
   - 原因：v0.1 期间用户通过 CLI dismiss 候选时，`dismissCount` 累计 + `nextEligibleTurn` 按"当时的 turnCount"计算。flag 翻转时 turnCount 已经过了几百轮，老 dismiss 的 `nextEligibleTurn` 全在过去 → **第一次 nudge 触发 → 全部候选一次性涌入 LLM**（cold-start flood）
   - 命令：`harvey memory reset-eligibility --agent <id>`——把所有 pending 的 `nextEligibleTurn = currentTurn + nudgeIntervalTurns`，分散重新出现节奏
   - 这一步是 v0.2 启用前的硬要求，CLI 子命令需在 v0.1 实装（增量很小，加在 `harvey memory` 命令族里）
2. 改 `config.memory.nudgeEnabled: true`
3. `harvey restart`
4. 跑 1 周观察：每天 `harvey memory log` 看 promotion 变化；如果发现 LLM 在 promote 垃圾，回滚 flag 继续调 prompt

### CLI dismiss 与 nudge 的兼容设计

为了避免上面那道 cold-start 迁移成必须步骤，**CLI `harvey memory dismiss` 即使在 nudgeEnabled=false 时也按"当前 turnCount + interval × 2^dismissCount"更新 `nextEligibleTurn`**——这样 flag 翻转时已经天然分散，迁移步骤可选不必选。但谨慎起见，预迁移命令仍需保留。

**回滚成本**：改一行 config + 重启。代码路径无回退成本。

### 后续机制（v0.3+）

- **机制 3 — Skill 抽取**：周期性扫 `pending/` 高 confidence 类，LLM 抽 skill markdown 进 `core/skills/`
- **机制 4 — 跨会话检索**：FTS5 索引 `sessions/*.jsonl`；新增 `recall_session(query)` tool
- **MEMORY 自动压缩**：超过 byteCap 80% 时 LLM summarize 老条目
- **OAuth + webhook 模式**（如果项目从个人扩展到多用户）

这些都不是 MVP scope；列出仅供 v0.2 完成后规划。
