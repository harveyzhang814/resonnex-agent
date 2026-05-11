# Agent Runtime 模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游产品经验、明确 v0.1 scope

---

## 1. 为什么 PM 该关心这个模块

agent runtime 是用户每条消息从"被 channel adapter 解析出来"到"agent 开口回话"中间的全部机制。它决定四件用户能直接体感到的事：

- **agent 第一次被召唤要等多久**——是 100 毫秒（实例已在内存）还是 3 秒（每条消息冷启动重装 SOUL/AGENTS/tools）。
- **用户连发两条消息会发生什么**——后一条插队、被 drop、还是排队等第一条跑完。
- **用户按 `/stop` 后再发新消息会不会崩**——dangling tool_use 不兜底，provider 直接返回 HTTP 400，agent 沉默或吐 stack trace。
- **agent 看不看得到用户刚改完的 MEMORY.md**——memory 注入时机决定"我刚记的事下一句就生效"还是"必须重启"。

跳过这个模块的设计审查，最坏的用户可见问题是**第三条**：用户中断长任务后任何后续消息全都失败，且每次失败前都会消耗一次 LLM 配额。这不是性能问题，是 correctness 问题，无法靠重试缓解——必须在 messages 数组到达 provider 之前修。

第四条次坏：MEMORY 即时生效是 harvey 区别于 ChatGPT 的核心 UX 承诺。如果 memory 注入路径错（比如不小心烧进 systemPrompt），用户改完 MEMORY 要等开新 session 才生效，整个"agent 在学我"的产品叙事就崩了。

第一条和第二条是性能问题——做错了用户会觉得"agent 反应慢"或"为什么我发了消息它没回"，但都不会崩，可以 v0.2 修补。

对终端用户的产品定位：runtime 是 harvey 的"心跳层"。用户感知不到它存在时它就是合格的；一感知到它必然是出了 bug。这条原则决定 §4.1 的"v0.1 必做"清单——所有列入的项都对应"用户会感知到的某个错误模式"，不列入的项即使工程上看起来重要（比如 ContextEngine 抽象基类）也按"不影响用户感知"原则推到 §4.4 主动放弃。

---

## 2. 两个参考产品的产品定位与能力

### 2.1 openclaw 在这个模块解决什么用户问题

**用户场景**：openclaw 是产品级的多 agent / 多 channel / 多账户 hub，跑在 daemon 进程里。一个用户可能同时挂着多个 Telegram bot token、多个 Discord guild、cron 任务，每个 agent 服务不同业务（coding / research / 客服）。多用户、多设备共用同一个进程。

**它支持的能力**：

- 同一进程跑多个 agent，每个 agent 有独立 workspace、独立 tool allowlist、独立 system prompt。
- 同一 agent 在不同 channel / 不同 chat 里跑独立 session（消息历史隔离）。
- 用户中途按"中断"，agent 不仅停下，还会把"被中断"作为一条 system 消息记到对话里，下次说话能看到上下文里"上次没说完"。
- 支持 graceful shutdown：进程收到关停信号后不再接新消息，但等当前正在跑的 turn 跑完。
- 接口预留 harness 抽象，未来可以让某个 agent 的实际执行器替换成"调用 claude-code 子进程"而不是嵌入式 Pi。
- 多账户 / authProfile rotation：同一 agent 可以挂多个 LLM 账号，rate limit 时自动切换。
- 跨 session 的 cron 任务通过全局 lane 执行，与 user-facing session 隔离。

**这是怎么实现的**（PM 视角的机制层叙述）：

openclaw **不直接消费 pi-agent-core**——它走 pi-coding-agent 这一层中间封装。pi-coding-agent 暴露的是 createAgentSession 工厂，里面隐藏了 SessionManager / SettingsManager / providerSelector 几个子系统。openclaw 的 runtime 代码只见 AgentSession 接口（含 .agent / .messages / .prompt / .abort 四个口子），从不直接 new Pi.Agent。这一层把"消息持久化、provider 切换、profile 解析、dangling tool 兜底"全包了。这是 harvey 与 openclaw 最关键的架构分歧——harvey 直接 import pi-agent-core，pi-coding-agent 那一层提供的所有兜底，harvey 都要自己实现或主动放弃。

这层选择是 openclaw 团队几年前的产品决策：他们当时同时维护多个 agent 产品（pi-coding-agent、openclaw、还有第三方），把"会话编排"沉淀成共享中间层是商业理性。harvey 不是产品矩阵，单一 agent 框架，借不到那层投入回报。

每条用户消息进 runtime，openclaw 都从头重新装配一次"会话编排器"。装配步骤：从 jsonl 读出过去消息历史 → 用最新的 SOUL.md / AGENTS.md 重新拼 system prompt（4 层结构）→ 按 agent 配置实例化 tools 表 → 订阅 Pi 的生命周期事件（agent_start、tool_use、tool_result、agent_end）。装完跑一个 turn，跑完整个对象释放。下一条消息再装一次。

per-message 装配的代价是**每条消息都有几百毫秒的冷启动开销**，但好处是**重启 / 崩溃恢复几乎免费**——重启后下条消息进来时和正常情况走完全相同的代码路径，不需要单独的 reload 逻辑。

多 agent / 多 session 并发用"lane 队列"机制串行化：每个 (agentId, peer) 组合对应一个独立队列、并发度 1；不同 (agentId, peer) 跑在不同 lane 上互不阻塞。lane 名字按 sessionKey 派生（约等于 `session:<agentId>:<peer>`），所以"同一个用户对同一个 agent 的多条连续消息"必然按到达顺序串行，"同一用户对两个不同 agent"可以并行。还有一个进程级的 `gatewayDraining` 标志：收到 SIGTERM 后置位，新进入的消息直接拒绝入队，已在跑的 turn 跑完才退出。

abort 不是"按一下就立即清理一切"——它走 SessionManager 抽象，由 SessionManager 在持久化前自动补齐缺失的 toolResult 占位（按 provider 切换文本：openai-responses 用 "aborted"，其他 provider 用 undefined 让 SessionManager 选默认）。openclaw 自己几乎没写 abort 后的扫尾逻辑，所有 message 完整性兜底都依赖 pi-coding-agent。

prompt 拼装在 openclaw 这边走 4 层结构（buildAttemptSystemPrompt 拼装）：base persona（agent 性格定义）→ agent-specific instruction（这个 agent 是谁、要做什么）→ tool 用法注解（每个 tool 何时该调）→ runtime context（当前时间、平台名）。这 4 层在每次 attempt 重新拼接，所以"用户改了 SOUL 下条消息就生效"是免费的。memory 注入有两条独立路径：plugin hook 里的 prependContext（在 systemPrompt 后面追加 memory 段）和 ContextEngine.assemble（重写整个 messages 数组，可以删除中段 messages 用摘要替换）。两条路并存让 plugin 作者可以按需选——但代价是 context 装配代码分散在 5 个以上文件，调试时排查面大。

### 2.2 hermes-agent 在这个模块解决什么用户问题

**用户场景**：hermes 是单 agent（per-process）的个人助手。一个用户配一个 agent，挂在 Telegram / 命令行 / 网页等多 channel 上。所有 channel 的消息汇到同一个 agent，按到达顺序处理。它的产品定位是"个人深度助手"，重视"agent 行为风格连续 + 记忆持久 + 在长任务中能被柔性引导"。

**它支持的能力**：

- 单 agent 但跨多 channel——同一 agent 既能通过 Telegram 聊天也能用命令行 oneshot。
- 用户中途按"中断"立即停下当前 tool loop（强打断）。
- 用户**不**按中断、但想"顺便也看下 X"——hermes 提供 steer 机制：把新输入塞到下一条 tool result 末尾，模型下一轮看到它当作"工具反馈的额外补充"，**不打断当前流式输出**。
- LLM 反复自循环 tool 调用时，达到 iteration budget（默认 90 轮）会强制结束 turn，避免跑飞。
- 同 session 多轮里 system prompt 不重建，保 Anthropic prompt cache prefix 命中。
- message sequence repair：每次 API call 前自动扫描 messages 数组，修复 role 错乱（user→user 紧邻、tool 紧邻 user 等 schema 违规），降低 provider 400 概率。
- skill curator：定期 fork 一个独立 agent 整理 skills 库，把零散 narrow skill 合并成更广的 skill。harvey 的 reflection 借鉴这个"独立 fork agent + skip context"工程模式，但解决的产品问题完全不同。

**这是怎么实现的**（PM 视角的机制层叙述）：

hermes 是单一 AIAgent 巨型 Python 类（一万多行），LLM 调用、tool 调度、memory、steer、interrupt 全部在一处。在 gateway 模式下也是**per-message 重新构造 AIAgent 对象**，跑完释放，session 持久化全靠 SQLite（messages、system_prompts 两张表）。CLI 模式下 AIAgent 常驻一个，多轮复用。

system prompt 第一次构建时按 7 层装配（agent identity / 用户 system prompt / persistent memory / skills 指南 / context 文件 / 当前时间 / 平台格式提示）拼成一整段，**写入 SQLite**。同 session 后续轮次直接从 SQLite 读旧版本，**不重建**——因为重建会让 prompt cache prefix 失效。代价是"用户改 SOUL 后下一轮还看到旧版"，hermes 的处理方式是"开新 session 才会用最新 SOUL"。

memory 注入走两条路并存：内置 memory provider 把记忆烧进 system prompt（缓存友好但更新延迟一个 session）；外部 memory_manager 走"运行时拼到当前 user message 末尾"（每轮新鲜但破 cache）。两条路同时跑。关键工程细节：每次发请求前先**深拷贝**消息数组，把 memory 拼到拷贝后的 user message 上，**原始 messages 数组不动**；持久化时只写原始数组，不写带 memory 的拷贝版。这样磁盘上的 jsonl/SQLite 永远是干净对话，memory 是运行时注入的"装饰"。

context engine 是 hermes 抽象出的"组装这一轮要发给模型的 messages 数组"的协调器。它在每次 LLM 请求前跑一遍：load 持久 messages → 按 turn 边界切窗口 → 注入 system prompt → 拼 memory → 应用压缩策略。压缩策略包括"按 token 上限截断最旧 messages"和"摘要替换中段 messages"，目前 hermes 默认开"截断"不开"摘要"。harvey 不抄 context engine 抽象（spec §3.1.1 决定走 transformContext 单入口），但要借用它"组装顺序"的思考方式。

abort 机制：用户按中断时设置 `_interrupt_requested` 标志，tool loop 在每次循环顶端检查标志并 break；同时把信号广播到 tool 子线程（防止 long-running tool 调用阻塞退出）。

steer 机制：用户输入文本时如果选 steer 模式，文本被塞到 _pending_steer 缓冲区；当前 tool batch 结束后由 loop 把它拼到最近一条 tool result 的 content 末尾，模型下次迭代看到。整个过程不打断 stream。这个机制在 hermes 里是产品差异化的核心——他们用户场景里有大量"agent 跑长 research 任务，用户中途想到一个相关问题但不想打断进度"的诉求，强 interrupt 让任务从头来代价大、不打断又没法说话，steer 是这两难之间的产品答案。

iteration budget 在 hermes 设默认 90 轮——超出强制结束 turn 并插一条 system 消息说明"已达迭代上限"。这个数字是几年实战 tune 出来的：复杂 research 任务可能正常跑到 60-80 轮（多次读文件、跨页面 grep、写中间报告），90 给余量；超过 90 通常是死循环。harvey 个人产品 50 轮足够，因为产品定位偏对话式而非 deep research。

### 2.3 三者横向对比表

下表 14 行覆盖 runtime 模块所有产品决策维度，按"依赖链 → 装配/缓存策略 → 上下文与记忆 → 并发与中断 → 持久化 → 高级能力 → reflection"分组。harvey 列里加粗的是与 spec 决定一致的项；其他是与 openclaw 或 hermes 偏离的项，§3 关键发现段会逐一展开为什么偏离。

| 维度 | openclaw | hermes-agent | harvey 当前设计 |
|---|---|---|---|
| **依赖链** | 走 pi-coding-agent 高层封装；不直接消费 pi-agent-core | 自包 LLM provider client + 自实现 tool loop；无中间封装 | 直接消费 pi-agent-core 的 Agent；createAgent 工厂封装一层 |
| **Agent 实例缓存** | 不缓存——每条消息从头装配，跑完释放 | gateway 模式不缓存，CLI 模式常驻一个 | lazy init + 长驻缓存：agentId 第一次被路由到时构造，之后命中 Map |
| **冷启动开销** | 每条消息几百毫秒装配（profile resolve + session manager open + tool registration + system prompt 拼装） | 每条消息构造 AIAgent + 加载 session + 重建 / 加载 system prompt | 首条消息构造一次，后续接近 0 |
| **systemPrompt 是否动态** | 静态——每次 attempt 重装一次塞入；session 内不变 | 静态——单 session 内只 build 一次，从 SQLite 加载历史版本保 cache | 静态——构造时把 SOUL+AGENTS 装入；改 SOUL 须重启 |
| **systemPrompt 装配层数** | 4 层 | 7 层 | 2 层（SOUL + AGENTS） |
| **memory 注入路径** | 双轨：plugin hook prependContext + ContextEngine.assemble 重写整个 messages 数组 | 双轨：system prompt 烧进去 + 运行时拼到当前 user message 末尾 | 单一 transformContext 入口：每轮 LLM call 前在 last user 前缀注入 `<persistent-context>` 块 |
| **memory 更新到生效延迟** | 跨 attempt 即生效（每条消息重读） | system prompt 路径 = 下个 session 才生效；user message 路径 = 下轮即生效 | 下轮即生效（每轮重读 MEMORY 文件） |
| **多消息并发模型** | per-sessionKey lane 队列（concurrency=1），跨 session 并行 | 单 agent，gateway 串行入队；steer 提供"非打断式插话" | per-(agentId, peer) p-queue（concurrency=1），队列上限 10 + drop |
| **abort 后 dangling tool_use** | SessionManager 自动补合成 toolResult（按 provider 切换） | tool loop 自然 break；下次 prompt 前 _repair_message_sequence 修复 | 必须自己实现——同步扫 state.messages 找 orphan tool_use 合成兜底 |
| **打断语义** | activeSession.abort() + 可注入"yield interrupt"系统消息让下次 prompt 知道发生过 | interrupt（强打断）+ steer（柔性插话）双模式 | abort 强打断 + 串行队列 drop（不做 steer） |
| **session 持久化** | jsonl（pi-coding-agent SessionManager 管） | SQLite（WAL + retry） | jsonl per peer + meta.json turn counter；proper-lockfile 保护 |
| **iteration budget** | 默认无显式上限（依赖 provider token cap） | max_iterations=90 默认上限，超出强 break | 当前 spec 未设——风险点，§4.2 建议补 |
| **graceful shutdown** | gatewayDraining flag + waitForActiveTasks | 无显式 drain | spec §12 提及自重启，未明确 drain 机制 |
| **context 压缩** | ContextEngine.assemble 内置截断 + 摘要 hook | 内置截断；摘要 hook 默认关 | MVP 不做（让 jsonl 自然滚动 + 长会话靠 reflection 输出 memory 缓解） |
| **steering 注入** | 不内置（依赖 yield-interrupt 模式插系统消息） | _pending_steer + tool result append | 不做（spec §3.1.2 主动放弃，等 v0.2 trigger） |
| **reflection 触发点** | 不内置；后台任务走 lane 队列 | 不内置 reflection（curator 是 skill 库维护，不同概念） | agent_end 事件 + waitForIdle + 独立 Pi.Agent 实例做反思 |

---

## 3. 关键机制与产品发现

### 3.1 Pi.Agent 的"prompt → tool 回环 → agent_end"是 harvey runtime 的引擎

**现象**：harvey 把"agent 处理一条用户消息"映射到 Pi.Agent 一次 `prompt(text)` 调用，但这一次调用内部是一个**多步骤的 LLM ↔ tool 回环**，不是单次 LLM 请求。

**机制详解**：用户消息进入 runtime 后调 prompt(text)。Pi 内部按以下循环跑：

1. 流式拿模型输出。
2. 如果输出含 tool_use 块就执行对应 tool 拿 tool_result。
3. 把 tool_result 当作下一轮的输入接着流式拿模型输出。
4. 如果模型这次只产 text 不产 tool_use 就结束。

每次循环（不管是首次 LLM call 还是 tool result 触发的下一次 LLM call）Pi 都会**重新调用一次 transformContext hook**，把 hook 返回的 messages 送给模型。当模型最终产出纯文本结束这一轮时，触发一次 agent_end 事件给所有订阅者。整轮所有 messages（用户输入、模型输出、所有 tool_use、所有 tool_result）按顺序追加到内部的 state.messages。prompt(text) 这个调用本身在整个回环跑完才 resolve。

**为什么这么设计**：单条用户消息可能引发"读文件 → 看完决定再读一个 → 改文件 → 跑测试 → 报告结果"这种 5 步 tool 链，每一步都需要模型重新决策。把它折叠成一次 prompt 调用让 caller（harvey 的 channel adapter）不用关心中间步数；而 transformContext 在每个子步骤都跑，是为了让"用户改完 MEMORY 后正在跑的长 turn 也能即时看到新记忆"成立。

**tradeoff**：调一次 prompt 实际可能消耗 5-50 个 LLM 子调用 + 等量 tool 执行时间，单条消息的总延迟很难预测（5 秒到 5 分钟都可能）。abort 必须能在任意子步骤中断，这就要求 abort handler 处理"模型已说要调 tool 但 tool_result 还没回写"这种半成品状态——也就是 dangling tool_use 兜底的来源。transformContext 在每次子调用都跑意味着同一 turn 里 MEMORY 文件可能被读 5-50 次，IO 浪费可观。

**对 harvey 的产品含义**：harvey 直接消费 pi-agent-core，所以 prompt 回环的机制是 harvey runtime 的**唯一**抽象——必须把 prompt / tool / agent_end / abort 这四个原语用熟，不能再往下封一层。spec §3.1 把这四个原语列为"agent 唯一可被外部触动的接口"是对的。tool 内部读 MEMORY 重复 IO 的问题在 §3.4 给出 turn-scoped cache 优化建议。

这条机制还隐含一个产品边界：harvey 的 channel adapter 在 await prompt(text) 期间只能等，无法主动给用户发"正在调用 read_file..."这类中间状态——要给用户进度反馈必须通过订阅 Pi 的 tool_use 事件。phase 1 是否暴露这个进度到 channel 是开放问题（不在本报告 scope，留给 channel-layer 调研）。

另一个产品边界：因为 prompt() 不 resolve 到 tool 跑完，每条消息的"结束信号"是 prompt 返回的那一刻。channel adapter 应该用 prompt 的返回值（文本 + role）作为"agent 说完了"的信号，而不是订阅 agent_end 事件——后者是 reflection 等内部 listener 的钩子，channel 不该并行订阅。

### 3.2 不缓存 vs 长驻缓存：harvey 反着 openclaw 走

**现象**：openclaw 每条消息从头装配整个 session，跑完释放；harvey spec §3.1 走 AgentManager lazy init + 长驻缓存——agentId 第一次被路由到时 new Pi.Agent(...) 一次，之后所有消息都命中内存里的同一个实例。

**机制详解**：openclaw 的每次装配开销在数百毫秒级，分布在五个步骤：

1. auth profile 解析（按 agentId 找配置 + 解 token）；
2. SettingsManager 创建（合并默认 + agent 特定 + 当前 channel context）；
3. SessionManager.open（按 sessionKey 加载 jsonl + 初始化 messages 状态）；
4. tool registration（按 agent 配置实例化 tools 表，注册到 Pi）；
5. systemPrompt 4 层拼装（buildAttemptSystemPrompt）。

它能这么做是因为 daemon 跑在服务器上，CPU 充裕；多账户切换、SOUL 修改后即时生效、重启崩溃恢复都靠"每次重新装一次"获得。

harvey 的 AgentManager 反过来——构造一次后内存里持有 Pi.Agent 实例直到进程退出，agentId 多 1 个就多 1 个 Pi.Agent。状态机：

- 第一次 manager.get(agentId) → cache miss → 构造（read SOUL / AGENTS / tools allow → new Pi.Agent → 注册 transformContext → 注册 agent_end listener → reload state.messages from jsonl → dangling tool 兜底）→ 写入 Map 返回；
- 后续 get → cache hit 直接返回，几乎 0 开销。

**为什么这么设计**：harvey 是个人单设备产品，跑在用户笔记本上，每条消息几百毫秒冷启动累积起来对"agent 像个人"的体感杀伤大。个人场景下 agent 数量少（约 5 个）+ 单进程，长驻缓存不会爆内存（每个 Pi.Agent 实例 ~5-10MB 量级）。session 状态由 Pi 自己的 state.messages 管，重启时由 reload 路径从 jsonl 还原。

**tradeoff**：长驻缓存的代价是**修改 SOUL.md / AGENTS.md / tool config 后必须重启进程才生效**（spec §12 已写）。openclaw 那边改完下一条消息就生效，harvey 这边要 ⌘+Q 再启。同时长驻意味着任何 in-memory state 都跨消息保留——bug 一旦让 state 进入坏状态就一直坏到重启，不像 openclaw 每条消息都有"自然清零"。

**对 harvey 的产品含义**：缓存策略不变（spec §3.1 决定正确）。但要把"重启敏感"这件事在 doctor 子命令里做检查——如果检测到 SOUL.md mtime > 进程启动时间，提示用户"修改未生效，请重启"。还要在 phase 1 加一个 manager.evict(agentId) 接口（仅 testing-only 入口，不暴露给用户），方便测试 + 未来支持 SIGUSR1 触发热重载（spec §12 说不做但接口可预留）。同时 reload path（启动时从 jsonl 还原 state.messages）必须在 cache miss 路径上跑——不能跳过 SOUL/AGENTS 装载或 dangling tool 兜底，否则启动后第一条消息可能因为没修复上次崩溃留下的半成品对话而失败。

### 3.3 openclaw 不直接消费 pi-agent-core，harvey 必须自己实现 dangling tool_use 兜底

**现象**：用户在 agent 调 tool 跑到一半（模型已说"我要调 read_file"，tool 还没回 result）按 /stop。abort 后 messages 数组里留下了一个孤立的 tool_use 块没有配对的 tool_result。下次用户发新消息时，runtime 把这个数组送给 provider，绝大多数 provider（Anthropic、OpenAI、MiniMax）会返回 HTTP 400 "tool_use without matching tool_result"。

**机制详解**：openclaw 之所以不需要自己处理这件事，是因为它走 pi-coding-agent 的 SessionManager 抽象。SessionManager.append 在持久化阶段自动扫描 messages，给所有缺 tool_result 的 tool_use 合成一个占位 result（按 provider 切换文本）。openclaw 自己的 abort handler 只调 activeSession.abort() 和"queueYieldInterruptForSession"——把"被打断"作为系统消息插进对话，让下次 prompt LLM 看到上下文里有"上次被中断"。

兜底逻辑分两步：扫描 + 合成。扫描遍历 messages 数组，对每条 assistant message 检查它的 content 数组里所有 type=tool_use 的块，记录每个 tool_use 的 id；然后扫所有 tool_result message，统计哪些 tool_use_id 已经有对应 result。差集就是 dangling 集合。合成阶段对每个 dangling tool_use 创建一条 user message 含 tool_result 块，is_error=true，content 是统一兜底字符串。

harvey 不消费 pi-coding-agent 这层（spec §4.4 主动放弃），意味着 SessionManager 提供的所有 message 完整性兜底**全部消失**。harvey 必须自己在 abort 完成后同步扫一遍 state.messages，对每个无配对的 tool_use 合成一条 `tool_result { is_error: true, content: "[aborted by user]" }`，push 进 messages，然后才允许写盘 / 接下条 prompt。同样的兜底必须在 reload path（启动时从 jsonl 还原 state.messages 后）也做一次——上次进程崩溃可能留下半成品。

**为什么这么设计**：模型 API 设计假设 tool_use 和 tool_result 总是成对出现——这是 provider schema 层的硬约束，不是 prompt engineering 问题。任何 abort、crash、iteration budget 触发都可能产生半成品对话，必须修复才能继续。openclaw 把修复下推到 SessionManager 是为了让所有"消息变更"路径都过同一个守护层；harvey 不引入那层，就要在更近的地方（abort handler + reload path）做。

**tradeoff**：harvey 自己写这段扫描有两个隐藏复杂点。一是**时序**——abort 后要在"agent_end 事件触发后" vs "下条 prompt 之前"哪个时机做？太早 Pi 内部还在写 messages，太晚 reflection listener 已经看到坏状态。spec §3.5 给的答案是"abort 同步扫尾 + isAborting flag 互锁 reflection"，需要在 phase 1 verify Pi.Agent.abort() 触发 agent_end 的具体时序（同步 vs 异步）。二是**合成内容字符串**能否被所有目标 provider 接受——openclaw 按 model.api 切换文本是有原因的，某些 provider schema 严格要 result 不能为空但又对内容字符做检测。harvey 用 `[aborted by user]` 是合理猜测，phase 1 必须真跑一次每个目标 provider（minimax + anthropic + openai-compatible）验证。

**对 harvey 的产品含义**：这是 harvey **必须自己造、不能借的核心轮子**之一。spec §3.5 已意识到，但没把"verify provider 接受"列为 phase 1 必做项。建议把这条加到 §4.1 的 "v0.1 必做"。失败模式是用户体验上"按 /stop 后再发任何消息都报错"，且错误来自 LLM provider 层（HTTP 400），channel adapter 拿到的是裸 error，很难给出友好提示——必须在不到达 provider 之前就修。

兜底之外还有一个连带问题：dangling tool 的另一个产生源是**进程崩溃**。reload path 从 jsonl 还原 state.messages 后，如果上次进程在 tool_use 写盘后、tool_result 写盘前崩，jsonl 里就有 dangling tool_use。这种情况下兜底必须在 reload 之后立刻跑一次，否则启动后第一条用户消息直接 400。openclaw 不需要担心这个是因为 SessionManager.append 在写盘阶段就保证了 message 完整性（写出去的总是配对的）；harvey 用裸 jsonl + proper-lockfile，写盘语义没那层守护，必须在读回时补。

第三个产生源是 **iteration budget 触发**（v0.2+）。当 LLM 自循环超过 50 轮被强制 abort 时，最后一轮往往刚说完 tool_use 就被打断，留下 dangling。这条要在 iteration budget handler 里调一次兜底——和正常 abort 路径用同一个兜底函数，保证行为一致。

汇总三个产生源 + 三个兜底调用点：

| 产生源 | 兜底调用点 | 兜底前必须发生什么 |
|---|---|---|
| 用户按 /stop | abort handler 同步路径 | agent.abort() 已调用，Pi 内部 stream 已停止 |
| 进程崩溃后 reload | reload path 装载 state.messages 之后 | jsonl 已读完，messages 数组完整 |
| iteration budget 触发 | budget handler 强制 abort 之后 | 同 /stop 路径 |

### 3.4 transformContext 是 harvey 的 memory 注入唯一入口，反着 openclaw / hermes 的双轨设计

**现象**：openclaw 走"plugin hook prependContext + ContextEngine.assemble 重写整个 messages 数组"两条路（context 装配代码分散在 5 个以上文件）；hermes 走"内置 memory 烧进 system prompt + 外部 memory_manager 拼 user message 末尾"两条路。harvey spec §3.1.1 决定**只用 transformContext 一条路**，每轮在 last role==='user' 的消息前缀注入 `<persistent-context>` 块。

**机制详解**：transformContext 是 Pi.Agent 提供的 hook——构造 Agent 时传入一个函数，Pi 在每次 LLM call 前都调用它，传入当前 messages 数组，期望返回（可能修改过的）messages 数组。harvey 的实现按四不变量约束：

1. **纯函数**，不依赖外部可变状态——同样的 messages 输入永远得到同样的输出；
2. **不 mutate 输入数组**，而是 deep clone 后修改克隆体——保证持久化路径看到的是 pre-transform 版；
3. **找最后一条 role==='user' 的消息**，把 `<persistent-context>...</persistent-context>` 块拼到它的 content 前面（不是末尾，spec §4 决策）；
4. **持久化路径只看原始 messages**（pre-transform），所以 jsonl 文件里永远是干净对话，memory 注入只在内存中"装饰"送给模型的版本。

**为什么这么设计**：单入口的好处是调试集中——任何"为什么 agent 看到了 X" 或 "为什么 agent 没看到 X"的问题都只需要看一个文件。openclaw 那种分散设计在产品级 hub 里能赚到极大灵活度（每个插件都可以改 context），但代价是每出一次 bug 排查面横跨 5 个文件 + 3 层 hook 顺序。hermes 双轨是历史包袱——先写了 system prompt 注入，后来发现"用户改了记忆下一轮没生效"再补外部 manager。harvey 无历史包袱，可以一次走对。

**tradeoff**：单入口的代价是**灵活度低**——未来如果想做"按消息内容动态决定注入什么 memory"就要在 transformContext 里塞条件分支，多分支后这个文件会快速膨胀。同时单入口意味着 transformContext 是 harvey 整个 memory 子系统的瓶颈点：它调用一次卡顿一次。hermes 的"prefetch caching across tool loop"机制说明这个 hook 在 tool loop 里被反复调用是常态——5-50 次 / turn 都正常，每次都重读 MEMORY 文件 IO 累积起来不是零。

**对 harvey 的产品含义**：单入口策略保留（spec §3.1.1 决定正确）。具体实施要点：

- **必须实现 turn-scoped MEMORY cache**——agent.prompt() 入口处 read MEMORY 文件一次，via WeakMap 或 closure 把内容传给该轮所有 transformContext 调用复用，保证"同一 turn 内 memory 一致 + 不重复 IO"。这不改变 spec §3.1.1 的契约（每轮重读语义不变），是 implementation 优化。
- **借鉴 hermes 的 fence 风格**——`<persistent-context>` 块里加一句 system note 解释"这是 agent 持久记忆，不是用户新输入"，避免模型把 memory 误读成"用户在自言自语"。一行 prompt 工程改进，零工程量。
- **deep clone 的深度必须明确**——transformContext 的 clone 要递归到所有 message 的 content 字段（不只是数组本身），否则 mutate clone 中的 user message content 字符串时会因 string 是 immutable 这条 JS 语义而看似没事，但 content 若是数组（含 text + image blocks）就会污染原数组。spec §3.1.1 写"deep clone"没指定 clone 深度，phase 1 实施时要在代码注释里明确"使用 structuredClone 或等价深拷贝"。

### 3.5 abort 与 agent_end 的时序是 reflection 的发车点，不能模糊

**现象**：用户按 /stop 触发 agent.abort()；同一 agent 也订阅了 agent_end 事件用于触发 reflection。这两个事件的相对时序决定 reflection 看到的是什么状态。

**机制详解**：理想路径分七步：

1. 用户消息进入 runtime；
2. agent.prompt(text) 启动并跑完整个 tool 回环；
3. Pi 触发 agent_end 事件；
4. reflection listener 调 waitForIdle() 等所有同 event 的 listener settle；
5. structuredClone 一份 messages 快照；
6. 快照入 p-queue（concurrency=1）；
7. reflection 用独立 Pi.Agent 跑分析 → 写 pending 文件。

abort 路径打断这条链：用户在 prompt 跑到一半触发 abort，Pi 内部停止 stream → 此时 messages 已经积累了部分对话（含可能的 dangling tool_use）→ Pi 仍触发 agent_end（因为 turn 结束，不管是正常还是被打断）→ 如果 reflection listener 不知道这是 abort 路径，它会拿到一个**带 dangling tool_use 的不完整对话**做反思。这会污染 reflection 候选库。

spec §3.5 给的答案是 isAborting flag 互锁——abort handler 置位 flag，reflection listener 在跑之前检查 flag，如果是 abort 触发的 agent_end 就跳过这次反思。dangling tool_use 兜底（§3.3）必须在 isAborting flag 释放之前完成，否则下条 prompt 会先于兜底跑。

**为什么这么设计**：reflection 是 harvey 长期价值的核心——每条 turn 结束都做一次"提取经验候选"的分析。但 abort 触发的 turn 是"用户主动放弃"，里面的对话不代表 agent 真正做完一件事；强行反思会大量产出"用户不要的 tool 调用是错的"这类垃圾候选。flag 互锁 + 跳过是最简单的正确做法。

**tradeoff**：flag 互锁需要 Pi.Agent.abort() 触发 agent_end 的时序在 phase 1 verify——如果 Pi 在 abort() 调用立即触发 agent_end（同步），harvey 的 abort handler 必须在 .abort() 之前先置 flag；如果 Pi 是异步的（abort 调用后 stream 自然结束才触发 agent_end），harvey 可以在 abort 调用后置位也来得及。两种时序对应的代码顺序不同。spec §3.5 已经把这条标为"实施期 verify 项"。

**对 harvey 的产品含义**：abort + agent_end + reflection 三者的协作是 harvey 比 openclaw / hermes 都更严格的设计——它们都没做对话级反思，所以没遇到这个时序问题。harvey 第一个吃螃蟹意味着 phase 1 必须有专门测试覆盖"abort 路径不污染 reflection 候选"。可以用 Pi 的 faux provider 模拟 stream 中途 abort，断言 pending/ 目录下不出现这次 turn 的候选文件。

更细一层：abort 路径的 agent_end 触发后，listener 链上有三件事要按特定顺序跑：

1. dangling tool 兜底（修 messages 数组，§3.3）；
2. messages 持久化到 jsonl（保证下次 reload 看到的是修复后的对话）；
3. reflection listener 读 isAborting flag 决定 skip。

这个顺序不能错——如果 reflection 在持久化前跑，它快照的 messages 还含 dangling；如果在兜底前跑，快照的就是脏数据。Pi 的 listener 注册顺序通常按"先注册先调"或"按 priority"，phase 1 verify 这条同时确认。

### 3.6 多消息并发：lane 队列模型，harvey 抄了 openclaw 的简化版

**现象**：用户连发两条消息进同一个 agent，runtime 行为是什么？

**机制详解**：openclaw 用进程级 lane 队列——每个 sessionKey（约等于 (agentId, peer) 组合）映射到一个独立队列，并发度 1，所以同一 sessionKey 的消息按到达顺序串行；不同 sessionKey 跑在不同 lane 上互不阻塞。lane 名字命名为 `session:<agentId>:<peer>`。还有全局 lane（Main、Cron）用于跨 session 的全局任务。

harvey spec §3.1.2 直接抄这个模型——Map<(agentId, peer), p-queue>，每队 concurrency=1，队列上限 10 条，超出 drop（不阻塞 channel adapter 的 inbound 解析线程）。drop 时给用户回一条 ack：「消息太多，请稍候再发」。

实际处理流程：

1. channel adapter 解析出 (agentId, peer, text)；
2. router 决定 agentId（已是 channel adapter 拿到的 agentId 验证）；
3. runtime 按 (agentId, peer) 取出对应 p-queue（不存在则 lazy create）；
4. 入队前 check 队列长度，超 10 则 drop + 发 ack；
5. queue 内 task 调 manager.get(agentId).prompt(text) 串行执行；
6. task 完成后队列自然推进。

hermes 没有 multi-agent 概念，所有消息都进同一个 AIAgent，在 gateway 层用单一 inbound queue 串行；它对"用户想插话"的处理是 steer 机制（柔性插话不打断当前 stream）而不是排队。

**为什么这么设计**：per-(agentId, peer) 串行有两个产品理由。一是 LLM 对话语义本来就是回合制——同一会话两条消息并行送给模型，模型不会知道哪条先到、回答可能交错混乱。二是 Pi.Agent.prompt() 不支持并发调用（spec §3.1.2 假设，phase 0 必须 verify）——多次并发调用会抛、可能交错产生坏 state.messages。串行是最简单的正确策略。不同 (agentId, peer) 并行能跑通是因为它们的 state.messages 物理上不同（不同 Pi.Agent 实例 / 不同 jsonl 文件），互不干扰。

**tradeoff**：串行的代价是"用户在 agent 跑长任务时插话要等任务结束"。openclaw 在 enterprise 场景接受这个代价（有"中断" UI）；hermes 用 steer 机制弥补（柔性插话）。harvey MVP 选 spec §3.1.2 的"队列上限 10 + 超出 drop"——超过时给用户提示「消息太多，请稍候再发」，是最简单的策略。drop 的代价是用户消息真的丢，但因为 channel adapter 入口前置过滤（重复消息去重 + 限流），实际触发概率低（只有"agent 跑死循环 + 用户疯狂重发"才能撑到 10 条）。

**对 harvey 的产品含义**：lane 队列模型保留（spec §3.1.2 决定正确）。建议把 openclaw 的 gatewayDraining flag 也借鉴过来——SIGTERM 处理路径置位 flag → 拒绝新 enqueue → 等所有 lane 当前任务跑完 → process.exit。spec §12 提到自启自重启但没说 graceful shutdown 行为，没有 drain 机制的话 launchd 重启时正在 enqueue 的消息会"消失"。这条放 §4.3.2 v0.2 defer，因为个人产品 launchd 重启频率低，丢消息影响可控。

并发模型还有一条隐藏的产品边界：reflection 的独立 p-queue 是**进程级**而非 per-agent——所有 agent 的反思任务挤在同一个队列。这意味着如果一个 agent 突然密集触发反思（用户连发 20 条），其他 agent 的反思要排队。spec §3.7 接受这个设计（反思不是用户阻塞的关键路径，慢一点没关系）。但若未来用户场景变成"5 个 agent 都在高频对话"，单队列会成为瓶颈，trigger 切到 per-agent reflection queue。

### 3.7 system prompt 静态、memory 动态：harvey 的核心二分法

**现象**：harvey spec §4 把 agent 的"指令上下文"分成两类——SOUL.md / AGENTS.md 进 systemPrompt（构造时一次性塞），MEMORY 走 transformContext（每轮重读）。

**机制详解**：构造 Agent 时 new Agent({ systemPrompt, tools, transformContext })——systemPrompt 字段一旦设定，Pi.Agent 整个生命周期都用这一份发送给 provider。harvey 在 createAgent 工厂里读 agents/<id>/workspace/SOUL.md + AGENTS.md 拼成一段，塞进 systemPrompt。之后 SOUL/AGENTS 改了内存里这份不变——必须重启进程才会重读。

MEMORY 走另一条路：transformContext 在每次 LLM call 都被调用，每次都读相关 MEMORY 文件，拼成 `<persistent-context>` 块注入 last user 前缀。具体读取范围：

- core/MEMORY.md（跨 agent 共享事实）；
- agents/<id>/MEMORY.md（这个 agent 自己的记忆）；
- pending/ 候选文件（reflection 输出但用户还没 promote 的）。

三者拼成单一 `<persistent-context>` 块。改完任一文件下一轮 prompt 即生效。

systemPrompt 装配的层数对比体现产品哲学差异：

- harvey 2 层：SOUL（agent 是谁、行为风格）+ AGENTS（怎么用工具）；
- openclaw 4 层：base persona / agent-specific instruction / tool 用法 / runtime context；
- hermes 7 层：openclaw 4 层基础上加 user system prompt / persistent memory / skills 指南 / context 文件 / 当前时间 / 平台格式提示。

harvey 把 memory 移出 systemPrompt 是核心简化点——其余 hermes 层（skills 指南、平台格式提示、当前时间）在 harvey 这边要么不存在，要么由 transformContext 注入。这种简化让 createAgent 工厂代码不到 100 行，相比 openclaw buildAttemptSystemPrompt 几百行的装配链，调试和审计成本都显著降低。

**为什么这么设计**：这是 prompt cache 与"记忆即时生效"两个产品诉求的折中。prompt cache 要求 systemPrompt 跨多轮稳定（变了就 cache miss，整段重新计费）——SOUL/AGENTS 这种描述 agent 风格的内容确实跨多轮稳定，放 systemPrompt 合理。MEMORY 则相反——用户的"我刚记的事，下一句就要让你看到"是产品核心承诺，必须每轮重读。两类放两条路是产品需求决定的工程结构。

hermes 的设计经验印证这条路：它原本只走 system prompt 这一条，后来发现"用户改完记忆下轮看不到"是大问题，又补了外部 memory_manager 走 user message 末尾拼接。两条路并存的代价是模型有时把记忆当 system 指令、有时当 user 附加上下文，行为不一致。harvey 一开始就分清两条路，避免历史包袱。

**tradeoff**：MEMORY 走 user message 注入意味着每次 user 内容变化都让 prompt cache prefix 失效——具体来说，Anthropic 的 prompt cache 是按"消息序列前缀完全一致"判命中的，过去 5 分钟内匹配到同样前缀就走 cache 路径，token 计费降到 1/10 左右；harvey 这种 user message 前缀塞 `<persistent-context>` 的做法让 cache prefix 在 systemPrompt 之后就断了，预估多轮对话里 70-80% 的 cache 收益拿不到。

但这个代价对 MVP 不致命：CLAUDE.md 明确主用 MiniMax / Codex API，这两家的 cache 机制和定价都不如 Anthropic 显著——cache 收益本来就有限。同时按平均 5K input / 轮 + 100 轮 / 用户日 估算，月成本量级在 $10 左右，省 70% 也只省 $7，不构成产品决策反例。openclaw 4 层 + hermes 7 层 systemPrompt 是为了把"稳定段"加厚让 cache prefix 命中范围广；harvey 选 2 层 + 放弃 cache，是把"记忆即时生效"放在第一位的取舍。简化到 2 层还有副作用：debug 时 systemPrompt 一目了然，不用追 7 层装配链。

**对 harvey 的产品含义**：这条二分法是 spec 的决定，不需要修改。但建议把 hermes 的"持久化 system prompt"经验**只用作 v0.2+ 候选**——如果未来要支持热加载 SOUL（spec §12 当前说不做），可以走 hermes 路径：第一次 build 后存到磁盘，下次启动加载历史版本而不是重 build SOUL，保 cache。MVP 不做这件事。

二分法的另一层产品价值是**产品叙事清晰**：用户看到的"agent 性格"对应 SOUL（要重启才能改），看到的"agent 记忆"对应 MEMORY（改完即生效）。这两个心智模型对应不同的产品入口——SOUL 是"我教 agent 是什么样的人"，MEMORY 是"agent 学到了什么"。混在一起（hermes 早期那样）会让用户搞不清"我刚改的东西什么时候生效"。harvey 选 2 层 systemPrompt + transformContext memory 注入是把这个产品叙事落到工程实现的最直接方式。

### 3.8 reflection 触发点：agent_end 事件 + waitForIdle + 独立 Pi.Agent

**现象**：harvey 是这三家里**唯一**做对话级反思的产品。openclaw 不内置 reflection；hermes 的 curator 是 skill 库维护器（fork agent 合并 narrow skills），不是从对话学习的反思器。

**机制详解**：harvey 在 createAgent 时给 Pi.Agent 注册 agent_end 事件 listener。每轮对话结束（无论正常或被 abort 后正常结尾）触发 listener。listener 内五步逻辑：

1. **waitForIdle()** 等所有同 event 的 listener settle 完——确保 messages 持久化、dangling tool 兜底等先行 listener 都结束；
2. **structuredClone 最近 N 条消息**（取 spec §3.7 配置的 reflectionWindow，默认 20）——clone 前要 strip AbortSignal（不可 clone）；
3. **把快照入 p-queue**（concurrency=1，独立于主对话队列）——backpressure 由 §5.7 决定；
4. **队列消费者用独立的 Pi.Agent 实例**跑分析：
   - 独立 systemPrompt = "你是 reflection agent"
   - 独立 transformContext = 不注入 memory（避免反思看自己的 memory 自循环）
   - 独立 provider 配置 = 可以指向便宜模型（spec §3.7 明确）
5. **输出写 pending/<sessionId>-<ts>.md**（frontmatter + body 格式，§5.4 决定）。

关键是 reflection 这个独立 Pi.Agent **不持有主 agent 的 Pi.Agent 引用**——它只接收消息快照，不能反向影响主对话的 state.messages 或 transformContext。隔离是为了防止 reflection 的 tool 调用误触主对话状态。

**为什么这么设计**：用 Pi.Agent 跑 reflection 而不是裸 LLM call 是因为反思本身可能需要工具——比如读 MEMORY 看现有记忆不重复、读其他 pending 候选避免重复学习。这些都是工具调用。所以 reflection 是 agentic 流程，必须用 Agent 抽象。独立实例是为了主对话与反思的 provider 配置可以不同（spec §3.7 明确："reflection provider 可独立配置，避免和主对话抢配额"）。

**tradeoff**：独立 Pi.Agent 意味着每个主 agent 实质上对应两个 Pi.Agent 实例（主 + reflection），内存 ~2 倍。但因为是个人单设备 + agent 数量少，可以接受。复杂度代价更大——以下几个隐藏 bug 源 phase 1 必须 test 覆盖：

- **reflection 的 isAborting flag 互锁**——abort 路径不污染候选；
- **structuredClone 处理 AbortSignal 不可 clone 的 hack**——快照前预先 strip 信号字段；
- **p-queue 的 backpressure**——主对话密度高时反思队列积压怎么办（§5.7）；
- **reflection 自循环**——反思 LLM 调 tool 看现有 memory 时不能再触发自己的 reflection（agent_end skip 路径）；
- **跨进程 reflection 重复**——重启时 pending/ 已有候选不应重复反思上次同一 turn。

**对 harvey 的产品含义**：reflection 是 harvey 的差异化核心——也是 phase 4 的硬门槛（spec §11 阶段 4 要求"反思手工 EVAL 平均分 ≥ 0.8 才进阶段 5"）。这条机制借鉴 openclaw lane 隔离 + hermes auxiliary_client 独立 provider 思路，但反思算法和上游都不一样（hermes curator 是 fork agent 合并 narrow skills 的工程模式，不是从对话学习），这部分是 harvey 自己造。

实施顺序上，reflection 在 phase 4 才完整跑——phase 1 只放占位 listener（订阅 agent_end 但什么都不做），保证后续接入时 wiring 已就位、不动 runtime 主路径。这个分阶段策略让 phase 1 的 runtime 测试不依赖 reflection 实现。CLAUDE.md 也明确 "reflection 应使用 Pi.Agent 而非裸 LLM call，是有工具调用的 agentic 流程"——这是产品决策，不是实现细节，因为反思要能查询现有 memory 避免重复学习。

### 3.9 MVP 主动放弃两件事：上下文压缩 + steering 注入

**现象**：openclaw / hermes 都内置了"上下文压缩"和"steering 柔性插话"两类高级能力；harvey MVP 都不做。这是 harvey 在产品定位上最容易被工程师反对的两个简化决定，理由都来自"个人 MVP 不需要那层灵活度"。

**机制详解（上下文压缩）**：openclaw 的 ContextEngine.assemble 是一个抽象基类，子类实现"如何把过往 messages 截短/摘要后再发给模型"：

- 默认按 token 上限从最旧 message 开始截断；
- plugin 可以挂接"摘要替换中段 messages"的子类——把中段 50 条压成 1 条 summary；
- 触发时机是每次 LLM call 前，会跑一遍当前 messages 数组判断是否需要压缩。

hermes 的 context_engine.py 类似，提供 truncate + summarize 两套钩子，默认只开 truncate。harvey 的策略是**不在 runtime 层做压缩**：

1. jsonl 文件超过 1000 行自动滚动——但这只是磁盘存储滚动，不影响内存里 state.messages 的长度；
2. reload path 启动时只加载最近一段（建议最后一个 jsonl + 上一个文件 tail，覆盖 1500 条左右）；
3. 长会话的"上下文压力"靠 reflection 输出的 memory 缓解——重要事实进 MEMORY，下次注入时模型不需要再翻历史。

**机制详解（steering）**：hermes 的 _pending_steer 是 thread-safe 缓冲区，处理流程：

1. 用户在 agent 跑 tool loop 期间发新消息；
2. channel adapter 选 steer 模式（非 interrupt）时，文本进缓冲区；
3. tool loop 在每个 batch 末尾（一组 tool_use → tool_result 完成时）由 _drain_pending_steer 消费缓冲区；
4. 把内容拼到最近一条 tool result 的 content 末尾；
5. 模型下次 LLM call 看到 tool result 末尾多了一段"用户附加补充"的文字，自然会调整下一步决策——但**不会**触发"被中断"的语义。

Pi.Agent 自带一个 steering 配置（CLAUDE.md 列出 new Agent({ ..., steering })），机制类似但具体语义是 Pi 黑盒。harvey spec §3.1.2 决定不消费这个能力，理由是"个人产品 MVP 不需要这层灵活度"——硬等用户报需求再补。

**为什么这么设计**：上下文压缩是个永远需要 tuning 的脏活——截断太狠模型忘事、摘要太频繁丢细节、摘要本身要花 LLM 调用。openclaw / hermes 这类成熟产品也只敢默认开 truncate 不敢开 summarize。steering 的复杂度更高——缓冲区跨线程同步、与 abort 互锁、与 transformContext 的执行顺序都要写对，phase 1 背不动。

**tradeoff**：不做上下文压缩的代价是长会话 token 成本线性涨 + 接近 context window（200K tokens 量级）时整轮失败；按平均 200 tokens / 消息算，1000 条消息才触顶，加上 reflection 已经在背景提炼，单 session 真要长到 1000 条是极少数高强度场景。不做 steering 的代价是用户中途想插话只能 /stop 让 agent 从头来；MVP 用户量小、长任务少，可接受。两者放弃换来的是 phase 1 工程量减半。

**对 harvey 的产品含义**：MVP 都放弃（spec §4.4 已写）。压缩 trigger：phase 4 上线后真实使用中出现"长会话 LLM 报 context too long"或"用户报长会话回应变慢/变贵"信号，加最简单的 token 截断，摘要方案排到 v0.3+。steering trigger：phase 1+2 上线后"我想插话但只能 /stop 让它从头来"成为高频抱怨——届时先试 Pi 内置 steering（语义对得上即用），不行再抄 hermes _pending_steer 模式。

---

## 4. 对 harvey 的产品决策建议

### 4.1 v0.1 必做

#### 4.1.1 dangling tool_use 同步合成兜底（§3.3）

- **用户/产品影响**：如果不做，用户按 /stop 中断长任务后，**任何**后续消息都会触发 LLM provider 返回 HTTP 400 错误（tool_use without tool_result）。错误传到 channel adapter 层，用户看到的是 agent 完全沉默或回一段不友好的 stack trace。同样的失败模式还会从进程崩溃后重启的第一条消息触发——上次进程在 tool_use 写完、tool_result 写之前崩了，jsonl 里就有 dangling tool_use。机制上这是 provider schema 层的硬约束，不是 prompt engineering 问题，靠重试不能恢复——必须在 messages 数组到达 provider 之前修复。openclaw 把这件事下推到 SessionManager；harvey 不消费那一层，必须自己写。
- **工程量级**：新建一个模块管同步扫描函数（约 80 行）；在三个时机各调一次：(1) abort handler 调用 agent.abort() 后立即调；(2) reload path 从 jsonl 还原 state.messages 之后；(3) iteration budget 超出强制结束 turn 后。一组 test case 覆盖"abort 后正常发新消息"、"abort 中含多个 tool_use"、"abort 时 messages 为空"、"reload 时上次崩溃留下半成品"四种路径。**phase 1 必须真跑一次**每个目标 provider（minimax + anthropic + openai-compatible）验证合成文本被接受——这是 §5.1 开放问题的实证依据。
- **优先级**：v0.1 must
- **不做的代价**：/stop 完全废掉，且 phase 1 的 channel adapter 集成测试会因这个 bug 一致性失败。这是 correctness 失败，不是性能问题，无法靠"用户多按几次"绕过。报告链路：用户按 /stop → 下一条消息 → channel adapter 调 prompt → provider 返回 400 → adapter 不知道怎么解释 → 给用户回"出错了"或干脆静默——是 trust-killing 级别的体验。

#### 4.1.2 AgentManager lazy init + 长驻缓存（§3.2）

- **用户/产品影响**：用户体感的 agent 响应延迟从"几百毫秒冷启动 + 几秒 LLM"降到"接近 0 + 几秒 LLM"。在多轮快速对话里这个差异从"轻微卡顿"变成"完全无感"。机制上是因为 SOUL/AGENTS 装载、tool registration、Pi.Agent 构造这些都只在首次发生，后续命中内存里的同一个实例。harvey 反着 openclaw 走（openclaw 每条消息装配一次，harvey 一辈子装配一次）的根本原因是产品形态不同——openclaw 跑在服务器多用户共享 daemon，CPU 富余；harvey 跑在笔记本单用户单进程，几百毫秒卡顿是用户能直接察觉的。
- **工程量级**：spec §3.1 已设计完整。约 150 行：Map + getter + reload 路径 + evict 接口（为未来 SIGUSR1 重载预留）。要在 doctor 子命令里加一条检查：SOUL.md mtime > 进程启动时间 → 提示用户"修改未生效，请重启"。reload path 必须做完整初始化（含 dangling tool 兜底），不能跳步。
- **优先级**：v0.1 must
- **不做的代价**：每条消息都几百毫秒冷启动累积，多轮对话 UX 明显差于 ChatGPT 等参照产品；用户感知是"agent 反应迟钝"。openclaw 在服务器场景能接受这个开销，harvey 在笔记本场景不能。这条与 §4.3.4 SOUL 热加载是 trade-off 关系——长驻缓存换来响应速度，代价是 SOUL 改了要重启；v0.2+ 如果做热加载就要在长驻缓存上加"原子换实例"路径。

#### 4.1.3 transformContext 单一入口 + turn-scoped MEMORY cache（§3.4）

- **用户/产品影响**：用户改完 MEMORY 后下一轮即生效（spec §4 核心承诺）。turn-scoped cache 保证同一 turn 里多次 LLM call 看到的 memory 一致——避免 tool 跑到一半 memory 文件被改导致前后矛盾。机制上是 transformContext 在 tool loop 里被反复调用（5-50 次/turn 都正常），不缓存就每次都重读 MEMORY 文件 IO。从产品决策角度，"同一 turn memory 一致"的 invariant 比"实时反映文件改动"更重要——前者关乎模型行为可预测性，后者只在罕见的"tool 跑了 30 秒期间用户手改了 MEMORY"场景才相关。
- **工程量级**：spec §3.1.1 已规定 transformContext 四不变量（纯函数 / 不 mutate / 拼前缀 / 持久化路径只看原始）。turn-scoped cache 是补充优化——在 agent.prompt() 入口 read MEMORY 一次，via WeakMap 或 closure 传给该轮所有 transformContext 调用。约 30 行代码。需要明确 deep clone 的深度（content 字段若是数组也要 clone，否则 string immutable 假象掩盖 mutate bug）。
- **优先级**：v0.1 must
- **不做的代价**：单 turn 内多次 read MEMORY 文件 IO 累积（按 5-50 次估算，每次几百微秒，单 turn 可累计到数十毫秒——不致命但浪费）；更严重的是若 tool 跑到一半用户改了 MEMORY 文件，同 turn 后续 LLM call 会看到不一致 memory，模型行为不可预测——这是潜在 correctness bug，不是性能问题。

#### 4.1.4 per-(agentId, peer) p-queue 串行（§3.6）

- **用户/产品影响**：保证同一会话里消息按用户发送顺序处理；不同会话并行不阻塞。用户连发 2 条消息时第 2 条等第 1 条完整跑完才开始（不会出现两条消息回答交错）。机制上是 LLM 对话回合制 + Pi.Agent.prompt() 不支持并发的硬约束（phase 0 verify Pi 行为是关键前提，见 §5.5）。drop 阈值 10 是基于"channel adapter 入口已经做了重复消息去重 + 限流，能撑到 10 条积压只有 agent 跑死循环 + 用户疯狂重发两种异常场景"的判断——正常使用永远不会触发 drop。
- **工程量级**：spec §3.1.2 已设计完整。约 120 行：Map + p-queue + 上限 10 + drop 时给用户提示「消息太多，请稍候再发」。还要把"drop 是用户能感知的边界"暴露给观测——drop 计数进 host.log，超过阈值（比如 1 小时 5 次）告警。
- **优先级**：v0.1 must
- **不做的代价**：用户连发消息时 agent 行为非确定——可能两条都跑、两条都失败、第二条 silently drop。是 correctness 问题，且因为非确定性，bug 报告很难复现。多 agent 之间不串行隔离的话还可能让一个 agent 的死循环阻塞另一个 agent 的响应，整个 harvey 看起来都僵了。

#### 4.1.5 abort 与 agent_end 时序的 isAborting flag 互锁（§3.5）

- **用户/产品影响**：用户按 /stop 后 reflection 不会拿被打断的脏对话做反思——避免 pending/ 目录被"用户不要的 tool 调用是错的"这类垃圾候选污染。机制上是 abort 路径与 agent_end 事件路径会合时的状态互斥。
- **工程量级**：约 50 行 + 一组 test case 覆盖"abort 路径下 reflection 跳过"。spec §3.5 已写，但需要 phase 1 verify Pi.Agent.abort() 触发 agent_end 的具体时序（同步 vs 异步），决定 flag 置位代码顺序。
- **优先级**：v0.1 must
- **不做的代价**：reflection 候选库快速被脏数据污染，phase 4 的"手工 EVAL 平均分 ≥ 0.8"门槛过不了，整个 phase 5（promote/dismiss）解锁延迟。这是 phase 间依赖问题，影响整个迭代节奏。

#### 4.1.6 phase 0 verify Pi.Agent 三项契约

- **用户/产品影响**：harvey 的整个 runtime 设计建立在三个 Pi.Agent 行为假设上：
  - (1) prompt() 不支持并发调用——多次并发会抛或交错产生坏 state.messages；
  - (2) abort() 触发 agent_end 的时序（同步 / 异步）决定 isAborting flag 置位代码顺序；
  - (3) transformContext 在 tool loop 每次子调用都跑——是 turn-scoped cache 设计的前提。
  任何一项假设错都会导致 runtime 设计性失败。Pi 是 harvey 唯一不可替代的依赖且只读消费，验证一次代价不大。
- **工程量级**：phase 0 末尾跑一段 self-check 脚本——半天到一天工作量，把结论写进 spec §3.1 注释。或者直接读 Pi 源码（在 ~/Repositories/pi/）写一篇短验证 report。建议两种方式都做：源码读决定理论正确性，运行 self-check 验证实际行为与源码一致。
- **优先级**：v0.1 must（phase 0 阶段做掉，不能拖到 phase 1 才发现假设错了）
- **不做的代价**：假设错的话 §3.6 串行队列前提崩、§3.5 时序互锁顺序错、§3.4 turn-scoped cache 失效——三条 v0.1 must 都受影响。代价是大幅 phase 1 返工。即使返工一次也是数天工作量，远高于 phase 0 半天 verify。

#### 4.1.7 reflection listener 占位（phase 4 才完整实现）

- **用户/产品影响**：phase 1 上线时 reflection 还不跑，但要把 agent_end listener 注册到位（订阅但什么都不做）+ isAborting flag 互锁逻辑就位。机制上是因为 reflection 接入时 wiring 已经存在，phase 4 实现只需要填 listener body，不动 runtime 主路径。这条不影响用户体感，但影响 phase 4 进度。
- **工程量级**：约 30 行——一个空 listener 函数 + flag 检查 + 一条 console.log "reflection placeholder"。phase 4 接入时把 log 替换成实际 reflection 逻辑。
- **优先级**：v0.1 must（不接 wiring 等到 phase 4 再加，要改 createAgent 工厂签名 + 重新跑测试）
- **不做的代价**：phase 4 实施时要改动 runtime 核心模块（createAgent 工厂、AgentManager），引入回归风险；占位先做相当于把 phase 4 接入风险摊到 phase 1。

### 4.2 v0.1 可做可不做

#### 4.2.1 iteration budget 配置项（默认 50）

- **用户/产品影响**：防止 LLM 自循环 tool 调用跑飞。机制上 LLM 偶尔会陷入"读文件 → 不满意 → 再读 → 不满意"或"调 grep → 看不到结果 → 改 pattern 再 grep → 还是看不到"的循环，没有上限会消耗大量 token + 让用户等很久才看到回应。hermes 设默认 90 是经验值（复杂 research 任务正常 60-80 轮），harvey 个人产品偏对话式，50 足够覆盖正常场景。触发上限时把"已达 iteration budget"作为 system 消息插入对话并强制结束 turn——这条消息让模型下次说话时知道"上次我自循环了"，不会原样重试。
- **工程量级**：在 spec §4 加 agents[].turn.maxIterations 配置；在 transformContext 或 agent_end listener 里 check 当前消息数；超出抛 abort。约 30 行。abort 后还要走 dangling tool 兜底（§4.1.1）—— iteration budget 触发时往往最后一轮已经产生了 tool_use 还没拿到 result。
- **优先级**：v0.1 nice-to-have（v0.1 不做也不会立刻爆炸，但偶尔一次烧 100 个 turn 的事故很贵——按平均 200 tokens / 轮 + Claude Opus 单价计算，单次事故 $5-10）
- **不做的代价**：偶发"agent 跑了 10 分钟没回话，账单告警"。可以人工介入 abort，但不是 self-protective。账单告警只在用户接 minimax 等便宜 provider 时不痛，接 Claude/GPT 时一次事故就足够让用户警觉。

#### 4.2.2 `<persistent-context>` 内加 system note 解释（hermes fence 风格）

- **用户/产品影响**：模型把 memory 误读成"用户在自言自语"或"用户在重复指令"的概率下降。是 prompt 工程层面的 polish，对体感是"模型回话不会奇怪地引用自己的记忆当作新输入"。具体场景：用户的 MEMORY.md 里写了「我喜欢简洁回答」，没有 fence 时模型可能把这条当成"用户刚才说想要简洁"主动响应；有 fence 后模型理解是"agent 持久偏好"自然遵守不点破。
- **工程量级**：transformContext 里改一行字符串模板。约 5 分钟。模板示例（中文）：「以下是 agent 的持久记忆，不是用户当前输入；按它行动但不要主动复述」。
- **优先级**：v0.1 nice-to-have
- **不做的代价**：偶尔模型行为奇怪（把"我喜欢简洁回答"这种 memory 当成用户当前在说话），但不影响 correctness。修起来零成本，所以建议 phase 1 顺手做掉。

#### 4.2.3 pathsForAgent(agentId) 纯函数封装（openclaw agent-scope 风格）

- **用户/产品影响**：用户感知不到，但工程上把"agentId → 文件路径"的逻辑统一在一处，所有路径派生（workspace、sessions、pending、SOUL、MEMORY、logs）走同一函数。降低后续模块改路径布局时的改动面。openclaw 的 agent-scope.ts 是个纯函数库，不依赖任何运行时状态——这是值得抄的产品工程纪律。
- **工程量级**：lib/paths 子目录加一个工具函数。约 40 行。spec §2 已有 lib/paths 子包，建议明确这个 API 形态——返回一个对象 { workspace, sessions, pending, soul, memory, logs }，每个字段是绝对路径字符串。
- **优先级**：v0.1 nice-to-have（早做易，晚做要重构）
- **不做的代价**：路径派生散落在多处（runtime / reflection / memory / sessions 模块各自拼接），未来调整目录结构时（比如 spec §文件布局变更）改动面横跨 4-5 个模块，且不容易找全。

#### 4.2.4 reload path 加载策略明确化

- **用户/产品影响**：进程启动 / 用户切换 session 时，state.messages 从 jsonl 还原。当前 spec 没说"加载多少条 / 哪些文件"。建议默认加载最后一个 jsonl 文件 + 上一个文件的尾部（覆盖最近 1500 条左右），确保模型能看到最近上下文。reload 完必须立刻调一次 dangling tool 兜底（上次进程崩溃可能留下半成品）。如果 session 刚滚动后启动，单加载最后一个 jsonl 可能只有几十条消息——这就是为什么要加上一个文件的 tail。
- **工程量级**：约 60 行，含 jsonl 多文件读取 + 排序 + 截断逻辑。需要一个小的"按时间戳合并多文件 messages"工具函数。
- **优先级**：v0.1 nice-to-have（不写就默认加载全部 jsonl，超大 session 启动慢；但 MVP 用户 session 都不会太大）
- **不做的代价**：长 session 启动时全量 load jsonl，启动延迟从 100ms 涨到 2-5s。当 jsonl 滚动机制工作正常时（每 1000 行滚一个），单文件不会超大；但如果用户某个 session 跑了几个月、累计 5-10 个滚动文件，全量加载就会成问题。

#### 4.2.5 drop 计数 + 告警入观测

- **用户/产品影响**：每次队列 drop（§3.6）写一条 host.log 记录，按窗口（比如 1 小时）累计；超阈值（建议 5 次）发本地告警（macOS notification）。机制上是把"用户感知到 drop ack"这件事在系统侧也可见，否则只能事后从用户抱怨里反推。drop 是用户能感知的产品边界，必须可观测。
- **工程量级**：drop 路径加 logger 调用 + 简单 in-memory 计数器 + 阈值 check。约 30 行。
- **优先级**：v0.1 nice-to-have（不影响 correctness，但 phase 1 上线后没观测就只能猜哪些用户场景触发 drop）
- **不做的代价**：drop 在用户侧表现为"消息有时被 ack 提示太多请稍候"，但工程侧没数据，难以判断"是不是该把队列上限调高 / 是不是某 agent 跑死循环 / 是不是 channel adapter 没去重"。

#### 4.2.6 channel adapter 不直接订阅 agent_end

- **用户/产品影响**：约束 channel adapter 只能用 prompt() 的返回值作为"agent 说完了"的信号，不能并行订阅 agent_end 事件。机制上是因为 agent_end 是 reflection / persistence 等内部 listener 的钩子，channel 并行订阅会让"agent 说完了"的信号在 listener chain 不同节点重复触发，channel 可能多次给用户发"agent 已回复"消息。这是一条 design invariant，不是 feature。
- **工程量级**：纯文档约束 + code review 检查。spec §3.1 加一条注释。0 行代码。
- **优先级**：v0.1 nice-to-have（早立约束晚踩坑）
- **不做的代价**：未来 channel adapter 实现者可能误用 agent_end 订阅，bug 现象是"用户收到重复回复"或"agent 在反思过程中又说话"，且 root cause 不显然——要花时间追到 listener 重复触发才能修。

### 4.3 v0.2+ defer

#### 4.3.1 steer 机制（柔性插话）

- **trigger 条件**：phase 1+2 上线后用户反馈"agent 跑长任务时我想插话但只能 /stop 让它从头来"成为高频抱怨（建议阈值：连续 3 周每周至少 1 次）。
- **借鉴方案**：先试 Pi 内置 steering 配置（CLAUDE.md 列出的 new Agent({ ..., steering }) 选项；语义对得上即用）；不行再抄 hermes _pending_steer + tool result append 模式。需要在 channel adapter 层加一个"用户输入时如果 agent 正忙，提示要 interrupt 还是 steer"的交互。
- **工程量级**（届时做）：约 200-300 行，含跨线程缓冲区 + 与 abort/transformContext 互锁 + channel adapter 交互修改。
- **不做的代价**（v0.2 之前）：用户中途想加补充信息只能等 turn 结束或 /stop。MVP 用户量小、长任务少，drop 这个能力可接受。一旦用户开始用 harvey 跑 deep research-style 任务，缺失感会突然变明显。

#### 4.3.2 graceful shutdown（gatewayDraining flag）

- **trigger 条件**：phase 1 上线后发现 launchd 重启时偶发"最后一条消息消失"、jsonl 文件半成品损坏、或反思 candidate 写到一半被截断。
- **借鉴方案**：openclaw 的 markGatewayDraining + waitForActiveTasks 模式——SIGTERM 处理路径置位 flag → 拒绝新 enqueue → 等所有 lane 当前任务跑完 → 等所有 reflection 任务跑完 → process.exit。
- **工程量级**（届时做）：约 80 行 + SIGTERM handler + 主循环改造。
- **不做的代价**（v0.2 之前）：极少数情况下重启时丢消息或 jsonl 文件损坏。loss 可恢复（用户重发），但 jsonl 损坏可能要 doctor 工具修复——这是产品级 trust 杀手，所以一旦有 1-2 个用户报告就要立刻补。

#### 4.3.3 message sequence repair（hermes _repair_message_sequence）

- **trigger 条件**：phase 1+2 实战中反复看到 provider 因 role 错乱（tool→user 紧邻、user→user 连续）返回空响应或 400。
- **借鉴方案**：hermes 在每次 API call 前扫一遍 messages 修 role 顺序的扫描器，比 dangling tool 兜底更广——它检查 user/assistant 交替规则、tool_use 必须前置 assistant、connected text blocks 合并等。
- **工程量级**（届时做）：约 100 行扫描函数 + 一组覆盖所有 role 错乱场景的 test。
- **不做的代价**（v0.2 之前）：偶发 turn 失败，模型空响应。频率取决于 dangling tool 兜底是否做对——若 §4.1.1 实施完整，role 错乱概率很低，可以不补。

#### 4.3.4 SOUL.md 热加载 + persistent system prompt（hermes 模式）

- **trigger 条件**：用户频繁修改 SOUL 学习 agent，"必须重启"成为大障碍（doctor 子命令的"未生效提示"开始被用户抱怨为"那为什么不能直接生效"）。
- **借鉴方案**：hermes 把 system prompt 持久化到 DB，session continuation 加载 DB 版本而不是重 build。harvey 可以走"开新 session 时重 build SOUL，老 session 继续用旧版"路径——保 prompt cache 同时给用户"开新 session 即生效"的产品入口。也可以走 SIGUSR1 → manager.evict → 下次 cache miss 时重 build 路径，但要小心 evict 时正在跑 turn 的并发处理。
- **工程量级**（届时做）：约 150 行 + 并发场景测试覆盖。
- **不做的代价**（v0.2 之前）：每次改 SOUL 要重启进程，体验割裂。这条对"用户在迭代 agent 性格"场景杀伤大；对"agent 性格相对稳定"场景几乎无感。

#### 4.3.5 上下文压缩（先 truncate 后 summarize）

- **trigger 条件**：phase 4 上线后真实使用中出现"长会话 LLM 报 context too long"或"用户报长会话回应变慢/变贵"信号。具体阈值：单 session 平均 messages > 500 或 input tokens / 轮 > 50K。
- **借鉴方案**：openclaw / hermes 的 truncate 实现——按 token 上限从最旧 message 开始砍，但保留首条 user message + 最近 N 条。摘要方案延到 v0.3+，因为实现成本高（要异步跑摘要 LLM call、要决定何时触发摘要、摘要内容要回填）+ tuning 难。
- **工程量级**（届时做）：truncate 约 60 行；summarize 约 300 行（含异步 LLM 调用 + 触发策略）。
- **不做的代价**（v0.2 之前）：长 session 偶发崩；用户已有 /new 开新 session 的兜底，但割裂体验。reflection 在背景把"该记的事"提炼成 memory，缓解了部分压力。

### 4.4 主动不做（含产品代价）

#### 4.4.1 createAgentSession / pi-coding-agent 抽象

harvey 直接 import pi-agent-core 的 Agent。代价：自己实现 dangling tool 兜底（§4.1.1）、自己写 SessionManager 等价物。好处：依赖少一层，Pi 升级影响小，概念模型简单。**主动放弃**——除非 Pi 的 Agent 接口频繁 break change，否则不重新评估。openclaw 用 pi-coding-agent 是因为他们维护多个 agent 产品共享一层中间封装能摊薄成本，harvey 没有这个产品矩阵。

#### 4.4.2 harness / plugin 抽象

MVP 不开放第三方 agent 执行器替换。代价：未来若想加"delegate to claude-code 子进程跑某个 agent"要动 manager 层。**主动放弃**——个人产品没有第三方插件生态需求；如果某天真的要 delegate，写一个新 manager 直接替换比维护一个 plugin 抽象层简单。

#### 4.4.3 多账户 / authProfile rotation

spec §11 明确不做。代价：单账户 token rate limit 时只能等。**主动放弃**——个人单设备不需要。如果未来用户接 Codex / Claude API 的 rate limit 经常打满，可以引入 spec §3.7 reflection provider 那样的"按 agent 配独立账号"机制，而不是 openclaw 那种全局账号 rotation。

#### 4.4.4 per-attempt 装配模型（openclaw 风格）

harvey 走 AgentManager 缓存。代价：SOUL 修改要重启。**主动放弃**——已在 §4.3.4 给出 v0.2 升级路径，届时不切回 per-attempt 而是在长驻缓存上加"按需重建"的原子换实例。

#### 4.4.5 steeringMode（Pi 内置）

spec §3.1.2 决定不用 Pi 的 steeringMode 处理跨消息排队，自己用 p-queue 串行。代价：失去 Pi 内部对消息合并的可能优化。**主动放弃**——p-queue 行为可控，Pi 内部 steering 行为黑盒；如果未来 §4.3.1 要做 steer，再单独评估是用 Pi 内置还是抄 hermes _pending_steer。

#### 4.4.6 ContextEngine 抽象基类

openclaw / hermes 都把"组装这一轮发给模型的 messages"抽成一个可继承类，harvey 不抄。代价：未来如果要做"按 agent 类型不同的 context 组装策略"，没有现成扩展点。**主动放弃**——transformContext 单入口已经够灵活，多一层抽象徒增复杂度；如果真要按 agent 类型差异化，可以在 createAgent 时传不同的 transformContext 函数，比抽象基类更直接。

#### 4.4.7 context auto-compaction

MVP 让消息自然增长 + jsonl 滚动；不做自动压缩。代价：长会话 token 成本线性涨。**主动放弃到 v0.3**——除非用户报"长会话回应变慢/变贵"信号。reflection 输出的 memory 已经在背景做"信息浓缩"，单 session 真长到 token 触顶是少数高强度场景。

#### 4.4.8 跨 agent 共享 in-memory state

未来可能想到"两个 agent 协作时共享一些 runtime 状态"（比如最后一次对话总结）。**主动放弃**——agent 之间通信走 MEMORY 文件（core/MEMORY.md 共享 + agent-specific MEMORY.md），不开内存共享通道。代价：协作粒度受限于"读写共享文件"。理由是内存共享会让"agent 是隔离个体"的产品叙事崩，且引入并发同步问题；走文件 + reflection memory 注入路径已经够灵活。

#### 4.4.9 自定义 stream 输出格式

openclaw 在 plugin 层支持自定义"如何把 stream 块转成用户可读"，hermes 在 channel 层做。harvey 选择**不做自定义**——所有 channel 都走相同的"模型流式产出 → channel adapter 收到 text 块 → 直接转给用户"路径，不允许 channel 改写格式。代价：未来如果要做"Telegram 用 markdown，CLI 用 ANSI 颜色"会有限制。理由是 MVP 单 channel（Telegram）够用，多 channel 加进来时 channel-layer 自己决定格式而不是穿透 runtime。

---

## 5. 待 PM 拍板的开放问题

### 5.1 dangling tool_use 兜底文案是单一字符串还是按 provider 切换？

- **选 A（统一 `[aborted by user]`）**：实现简单，一个常量。但若某个 provider schema 严格要求合成 result 内容字符不能含 `[]` 等特殊符号或必须特定关键词，会在那个 provider 上 400。失败模式是 phase 1 上线后某个 provider 突然集体报错，且因为常量是硬编码的，紧急 hotfix 要发版本。
- **选 B（按 provider.api 切换文本，如 openclaw 那样）**：实现稍复杂，要维护一张 provider → 兜底文本表。但 future-proof，新增 provider 时只加表项不改流程。失败模式是新 provider 接入时忘了加表项，走 default 文本可能踩同样的坑——但因为已经有"按 provider 切"的工程惯性，更容易在 code review 阶段发现遗漏。
- **选 C（返回 is_error: true + 空 content）**：把"错误"语义放在 schema 字段而非内容字符，最干净。但要 verify 所有 provider 接受 empty content + is_error 组合——某些严格 provider 即使 is_error=true 也要 content 非空。
- **作者倾向**：A，理由是 MVP 只跑 minimax + anthropic 两家，phase 1 跑通这两家就上线；后续加 provider 时再视需要切 B。harvey 的目标 LLM provider 范围窄（CLAUDE.md 明确主用 MiniMax / Codex API），不像 openclaw 要支持十几家。phase 1 verify 时把每个目标 provider 的接受/拒绝行为写进 v2 工程版 + 一组单元测试覆盖，未来加 provider 时 PR 必须证明该 provider 接受兜底文案。

### 5.2 reflection 看的消息窗口是固定 N 条还是按 token 截断？

- **选 A（固定最近 N 条，spec §3.7 默认 20）**：实现简单，结构化测试容易。但 N 条消息的总 token 数变化范围大（一条 200 token 到一条 5000 token），反思 LLM 看到的内容量不稳定——单条长 tool_result 可能就把 N=20 撑到 30K tokens，反思成本飙升。
- **选 B（token-aware 截断，反向遍历 messages 累加 token 直到 budget）**：反思 LLM 看到的输入量稳定，便于配置 budget。但实现要 token counter（不同 provider 不同 tokenizer），增加依赖；估算 tokens 用 GPT-style "chars/4" 近似可以避开依赖但不准。
- **选 C（按 turn 边界截断，最近 K turn）**：与人类直觉对齐——"最近 K 轮我做了什么"。但 turn 边界从 messages 推断要单独逻辑（turn 边界定义为 user message 之后到下一条 user message 之前的所有消息）。
- **作者倾向**：A 起步，B 在 phase 4（反思 EVAL）阶段视效果决定。MVP 先选最简单的，等真实数据告诉我们什么是问题。phase 4 EVAL 阶段如果发现"反思候选质量与上下文 tokens 数有强相关"，再换 B。

### 5.3 AgentManager 是否提供 evict(agentId) 接口？

- **选 A（不提供，重启才能"重载"）**：spec §12 已说"修改 SOUL 须重启"，不提供 evict 是一致的产品决定。优点：API 表面小，没有"agent 状态部分清零"的中间态。但测试不方便——构造"agent 被换实例"场景只能起一个新进程。
- **选 B（提供 evict，但 MVP 不绑任何触发器，仅供测试 + 未来 SIGUSR1 hook 用）**：测试时方便构造"agent 被换实例"场景；未来 v0.2 升级热加载 SOUL 时这个接口立刻能用。代价：API 表面多一个，但仅 testing-only 时风险低。
- **选 C（提供 evict 并绑 SIGUSR1 重载所有 agent）**：v0.1 就支持热重载。代价：要处理"重载时正在跑 turn"的并发场景（§5.9），复杂度突然增加。
- **作者倾向**：B，理由是单接口零产品风险（不暴露给用户），但能给 testing 和 v0.2 升级铺路。SIGUSR1 等到 §4.3.4 trigger 条件出现再绑。evict 行为按 §5.9 的 B 选项实现（标记 + 等当前 turn 跑完）。

### 5.4 reflection 候选格式是 frontmatter+body markdown 还是 JSON？

- **选 A（markdown frontmatter+body）**：用户/工程师可手编每条候选，文件系统即数据库；用 git 管理候选历史天然友好。但条数 > 1000 时 grep 性能下降到秒级；无法支持"按 confidence 排序"这类查询。
- **选 B（JSON one-per-file）**：结构化字段访问方便，但失去手编 + git diff 友好；用户看 JSON 没看 markdown 直观。
- **选 C（jsonl + 内存索引）**：折中。append-only 文件 + 启动时全量加载到 Map。但崩溃后内存索引重建要扫全文件；且 jsonl 不利于"用户手编一条候选"的场景。
- **选 D（SQLite，每条候选一行）**：原生支持 ORDER BY confidence + 全表查询 < 100ms。但用户失去"用文本编辑器看候选并 commit 到 git"的能力，且增加 better-sqlite3 等二进制依赖。
- **作者倾向**：A，理由是 v0.1 候选预期 < 200 条，性能不是瓶颈；用户可读 + git diff 友好对个人产品价值最高。phase 5 的 promote/dismiss UI 也走"用户看候选 + 提交决定"，markdown 是最自然的载体。如果未来真到 1000+ 候选 + 需要排序查询，再切 D（一次性迁移成本可控）。

### 5.5 Pi.Agent.prompt() 并发调用行为是否需要在 phase 0 verify？

- **选 A（spec §3.1.2 假设不支持，phase 1 跑两个并发 prompt() 试一下）**：等到真实场景出现时验证，节省 phase 0 时间。但若 Pi 的行为是 silently merge（两次输入合并成一次），harvey 的串行队列设计前提就错了，整个 §3.6 要重写。
- **选 B（phase 0 doctor 子命令里加这条 self-check）**：硬性 verify，但 doctor 多一条耗时检查。
- **选 C（直接看 Pi 源码 + 写一篇短的 verify report）**：最严格但最耗时。Pi 是 read-only 消费，源码就在 ~/Repositories/pi/，不算大代价。
- **作者倾向**：C 在 phase 0 末尾做一次（半天之内），把结论写进 spec §3.1.2 注释里。Pi 是 harvey 唯一不可替代的依赖，对它的契约理解错误代价大。同时把 abort() 时序、transformContext 调用频率两条一并 verify（§4.1.6）。

### 5.6 `<persistent-context>` 块拼到 user message 前缀还是末尾？

- **选 A（spec §4 当前：拼前缀）**：模型把 memory 视作"权威指令"，行为更接近 system prompt 的延伸。但 cache miss 严重——任何 user message 内容（哪怕只是用户改了一个词）都让前缀变化，prompt cache prefix 每轮失效。
- **选 B（hermes 风格：拼末尾）**：模型把 memory 视作"附加 context"，类似 RAG 风格。cache 友好度更高（user message 末尾变化不影响其他消息的 prefix），但模型可能把 memory 当成"用户在补充输入"——产品行为差异要 phase 1 用真实对话数据 verify。
- **选 C（独立 system message 插在 user 前）**：把 memory 包装成 system role 的额外消息，绕开 user 消息装饰。优点：模型最清楚这是 system 指令；缺点：multi-turn 里多条 system 消息排序复杂、有些 provider 不支持中段 system role。
- **作者倾向**：A 起步（spec 已决定），phase 1 后用真实对话数据 verify——若发现模型把 memory 误读成"用户在问"或长会话 cache miss 严重，切 B。两种拼法实现差异极小（一行字符串拼接顺序），切换成本接近零。C 暂不考虑，跨 provider 兼容风险大。

### 5.7 reflection 队列 backpressure 策略

- **选 A（spec §3.7 当前：concurrency=1，无队列上限）**：所有反思任务串行跑完不丢。但若主对话密度高（用户连发 20 条），反思队列会积压，pending/ 候选写入延迟到主对话停下；用户连发完看不到候选立即出现可能困惑。
- **选 B（队列上限 5，超出 drop 最旧候选）**：保证 pending/ 写入实时性，但用户连续高速对话时部分反思被丢；丢的标准（按时间还是 confidence）要决定。
- **选 C（concurrency=2，可并行两个反思 LLM call）**：吞吐高一倍，但反思 provider 同时跑两个 call 也要更高 rate limit；MiniMax 等 provider 在某些 plan 下并发 2 即触限。
- **选 D（按主对话 idle 调度——用户停止说话 30 秒才开始消费反思队列）**：反思不与主对话争资源。但反思候选生成延迟更高，且实现复杂（要监听主对话状态机）。
- **作者倾向**：A 起步，spec §3.7 已决定。phase 4 EVAL 阶段若发现"反思候选实时性"是问题再切 B/C。D 暂不考虑——增加状态依赖让反思系统耦合到主对话，违背 §3.8 隔离原则。

### 5.8 reload 加载策略：全量还是窗口？

- **选 A（全量加载所有 jsonl）**：简单，恢复完整对话历史。但长 session 启动慢，state.messages 占内存大；累计 5-10 个滚动文件后启动延迟明显。
- **选 B（仅最后一个 jsonl 文件，约 1000 行）**：默认行为简单，覆盖最近上下文。但 session 刚滚动后启动会丢失"刚才的对话"上半部分——用户感知到"agent 失忆"。
- **选 C（最后一个 + 上一个 jsonl 的尾部）**：覆盖最近 1500-2000 条消息，启动 < 200ms。但实现稍复杂，要按时间戳合并多文件。
- **作者倾向**：C 是 §4.2.4 推荐方案，覆盖最坏场景（刚滚动）+ 控制启动延迟。MVP 早做晚做差异不大，但越晚做用户既有 session 越长，迁移代价越大。

### 5.9 evict(agentId) 时正在跑 turn 怎么办？

- **选 A（拒绝 evict，返回 error "agent busy"）**：最简单，调用方决定要不要等。但调用方（test 或未来 SIGUSR1 hook）写起来麻烦——要轮询。
- **选 B（evict 标记 agent "to-be-evicted"，等当前 turn 跑完才真正释放）**：API 体验好，调用方 await 即可。但要处理"标记后又有新消息进来"的边界——是入旧 agent 队列还是排队等新 agent？
- **选 C（强制 evict，正在跑的 turn 自然 abort，messages 写盘后释放实例）**：最暴力但最可预测。代价是用户可能遇到 turn 中途被打断（即使没按 /stop）。
- **作者倾向**：B，理由是 evict 在 MVP 仅 testing-only 调用，testing 场景里 await 能确定行为是好事；未来 SIGUSR1 接入时 B 也是合理 UX（用户按热重载 → 等当前对话跑完 → 重载新 agent）。"标记后新消息"这边按"入旧 agent 队列"处理（已 enqueue 的不撤回，未 enqueue 的等新 agent 起来）。

### 5.10 兜底文案对 reflection 候选有无干扰？

- **选 A（不管，reflection 看到 [aborted by user] 就当普通消息处理）**：简单。但 reflection LLM 看到 "[aborted by user]" 多次后，可能学出"用户经常打断 agent"的错误模式，写到候选里。
- **选 B（reflection 路径在快照前先 strip 兜底文案的消息块）**：保证 reflection 看到的是"干净的对话流"。但 strip 后 reflection 可能看不出"上次有 dangling tool"的现实情况，影响某些类型反思（"agent 调 tool 太频繁导致用户打断"）。
- **选 C（保留兜底文案但加 metadata 标记，reflection prompt 里告诉模型"忽略 [aborted by user] 是 abort 兜底"）**：折中。复杂度稍高。
- **作者倾向**：A 起步——abort 路径 reflection 已经被 isAborting flag skip 掉了（§3.5），剩下能看到兜底文案的 reflection 场景只剩"上次进程崩溃 reload 后正常发消息触发 reflection"——频率极低。phase 4 EVAL 阶段如果反思候选库出现"打断模式" 误学习再切 C。

---

## 6. 工程实现深度（附录）

### 6.0 决策溯源表（v2 → v4 对应）

v2 工程版的每条产品判断都映射到本 v4 文档的某个段落，没有丢失：

| v2 判断 | v4 对应位置 |
|---|---|
| Pi prompt → tool 回环要熟练 | §3.1 + §6.2 invariant 1 |
| AgentManager 长驻缓存 | §3.2 + §4.1.2 |
| dangling tool 自己兜底 | §3.3 + §4.1.1 |
| transformContext 单入口 | §3.4 + §4.1.3 |
| isAborting flag 互锁 | §3.5 + §4.1.5 |
| per-(agentId, peer) 串行 | §3.6 + §4.1.4 |
| systemPrompt 静态、memory 动态 | §3.7 |
| reflection 用 Pi.Agent | §3.8 + §4.1.7 |
| 上下文压缩 MVP 不做 | §3.9 + §4.3.5 + §4.4.7 |
| steering MVP 不做 | §3.9 + §4.3.1 + §4.4.5 |
| iteration budget v0.2 | §4.2.1 |
| pathsForAgent 封装 | §4.2.3 + §6.3 |
| graceful shutdown defer | §4.3.2 |
| ContextEngine 不抄 | §4.4.6 |
| 兜底文案选 A | §5.1 |
| reflection 窗口 N 条 | §5.2 |
| evict 仅 testing-only | §5.3 + §5.9 |
| pending 候选 markdown | §5.4 |
| Pi 契约 phase 0 verify | §4.1.6 + §5.5 |

必须保留的隐含判断（v2 没有显式列但本 v4 推断的）：

- harvey 的 reflection 不能借鉴 hermes curator 的算法，只能借工程模式（§3.8）；
- runtime 与 router 是垂直独立的（§6.3 ⊥ 关系），phase 1 哪个先做都行；
- channel adapter 在 runtime 视角下是"提供 (agentId, peer, text) 输入 + 接收 prompt 返回值"的接口契约（§4.2.6）。

### 6.0a 名词表（PM ↔ 工程师对照）

| PM 术语 | 工程实体 | 备注 |
|---|---|---|
| agent | 一个 Pi.Agent 实例 | 由 createAgent 工厂构造 |
| session | (agentId, peer) 二元组 | 持久化为 sessions/<peer>.jsonl |
| turn | 一次完整 prompt → tool 回环 → agent_end | 用户感知一次"agent 说话" |
| sub-call | 一次 LLM API 调用 | 一个 turn 里 5-50 次 sub-call 都正常 |
| memory 注入 | transformContext hook | 每次 sub-call 前都跑 |
| abort | agent.abort() + 兜底 | 用户按 /stop 触发 |
| reflection | 独立 Pi.Agent 的反思任务 | agent_end 之后异步触发 |
| pending candidate | pending/<sessionId>-<ts>.md | 待用户 promote/dismiss |
| lane / queue | per-(agentId, peer) p-queue | 串行化同会话消息 |
| dangling tool_use | messages 里 tool_use 块没有配对 tool_result | 必须兜底，否则 provider 400 |

### 6.1 上游必读文件清单

**openclaw**（agent runtime 相关）：
- `src/agents/pi-embedded-runner/run.ts` — 顶层 runEmbeddedPiAgent 入口，每条 inbound 走的主函数
- `src/agents/pi-embedded-runner/run/attempt.ts` — 单次 attempt 主体，含 SessionManager.open、createAgentSession、abort 处理
- `src/agents/pi-embedded-runner/run/attempt-session.ts` — createAgentSession 工厂适配（短小）
- `src/agents/pi-embedded-runner/run/attempt-system-prompt.ts` — 4 层 systemPrompt 装配（buildAttemptSystemPrompt）
- `src/agents/pi-embedded-subscribe.ts` — Pi 事件流处理，含 onBlockReply、onAgentEvent、agent_end
- `src/agents/pi-embedded-subscribe.types.ts` — AgentSession 类型定义（.agent / .messages / .prompt / .abort 接口）
- `src/agents/pi-embedded-runner/lanes.ts` — sessionKey → lane 名字派生
- `src/process/command-queue.ts` — 进程级 lane 队列实现（gatewayDraining flag、enqueueCommandInLane、waitForActiveTasks）
- `src/agents/agent-scope.ts` — agentId → 路径解析的纯函数库
- `src/agents/harness/builtin-pi.ts` — AgentHarness 默认 Pi 实现（短小但代表 plugin 抽象）

**hermes-agent**（agent runtime 相关）：
- `run_agent.py` — AIAgent 巨型单类（一万多行）。重点段：构造函数、_build_system_prompt、run_conversation、tool loop、interrupt、steer、_drain_pending_steer、_repair_message_sequence
- `agent/prompt_builder.py` — 纯函数 build_*_prompt 系列，systemPrompt 装配的细化层
- `agent/context_engine.py` — ContextEngine 抽象基类 + lifecycle 注释
- `agent/memory_manager.py` — 外部 memory_manager 多 provider 协调；含 build_memory_context_block fence 风格
- `agent/auxiliary_client.py` — 副任务 LLM 路由（curator/compressor 用），harvey reflection 独立 provider 配置的灵感
- `hermes_state.py` — SessionDB（SQLite + WAL）；harvey jsonl 路线的对照
- `gateway/run.py` — gateway 模式 AIAgent per-call 实例化与释放

### 6.2 核心实现 invariant

1. **transformContext 必须是纯函数 + 不 mutate 输入数组**——deep clone 后修改克隆体，原数组保持 pre-transform 给持久化用。clone 必须递归到 message.content（含数组中的 text/image blocks）。
2. **systemPrompt 在 createAgent 工厂里读 SOUL+AGENTS 一次塞入**，运行时不修改；改 SOUL 须重启进程。
3. **AgentManager 是 lazy init + 长驻缓存**——Map<agentId, Pi.Agent>；首次 get cache miss 构造，后续 cache hit 直接返回。
4. **每个 (agentId, peer) 对应一个 p-queue 实例**，concurrency=1，队列上限 10 条；超出 drop 并提示用户。
5. **abort handler 调 agent.abort() 后必须同步扫一遍 state.messages**，对每个 dangling tool_use 合成一条 tool_result，content 为统一兜底字符串，is_error=true。
6. **isAborting flag 互锁 reflection**——abort 路径触发的 agent_end 事件 reflection listener 必须 skip。flag 置位代码顺序取决于 phase 0 verify 的 abort() 时序结果。
7. **reflection listener 内 waitForIdle() → structuredClone 消息快照 → 入独立 p-queue → 用独立 Pi.Agent 跑**——不持有主 agent 的 Pi.Agent 引用。structuredClone 前要 strip 所有 AbortSignal 字段（不可 clone）。
8. **transformContext 在 tool loop 里被反复调用，但 MEMORY 文件每 turn 只读一次**——via WeakMap 或 closure 把 turn-scoped 内容传给所有该轮 transformContext 调用。
9. **persist 路径只看 pre-transform 的 state.messages**——jsonl 文件里永远是干净对话，不含 `<persistent-context>` 装饰。
10. **reload path（启动时从 jsonl 还原）必须在 state.messages 注入后调一次 dangling tool 兜底**——上次进程崩溃时可能留下半成品。
11. **`<persistent-context>` 块拼到 last role==='user' 消息的 content 前面**（spec §4 决策；可视 phase 1 verify 结果切末尾）。
12. **iteration budget（v0.2+）超出时插一条 system 消息 + 强制 abort**，不能 silently break 让 messages 留半成品。
13. **agent_end listener 链上的执行顺序**：dangling tool 兜底 → messages 持久化 → reflection skip 检查。这个顺序由注册顺序保证，phase 1 verify Pi 是否按注册先后调用。
14. **drop 计数进 host.log 且超阈值告警**——drop 是用户能感知的边界，必须可观测。
15. **doctor 子命令必须检测 SOUL.md mtime > 进程启动时间**，提示"修改未生效，请重启"。

### 6.3 跨模块依赖关系

- `agent/runtime` → `lib/paths`（pathsForAgent 返回 workspace / sessions / pending 路径，纯函数）
- `agent/runtime` → `lib/sessions`（jsonl 读写 + 滚动；runtime 不直接 fs.write，全走 sessions 模块）
- `agent/runtime` → `lib/memory`（MEMORY 文件读取，被 transformContext 调用；turn-scoped cache 由 runtime 持有，memory 模块只暴露纯读函数）
- `agent/runtime` → `lib/danger`（dangling tool 扫描函数；放 lib 而非 agent 是因为 reflection 也复用）
- `agent/runtime` ← `app/host`（启动时构造 AgentManager 单例 + 注册 SIGTERM handler 触发 graceful drain，drain 实现 v0.2+）
- `agent/runtime` ← `app/channels/*`（每个 channel adapter inbound 路径调 manager.get(agentId).prompt(text)；channel adapter 不知道 Pi.Agent 存在）
- `agent/reflection` → `agent/runtime`（订阅 agent_end，反向不触动主 runtime state）
- `agent/runtime` ⊥ `lib/router`（runtime 不知道路由如何决定 agentId，router 不知道 agent 实例如何缓存——router 输出 agentId 即完成职责）

**包边界检查清单**（CLAUDE.md 关键约束）：

- packages/lib 不能 import @earendil-works/pi-agent-core——所有 Pi 类型都通过 packages/agent 转译
- packages/app 不能直接 import pi-agent-core——所有 agent 操作走 packages/agent 暴露的 manager 接口
- 每个源文件头部写一行注释：对照了哪个上游 + 主动放弃了哪些特性

### 6.4 实施顺序建议（phase 0 → phase 1）

phase 0 末尾：

1. **verify Pi.Agent 三项契约**（§4.1.6）——prompt() 并发行为、abort() 触发 agent_end 时序（同步/异步）、transformContext 在 tool loop 每次子调用都跑。结论写入 spec §3.1 注释。
2. **verify 兜底文案接受性**（§5.1）——把"[aborted by user]" 用 minimax + anthropic + openai-compatible 三家各跑一次"留 dangling tool_use → 兜底 → 发新消息"路径，验证均不 400。

phase 1（按依赖顺序）：

1. 先实现 createAgent({ systemPrompt, tools, transformContext }) 最薄的封装，能跑通"hardcoded prompt + Pi faux provider 一轮 prompt → 拿到 text"。
2. 加 AgentManager.get(agentId) lazy init + 缓存 + evict（仅 testing-only）。
3. 加 transformContext 单一入口注入 `<persistent-context>`，配 turn-scoped MEMORY cache。
4. 加 per-(agentId, peer) p-queue 串行（队列上限 10 + drop ack）。
5. 加 agent.abort() + dangling tool 兜底（§4.1.1），phase 1 真跑每个目标 provider 验证合成文本被接受。
6. 加 isAborting flag + agent_end listener 占位（reflection 实现在 phase 4 才完整）。
7. 加 reload path 从 jsonl 还原 state.messages + reload 后 dangling tool 兜底。
8. 加 doctor 子命令 SOUL.md mtime 检查。
9. 加 drop 计数 + host.log 告警（observability）。

每步对应一组测试用例，先列 case 再写代码（CLAUDE.md "每阶段：先列 test case，再写代码"）。所有自动化测试用 Pi 的 faux provider，CI 禁止真 LLM call（CLAUDE.md 关键约束）。

**测试覆盖矩阵**：

| 场景 | 必须有的测试 | 验证什么 |
|---|---|---|
| 单条消息正常 prompt → 回复 | unit + 集成 | 主路径不破 |
| 用户连发 2 条 | unit | 串行队列保证 ordering |
| 用户连发 11 条 | unit | drop 触发 + ack 发出 |
| abort 中途 | unit + 集成 | dangling tool 兜底 + reflection skip |
| reload 后正常发新消息 | 集成 | reload + dangling 兜底联动 |
| iteration budget 触发（v0.2+） | unit | system message 插入 + 兜底 |
| MEMORY 文件改后下一轮生效 | 集成 | transformContext 重读 + cache 失效 |
| 跨 (agentId, peer) 并行 | unit | lane 隔离 |

### 6.5 失败模式速查

phase 1 上线后用户报错时按下表先定位到机制层，再决定是否要修：

| 用户报告 | 最可能机制 | 第一处排查 | 是 v0.1 必修吗 |
|---|---|---|---|
| 按 /stop 后再发消息 agent 不回 | dangling tool_use 没兜底（§3.3） | abort handler + reload path 的扫描函数 | 是（§4.1.1） |
| agent 反应慢，第一条特别慢 | AgentManager cache miss 太重 | createAgent 工厂里哪步耗时 | 是（§4.1.2） |
| 改了 MEMORY 下一句没生效 | transformContext 没每轮重读 / cache 太宽 | turn-scoped cache 实现 | 是（§4.1.3） |
| 连发消息回复交错 | p-queue 没正确串行 | per-(agentId, peer) Map | 是（§4.1.4） |
| reflection 候选里出现"用户打断 = bad" | abort 路径反思未 skip | isAborting flag 互锁 | 是（§4.1.5） |
| agent 跑 10 分钟没回话 | 自循环没 budget | iteration budget v0.1 不做 | 否（§4.2.1，可手动 abort） |
| 重启后丢最后一条消息 | 无 graceful shutdown | drain flag v0.2 | 否（§4.3.2） |
| 长 session 启动 5 秒+ | reload 全量加载 | reload window 策略 | 否（§4.2.4） |
| 长会话 LLM 报 context too long | 无压缩 | v0.2 加 truncate | 否（§4.3.5） |
| 改 SOUL 必须重启 | systemPrompt 静态 | spec §12 + §4.3.4 升级路径 | 否 |

### 6.6 与 v2 工程版的关系

完整的 file:line、code snippet、TS / Python 函数签名见 git 历史中本文件的 v2 工程版（commit 历史可查）。本文件作为 PM 视角调研版只保留机制层叙述与产品决策；工程师实施时拿 v2 的具体引用 + 本文件的 §4 决策清单两者结合。

具体桥接路径：

- 看到 v4 §3 某条机制 → 想看 file:line → 去 git log 找本文件 v2 commit；
- 看到 v4 §4 某条决策 → 想看实现细节 → 去 v2 对应小节读 code snippet；
- 看到 v4 §6.1 上游必读文件名 → 直接打开 ~/Repositories/openclaw 或 ~/Repositories/hermes-agent 阅读；
- 看到 v4 §6.2 invariant 不懂为什么 → 回 v4 §3 找对应"机制详解"段。

PM 主要工作流：

1. 读完 §1 建立"为什么这模块重要"的认知；
2. 看 §2.3 横向对比表掌握三家差异；
3. 跳到 §4 决策清单做优先级判断；
4. 任何看不懂的决策回到 §3 对应小节读机制；
5. §5 在准备和工程师对齐前看一遍。

工程师主要工作流：

1. 先读完 §3 全部机制 + §4.1 必做清单；
2. 按 §6.4 实施顺序写代码；
3. 中途遇到产品判断（如兜底文案）回到 §5 看作者倾向；
4. 实施完每条对照 §6.2 invariant 做 self-review；
5. 上线后用 §6.5 失败模式速查表反向 debug 用户报告。
