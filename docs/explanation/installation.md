# 安装与启动原理 — harvey-agent

> 文档类型：explanation（理解类）
> 受众：未来的我 + 协作 agent
> 关联：[architecture.md](architecture.md) · [../how-to/runbook.md](../how-to/runbook.md) · [../reference/tech-stack.md](../reference/tech-stack.md)

本文解释 harvey-agent 的安装结构是什么、为什么这样设计、以及启动时系统做了什么。操作步骤见 [runbook.md §1](../how-to/runbook.md)。

---

## 1. 两件事：代码库 vs 数据目录

harvey-agent 安装分两个独立层：

| 层 | 位置 | 内容 | 变化频率 |
|----|------|------|---------|
| **代码库** | `~/Projects/harvey-agent/` | 源码、npm 依赖 | 升级时才变 |
| **数据目录** | `~/.harvey-agent/`（`HARVEY_HOME`） | config、workspace、session、memory、日志 | 每天都在变 |

这两层故意分离。**代码库是无状态的**，删掉重 clone 不丢失任何对话历史或 memory；**数据目录是有状态的**，是系统的唯一权威数据源。重启、升级、重装代码库时，harvey 从数据目录恢复 session 和 memory，对话继续。

`HARVEY_HOME` 环境变量控制数据目录位置，默认 `~/.harvey-agent/`。可以通过设置 `HARVEY_HOME=/Volumes/SSD/.harvey-agent` 把数据放到其他盘，代码库不感知位置变化。

---

## 2. 代码库结构：3 包 monorepo

```
packages/
├── lib/      # 纯逻辑层：类型、路径解析、config 校验、router、memory 文件读写
├── agent/    # Pi 集成层：tools、命令、反思、runtime（唯一 import Pi 的地方）
└── app/      # IO 层：Telegram channel、host 装配、CLI bin
scripts/
└── dev-setup.ts   # 一次性初始化向导
```

三包边界保证：`lib` 可被 CLI 直接调用而不拖 Pi 依赖；`app` 通过 `AgentLike` 接口与 Pi 解耦，测试时注入 fake agent 走同一代码路径（[ADR-005](../rfcs/2026-05-09-005-3-package-monorepo.md)）。

实际运行只需两个命令：

```bash
npm install          # 安装全部 3 包依赖（npm workspaces 自动处理）
npx tsx packages/app/src/bin/harvey.ts start   # 直接跑 TypeScript，无需编译
```

没有构建步骤，`tsx` 在运行时即时转译。

---

## 3. HARVEY_HOME 的结构与意义

`dev-setup.ts` 创建的目录结构及每个目录/文件的作用：

```
~/.harvey-agent/
├── config.json                   # 系统配置（唯一来源）
├── .env                          # 密钥（不进 git，harvey 启动时自动加载）
│
├── core/
│   └── MEMORY.md                 # 跨所有 agent 的共享事实
│
├── agents/<id>/
│   ├── workspace/
│   │   ├── SOUL.md               # agent 人格（进 systemPrompt，静态）
│   │   ├── AGENTS.md             # 行为约束（进 systemPrompt，静态）
│   │   └── MEMORY.md             # 该 agent 的私有记忆（每轮动态注入）
│   ├── sessions/
│   │   ├── <peer>.jsonl          # 与某个 peer 的对话记录
│   │   ├── <peer>.<n>.jsonl      # 滚动归档（超 1000 行自动 rename）
│   │   └── <peer>.meta.json      # turn counter + nudge 时间戳
│   └── pending/
│       └── <sessionId>-<ts>.md   # 反思生成的候选 memory（待手动 curate）
│
├── logs/
│   ├── host.log                  # 主进程
│   ├── channel.log               # Telegram 收发
│   ├── memory.log                # memory 文件操作
│   └── reflection.log            # 反思任务（含失败）
└── crashes/<ts>.log              # 进程崩溃 dump
```

### workspace/ 是 agent 的"办公桌"

每个 agent 有一个独立的 `workspace/` 目录，对应 Pi.Agent 的 workspace 参数（工具的文件读写白名单也基于此路径）：

- **SOUL.md**：人格描述，作为 systemPrompt 静态部分注入。agent 初始化时读一次，重启才更新。
- **AGENTS.md**：行为约束（如"不要主动发起话题"），同样静态注入。
- **MEMORY.md**：运行时积累的事实，每轮对话前动态注入（非 systemPrompt），不重启即可看到新写入。

### sessions/ 是对话的持久化存储

每个对话对方（peer）对应一个 `.jsonl` 文件。每轮对话结束后 append 一组 message；超过 1000 行时 rename 为 `<peer>.1.jsonl` 归档，新建空文件继续写。重启后 harvey 反向遍历所有 archive 文件，凑够 100 条消息恢复上下文，对话不中断。

jsonl 格式（每行一条 JSON message）的选择原因：append-only，不需要 SQLite，任意文本编辑器可读，误操作后 grep 即可看清历史（[ADR-007](../rfcs/2026-05-09-007-jsonl-session-storage.md)）。

### pending/ 是反思的"草稿箱"

每轮对话结束后，反思模块（异步）生成候选 memory 写入 `pending/`，文件头部是 frontmatter（confidence/type/reason 等元数据），body 是建议写入 MEMORY.md 的内容。候选不会自动提升，需要用 `harvey memory list/promote/dismiss` 手动 curate。这个机制保证 memory 不被 LLM 静默污染。

---

## 4. config.json 的概念结构

config.json 有四个顶层概念：

```
providers   → 用哪个 LLM、哪个模型、用哪个环境变量找 API key
agents      → 有哪些 agent 分身、各自的 workspace 在哪、开放哪些 tools
channels    → 有哪些消息入口（Telegram/Discord/飞书）、各自的 token 和白名单
bindings    → 把 channel 里来的消息路由给哪个 agent
```

**providers 和 agents 是解耦的**：agent 通过 `providerKey`（默认 `"main"`）引用 provider，provider 本身是命名的配置块。这样多个 agent 可以共用同一个 LLM 配置，也可以给反思 agent 配一个独立的低成本 provider 避免抢配额。

**bindings 是路由规则**：每条 binding 描述"满足什么条件的消息，发给哪个 agent"。匹配优先级：`peer 精确 > accountId 精确 > channel-only`，同优先级按数组顺序取第一条。没有命中任何 binding 时，`defaultAgentId` 兜底。

config.json 里**不存密钥**，只存密钥的环境变量名（如 `"apiKeyEnv": "MINIMAX_API_KEY"`）。这样 config.json 可以安全放进 git。

---

## 5. dev-setup.ts 做了什么

`dev-setup.ts` 是一次性的引导脚本，不是系统的一部分。运行后即可删除，重跑也幂等（已有的文件跳过）。它做以下事情：

1. **交互式收集参数**：agent ID、LLM provider/model、API key 变量名、Telegram token 变量名、allowFrom peer 列表。
2. **创建目录结构**：workspace/sessions/logs/core 等全部目录。
3. **生成 config.json**：填入收集到的参数，格式符合 typebox schema。
4. **生成 .env 模板**：包含 API key 和 bot token 的占位符，供用户填入真实值。
5. **生成 SOUL.md / core/MEMORY.md**：最简占位内容，可随时手动编辑。
6. **运行 harvey doctor**：验证配置是否完整；此时 env vars 通常还没填，doctor 会报 warning，属正常。

手动创建这些文件也完全可以，dev-setup 只是省去了重复劳动。详见 [runbook.md §1.2](../how-to/runbook.md#12-手动路径dev-setup-失败时备用)。

---

## 6. 密钥管理原则

harvey-agent 的密钥链：

```
Telegram BotFather → bot token → TELEGRAM_BOT_TOKEN 环境变量
LLM provider 控制台 → API key  → MINIMAX_API_KEY 环境变量（或其他名称）
```

密钥的加载优先级（高到低）：

1. **Shell 里已 export 的变量**（临时覆盖，适合测试不同 provider）
2. **`~/.harvey-agent/.env`**（长期配置，harvey start/doctor 启动时自动加载）
3. 没有 → doctor 报错，start 拒绝启动

`.env` 格式是标准的 `KEY=VALUE`，不需要 `export`，不需要引号。`.env` 本身不进 git（`.gitignore` 默认排除）。

---

## 7. harvey doctor 的作用

`harvey doctor` 是启动前的健康检查，分几类校验：

| 检查项 | 通过条件 | 失败后果 |
|--------|---------|---------|
| Node 版本 | `>= 20` | warn（可继续） |
| config.json 存在且合法 | typebox schema 通过 | exit(1) |
| 必需环境变量已设置 | 每个 `apiKeyEnv` / `botTokenEnv` 对应的 env var 非空 | exit(1) |
| HARVEY_HOME 目录可写 | 目录存在且有写权限 | exit(1) |
| Telegram token 格式 | 匹配 `\d+:[A-Za-z0-9_-]{35}` | warn（token 可能无效） |

`harvey doctor` 幂等且安全，任何时候可以重跑诊断。它不启动服务，不消耗 API 配额。config 修改后运行一次 doctor 是好习惯。

---

## 8. harvey start 的启动序列

`harvey start` 运行后系统依次做以下事情：

```
1. 加载 .env 文件（dotenv）
2. 读取并校验 config.json（typebox，失败立即 exit(1) + 结构化诊断）
3. 初始化每个 agent 分身：
   a. 读取 workspace/SOUL.md + AGENTS.md → 组装 systemPrompt
   b. 读取 sessions/<peer>.jsonl（最近 100 条）→ 恢复上下文
   c. 创建 Pi.Agent 实例（不发 LLM 请求）
4. 按 config.channels 初始化 channel adapters（Telegram 开始 polling）
5. 就绪，等待消息到来
```

整个启动过程不调用 LLM，不产生费用。直到第一条消息到达，Pi.Agent 才发起第一次 LLM 请求。

**session 恢复是透明的**：harvey 重启后，用户发消息，Pi.Agent 已经带着历史上下文（最近 100 条）答复，对话无缝续接。用户不需要也不应该感知到重启。

---

## 9. 一条消息到达时发生什么

启动后，每条入站消息的处理路径（简化）：

```
Telegram 消息到达
  → Channel adapter 构造 ChannelMessage{channel, accountId, peer, text}
  → allowFrom 过滤：peer 不在白名单 → 静默 drop
  → slash 命令检测：/stop /new /undo /rename /help → 走命令路径
  → Router.route(msg) → 找到对应 agentId
  → PromptQueue[(agentId, peer)] 串行队列入队
  → transformContext hook（每轮）：
      读 core/MEMORY.md + agents/<id>/MEMORY.md → 拼 <persistent-context> 块前缀
  → Pi.Agent.prompt(text with context)
  → LLM stream → tools execute（如有）→ 流式回复
  → Channel adapter 过滤掉 <persistent-context> 块，发回 Telegram
  → agent_end 触发 → 反思模块异步入队（不阻塞回复）
  → jsonl append（本轮消息落盘）
```

PromptQueue 保证同一个 `(agentId, peer)` 组合的消息串行处理，不会并发。队列满 10 条时新消息收到 "还在处理之前的消息..." 回执并 drop。

---

## 10. 多 agent 如何隔离

config.json 里每个 agent 有独立的 `workspace` 路径，意味着：

- SOUL.md / MEMORY.md 完全独立（"coding agent" 和 "life agent" 的记忆互不可见）
- sessions 目录独立（历史对话不串）
- pending 目录独立（候选 memory 不串）
- Pi.Agent 实例独立（各自的 systemPrompt、state、tool 白名单）

`core/MEMORY.md` 是唯一的跨 agent 共享入口，适合写所有 agent 都需要知道的事实（如"用户是左撇子"）。

---

## 延伸阅读

| 想了解 | 看哪里 |
|--------|--------|
| 安装/部署具体步骤 | [how-to/runbook.md](../how-to/runbook.md) |
| 运行时完整架构（数据流图） | [explanation/architecture.md](architecture.md) |
| config.json 完整 schema | [reference/tech-stack.md](../reference/tech-stack.md) |
| memory 系统工作原理 | [explanation/architecture.md §3.2–3.4](architecture.md#32-路径-2用户说记住-x--同步-memory-写) |
| session jsonl 格式细节 | [explanation/architecture.md §5](architecture.md#5-session-持久化) |
