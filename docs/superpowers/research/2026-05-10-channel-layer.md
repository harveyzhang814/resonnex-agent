# Channel 层模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游产品经验、明确 v0.1 scope

## 1. 为什么 PM 该关心这个模块

Channel 层是 harvey-agent 的"嘴和耳"。它决定用户在 Telegram 里看到的每一条 agent 回复是丝滑流出还是被限流卡顿；决定用户引用某条历史消息追问"这个不对"时 agent 是否知道用户在指什么；决定一次 5KB 中文长回复会被 Telegram 拒收 400 还是被优雅切成三段；决定 agent 思考 20 秒时用户屏幕上有没有"对方正在输入"的状态保持。

跳过这一层的产品评审，最坏会发生四类用户首日就能感知的问题：

1. **限流卡顿**：Telegram bot API 全局限速 30 msg/s、单 chat 1 msg/s。MVP 当前设计"按 chunk 边出边发"，一段中等长度的流式回复会撞墙，用户体感是"agent 说一句卡 5 秒"。
2. **400 截断**：Telegram 单条消息 4096 字符上限按 UTF-16 code unit 算，中文 + emoji 比 ASCII 更挤。第一次跑 5KB 中文回复就直接 400，agent 看起来"什么都没说"。
3. **回复 quote 丢失**：用户在 Telegram 长按 agent 三天前那条消息回复"这个不对"，agent 收到的只有"这个不对"四个字，毫无上下文。
4. **沉默假死**：agent 思考 20 秒里用户屏幕上什么都不动，会以为进程崩了，开始狂发"在吗？""嗯？"，重复消息进队列后又触发后续 drop 链，trust 和 cost 双输。

Channel 层对终端用户的产品定位是：**让 agent 在 IM 里像个反应正常、记性正常、不被平台规则绊倒的对话方**。这一层做差了，再聪明的 agent 都会被用户记成"那个不靠谱的 bot"。harvey 是个人产品，复购看的是日活，日活看的是体感——而体感的 50% 由 channel 层决定。

更具体说，channel 层影响以下 PM 维度：

- **首次使用门槛**：user onboarding 的第一秒到第一条 reply 出现的时长。channel 层处理慢一秒，留存率掉一档。
- **日常使用粘性**：用户每周用多少次的核心驱动是"这个 bot 反应快不快、靠不靠谱"。channel 限流卡顿一次，用户隔天再用的概率减半。
- **错误时的信任弹性**：bot 偶尔出错是必然的，但出错时是"agent 说了'这个我做不到'"还是"消息沉了 / 报了个 telegram error code"——前者用户能接受，后者直接 uninstall。
- **跨设备一致性**：用户在手机和 PC 同时用 telegram，agent 的状态显示（typing、emoji react、edit 历史）必须在两端一致。channel 层做不到的话，用户会困惑。
- **未来扩展空间**：v0.2 加 discord/feishu，channel 抽象做对了是抄一个文件几小时，做错了是重写几周。这是技术债务的最大来源。

跳过这一层评审等于跳过 50% 的产品质量决策，PM 必须看，而且要细看。

---

## 2. 两个参考产品的产品定位与能力

### 2.1 openclaw 在这个模块解决什么用户问题

openclaw 是企业级多 agent 平台，6 年迭代，支持 10+ IM 平台（Telegram/Slack/Discord/飞书/企业微信/WhatsApp/Matrix...）。channel 层要解决的核心用户问题是：**同一套 agent 能力，无缝跨平台分发，且每平台体感都像原生 bot**。

它的能力清单：

- **路由分诊**：入站消息按 8 层优先级分发到不同 agent（精确 peer / 群+角色 / 群组 / 团队 / 账号 / 频道兜底等）
- **状态反馈**：用 reaction emoji 实时反映 agent 状态（思考中、调工具、写代码、完成、卡住），共 9 种 emoji 可配
- **流式直播**：长回复以"先发占位 → 持续 edit"的方式 progressive 出现，用户看到打字机效果
- **重启续发**：进程崩了重启，能查询平台"那条发到一半的消息其实送到了吗"再决定补发
- **群组治理**：群里"@我才回 / DM 全回 / 管理员才能召唤"等多模式可配
- **跨平台镜像**：一条消息可同时镜像到多个平台

机制层面，openclaw 把入站路径切成 7 个阶段：ingest（解析平台原生事件）→ classify（分类）→ preflight（早期裁决，比如 allowlist 拒绝）→ resolve（拼装上下文）→ assemble（组装最终 prompt）→ record（写盘）→ dispatch（真正调 agent）。每个阶段都可以投出"放行 / 静默观察 / 已自处理 / 直接丢弃"四态裁决，第一个非"放行"的裁决就把这条消息从主路径上挪走。

出站则把"发一条消息"扩成 6 步生命周期：render（生成 markdown）→ preview（占位条）→ send（首次发送）→ edit（流式更新）→ delete（撤回）→ commit（最终落盘）。每步都有失败补救钩子，重启时能根据本地落盘的状态去问平台"这条到底送到没"。

这一切复杂度的产品意义是：**让"消息处理半路出错"在 incident 复盘时能精确定位是哪一步、哪个事件、哪个 sessionKey 出的事**——企业级 SLA 的代价。harvey 不需要这套完整骨架，但要从中挑出 3-5 个零成本就能借的细节。

openclaw 之所以做得这么重，是因为它的目标客户是"愿意为 99.9% 可用性付钱、出问题要求 SLA 报告 + 复盘"的企业 IT。一个客户群里 200 个员工，agent 卡了 1 小时是写赔付条款的事。所以"每个阶段都可裁决 + 都可观测 + 都可重放"是产品命脉。这套抽象的代价是 6 年迭代下来 channel 层 + plugin 加起来 ~2 万行代码，5 人团队维护。

harvey 抄不动也不需要这套抽象——个人产品出问题用户最多骂一句，没 SLA 也没 incident report。所以选择性吸收的原则是：**借机制不借抽象**。比如 §3.4 admission verdict 的三态枚举借（用了能加速 incident 复盘），但不借完整的 7 阶段状态机（用不上 5 个中间阶段）。

### 2.2 hermes-agent 在这个模块解决什么用户问题

hermes-agent 是个人/小团队级别的 hobbyist 多 agent 系统，规模与 harvey 接近。它的 channel 层（叫 gateway）解决的用户问题更朴素：**单进程内挂多个 IM bot，每个 bot 都能正常聊天 + 收发图片语音，不被平台细节坑**。

能力清单：

- 13 个平台 adapter，每个相对独立、用法一致
- 流式输出有专门的"buffer 累积 + edit 平台消息"消费器，避免限流
- 消息归一化字段非常细：被回复消息文本、自身消息 ID、平台原始 payload、稳定 ID + 易变 ID 双轨
- 平台限制感知到位：Telegram 4096 字符按 UTF-16 算、代码块跨段需要重开三引号、emoji 边界
- busy session 钩子：用户在 agent 忙时再发消息，由 adapter 决定排队/抢占/回"等下"

机制层面，hermes 走的是"一个巨型基类（约 3500 行）承载所有公共逻辑，每个平台只实现 4-7 个抽象方法"的路线。优点是单人可读、跳转少；缺点是耦合高、单文件难测试。它的核心创新是 stream consumer——一个约 1000 行的"agent 同步吐 token、gateway 异步 edit 消息"的桥接器，这是任何想做 IM 流式回复的产品都绕不开的工程。

hermes 的产品决策意义是：**在不投入企业级抽象成本的前提下，把 IM 体感的 90% 做对**。harvey 的骨架应该仿 hermes，但要避开它的单文件膨胀（1018 行的 stream consumer 砍到 80-120 行就够 MVP 用）。

hermes 的取舍背后是个人开发者的现实：一个人维护、不能投入抽象成本、但又要在 13 个平台上工作。所以"巨型基类 + 极薄 adapter"成了最高 ROI 的架构——基类里写一遍，13 个平台都受益；adapter 层只 4-7 个方法，新平台 1 天集成。代价是基类难测、单文件 git blame 几十人改过、改一处可能影响 13 个平台。

harvey 比 hermes 还轻一档：1 个真平台 + 2 个 stub，所以连 hermes 的"巨型基类"都用不着——直接 5 方法接口 + 每个 channel 独立文件就够。借的是 hermes 的"小 ABC"思想（不是 openclaw 的 21 adapter 契约）和 stream consumer 的核心算法（buffer + edit）。基类抽象等到第三个真平台进来再考虑（trigger 条件清晰）。

### 2.3 横向对比

| 维度 | openclaw | hermes-agent | harvey 当前设计 |
|---|---|---|---|
| 用户能力：跨平台 | 10+ 平台一等公民 | 13 平台同步实装 | MVP 仅 Telegram，discord/feishu stub |
| 用户能力：流式体验 | 边发边 edit + 状态 emoji + stall 监视 | 边发边 edit + 死信兜底 | 按 chunk size 边出边发（无 edit） |
| 用户能力：群组 | @/DM/角色多模式 + 5 种 ack scope | 大部分平台支持群 | 不支持（peer 默认 direct） |
| 用户能力：附件 | 12 类媒体能力位图 + 完整 download/upload pipeline | 图/音/视频/文档下载缓存 | 字段占位，无下载策略 |
| 用户能力：typing | keepalive + TTL + 失败 trip | 部分平台有 | spec 未提，遗漏 |
| 用户能力：reply 上下文 | SupplementalFacts 单独一层 | reply_to_text + reply_to_message_id | 5 字段无 reply 字段 |
| 机制：抽象边界 | 21 adapter 契约 + plugin SDK | 1 个 ABC + 4 抽象方法 | 5 方法接口（start/stop/send/on/healthCheck） |
| 机制：入站路径 | 7 阶段状态机，每段可裁决 | base 类直接派发到 runner | channel.on('message') → router 二段式 |
| 机制：消息归一化 | 10 类 Facts 分层 | 13 字段 dataclass | 5 字段 |
| 机制：会话标识 | 6 种 sessionKey 概念 | 单一 derived key | (agentId, peer) tuple |
| 机制：错误恢复 | stall 监视 + 三态对账 + retryable | 三段式 fatal info（code/msg/retryable） | "5 次失败标记降级" boolean，颗粒度未定 |
| 机制：观测性 | 每阶段结构化 emit + matchedBy 标签 | per-adapter logger | pino 按天 rotate（无 stage 字段） |
| 代码规模 | ~2 万行 channel + plugin | ~4 万行 gateway | 目标 < 1000 行 |

中间那一栏到右栏的距离比左栏到中间小得多——**harvey 的目标是中间偏右一点点**：借 openclaw 几个低复杂度高价值的细节（typing keepalive、attachment 下载、admission verdict 三态、peer-level 失败计数），骨架仿 hermes 但避开它的单文件膨胀。

具体到决策层面，可以用三个原则筛选 openclaw 的特性：

1. **该特性是否是"用户可感知的"还是"运维可感知的"？** 用户可感知的（typing、stream、truncate、attachment）必抄；运维可感知的（admission verdict、observability、stall 监视）选抄。harvey 是个人产品，运维就是开发者本人，不需要企业级可观测性。
2. **该特性的 ROI 比是否 < 50 行收益 / 100 行实装？** 高 ROI 的（lazy SDK 0 行收益但避免大坑、typing 100 行换 trust）必抄；低 ROI 的（reconcileUnknownSend 三态对账几百行换"重启续发"）defer。
3. **该特性的不做代价是否会"放大"？** schema 字段（M1 / M9）一旦缺失，jsonl 持久化、reflection、router 都连锁受影响——必抄。运行时行为（admission verdict）后期补不影响 schema——可 defer。

这三条筛选下来，§5.1 的 11 条 must 是 P0、§5.2 的 N 是 P1、§5.3 的 D 是 v0.2+。优先级判断有据可查，不是凭直觉。

---

## 3. 关键机制深度剖析

每条机制按"它解决什么问题 → 怎么运作 → 设计取舍 → 对 harvey 的启发"展开。这是 PM 做新场景决策时的依据，不是包装。

读这一节时建议带着两个问题：（1）这个机制如果不做，用户会以什么形式感知到？（2）借多少、为什么不全借？这两个问题想清楚了，§5 的优先级判断就是水到渠成的——不需要再去猜。

机制按"用户感知重要度"排序：§3.1-3.5 是 P0 必做，缺一就有用户首日翻车的场景；§3.6-3.10 是 schema 决策或工程纪律，影响中长期可维护性；§3.11-3.16 是补充机制，部分 v0.1 做、部分 defer。


### 3.1 流式输出：buffer 累积 + edit 替代"边出边发"

**它解决什么问题**：IM 平台对 send 操作有严格限速（Telegram 全局 30 msg/s、单 chat 1 msg/s），但用户期望"打字机效果"——agent 边想边说。这两个约束直接矛盾：高频 send 会撞限速，纯 batch send 会让用户等几十秒看到一团文字。

**怎么运作**：hermes 的解法是把"流式"拆成两段。agent 在主循环里同步往 queue 里 push token；后台 async loop 累积到 ≥40 字符 **或** ≥1 秒后才 flush 一次。第一次 flush 走 sendMessage 拿到 message_id，之后所有 flush 都走 editMessageText 改这同一条。流完后做一次 finalize edit。**关键洞察**：edit 操作不计入 send 限速，所以可以 edit 到死也不会被限流。

如果连续 3 次 flush 撞 429（flood control 命中），永久转回"全文 batch send"模式，不再 edit，避免越拒越拒。这条降级在当前 reply 内不可逆，但下一次 reply 重置——上一轮的临时拥堵不污染下一轮。

**设计取舍**：每条消息只有一个"持续 edit 的占位条"，丢掉了 token-by-token 的微妙节奏感（用户看到的是"每秒刷一次"的块状更新，不是逐字打出）。代码量比裸 send 多 5-10 倍。极端情况：用户想截图保存某一段中间状态做不到——edit 后 message 内容变了。但比起"被 429 卡 5 秒"，这个 tradeoff 是显然要做的。

**对 harvey 的启发**：必须吸收，但简化。MVP 实装 ~80-120 行就够：buffer 阈值（40 字符或 1 秒）、第一次 send 拿 ID、后续 edit、3 次 429 降级到 batch、流完做一次 finalize edit。状态机 5 个状态（idle / first-pending / editing / flood-degraded / finalized），不要 hermes 那 1018 行的全套 reasoning model 解析、segment sentinel、fresh_final_after_seconds 的复杂度。

**额外细节**：tool 调用边界处的处理是个隐形决策。如果 agent 在一段流式输出里调了 web search，是把结果直接拼进当前 edit 的消息（用户看到"agent 说了一半，突然多出搜索结果"），还是关掉当前 edit 开新一条（视觉边界更清晰）？hermes 走第二条路，每个 tool turn 之间消息独立。harvey MVP 阶段 tool 少（bash + remember 几个），可以先走第一条路简化，等加入更多 tool 时再升级。

### 3.2 4096 字符限制是 UTF-16 不是 codepoint

**它解决什么问题**：Telegram 单条消息上限 4096 字符。但这是 UTF-16 code units，不是 JavaScript `string.length`、不是 Python `len()`、不是字符数。中文用户和 emoji 重度用户的长回复在裸 send 时会神秘 400。

**怎么运作**：UTF-16 用 2 字节表达基本平面字符，emoji 和 CJK 扩展 B 区用代理对（4 字节、计为 2 个 code units）。一段 3000 个汉字 + 50 个 emoji 的回复，JS 里 length 看到 3050，按"还没到 4096"发出去——服务端拒 400，因为实际 UTF-16 长度是 3100+。

hermes 的 truncate 算法：用 surrogate-pair-aware 的方式数长度；找接近 4096 的"安全切点"（优先在句末或段落末，避免切在词中间）；检查切点是否在三引号代码块内，若是则当前段补三引号收尾、下段补对应语言标记重开（这样用户看到的每一段都是合法 markdown，复制粘贴执行不需要补语法）；多段还会带 (1/3) (2/3) indicator 让用户知道还有后续。

**设计取舍**：实装从"按 length 切一刀"的 5 行变成 ~120 行（UTF-16 计数 + 代码块边界识别 + 重开标记 + indicator）。复杂度集中在一个纯函数里，可单测覆盖，维护成本可控。不做的话，第一次跑 5KB 中文长回复直接 400，agent 看起来"什么都没说"——这是 silent failure，用户不知道是 bug 还是 agent 偷懒。

**对 harvey 的启发**：必须吸收。spec 未提这件事是隐患，第一个真实用户 24 小时内就会撞到。直接借 hermes 算法思路，TS 实装一个 `truncateForTelegram(text, 4096)` 纯函数，1 天工程量 vs 翻车后 1 周排查 + 修复 + 道歉的差距。

### 3.3 ChannelMessage 字段不够：reply 上下文必须保留

**它解决什么问题**：IM 里 reply 是表达"我在说哪个事"的核心姿势。用户回 agent 三天前的代码片段说"这个有 bug"，agent 不知道"这个"指什么。让 agent 自己去 jsonl 翻历史既慢又会翻错（用户可能 reply 的不是 agent 而是用户自己之前的某条）。

**怎么运作**：Telegram bot API 每条入站 update 都带 `reply_to_message`（如果用户用了 reply 功能），里面有原消息 id、text、from 等。hermes 的 MessageEvent 把这个明确分成两个字段：被回复消息的 ID（用于将来 edit/delete/再 reply）和被回复消息的 text（用于注入 agent 上下文）。openclaw 的 SupplementalFacts 分层更彻底，把"被回复消息"作为 supplemental context 单独一层。

两者本质都是：**让 agent 看到的 user message 不止当前这条文本，还包括它指向的那条历史消息**。具体注入方式可以是 `<reply_to>...</reply_to>` 块前置，也可以是 system 段提示。

**设计取舍**：ChannelMessage 字段从 5 个涨到 ~10 个，类型表面积变大、jsonl 持久化格式变厚。如果不做，agent 在 reply 场景下表现差，但不会产生错误（只是答非所问），所以是"性能 / 体感问题"而非"correctness 问题"。但因为 reply 是 IM 高频姿势（个人用户每周用几十次），不做的累计体感损失大。

**对 harvey 的启发**：P0 必做。新增字段：`messageId`（自身 ID，未来做 edit/react 留口）、`replyTo: { messageId, text? }`、`messageType` enum（text/photo/voice/document/command 等）、`timestamp`（reflection 排序需要）、`sender: { id, name?, isBot? }`、`raw?`（debug 救命）。peer 类型加 `idAlt?: string` 字段以预防 signal/feishu 双 ID 问题（见 §3.7）。

### 3.4 入站裁决归一化为 admission verdict

**它解决什么问题**：channel 层处理消息的真实分支远不止"进/不进 agent"二元。slash 命令是"channel 已自处理"、未授权 sender 是"丢弃"、agent 在静默观察模式（群里只看不说）是"记录但不进 LLM"。如果用 if/else 隐式表达，调试时要顺着代码读才能知道某条消息走了哪条路。

**怎么运作**：openclaw 用 `ChannelTurnAdmission` 把"这条消息要不要进 agent"归一成四个枚举值：dispatch（正常派发）、handled（已被 channel 层自处理，如 slash 命令）、drop（直接丢弃，如 allowlist 拒绝）、observeOnly（走完记录但不进 LLM）。每条消息进入 channel turn 后会经过 ingest/classify/preflight/resolve/record/dispatch 等阶段，每个阶段都可以投出 admission verdict，第一个非 dispatch 的 verdict 就把这条消息从主路径上挪走。每个 verdict 都附带 reason 字段，写进结构化日志后能直接答"这条为什么没进 agent"。

**设计取舍**：归一成 enum 后日志和测试都好写——每条 verdict 都能直接在 log grep 出来，replay 测试只要 mock 不同的 verdict 就能覆盖所有分支。代价是要把流程图重画一次，所有 channel adapter 的返回类型从隐式 boolean 改成显式 enum。harvey 不需要 observeOnly（不做 group），三态版本（dispatch/handled/drop）就够。

**对 harvey 的启发**：P1 吸收三态版本。harvey 的入站路径简化到 inbound → admit → enqueue → handoff 4 阶段，每阶段一对 start/done log，admission 字段写进每条 log。incident 复盘时能直接答"为什么这条消息没回"。

**额外细节**：admit 阶段的具体判断包括（1）peer 是否在 dead-peer Map 里（drop with reason "peer-dead"）；（2）command 字段是否非空且命令存在（handled with reason "command:{name}"）；（3）command 字段非空但命令不存在（按 Q4 选项 B：handled with reason "unknown-command"）；（4）text 为空且 attachments 也为空（drop with reason "empty-message"，比如 telegram 的 service messages）；（5）默认 dispatch。每条都有清晰 reason 字符串，grep channel.log 立即知道。

### 3.5 typing indicator 是 5 秒过期的，需要 keepalive

**它解决什么问题**：agent 思考 20 秒，用户屏幕上要有"我没死"信号，否则用户会狂发"在吗""嗯？"，重复消息进队列又触发后续 drop 链。Telegram 的 sendChatAction("typing") 5 秒后自动失效，调一次只能维持 5 秒。

**怎么运作**：openclaw typing 模块的方案：reply 开始时调一次 sendChatAction，启动后台 keepalive loop 每 3 秒调一次（保持显示）。最多持续 60 秒（TTL safety，防止 agent 卡死后 typing 一直转吓人）。连续 2 次 sendChatAction 失败就 trip，停掉 keepalive 不再 spam（防御 platform throttling）。reply 结束时 stop。stop 函数必须幂等——可能从 reply 完成、abort、出错三条路径触发，不能因为多次调用爆掉。

**设计取舍**：每次 reply 都多了一个后台计时器要管理，需要在 reply 完成、abort、出错三种路径上都正确清理。否则 leaked timer 会让用户长期看到"对方正在输入"——这个 bug 复现时很尴尬。3 秒间隔 + 60 秒 TTL 是经验值：3 秒比 5 秒小一点确保不会因为 jitter 漏掉刷新；60 秒覆盖 99% 的 agent 思考时长，再长就该用 status emoji 或主动消息提示用户。

**对 harvey 的启发**：必做。spec 完全没提 typing indicator，是个明显遗漏。直接抄 openclaw 的 ~100 行实现思路：start / keepalive(3s) / TTL(60s) / 2-strike-trip / 三路径 stop 幂等。和 §3.1 流式输出共享生命周期：reply 开始 → typing.start + stream.start；reply 结束 → 都 stop。

### 3.6 lazy SDK 加载：doctor 不该被无关 SDK 污染

**它解决什么问题**：harvey doctor 的目标是"启动前快速诊断已配置 channel 是否就绪"。但如果代码顶层 import 了所有 channel 的 SDK，即使 discord 还是 stub，doctor 也会顺带加载 discord SDK，可能因为 discord SDK 的 token 校验失败、网络初始化超时、甚至缺包直接 ModuleNotFoundError，污染 doctor 输出甚至挂掉。

**怎么运作**：openclaw 的纪律：每个 channel 的入口文件顶层只 export 静态 meta（id、name、capabilities 描述、是否 stub、所需 env 列表），SDK 和 heavy module 全部在 `start()` 时 dynamic import。channel registry 启动时只读 meta 不触发 import，需要真正连平台时才 import。这样 doctor 只 ping 它实际要诊断的那个 channel 的 SDK。stub channel 的 start 直接 throw "not implemented"，根本不碰 SDK。

**设计取舍**：写代码时要克制，不能图省事在文件顶部 import。dynamic import 在 TS 里类型推断稍弱（要写 `const { Client } = await import("discord.js")` 或单独 `import type`），有点啰嗦。但这是 6 年企业级踩出来的纪律——一次"用户配了 telegram 但 npm install 时 discord.js 装失败导致 doctor 崩"事故就够说服任何 reviewer。

**对 harvey 的启发**：必做。每个 `app/channels/<id>/index.ts` 顶层只 export meta 和 `createXxxChannel(cfg)` 工厂函数，`start()` 内部动态 import SDK。stub channel 的 start 直接 throw，不要去碰任何 SDK。doctor 看 meta.stub=true 报 warning 但不阻断 host 启动。

### 3.7 单 ID 字段在跨 SDK 升级时会撞墙

**它解决什么问题**：身份系统在跨平台上没有"完美单 ID"。任何企业 IM 都有两套 ID（display vs canonical），任何加密 IM 都有两套 ID（routing vs identity）。

**怎么运作**：signal 用户的 phone number 会变（用户换号）但 UUID 稳定；feishu 的 open_id 在 app 重置后会变但 union_id 在租户内全局稳定。如果只有单字段 id，要么选了易变的（用户换手机号 agent 就忘了他是谁），要么选了稳定的（但 SDK 主流 API 接受的是易变那个，调用时还要再查表）。hermes 在接 signal/feishu 时踩坑后给 SessionSource 加了 `user_id_alt` / `chat_id_alt` 两个字段。双字段方案：易变 id 走 SDK 调用、稳定 idAlt 走存储 key 拼接。

**设计取舍**：harvey MVP 只做 telegram（chat_id 是稳定数字，单字段够用）。但 ChannelMessage 类型加 `idAlt?: string` 是免费的预防——只有类型表面积多 1 字段，没有运行时成本。等真接 signal 时不用改 ChannelMessage 类型，避免所有上游代码连锁重写（jsonl 持久化格式、router 匹配、reflection 引用都依赖 peer 形状）。

**对 harvey 的启发**：P1 加字段，不实装语义。spec 的 ChannelMessage 类型定义 peer 加 `idAlt?: string`，注释写"signal/feishu 等多 ID 平台预留，telegram 不用"。零成本的未来防御。

### 3.8 outbound 失败的颗粒度：channel-level vs peer-level

**它解决什么问题**：单个用户出问题不应该影响其他用户的服务。如果用户 A block 了 bot，发给 A 的 send 一直 403——按"channel inbound 5 次失败标记 channel 降级"的规则会触发 channel 全局降级，影响所有其他用户。

**怎么运作**：hermes 把 fatal info 拆成三段：错误码（403/429/500/...）、给用户看的消息、是否可重试。openclaw 进一步把失败计数按 (channel, peer) 维度统计，单 peer N 次失败标记 dead-peer 写日志，停止该 peer 的 outbound 但不影响其他 peer。channel-level 降级是"channel 整体连不上"的信号（token 失效、网络断），peer-level 失败是"这一个对话出问题"的信号（用户 block、chat 已删除）。这两类问题对应的处置完全不同：前者要全局停发 + 通知 admin，后者只需要静默跳过这个 peer。

**设计取舍**：实装从"一个 counter"变成"一个 Map<peer, counter>"，多 ~20 行代码，但收益是"一个用户毁所有"的失败模式被消除。harvey 个人产品现阶段 peer 数量少（几个到十几个），Map 内存可忽略。

**对 harvey 的启发**：必做。spec 改写：channel 发送失败按 (channelId, peer) 维度计数，单 peer 5 次连续失败标记 dead-peer 并写 channel.log，跳过该 peer 后续 outbound（直到该 peer 主动再发消息时清零）。channel 级降级的阈值另算（比如 30 秒内 50% peer 都失败才认定 channel 全挂）。

### 3.9 slash 命令的解析位置与 case sensitivity

**它解决什么问题**：spec 的 "slash intercept" 在 channel 层做，又说"命令大小写不敏感"。两者搁一起隐含：每个 channel adapter 都要重复"以 / 开头 → 切首词 → toLowerCase → 查命令表"这套逻辑。多个 adapter 重复实现 → 大概率有一个会漏掉 lowercase 或漏掉中文 / 等变体。

**怎么运作**：hermes 的方案：把 is_command / get_command / get_command_args 三个 getter 放在 MessageEvent dataclass 上。channel adapter 只负责"原生 update → MessageEvent"，slash 派发由 host 统一做。get_command 内部 lowercase。openclaw 走另一极端：每个 channel plugin 自己声明 commands adapter（因为各平台命令注册机制不同——telegram 走 BotFather、slack 走 slash command 配置）。

**设计取舍**：harvey 单平台、不需要 openclaw 那种"每平台命令注册不同"的负担，借 hermes 的下沉路线更省。把命令解析放数据层而非 channel 层，是把"格式归一化"与"路由派发"拆开——前者是 channel 的事，后者是 host 的事。代价是 ChannelMessage 字段多两个（command name 和 args，或一个 isCommand getter），但每个 adapter 少写 ~10 行重复代码，且 lowercase normalize 集中一处不会漏。

**对 harvey 的启发**：P0 重新规划入站流程：`Channel.on('message') → ChannelMessage（含 command 字段，已 lowercase）→ host 看 command 字段决定走 commandRegistry 或 router`。channel 层不做 slash 派发，只做识别和 normalize。

### 3.10 attachments 形状必须在 v0.1 拍板

**它解决什么问题**：用户在 Telegram 发图 + 配字（一条 message 同时有 photo 和 caption），bot API 返回的是 `file_id`（一个不透明的字符串，要再调 getFile + 下载才拿到本地内容）。这一步是 platform-specific 的，应该被 channel 层吞掉。如果留到下游，每个 tool 都要持有 telegram client 才能下载图。

**怎么运作**：hermes 的方案：channel 层在收到 update 时立刻把 file_id 下载到本地缓存目录 `~/.harvey-agent/cache/inbound/<sha>.<ext>`，ChannelMessage.attachments 携带 `localPath + mime`。下游（vision tool、reflection、jsonl 持久化）拿到的全是本地路径，不用关心平台 SDK。SHA-based dedupe（同一 file_id 不重复下载）。下载失败的话 attachment 标 error 字段，不阻塞主消息进 agent——agent 看到 error 字段自己决定是问用户重发还是继续。

**设计取舍**：channel 层多一个下载子系统（HTTP 客户端 + 本地缓存目录 + sha 去重 + 大小上限）。但 v0.1 不做也不行——MVP 第一个用户发图 agent 就傻眼。等到 v0.2 再做意味着 ChannelMessage 又得改一次 schema，下游所有持久化格式都要兼容迁移，比一开始就做贵 5 倍。

**对 harvey 的启发**：P0 定形状：`attachments: Array<{ kind: "photo"|"voice"|"document"|...; localPath: string; mime?: string; size: number; error? }>`。下载策略：>10MB 跳过、缓存路径白名单内、SHA-based dedupe。这是 v0.1 必交付，不是 nice-to-have。

### 3.11 PromptQueue 的 per-peer 串行与跨 peer 并发

**它解决什么问题**：同一用户在 agent 还在回复时连发新消息，是要让 agent 中断当前回复转去处理新的（抢占）、还是排队等当前回复完成（FIFO）、还是直接拒绝告诉用户"等下"（reject）？这个选择影响"用户改主意"和"用户连发追加细节"两类高频场景的体感。

**怎么运作**：openclaw 在 channel turn 进入 dispatch 阶段前会查 run-state-machine：当前 peer 是否有 active run。如果有，按 channel 配置走三条路径之一——abort + restart（旧 reply 停掉、新消息进 agent，适合"用户说'等等，改下'"）、queue（FIFO 排队，旧 reply 完了再处理新的，适合"用户连发追加信息"）、reject（直接回错误消息，适合极简场景）。每个 active run 都有 heartbeat，超时（比如 90 秒无新 token）认为卡死，自动 abort 释放槽位。

跨 peer 维度上，不同 peer 的 run 完全并发——peer A 的 agent 在思考时不会阻塞 peer B 的 inbound。这是"per-peer 串行 + 跨 peer 并发"的双层调度。

hermes 的实现略简，把 busy session 的处置作为 adapter 钩子下放到具体平台——telegram adapter 默认走 queue + 上限 N 条，超过 N 触发 reject。

**设计取舍**：抢占式（abort + restart）让用户改主意爽，但已经吐出去的 token 全浪费（成本高）；queue 模式不浪费 token 但用户改主意没效果（agent 还在按旧 prompt 回复）；reject 最省 cost 但用户体感差。harvey 个人产品大概率"queue 上限 10 + 触发 reject 提示"是最优解——用户连发追加 5 条信息能合并到下一轮，但不会失控堆积导致 LLM 配额爆炸。

**对 harvey 的启发**：P1。spec 当前的 PromptQueue 已经隐含了 queue 模式，但要明确：（1）队列上限（10 条）；（2）满了的处置（reject + 回 "我还在处理上一条，请稍等"）；（3）heartbeat 超时（90 秒无 token）自动释放；（4）`/stop` slash 命令要能强制 abort 当前 run + 清空 queue（用户唯一的"改主意"出口）。

### 3.12 ack 反馈的 5 种 scope 与"已读"语义

**它解决什么问题**：用户发完消息到 agent 第一字回复之间有"在不在听"的感知 gap。typing indicator 解决"agent 在思考"的信号，但 typing 出现需要至少几百毫秒（agent 调 LLM 第一次响应才触发）。这个空窗里 user 不知道"我的消息你收到没"。

**怎么运作**：openclaw 用 ack-reactions 模块把"channel 收到了"显式化——收到 inbound 立刻给原消息加一个 reaction emoji（眼睛 / 收到 / 思考...）。5 种 scope 让产品配置粒度可控：never（不 ack）、direct-only（仅私聊 ack，群里不 ack 避免刷屏）、group-only（仅群里 ack）、mention-only（群里 @我才 ack）、always（全部 ack）。每条 ack 还附带"成功/被限速跳过"的状态，写日志。

reaction 比 typing 更早出现（<100ms vs typing 的几百毫秒），且不会与 typing 冲突（一个是消息上的 emoji、一个是 chat 顶部的 hint）。Slack 的 ✅ react、telegram 的👀 react 都是这个机制的最佳实践。

**设计取舍**：每条 inbound 多一次 SDK 调用（reactToMessage），等于 inbound 限速消耗 +1。telegram bot API 的 setMessageReaction 单独限速（不挤占 sendMessage 配额），所以可接受。但实装时要做"reaction 失败不阻塞 inbound 主路径"——某些群可能禁用 bot reaction，失败要静默吞掉。

**对 harvey 的启发**：v0.2 nice。MVP 单聊场景，typing indicator + buffer 后第一字 flush 已经能传"agent 在工作"。等用户反馈"我不知道你有没有收到"再加。如果加，直接走 direct-only scope（个人 1:1 永远 ack），不需要 5 种 scope 的复杂度。

### 3.13 inbound debounce：连发短消息合并的窗口设计

**它解决什么问题**：用户在 IM 里习惯"分两条发"——第一条 "你帮我看下这段代码"、第二条贴代码、第三条 "有 bug 吗"。如果每条都触发独立 agent turn，会浪费 3 轮 token，且 agent 拿到第一条时还没看到代码，回复"请贴代码"——和第二条同时到达，对话错乱。

**怎么运作**：openclaw 的 inbound-debounce-policy：同 peer 内的连续文本消息，如果间隔 <500ms（可配），不立刻进 dispatch，而是 hold 在一个短暂的 batch buffer 里，等下一条来或 timer 到时（比如 1 秒上限）一起 flush。flush 时把多条消息拼成一条 user message（保留每条的换行边界）进 agent。

但有几条 hard exception 强制立刻 flush 不等：（1）media 消息（图片视频不合并文本）；（2）slash 命令（命令必须立刻执行）；（3）reply 消息（reply 是用户明确动作，不能合并）。

**设计取舍**：合并窗口长（比如 2 秒）会让用户感觉"agent 反应迟"——发完最后一条要等满 2 秒才看到 typing；窗口短（比如 200ms）大部分场景合不到。500ms 是经验值，覆盖"用户习惯性分两条发"，但单独发的消息不会感知到延迟。

实装复杂度中等：需要每个 peer 一个 timer + buffer，flush 时清理。如果 timer 漏清，下次该 peer inbound 会出错。

**对 harvey 的启发**：v0.2 defer。MVP 不做 debounce，每条 inbound 独立成 turn。等用户实际反馈"我连发好几条 agent 答得碎"再做。trigger 信号是"PromptQueue 里频繁出现 2-3 条同 peer 短间隔消息"——可以从 channel.log 统计。

### 3.14 出站消息的 markdown 转义与平台 dialect

**它解决什么问题**：Telegram 的 MarkdownV2 模式有 18 个特殊字符必须转义（`_*[]()~`>#+-=|{}.!`），漏一个就 400 解析失败。agent 输出的 markdown 是给人读的，包含大量 `_`（italic / underscore in code 标识符）、`-`（list bullet）、`.`（句号）。如果不转义，长回复经常 silent 400。

**怎么运作**：hermes 在每个 telegram adapter 出站前调用一个转义函数，对非代码块区域内的 18 个字符前置反斜杠，代码块内（三引号包裹）保持原样。openclaw 走另一路：默认用 HTML 模式而非 MarkdownV2（HTML 模式只需要转义 `<` `>` `&` 三个字符，简单很多），代价是 inline code 的视觉效果略差（HTML 的 code 标签 vs MarkdownV2 的等宽字体）。

**设计取舍**：MarkdownV2 体验好但转义复杂，HTML 简单但视觉略次。对个人产品来说，转义错误导致 silent 400 比"等宽字体不够好看"严重得多——HTML 模式是更稳健的选择。telegram 的 HTML 模式对 LLM 也更友好（LLM 训练数据里 HTML 转义比 MarkdownV2 转义见得多）。

**对 harvey 的启发**：v0.1 默认 HTML 模式，避开 MarkdownV2 的转义雷区。如果 LLM 输出包含 markdown 语法（`**bold**` `_italic_`），先做 markdown→HTML 转换（用现成 lib），再做 HTML 转义。这条决策可以在 stream consumer 内部完成，对外接口仍是"传 markdown 文本"。

**额外细节**：HTML 模式下 telegram 支持的标签很有限：`<b><i><u><s><a><code><pre><tg-spoiler>`。markdown→HTML 转换出来的 `<h1>` `<ul>` `<li>` 等标签 telegram 不支持，会 silent 渲染成纯文字。所以转换器要白名单过滤——支持的标签保留，不支持的标签退化成纯文字 + 改用换行/缩进表达视觉层次。这条规则集中在一个转换函数内，可单测覆盖 ≥ 20 case。

### 3.16 stream consumer 的 abort 时序与"半句中断"语义

**它解决什么问题**：用户按 `/stop` 时 agent 流式回复正在进行——已经 edit 了几次的消息怎么办？三个选择：（1）保留当前消息内容、追加 "[interrupted]" 标记 finalize（用户看到半句被打断）；（2）删除当前消息（用户看到 reply 凭空消失）；（3）保留但不追加标记（用户分不清是完成还是被打断）。

**怎么运作**：openclaw 走第一条路，每个 reply lifecycle 在 abort 时 commit 一个 finalize edit 加上 `_(interrupted)_` 后缀。原因是 audit log 需要——后续看 jsonl 能看到这条消息是被中断的，不是 agent 自然完成。删除消息会导致 jsonl 与 telegram 历史不一致（jsonl 记录 send + edit + delete，telegram 历史就空了）。

实装时要注意 abort 触发的来源有三种：（a）用户 `/stop`；（b）heartbeat 超时；（c）peer dead-peer 标记触发。前两种要 finalize 加标记，第三种是 channel 层判断 send 不通了，根本 finalize 不出去（写 channel.log + 跳过即可）。

**设计取舍**：finalize 标记给用户清晰反馈，但代价是当前 edit 后的消息不能更短了——telegram 不允许 edit 删除内容，只能追加（这是 API 限制，不是设计选择）。所以"已经 edit 出半句很长但实际想说很短"的场景下，半句会留在那看起来像一段不完整的话。harvey MVP 这场景不多，可接受。

**对 harvey 的启发**：v0.1 实装走第一条路。stream consumer 的状态机加一态 "aborting"：从 editing → aborting 触发时，停 buffer flush + 发一次 finalize edit（追加 "[已停止]" 中文标记）+ stop typing。后续状态变 finalized 不再接受 token。



### 3.15a busy session 的钩子下放：adapter 决定 vs host 决定

**它解决什么问题**：用户在 agent 忙时再发消息（同 peer），是 channel adapter 决定怎么处置（reject / queue / abort），还是上交给 host？这两条路线对应的是不同的"权责边界"理念。

**怎么运作**：hermes 走 adapter 决定路线——每个 channel adapter 暴露 `on_busy_session(event)` 钩子，adapter 自己决定回复用户什么、是否进入 queue。这样的好处是不同平台可以有不同行为（telegram queue、discord reject、signal abort），但坏处是 channel 层包含了产品策略（哪条该 reject 哪条该 queue 是产品决策不是平台技术）。openclaw 走 host 决定路线——adapter 只报告"当前 peer 有 active run"，host 根据 channel cfg 决定处置，再调 adapter 的 send/abort。

**设计取舍**：adapter 决定路线灵活但发散，每个 adapter 都有自己的"忙时行为"；host 决定路线集中但失去平台特异性。harvey 单平台 + per-peer 串行 + queue 上限的明确决策（M8）已经把这件事简化——所有平台行为一致，host 决定即可。但 ChannelAdapter interface 要预留 `abort(replyId)` 方法供 host 在 `/stop` 命令时调用。

**对 harvey 的启发**：spec 已隐含 host 决定路线（PromptQueue 在 host 层）。明确 ChannelAdapter 接口加 `abort(replyId): Promise<void>`，让 host 可以强制中断当前 reply。abort 实装细节：停 stream consumer 的 buffer flush、停 typing keepalive、可选地把当前已 edit 的消息打个 "[interrupted]" 标记 finalize（让用户知道是被打断而非完成）。

### 3.15 healthCheck 与 doctor 的协同

**它解决什么问题**：harvey doctor 要在启动前回答"如果我现在 start，会不会立刻挂"。但每个 channel 的健康标准不同——telegram 要看 token 是否有效 + getMe 能否调通；discord 要看 OAuth 是否过期。doctor 不能内置每个平台的健康标准，必须让 channel 自己声明。

**怎么运作**：openclaw 每个 channel plugin 暴露 `healthCheck(): Promise<HealthResult>`，doctor 启动时遍历所有已配置 channel 调一次，结果汇总成报告。HealthResult 三态：ok / degraded（能 start 但有警告）/ failed（不能 start）。每个状态附带 reason 和 fix suggestion。doctor 拿到 failed 状态显示"建议先修这条再启动"，degraded 显示"可以启动但你应该知道..."。

**设计取舍**：每个 channel 自己写 healthCheck 是 ~20 行的活，但合在一起 doctor 体验质变——用户配错了 token 立刻知道，不用 start 后看 1 分钟错误日志才发现。代价是 healthCheck 本身可能挂（网络抖、SDK 报错），doctor 要给 healthCheck 加 timeout（5 秒）和 try/catch。

**对 harvey 的启发**：v0.1 必做。每个 channel 的 healthCheck 实装见 §6 Q9 选项 C：start 时调一次 getMe 拿 bot info 缓存，doctor 读缓存（无网络成本）。stub channel 的 healthCheck 直接返回 `{ status: "degraded", reason: "stub channel, not implemented" }`，让 doctor 知道这是预期的占位。

---

## 4. 产品维度的关键发现

把 §3 的机制转成 PM 视角的产品判断：哪些是 v2 已经吸收并写进 spec 的、哪些是 v2 漏掉但应该补的、哪些是上游做了但 harvey 应该明确不做的、哪些是当前还没想清楚的风险。

这一节是 §3 → §5 的桥梁。§3 描述机制本身（中性视角），§5 是给工程师的执行清单（带优先级 + 工程量），§4 是 PM 的产品判断（"我们要不要做、为什么"）。读这一节是 PM 形成自己判断的过程；如果只读 §3 + §5 也能做决策，但更可能 rubber-stamp 作者的倾向。

### 4.1 v2 已吸收（spec 已经体现）

- **5 方法 channel 接口**（start/stop/send/on/healthCheck）：参考 hermes 的"小 ABC"路线，避免 openclaw 的 21 adapter 契约膨胀
- **(agentId, peer) 复合 key**：参考 openclaw 的 sessionKey 概念但简化到二元组
- **slash 命令拦截在入口**：方向对，但执行位置需要从 channel 层下沉到 ChannelMessage 字段（见 §3.9）
- **stub channel 占位**：discord/feishu 留接口不实装，方向对，但执行细节（lazy SDK + meta.stub flag）需要补（见 §3.6）
- **per-peer 串行队列**：MVP 通过 PromptQueue 保证同一 peer 的消息按序处理

### 4.2 v2 应额外吸收（spec 当前没覆盖、但用户首日就能感知）

按用户感知严重度排序：

1. **流式 buffer + edit 模式**（§3.1）：spec 当前的"按 chunk 边出边发"在 Telegram 上 100% 撞限速。这是 P0 阻塞性问题。
2. **UTF-16 + 代码块感知 truncate**（§3.2）：第一次 5KB 中文回复就翻车，silent 400。P0 阻塞性问题。
3. **typing indicator 全生命周期**（§3.5）：spec 完全没提，agent 思考期间用户屏幕静止 → 重复消息 → drop 链。P0 影响 trust。
4. **ChannelMessage 字段补全 + reply 上下文**（§3.3）：reply 是 IM 高频姿势，缺失字段让 agent 答非所问。P0 体感。
5. **attachments 落盘策略 + 形状定义**（§3.10）：第一个发图用户就触发，schema 早定比晚改便宜。P0。
6. **peer-level 失败计数**（§3.8）：单用户 block bot 不能影响其他用户。P0 多用户场景必备。
7. **lazy SDK 加载**（§3.6）：stub 阶段最常踩，doctor 干净是开发体验底线。P0 工程纪律。
8. **slash 命令解析下沉到 ChannelMessage**（§3.9）：避免每个 adapter 重复实现，lowercase 集中。P0 schema 决策。
9. **入站 admission verdict 三态**（§3.4）：incident 复盘加速，开发阶段 debug 受益。P1 nice-to-have。
10. **peer.idAlt 预留字段**（§3.7）：零成本未来防御，预防 signal/feishu 撞墙。P1 schema 决策。
11. **三段式 fatal info**（基于 §3.8 拓展）：错误码 + 用户消息 + retryable 三字段。P1 错误处理质量。
12. **ProcessingOutcome 三态**（success/failure/cancelled）：reflection 阶段需要，避免反思被 abort 的 turn。P1 与 reflection 模块联动。
13. **PromptQueue 上限 + heartbeat**（§3.11）：spec 已有 PromptQueue，但容量、满载处置、卡死超时三个维度需要明确。P0 防止失控。
14. **ChannelMessage timestamp + raw 字段**：reflection 排序 + incident 复盘 debug 救命。P0 schema 一次性补齐。

### 4.2a 已吸收但需要重新校准的方向

- **slash 命令处理位置**：spec 写"channel 层拦截"，应改为"channel 层识别 + normalize、host 层派发"（见 §3.9）。改向但不改结论——slash 仍然是 channel 视角的特殊消息。
- **错误降级颗粒度**：spec 写"5 次失败标记 channel 降级"，应明确"5 次按 (channel, peer) 计数"，channel 全局降级阈值另算（30 秒窗口内 ≥50% peer 都失败）。改细节但不改方向。
- **ChannelMessage 字段数**：spec 5 字段应扩到 10+ 字段，方向对（dataclass 路线）但 v0.1 一次到位省后期 jsonl 迁移成本。
- **stub channel 行为**：spec 写"stub 不实装"，应明确 start() 直接 throw + meta.stub=true + doctor warning 不阻断 host（见 §3.6 + Q6）。

### 4.3 上游做了但 harvey 应明确不做（含产品代价）

| 不做项 | 上游解决的场景 | 切掉的 harvey 用户场景 | 是否可接受 |
|---|---|---|---|
| openclaw 21 adapter ChannelPlugin 契约 | 企业级跨平台能力声明（pairing/elevated/heartbeat/threading/typing_capability...） | 复杂能力位图。harvey 单平台 + 2 stub 用不上。代价：未来如果做企业级多平台，要把整个 channel 抽象重写一次。 | 可接受，重写成本可控 |
| openclaw 6 步 outbound lifecycle（render/preview/send/edit/delete/commit 全保留） | 长 preview 占位、edit 历史回溯、撤回审计 | 用户在 stream 第一字 flush 之前看不到任何 placeholder。代价：~1 秒空窗，但 typing indicator 已经能传"还活着"。 | 可接受，typing 兜底 |
| openclaw 6 种 sessionKey | thread/parent session 支持 | 用户在 telegram forum topic 里发消息会被合并到 main chat 的 session。代价：MVP 不做 group/forum，问题不存在。 | 可接受 |
| openclaw 完整 *Facts 10 类型分层 | 极端归一化的可观测性 | incident 排查时只能靠自己写的字段而非标准化字段。代价：harvey 量级用不上。 | 可接受 |
| hermes mirror 跨 platform 镜像 | 一条消息同时发到 telegram + slack | 用户想"我在飞书发的也同步到 telegram 我私人这边"做不到。代价：可用"两个 binding 指同 agent"近似实现。 | 可接受 |
| OAuth / pair code 流 | slack workspace install、discord bot OAuth | 必须 bot token 平台才能集成。代价：spec 已明确不做 OAuth。 | 可接受，scope 红线 |
| auto_skill / channel_prompt 字段 | "telegram 这个 channel 自动启用 web search skill"等 binding 级配置 | binding 不能差异化能力。代价：MVP 全 agent 同 toolset。机制 3 之后再考虑。 | 可接受，defer |
| group chat mention gating 矩阵 | "群里 @我才回 / 全监听 / 仅 admin 召唤" | harvey 不能进群干活，只能 1:1 私聊。代价：MVP scope 红线。 | 可接受 |
| status reactions（9 种 emoji） | 思考/调工具/写代码/卡住/完成等精细状态分层 | 用户只能从 typing 知道"还活着"，不知道"在做什么"。代价：体感粗一档。 | 可接受，v0.2 可加 |
| stall 监视 + reconcileUnknownSend 三态对账 | 进程崩重启后的"那条消息送到没"补发 | 重启时 in-flight 消息断在哪算哪。代价：用户感知是半句被切，不是丢失。 | 可接受，v0.2 长流时再做 |

### 4.4 风险待澄清（PM 当前没决策依据，需要在 §6 拍板）

- **attachments 下载是同步还是异步**（影响 channel 阻塞 vs agent 第一轮信息完整性）
- **连续两条入站消息是否合并**（影响 IM 自然连发的体感）
- **progressive edit 的 buffer 阈值默认值**（影响流式体感节奏）
- **未注册 command 的处理**（影响 token 成本 vs 用户友好度）
- **dead-peer 标记的清零条件**（影响错误恢复自动化程度）
- **stub channel 的 start 行为**（影响误配置时的失败模式）
- **typing 在 stream 首字出后是否 stop**（影响"对方正在输入"的语义）
- **raw 字段持久化策略**（影响 jsonl 体积 vs incident 可查窗口）
- **healthCheck 是否发网络请求**（影响 doctor 真实性 vs API 配额消耗）

### 4.5 跨层风险（不属于 channel 层但 channel 决策会触发）

这些风险源头不在 channel 层，但 channel 的设计会放大或缓解它们。PM 拍 channel 决策时要 aware 这些下游影响：

- **jsonl 体积膨胀**：ChannelMessage 字段扩张直接影响 sessions/<peer>.jsonl 行宽。10 字段 + raw payload 平均 2KB/行 vs 5 字段 ~200 字节/行，相差 10x。1000 行 jsonl 滚动阈值在前者下 ~2MB / 后者 ~200KB——前者每周一次 rotation，后者每月一次。raw 字段是否进 jsonl 是 §6 Q8 要拍的。
- **reflection 重建上下文**：reflection 模块从 jsonl 读最近 N 条 message 重建对话上下文。如果 ChannelMessage 没有 timestamp 字段，reflection 只能按 jsonl 行号排序——但消息可能因 retry / 补发顺序不一致。timestamp 字段是 reflection 正确性的前置条件。
- **router 优先级匹配**：router 看 ChannelMessage 的 (channelId, accountId, peer.id) 三元组做精确匹配。如果 peer.id 易变（如 signal 换号），router 匹配会失效——用户重新 onboarding 后被路由到不同 agent。peer.idAlt 字段是 router 稳定性的前置条件（§3.7）。
- **memory pending candidate 的关联键**：reflection 写出 `pending/<sessionId>-<ts>.md`，sessionId 内部用 (agentId, peer) 拼。如果 peer 形状不稳定，pending 文件名会错乱。
- **tool 调用拿不到 attachment**：未来的 vision tool 期待传入 localPath。如果 channel 层用异步下载（§6 Q1 选 B），tool 第一次调用拿到的是 file_id 字符串而非 localPath，tool 实装会被迫加 "等下载完" 逻辑。这个复杂度本应被 channel 层吞掉。
- **跨 agent session 数据迁移**：用户从 agent A 转到 agent B 时（router 配置变更），如果 ChannelMessage 字段不一致（v0.1 5 字段 vs v0.2 10 字段），agent B 读 agent A 留下的 jsonl 会缺字段。一次性补齐 schema 是免迁移的最便宜路径。

---

## 5. 对 harvey 的产品决策建议

每条建议按"用户/产品影响 + 工程量级 + 优先级 + 不做的代价"四要素结构。读这一节时关注两点：（1）每条 must 的"不做的代价"是否能说服你这是 P0 而不是 P1；（2）每条 nice 是否在你的产品判断里也是 nice，还是其实应该升 must / 降 defer。

如果对某条优先级有不同看法，请回 §3 看对应机制的 tradeoff 是否被准确传达——如果传达了你仍持不同意见，请在 PR 评论里写明分歧理由。

### 5.1 v0.1 必做

#### M1. ChannelMessage 字段补全 + slash 解析下沉

- **用户/产品影响**：用户回复 agent 历史消息时 agent 能 see context 答得对（reply_to_text 注入）；用户发图配字 agent 能同时拿到图和文字（attachments + text 同 message）；slash 命令大小写都能识别（`/Stop` 等同 `/stop`）。机制上是把"消息形状"这一层在 channel 入口就做厚做对，下游全部受益。reply 是 IM 高频姿势，每周用几十次，缺失字段的累计体感损失大。
- **机制摘要**：ChannelMessage schema 字段：`channel`（id）、`accountId`、`peer: { id, idAlt?, kind }`、`messageId`、`text`、`attachments: Attachment[]`、`replyTo?: { messageId, text? }`、`messageType: "text"|"photo"|"voice"|"document"|"command"|"system"`、`timestamp: ISO string`、`sender: { id, name?, isBot? }`、`raw?: { kind, payload }`（见 Q11）、`command?: { name: string, args: string }`（已 lowercase）。channel adapter 在 normalize 时一次填充所有字段。host 看 command 字段非空就走 commandRegistry 不进 router。
- **工程量级**：改 1 个核心 schema + 每个 channel adapter 的入站 normalize 函数（telegram 1 个，stub 2 个签名一致）。ChannelMessage 字段从 5 涨到 ~12。
- **优先级**：v0.1 must。
- **不做的代价**：reply 场景体感差（agent 答非所问，但不报错，是 silent UX bug）；slash 大小写不一致让用户在不同输入法下踩坑；attachment 与 text 关系不清晰（图配字场景丢一半）。这些都是用户首日就会遇到的，不是 edge case。schema 早定比晚改便宜——一旦 jsonl 持久化已写过几轮，schema 迁移要写脚本扫每个 agent 的 sessions 目录回填字段。

#### M2. Stream consumer：buffer + edit 模式替代"边出边发"

- **用户/产品影响**：避免 Telegram 30 msg/s 全局限流和 1 msg/s 单 chat 限流。用户体感是"agent 流畅地一段段刷出"而非"卡顿 5 秒一段"。机制上每条出站消息只占用 1 次 send 配额（首次），之后所有更新都走 edit 不计入 send 限速。这是 IM 流式回复的标准答案，所有同类产品都这么做。stream 与 typing keepalive 共生命周期：reply 开始 → 都启动；reply 结束 / abort / 错误 → 都停。
- **机制摘要**：5 态状态机（idle → first-pending → editing → flood-degraded → finalized；额外 aborting 态由 §3.16 处理）。buffer 阈值 40 字符或 1 秒。3 次 429 不可逆降级到 batch send（当前 reply 内）。markdown 在 finalize 前用 HTML 模式渲染（M10）。
- **工程量级**：新建 1 个 `app/channels/telegram/stream.ts` 文件，~80-120 行。和 typing keepalive 共生命周期。不要照抄 hermes 1018 行，砍掉 reasoning model 解析、segment sentinel、fresh_final_after_seconds 等高级特性。
- **优先级**：v0.1 must。
- **不做的代价**：MVP 第一周就触发 Telegram 429。中长回复（>200 字）100% 撞墙，用户感知是"agent 说一句卡 N 秒"，trust 直接归零。这不是优化问题，是基本可用性问题。429 触发后还有冷却期（telegram 返回的 retry_after 字段，通常 10-60 秒），越拒越拒，体感雪崩。一次 429 雪崩可能让单个 peer 接下来 1 分钟所有消息都卡。

#### M3. UTF-16 + 代码块感知的 truncate

- **用户/产品影响**：长回复（>4096 UTF-16 单位）被自动切成多段，每段独立可读、代码块语法不破坏、带 (1/3) indicator。中文用户和 emoji 重度用户首次 5KB 长回复不会触发 400 错误。机制上是"按 UTF-16 计数找安全切点 + 跨段重开三引号"，让用户复制每一段去执行都不需要补语法。
- **机制摘要**：（1）用 surrogate-pair-aware 的 iterator 数 UTF-16 长度，不用 string.length；（2）从目标长度（如 4096）往前找最近的安全切点，优先级：段落末（`\n\n`）> 句末（`。.!?`）> 词末（空格）> 强切（任意 codepoint 边界，避免代理对中间）；（3）检查切点是否落在三引号代码块内，是则把切点往前推到代码块开头之前 + 当前段尾部追加 ` ``` `、下段开头追加 ` ```<lang> `；（4）多段时每段尾部追加 ` (1/3)` 标记。
- **工程量级**：1 个纯函数 `truncateForTelegram(text, 4096)` + 详尽单测，~120 行 + 测试。无外部依赖。可在不同 channel 共用（discord 上限 2000、feishu 30000，参数化即可）。
- **优先级**：v0.1 must。
- **不做的代价**：第一次跑 5KB 中文长回复直接 400，agent 看起来"什么都没说"。这是 spec 当前完全没覆盖的 silent failure，用户不知道是 bug 还是 agent 偷懒——比明显错误更伤 trust。后续每个 long-context 用户都会撞，是个"指数级累积"的债务。

#### M4. typing indicator 全生命周期管理

- **用户/产品影响**：agent 思考期间用户始终看到"对方正在输入"，知道 agent 没死。abort 或 reply 完成时立刻消失，不会卡在那。机制上是和 stream consumer 共享生命周期。Telegram 的 typing 5 秒过期，必须 keepalive 才能维持。
- **机制摘要**：TypingManager class 暴露 start(peer) / stop(peer) 两个方法。start 立刻调一次 sendChatAction("typing")，启动一个 setInterval(3000) 的 keepalive timer，再设一个 setTimeout(60000) 的 TTL safety timer 强制 stop。每次 keepalive 调用计入 strike counter，连续 2 次 strike（失败）直接 trip stop（停 timer + 不再 spam）。stop 函数清掉两个 timer + 状态置 idle，多次调用幂等（重要：reply 完成、abort、错误三路径都会调 stop，必须无副作用）。
- **工程量级**：~100 行单文件 `app/channels/telegram/typing.ts`，1 个 class。start / keepalive(3s) / TTL(60s) / 2-strike-trip / 三路径 stop 幂等。
- **优先级**：v0.1 must。
- **不做的代价**：agent 长思考时用户屏幕完全静止 20 秒，开始狂发"在吗""嗯？"，导致重复消息进队列（PromptQueue 上限触发后续 drop 链）。这是 trust 和 cost 双输——用户体感差 + 多余的 LLM 调用浪费配额。一次 30 秒静默就可能让用户多发 3-5 条问询，相当于浪费 1 整轮 prompt 配额。

#### M5. lazy SDK 加载

- **用户/产品影响**：harvey doctor 只诊断已配置的 channel，不被未配置 channel 的 SDK 污染。stub channel 不需要装其 SDK 也能正常启动。机制上每个 channel 入口顶层只 export meta，SDK 全在 start 内 dynamic import。安装 harvey 时只装 telegram 必需的 SDK，discord/feishu 的 npm dep 标 optional 即可。
- **机制摘要**：每个 `app/channels/<id>/index.ts` 文件顶层只允许 import 自身代码 + 类型工具。SDK 包（telegraf / discord.js / @larksuiteoapi/lark-sdk）只在 `start()` 内 `await import()` 引入。type 引入用 `import type { ... } from "telegraf"`（编译期消除）。biome 配置加 lint rule：channel 入口禁止顶层 require。
- **工程量级**：写代码纪律，无独立模块。code review 时 enforce。每个 channel 顶层不超过 10 行（meta + factory）。+ 1 条 biome custom rule 强制（~20 行 lint config）。
- **优先级**：v0.1 must。
- **不做的代价**：用户配了 telegram 但 npm install 时 discord.js 装失败 → harvey doctor 启动直接挂。或者 discord SDK 的 verify token 在 import 时跑 → 无关 token 错误污染 telegram 诊断。这类事故在 stub 阶段最常见，每次都要花 30 分钟排查"为什么明明只用 telegram 却报 discord 错"。比起后续维护成本，前期建立纪律便宜 100 倍。

#### M6. attachments 落盘策略 + 形状定义

- **用户/产品影响**：用户发图、语音、文件，agent 能看到。所有 attachment 都是本地路径形态，下游 tool（未来的 vision、stt）拿路径直接读。机制上 channel 层吞掉"远端 file_id → 本地字节"这一步，下游不需要持有 SDK。
- **机制摘要**：（1）inbound normalize 时枚举 telegram update 的所有 file 字段（photo / voice / video / document / sticker / audio）；（2）每个 file_id 调 telegram getFile 拿到下载 URL，HTTP 下载到 `~/.harvey-agent/cache/inbound/<sha>.<ext>`（sha 用文件内容计算，dedupe 重复 file_id）；（3）>10MB 直接跳过、attachment 标 `error: "too-large"`；（4）下载失败标 `error: "download-failed:<reason>"`；（5）成功的 attachment 填 `{ kind, localPath, mime, size }`。下载策略选 §6 Q1 选项 A（同步阻塞），缓存清理走 Q10 选项 B（启动时清 30 天前）。
- **工程量级**：1 个下载工具模块（HTTP 客户端 + 缓存目录管理 + SHA dedupe）+ 1 个 telegram-specific 转换函数。~150 行。形状：`attachments: Array<{ kind: "photo"|"voice"|"document"|"video"|"audio"|"sticker"; localPath: string; mime?: string; size: number; error? }>`。
- **优先级**：v0.1 must。
- **不做的代价**：用户第一次发图 agent 直接傻（attachment 字段是空 / file_id 字符串无法用）。等到 v0.2 再做意味着 ChannelMessage 又得改一次 schema，下游所有持久化格式都要兼容迁移——比一开始就做贵 5 倍工程量。schema 一旦定型很难改，定不好的话每个 vision/stt tool 实装都要兼容多版本。

#### M7. peer-level 失败计数

- **用户/产品影响**：用户 A block bot 不会让用户 B 服务中断。机制上是把"channel 全局失败"和"单 peer 失败"区分对待——前者全局停发 + 通知 admin，后者静默跳过。
- **机制摘要**：channel 内部维护 `failureCounts: Map<peerId, { count: number, lastError: string, deadAt?: timestamp }>`。每次 send 失败：检查错误码——403 / 400 (chat not found) 是 peer-specific，counter +1；429 是限速不计数；500-503 是平台问题、计入 channel 全局 counter（另一个 Map）。peer counter ≥ 5 标 dead-peer + 写日志 + 跳过后续 outbound。peer 主动 inbound 时清零 counter（Q5 选 A）。channel 全局降级条件：30 秒滑窗内 ≥50% 的 active peer 都有失败。
- **工程量级**：1 个 Map + 几行计数逻辑，~50 行（含全局降级判定）。
- **优先级**：v0.1 must（spec 已暗示，但要明确颗粒度）。
- **不做的代价**：单用户 block bot → channel 全降级 → 所有用户都被影响。是个"1 个用户毁所有"的失败模式。harvey 个人产品现在用户少（自己 + 家人 + 朋友几个），但日常 telegram 用户隔几周 block 谁是常态。harvey 想做"个人 + 家人共用"场景就必须有这一层隔离。

#### M8. PromptQueue 上限 + heartbeat 超时

- **用户/产品影响**：同 peer 用户在 agent 还在回复时连发新消息有明确处置——前 10 条排队、第 11 条起回 "我还在处理上一条，请稍等"。agent 卡死（90 秒无新 token）自动释放槽位，不会让 peer 永久阻塞。`/stop` 命令是用户唯一的"改主意"出口，强制 abort 当前 run + 清空 queue。
- **工程量级**：PromptQueue 已在 spec，需要补：（1）容量上限（10）+ 满载 reject 提示语硬编码；（2）heartbeat 计时器（90 秒无 agent 输出 token 即超时 abort）；（3）`/stop` slash 命令的 host-level 处理，调 channel.abort + queue.clear。新增 ~50 行。
- **优先级**：v0.1 must。
- **不做的代价**：用户连发 30 条消息 → queue 无限堆积 → agent 跑 30 轮 LLM 配额爆炸；或者 agent 卡死无 heartbeat 检查 → peer 永久 stuck，用户重发也进不去 queue。前者烧钱，后者烧 trust。

#### M9. ChannelMessage timestamp + raw 字段

- **用户/产品影响**：reflection 和 incident 复盘必须能按时间排序消息。raw 字段是 debug 救命：当用户报"3 天前那条消息 agent 答错了"时，raw 字段保留 telegram update 原始 JSON 让我们能精确重建当时 SDK 看到了什么（避免"是 normalize 漏字段"这类幽灵问题）。
- **工程量级**：schema 加 2 字段（timestamp: ISO string、raw?: unknown），channel adapter 在 normalize 时填充。jsonl 持久化时 raw 字段太大可以选择性 drop（只在 channel.log 里保 7 天），不写进 session jsonl。~10 行。
- **优先级**：v0.1 must。
- **不做的代价**：reflection 阶段消息时序乱（jsonl 行号 ≠ 真实时间序，因为可能有 retry / 补发）；incident 时无法重建 SDK 视角，只能猜。这两个场景 v0.1 都还没遇到，但 schema 后期改要迁移所有 jsonl，提前定就免了这一层债务。

#### M10. 出站 markdown→HTML 转换 + HTML 转义

- **用户/产品影响**：agent 输出的 markdown 长回复（含 `_underscore_`、句号、列表等）不会因 MarkdownV2 转义漏字符 silent 400。用户看到的格式：粗体、斜体、行内代码、代码块都正常渲染。
- **机制摘要**：出站 pipeline 在 stream consumer 内部加一层：markdown→HTML（用现成 lib，~5 行调用）→ HTML 转义 `<>&` → telegram sendMessage 用 parse_mode="HTML"。code block 和 inline code 内的内容只转义 `<>&`，不动其他。
- **工程量级**：~30 行 + 引入 1 个 markdown→HTML lib（marked 或 markdown-it，~50KB）。
- **优先级**：v0.1 must。
- **不做的代价**：用户长回复包含 `_my_var_` 这样的标识符会被 telegram MarkdownV2 解析成"open italic + close italic"，整条消息 400 解析失败 silent fail。比 4096 截断更频繁（几乎每段技术回复都中招）。

#### M11. healthCheck 标准实装 + doctor 集成

- **用户/产品影响**：用户跑 `harvey doctor` 能立刻看到每个 channel 的健康状态：ok（绿）/ degraded（黄，可启动但有警告，包括 stub channel）/ failed（红，不能启动）。每个状态附 reason 和 fix suggestion。
- **机制摘要**：channel interface 加 `healthCheck(): Promise<HealthResult>` 方法。telegram 实装：start() 时调 getMe 拿 bot info 缓存到 channel 实例，healthCheck 读缓存返回 ok（如果 cached info 存在）或 failed（cached 为空说明 start 时就出错）。stub channel 直接返回 degraded + reason "stub channel, not implemented"。doctor 给每个 healthCheck 加 5 秒 timeout + try/catch，timeout/throw 都报 degraded（不阻断其他 channel 检查）。
- **工程量级**：channel interface +1 方法，每个 channel +20 行实装，doctor 集成 +30 行。
- **优先级**：v0.1 must。
- **不做的代价**：用户配错 token / 网络断 / 缺权限，启动后跑 1 分钟才在错误日志里发现，开发体验差。doctor 是 spec 已有的工具，没 healthCheck 集成相当于半成品。

### 5.2 v0.1 可做可不做

#### N1. 入站 admission verdict 三态归一化

- **用户/产品影响**：incident 复盘时能直接答"为什么这条消息没回"。开发阶段 debug 加速。机制上把分支显式化，log grep + replay 测试都受益。
- **工程量级**：改 1 个返回类型 + 调用点全部 update。~50 行 diff。
- **优先级**：v0.1 nice。
- **不做的代价**：incident 复盘时要顺着代码读分支，每次 +30 分钟。不影响功能正确性，纯粹工程效率问题。MVP 阶段 incident 少，可以延后。

#### N2. ProcessingOutcome 三态（success/failure/cancelled）

- **用户/产品影响**：reflection 不会反思被用户 abort 的 turn（避免学到错误信号——用户 abort 通常意味着"换话题"而非"agent 错了"）。机制上 abort 后的 outcome 显式标 cancelled，listener 直接 skip。
- **工程量级**：1 个 enum + 几个赋值点。~20 行。
- **优先级**：v0.1 nice（reflection 阶段用得到，spec 当前的 isAborting flag 替代品）。
- **不做的代价**：reflection 偶尔从 cancelled turn 学到"用户讨厌长回复"这种伪模式（用户其实只是想换话题）。candidate 质量略降，需要 EVAL 阶段抽样发现。

#### N3. SendResult.retryable + 三段式 fatal info

- **用户/产品影响**：错误恢复策略能区分"配置错（不重试，提示 admin）" vs "网络抖（自动 retry）" vs "认证过期（提示用户）"。机制上是把单 boolean 拆成三字段（code/msg/retryable）。retry 决策对应错误的 telegram 错误码：400 (bad request) → not retryable + admin alert；401/403 (auth) → not retryable + user alert；429 (rate limit) → retryable with backoff；500-503 (server) → retryable with backoff；网络层错误 (ECONNRESET 等) → retryable with backoff。
- **工程量级**：1 个返回类型扩展 + 错误处理点 update + retry helper（指数退避，3 次上限）。~60 行。
- **优先级**：v0.1 nice，但建议提前做。
- **不做的代价**：所有失败一锅端，自动 retry 配置错误（永远不会成功）浪费时间，或不 retry 网络抖让用户看到本可避免的错误。中度工程负债，但 v0.2 补也不会引入 schema 迁移成本（纯运行时行为）。

### 5.3 v0.2+ defer（含 trigger 条件）

#### D1. inbound debounce policy

- **触发条件**：用户实测有 200ms 间隔连发短消息的高频场景，且 agent 单 turn cost 让人心疼。
- **机制简述**：纯文本短间隔合并成一条进 agent，media 或命令立即触发。openclaw 的 inbound-debounce-policy 模块提供算法。

#### D2. status reactions（thinking/done/error）

- **触发条件**：用户反馈"想知道 agent 是在思考还是卡住了，typing 看不出"。
- **机制简述**：9 种 emoji 反映 agent 状态，每次状态切换 react 一次。typing indicator 已经能传"还活着"信号，emoji 是更精细的状态分层，v0.1 不必。

#### D3. DeliveryTarget 字符串语法

- **触发条件**：开始做"agent 主动 ping"功能（长任务完成后到 home channel 通知用户）。
- **机制简述**：用 `"telegram:123:thread_42"` 这种字符串语法描述消息目的地，hermes delivery 模块的方案可借。

#### D4. reconcileUnknownSend 三态对账

- **触发条件**：v0.2 做长 stream 的"重启续发"。
- **机制简述**：进程崩重启后查询平台"那条消息其实送到了吗"，三态（confirmed/unknown/missing）决定补发策略。MVP launchd 重启时让 in-flight 消息断在哪算哪可接受（用户感知是半句被切，不是丢失）。

#### D5. redact pipeline

- **触发条件**：把 channel.log 给团队/外部看的时候。
- **机制简述**：日志写盘前过滤 PII / token / 手机号。MVP 自己看自己的日志，可以不做，但留个 hook 接口。

#### D6. group chat 支持

- **触发条件**：用户从"个人 agent"扩展到"团队/家庭群组 agent"。
- **机制简述**：涉及 mention gating、access matrix、群成员角色识别等。MVP 明确不做，peer.kind = direct 单形态。

### 5.4 主动不做（永久切掉的场景）

见 §4.3 表格。每条都附了"切掉的用户场景"和"是否可接受"的产品判断，PM 在新 use case 出现时可以回查这张表确认是否需要重新评估。

特别强调几条不做项的 trigger 信号——什么情况下 PM 应该回头重新评估"是否还该不做"：

- **group chat 不做**的 reverse trigger：用户反馈"我想把 agent 加到家庭群让我妈也用"≥3 次。届时要重新评估 mention gating + access matrix 的复杂度，可能值得投入 2-3 周做最小群组支持。
- **OAuth 流不做**的 reverse trigger：要做 slack 集成（slack 私有 bot 不能不走 OAuth）。届时要规划 OAuth 流的 callback URL、token 持久化、refresh token 处理，约 1-2 周工程量。
- **跨 platform 镜像不做**的 reverse trigger：用户用了"两个 binding 指同 agent"模式发现"同一会话被切成两条 jsonl"产生体感问题。届时要做 cross-platform session merge，约 1 周工程量。
- **status reactions 不做**的 reverse trigger：用户反馈"我不知道 agent 是在思考还是卡住了，typing 看不出"。届时实装 9 emoji 的简化版（thinking / done / error 三种），约 0.5 周。
- **reconcileUnknownSend 不做**的 reverse trigger：用户报"重启后看到 agent 把同一句话发了两遍"或"重启后 agent 那条说了一半的回复消失了"。届时实装三态对账，约 1 周。

每个 trigger 都要写进 channel.log 的 metric——通过监控数据触发评估，而不是等用户主动报。

---

## 6. 待 PM 拍板的开放问题

下列 11 个问题是 §3 的机制讨论中作者无法独立定夺、需要 PM 视角拍板的。每个问题给出 ≥3 个选项，每个选项都附"机制后果"——PM 可以基于自己的产品判断挑一个或要求作者再细化。

排序原则：阻塞最大者优先（影响 v0.1 schema 的排前面），运行时调优靠后。Q1-Q3 影响核心 schema/算法，Q4-Q7 影响用户感知，Q8-Q11 影响实装细节。


### Q1. attachments 下载是同步还是异步？

- **A（同步）**：channel inbound normalize 时阻塞下载，下载完才把 ChannelMessage 交给 router。优点：下游拿到的 attachments 一定有 localPath，无 race condition。缺点：用户发个 100MB 文件 → channel 卡住几秒不响应其他消息（虽然 PromptQueue 是 per-peer 串行，但 channel adapter 单线程下其他 peer 也会被卡）。
- **B（异步 + placeholder）**：先回 ChannelMessage（attachments 携带 file_id 占位），后台下载完 fire 一个 update event，agent 第二轮 prompt 时才看到 localPath。优点：channel 永不阻塞。缺点：agent 第一轮看不到图，可能已经回复"我没看到附件"了，user 体感差且浪费 1 轮 token。
- **C（同步 + 大小阈值快速返回）**：<5MB 同步下载（多数图片），>5MB 立刻返回 attachment 标 `pending: true`，agent 看到 pending 自己决定要不要等。中庸方案。
- **作者倾向**：**A**。MVP 单用户场景下"channel 卡 2 秒"不是问题，且 telegram 的 file API 通常 <2 秒。10MB 上限把极端情况切掉。简单优于完美。

### Q2. 连续两条入站消息（图后跟文字）是 1 条 ChannelMessage 还是 2 条？

- **A（每个 update 独立 1 条）**：telegram 每条 update 独立成 ChannelMessage。photo + caption 同 update 合并到 1 条 ChannelMessage（这是 SDK 已经做好的）。两条独立 update 是 2 条。优点：和 telegram API 1:1，简单。缺点：用户连发图 + 文字（描述这张图）会被 agent 看作两个独立 prompt，体感"agent 没把图和文字关联"。
- **B（debounce 短间隔合并）**：同 peer 200ms 内的多条 update 合并成 1 条 ChannelMessage（attachments 累积，text 拼接）。优点：用户连发图文 agent 能 see 整体。缺点：实装复杂，debounce 窗口长用户感觉迟钝、短又合不到。
- **C（仅 photo+caption 合并，其他独立）**：保留 telegram 原生的 caption 合并，别的不做合并。
- **作者倾向**：**C**。MVP 只用 telegram 原生的 1-update-内合并。跨 update 的合并放 v0.2，等用户实际反馈再做。

### Q3. progressive edit 的 buffer 阈值用什么？

- **A（40 字符 / 1 秒，hermes 默认）**：每收到 40 字符或 1 秒到了就 flush。优点：体感流畅，hermes 实测好用。缺点：极短回复（< 40 字符）会等够 1 秒才出，体感慢。
- **B（20 字符 / 0.5 秒，更激进）**：阈值减半，体感更快。缺点：更接近 Telegram 1 msg/s 单 chat 限速边界，长流中可能撞 429（虽然 edit 不计 send 限速，但每秒 ≥2 次 edit 也可能触发不同的限速规则）。
- **C（自适应：首字 fast，后续 1 秒）**：第一段 buffer 阈值降到 10 字符（用户首字感快），后续按 40/1s 节奏。优点：体感最佳。缺点：实装复杂，状态机多 1 个状态。
- **作者倾向**：**A**。先用 hermes 经过实战验证的默认值，等用户实际反馈再调。MVP 不要在阈值调优上花时间。

### Q4. command 解析失败（用户输入 `/foo` 但没注册 foo）的处理？

- **A（当作 text 进 router）**：channel 层不识别 command 时把整条当 text 进 agent，让 agent 解释"我不会 /foo"。优点：用户友好（agent 能聊）。缺点：用户每次 typo 都浪费一轮 agent token。
- **B（channel 层直接 reply 错误）**：channel 层收到未注册 command 时立刻回"unknown command: /foo, available: /stop /new /rename"。优点：省 token。缺点：硬编码错误消息，国际化和 personality 都丢失。
- **C（channel 层标 isUnknownCommand: true，让 host 决定）**：command 字段携带 unknown flag，host 配置决定走 A 还是 B。
- **作者倾向**：**B**。MVP 个人产品，错误消息硬编码可接受，省 token 优先。等 v0.2 多用户场景再考虑 A 或 C。

### Q5. dead-peer 标记的清零条件？

- **A（peer 主动 inbound 时清零）**：用户重新给 bot 发消息就视为重新接通。优点：自动恢复。缺点：用户重新关注 bot 后第一条消息仍可能失败（telegram 服务端有缓存延迟），但下一条就成功了。
- **B（手动清零，admin 命令）**：harvey doctor 提供 `clear-dead-peer <peer>` 命令。优点：精确控制。缺点：用户不知道自己被标 dead-peer，得 admin 主动清。
- **C（时间窗口自动清零）**：dead-peer 标记 24 小时后自动清零。优点：兼顾自动和稳健。缺点：24 小时是个 magic number。
- **作者倾向**：**A**。个人产品，用户重发就接通是最自然的。极少数"用户重发还失败"案例可以靠 doctor 命令兜底（B 可以作为 A 的补充而非替代）。

### Q6. Stub channel（discord/feishu）的 start() 行为？

- **A（直接 throw "not implemented"）**：harvey 启动时如果 config 启用 discord，启动直接失败。优点：用户立刻知道这个 channel 没做。缺点：用户 config 误开了 discord 会让整个 harvey 起不来。
- **B（log warning + skip）**：start() 输出 warning 日志后 return，channel 不工作但 host 正常起。优点：不阻断其他 channel。缺点：用户可能没看 log，以为 discord 在工作但其实没收到任何消息。
- **C（meta 标记 stub: true，doctor 主动报警）**：channel meta 自带 `stub: true` flag，doctor 启动检查时如果发现配置启用了 stub channel 就报 warning 但不阻断。
- **作者倾向**：**C**。明确的 stub flag 让 doctor 能主动提醒，但 host 启动不被单个 stub 卡住。

### Q7. typing indicator 的 abort 时机？

- **A（reply 第一字出后立刻 stop typing）**：开始流式输出 = agent 在说话，typing 应该停。优点：符合 IM 习惯（"对方开始打字"和"对方在输入"是两个状态）。缺点：第一字到下一字之间有 0.5-1 秒空隙，用户看不到任何反馈。
- **B（reply 完成才 stop typing）**：整个 reply 期间一直保持 typing。优点：始终有"对方正在输入"信号。缺点：和"已经看到 token 出来了"在认知上有点矛盾。
- **C（流式输出期间 typing 保持，每次 edit 后短暂 stop 再 start）**：每段 edit 时 stop 一下，让平台的"已编辑"动画播一下再 start。
- **作者倾向**：**B**。最简单且体感不差。用户看到第一段 token 出来已经知道 agent 活着，typing 还在转只是冗余但无害。C 太精细，A 有 race condition。

### Q8. raw 字段的持久化策略？

- **A（写进 jsonl 全保留）**：每条 ChannelMessage 的 raw 字段一起写进 sessions/<peer>.jsonl。优点：debug 时打开 jsonl 就能看到 SDK 原始 payload。缺点：jsonl 文件膨胀 3-5x（telegram update payload 平均 1-2KB），1000 条消息从 ~500KB 涨到 ~3MB，加载慢、磁盘占用大。
- **B（只写 channel.log，jsonl 不带）**：raw 写进 channel.log（按天 rotate），jsonl 只保 normalize 后的字段。优点：jsonl 紧凑、加载快、reflection 不被 raw 字段干扰。缺点：channel.log 默认保留 7 天，超过 7 天的 incident 没法查 raw。
- **C（两边都写 + jsonl 用 hash 引用）**：jsonl 只存 raw 的 sha256，原始 payload 写进单独的 raw-archive 目录。优点：jsonl 紧凑 + 长期可查。缺点：实装复杂，多一个 archive 子系统。
- **作者倾向**：**B**。MVP 个人产品，7 天的 raw 足够覆盖 99% 的 incident 复盘需求（"昨天那条/上周那条"）。超过 7 天的需求出现再升级 C。

### Q9-pre. PromptQueue 满载时的 reject 提示语用什么？

- **A（硬编码英文）**：`"I'm still working on your last message. Please wait."`。优点：简单。缺点：中文用户体感差。
- **B（硬编码中文）**：`"我还在处理上一条消息，请稍等。"`。优点：harvey 主要中文用户。缺点：英文用户和将来国际化困难。
- **C（让 agent 决定）**：channel 不直接 reply，把"queue full"作为特殊 inbound 类型让 agent 处理。优点：personality 一致。缺点：agent 卡死场景下连这条都 reply 不出来（agent 就是卡了所以 queue 满）——逻辑死循环。
- **D（i18n 配置文件）**：channel cfg 里配 `rejectMessage` 字段，用户可自定义。优点：灵活。缺点：MVP 引入 i18n 框架太重。
- **作者倾向**：**B**。harvey 当前是中文为主的个人产品，等真有英文用户再加个 cfg 字段（D 退化版）。C 在 agent 卡死场景下反而失效，明确不选。

### Q9. healthCheck 的语义和触发频率？

- **A（仅静态校验：token 非空、SDK 可加载）**：healthCheck 只做"配置看起来对"判断，不发任何网络请求。优点：快速、不消耗平台配额。缺点：token 实际过期 / 网络断也报 ok。
- **B（轻量 ping：调一次 getMe）**：每次 healthCheck 调一次 telegram getMe API 验证 token 有效。优点：真实健康。缺点：消耗一次 API 调用，频繁 ping 会进入 telegram 监控雷达。
- **C（启动时 ping + 运行时静态）**：start() 内调 getMe 一次拿 bot info（顺便验 token），后续 healthCheck 只读缓存。优点：兼顾真实性 + 不刷调用。缺点：token 运行时过期检测不到（要靠 send 失败 trigger）。
- **作者倾向**：**C**。token 过期是低频事件，靠 send 失败 trigger 重新校验更实用。doctor 用 healthCheck 检查时直接看 cached bot info 即可。

### Q10. attachment 缓存的清理策略？

- **A（永不清理，磁盘满了再说）**：`~/.harvey-agent/cache/inbound/` 累积所有下载过的文件。优点：简单。缺点：用户长期使用后 cache 上 GB，但 harvey 不会主动报警。
- **B（启动时清理 N 天前）**：start 时扫一次 cache，删 30 天前的。优点：自动维护。缺点：startup 慢（要遍历 cache 目录），且 30 天是 magic number。
- **C（LRU + 容量上限）**：cache 设 1GB 上限，超出按 access time LRU 淘汰。优点：可控。缺点：实装复杂，需要维护 access time 索引。
- **D（不缓存，每次现下）**：attachment 处理完后立刻删除本地文件。优点：磁盘干净。缺点：reflection 阶段重新看历史消息时图都没了。
- **作者倾向**：**B**。MVP 30 天保留 + start 时清理足够。trigger 升级到 C 的信号是"cache 目录 > 5GB" 或 "用户报 reflection 看不到老图"。D 切掉了 reflection 看历史 attachment 的能力，明确不选。

### Q11. ChannelMessage.raw 的字段类型怎么定？

- **A（unknown）**：完全不约束，每个 channel 自己塞。优点：最灵活。缺点：消费方（debug 工具、reflection）拿到 raw 不知道怎么解析，等于纯 string dump。
- **B（discriminated union by channel）**：`raw: TelegramUpdate | DiscordEvent | ...`。优点：类型安全。缺点：channel 包要导出 SDK 类型，违反 lazy SDK 原则（顶层 import 类型会顺带触发 SDK 加载）。
- **C（unknown + channelKind discriminator）**：`raw: { kind: "telegram" | "discord" | ...; payload: unknown }`。消费方自己 cast。优点：lazy SDK 兼容 + 有 hint 知道怎么解析。缺点：仍然不是完全类型安全。
- **作者倾向**：**C**。lazy SDK 是硬约束（M5 P0），所以 B 不能选。kind 字段提供给 debug 工具的 hint 比纯 unknown 强。

---

## 7. 工程实现深度（附录）

### 7.1 上游必读文件清单

**openclaw**（关注 channel/turn/typing/plugins 子目录）：

- `src/channels/AGENTS.md` — 边界约束与 lazy loading 纪律
- `src/channels/turn/kernel.ts` — `runChannelTurn` 7 阶段状态机骨架
- `src/channels/turn/types.ts` — `ChannelTurnAdmission` 四态枚举与 *Facts 类型分层
- `src/channels/typing.ts` — typing keepalive + TTL + 2-strike-trip 完整算法
- `src/channels/ack-reactions.ts` — 5 种 ack scope 门控
- `src/channels/status-reactions.ts` — 9 状态 emoji + debounce + stall 检测
- `src/channels/inbound-debounce-policy.ts` — 短间隔文本合并算法（v0.2 借）
- `src/channels/run-state-machine.ts` — activeRuns 计数 + heartbeat
- `src/channels/message/types.ts` — outbound 6 段 lifecycle + reconcileUnknownSend 三态
- `src/channels/plugins/types.plugin.ts` — `ChannelPlugin` 21 adapter 契约（仅参考结构，不实装）
- `extensions/telegram/index.ts` — `defineBundledChannelEntry` 注册模板

**hermes-agent**（关注 gateway/platforms 与 stream_consumer）：

- `gateway/platforms/base.py` — BasePlatformAdapter ABC + `MessageEvent` + `truncate_message`（UTF-16 + 代码块感知）
- `gateway/platforms/ADDING_A_PLATFORM.md` — 16 步集成 checklist
- `gateway/platform_registry.py` — PlatformEntry 27 字段 metadata 结构
- `gateway/stream_consumer.py` — buffer + edit 模式参考实装（取思路别照抄 1018 行）
- `gateway/session.py` — SessionSource 13 字段 + 双 ID 设计
- `gateway/delivery.py` — DeliveryTarget 字符串语法（v0.2 借）

### 7.1a 上游放弃借鉴的特性（PM 已 vet 过）

为了减少工程师"应不应该看这个文件"的犹豫，下列上游文件**明确不借鉴**，PM 已在 §4.3 vet 过：

- openclaw `src/channels/plugins/types.plugin.ts` 的 21 adapter 完整契约 — 用 5 方法接口替代
- openclaw `src/channels/message/lifecycle/render.ts` 等 6 步 lifecycle — 用 stream consumer 5 态状态机替代
- openclaw `src/channels/turn/sessionkey/` 6 种 sessionKey — 用 (agentId, peer) 二元组替代
- openclaw `src/channels/turn/facts/` 10 类型 Facts 分层 — 用 ChannelMessage 单一类型 + reply 嵌套替代
- openclaw `extensions/*/oauth/` OAuth/pair-code — 不做，bot token 路线
- hermes `gateway/mirror.py` — 不做，跨平台镜像不在 MVP scope
- hermes `gateway/auto_skill.py` — 不做，binding 不差异化能力

工程师如果发现自己在读上述文件，请回查 §4.3 表格确认场景没变化，避免"按代码顺序读"误抄。

### 7.2 关键实现 invariant

1. **lazy SDK**：channel 入口文件顶层不 import SDK，所有 SDK 接触在 `start()` 内 `await import()`
2. **inbound normalize 一次到位**：channel adapter 收到 update 立刻产出完整 ChannelMessage（含 attachments 本地路径），下游不再做 platform-specific 转换
3. **slash 解析下沉到 ChannelMessage**：channel 不做 slash 派发，只做识别 + lowercase normalize + 字段填充；派发由 host 看 command 字段决定
4. **stream 的 first-send vs edit**：每条出站消息只有第一次走 sendMessage，之后所有更新走 editMessageText。计数器+1 不重置直到 reply 完成
5. **flood control 不可逆降级（reply 内）**：连续 3 次 429 → 当前 reply 永久转 batch send，不再 edit。下一次 reply 重置（不跨 reply 持续）
6. **typing 三路径都要 stop**：reply 完成 / abort / 抛错都 stop typing，且 stop 函数幂等（多次调用无副作用）
7. **truncate 是纯函数**：UTF-16 长度 + 代码块边界 + indicator 全部在一个函数内，可单测、可在不同 channel 共用
8. **peer-level 失败计数独立**：(channelId, peer) 两维 Map，channel 全局计数另算，互不污染
9. **stub channel 不碰 SDK**：stub 的 `start()` throw "not implemented"，doctor 看 meta.stub=true 报 warning 不阻断
10. **attachments 下载失败不阻塞**：单个 attachment 下载失败标 error 字段，主消息照常进 agent
11. **ChannelMessage 字段一次性补齐**：v0.1 就把 messageId / replyTo / messageType / timestamp / sender / raw / command / peer.idAlt 全部加入 schema，避免后续多次 jsonl 迁移
12. **typing 与 stream 共生命周期**：reply 开始 → typing.start + stream.start；reply 结束 → 都 stop。两者持有同一个 `replyId` 用于关联日志

### 7.3 跨模块依赖关系

- **channel ↔ host**：channel.on('message') 把 ChannelMessage 投给 host；host 看 command 字段决定走 commandRegistry 或 router；host 调 channel.send 触发出站。channel 不知道 router 存在，host 是中介。
- **channel ↔ stream consumer**：每条 reply 创建一个 stream consumer，consumer 持有 channel.send / channel.editMessage 引用；consumer 与 typing manager 共生命周期。stream consumer 是 channel 的内部组件，不暴露给 host。
- **channel ↔ session 持久化**：channel 不直接写 jsonl，由 host 接 ChannelMessage 后写到 `agents/<id>/sessions/<peer>.jsonl`。channel 只写 channel.log（每个 inbound/outbound 一行结构化 log）。
- **channel ↔ doctor**：doctor 通过 channel meta（id/name/stub flag/required env）做静态校验；通过 channel.healthCheck 做运行时 ping。doctor 不主动 import channel SDK。
- **channel ↔ router**：router 是 host 的子模块，channel 不知道 router 存在。router 看 ChannelMessage 的 (channelId, accountId, peer) 三元组决定路由到哪个 agent。router 优先级与 channel 无关。
- **channel ↔ reflection**：reflection 不直接读 channel，从 host 写好的 jsonl + ProcessingOutcome 拿信号。channel 层只需保证 ChannelMessage 字段足够 reflection 重建上下文（messageId / timestamp / replyTo 是关键）。

### 7.4 实装顺序建议

按依赖关系和价值密度排序，工程师可参照执行：

1. **第 1 周**：channel interface + ChannelMessage schema 定型（M1 + M9 + M10/raw 字段）。这一步是后续所有 channel 实装的基础，schema 改一次后面所有 jsonl 都要迁移。一次到位省 10 倍工程量。
2. **第 2 周**：telegram inbound normalize（含 attachment 下载子系统 M6）+ slash 解析下沉（M1 中 command 字段）。这一周完成的话用户能跑通"发文字 / 发图 / 发命令" 三种 inbound。
3. **第 3 周**：stream consumer（M2）+ markdown→HTML 转义（M10）+ truncate（M3）+ typing manager（M4）。这一周完成 outbound 闭环，用户能看到流畅长回复。
4. **第 4 周**：lazy SDK 重构（M5）+ healthCheck + doctor 集成（M11）+ stub channel 占位 + PromptQueue 上限 / heartbeat（M8）+ peer-level 失败计数（M7）。这一周完成"运维 + 错误恢复"层，可以让 harvey 跑 7×24。

每周末做一次 incident 演练：手动触发 429 / token 过期 / file 下载失败 / queue 满，验证降级路径正常。

### 7.5 测试覆盖要求（CI）

CI 禁止跑真实 LLM call，但 channel 层大部分逻辑不依赖 LLM。要求覆盖：

1. **truncate 纯函数**：UTF-16 边界、代码块跨段、indicator 拼接。≥ 20 个 case 覆盖中文/emoji/混合、单段/多段、有代码块/无代码块。
2. **markdown→HTML + 转义**：identifier 含下划线、嵌套代码块、HTML 字符（`<>&`）出现在 prose 内。≥ 15 case。
3. **stream consumer 状态机**：5 态切换（idle → first-pending → editing → flood-degraded → finalized），429 三连降级，abort 中断。用 fake telegram client（每个方法返回固定 mock）。
4. **PromptQueue**：满载 reject、heartbeat 超时释放、`/stop` 清空。
5. **peer-level 失败计数**：单 peer 5 失败标 dead-peer、其他 peer 不受影响、peer 主动 inbound 清零。
6. **attachment 下载**：success/timeout/oversized/duplicate（dedupe）路径。HTTP 用 nock mock。
7. **healthCheck**：cached/uncached/timeout 三态。
8. **lazy SDK**：用 jest module mock 验证 channel 顶层 require 不触发 SDK import。

集成测试用 telegram bot API 的官方 sandbox（如有），或自建 mock server。

### 7.6 监控与告警（运行时）

每个 channel 起一个 pino logger 写到 `logs/channel.log`（按天 rotate）。关键 log 事件：

- `inbound.received`（每条 inbound）：channelId、peer、messageType、attachmentCount
- `inbound.admit`（每条裁决）：verdict、reason、latency from received
- `outbound.send`（每次 send）：messageId、size、isFirstSend
- `outbound.edit`（每次 edit）：messageId、cumulative editCount
- `outbound.flood-control`（429 命中）：peer、consecutive429Count
- `outbound.peer-dead`（peer 标 dead）：peer、failureCount、lastError
- `outbound.channel-degraded`（channel 全降级）：channelId、affectedPeerRatio
- `typing.start` / `typing.stop` / `typing.trip`
- `healthCheck.result`（每次 doctor 调）：channelId、status、reason

告警阈值（v0.2 接监控时定）：channel 全降级、单 peer dead、heartbeat 超时连续 3 次、healthCheck failed 持续 5 分钟。

### 7.7 性能预算

MVP 阶段不做精细 benchmark，但要心里有数：

- **inbound normalize 延迟**：含 attachment 同步下载（Q1 选 A），目标 P95 < 3 秒（telegram getFile + 下载 5MB 图）。超出的 attachment 走 error 字段不阻塞主消息。
- **outbound 第一字延迟**：从 host 触发 send → 用户看到第一段 token 出现，目标 P95 < 1.5 秒（含 LLM 第一 token 延迟约 500ms + buffer 阈值 1 秒）。
- **stream edit 频率**：单 reply 内 P95 ≤ 30 次 edit（按 1 秒一次 + 30 秒回复算）。telegram editMessage 不限速但太多 edit 客户端渲染会卡。
- **memory footprint**：channel 模块自身 < 50MB（含 inbound cache 索引 + dead-peer Map + active stream consumers）。100MB 起报警。
- **磁盘占用**：cache/inbound 目录 < 5GB（startup 清理 30 天前），channel.log < 500MB（按天 rotate 30 天）。

超过预算时的处理顺序：（1）jsonl 不 hold raw 字段（Q8 选 B 已是默认）；（2）attachment cache 上限调到 1GB；（3）channel.log 缩到 7 天；（4）讨论是否上 SQLite 替代 jsonl（这是大改，触发条件是 jsonl 单文件 > 50MB）。

### 7.8 与其他模块的接口契约

channel 层对外暴露的接口必须保持稳定，下游 router/host/reflection 都依赖。任何改动都属于 schema 改动，需要走 PR 评审 + 影响面评估：

- **ChannelMessage schema**：见 M1。任何字段添加都要更新 jsonl 持久化（兼容旧消息缺字段）+ reflection 的消息重建逻辑。
- **ChannelAdapter interface**：5 方法（start / stop / send / on / healthCheck）+ abort（§3.15a）+ editMessage（stream consumer 用）。共 7 方法。这是 channel 层与 host 的契约，改一次要 update 所有 channel 实装 + host 调用点。
- **HealthResult**：3 态（ok / degraded / failed）+ reason + suggestion 字段。doctor 直接 render。
- **SendResult**：含 messageId + ok + code + retryable + message（M N3 三段式 fatal info）。host 根据 retryable 决定 retry 策略。
- **channel.log schema**：每行 JSON，字段见 §7.6。reflection 不读 channel.log，但 incident 复盘工具要读，schema 改动需 update 工具。

### 7.9 工程版历史


完整 file:line 与 code snippet 引用见本文件 git 历史中的 v2 工程版（commit 在 channel-layer 调研提交时）。本 v4 PM 视角版是从 v2 的 680 行工程报告改写而来，所有产品判断结论一一对应：

- v2 §5.1 已吸收 → v4 §4.1 + §5.1 必做
- v2 §5.2 应额外吸收 → v4 §3 关键机制 + §4.2 应吸收清单 + §5.1/§5.2 决策
- v2 §5.3 主动放弃 → v4 §4.3 表格 + §5.4
- v2 §5.4 风险待澄清 → v4 §4.4 + §6 开放问题

工程师在 v4 基础上写代码时，先看 §7.1 的上游必读清单定位代码起点，再按 §7.2 的 invariant 写实装，最后用 §7.3 的依赖关系图确认模块边界。如果 v4 的 PM 视角描述不够细，回查 git 历史的 v2 工程版获取 file:line 精度。

### 7.10 PR 评审要点

review channel 层 PR 时按以下顺序检查：

1. **schema 是否动了**：改 ChannelMessage / ChannelAdapter interface / HealthResult 任一字段都要拉 PM 确认。
2. **lazy SDK 是否守住**：channel 入口顶层有无 require/import SDK，biome lint 是否通过。
3. **三态裁决 reason 是否齐全**：每个 admit 分支的 reason 字符串要能直接答"这条为什么没回"。
4. **stop 函数是否幂等**：typing / stream consumer 的 stop 多次调用要无副作用，加单测覆盖。
5. **数字常量是否有注释**：40 字符 / 1 秒 / 3 秒 / 60 秒 / 5 次 / 10 条 / 10MB / 30 天 等魔法数字必须在代码注释里指向本文件对应章节。
6. **测试覆盖是否达标**：见 §7.5。新加状态机分支必须有测试。
