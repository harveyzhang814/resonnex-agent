# Router / Bindings 模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游产品经验、明确 v0.1 scope

---

## 1. 为什么 PM 该关心这个模块

Router 是 harvey 多 agent 形态成立与否的判定器。一条消息从 telegram 进来，"它该交给哪个 agent" 这个问题如果答错或回避，整个产品就退化成 hermes 那种"一个全知 agent 套各种入口"——多 agent 这个产品定位直接坍塌。

跳过 router 设计审查，最坏会发生三类用户可见问题。一是**身份串台**：用户在生活群问代码、在工作群问情感，agent 用错人格回复，每次失误都是一次信任损耗，这种错误用户记得住、记得久。二是**记忆污染**：路由错配带着 session 错配，coding agent 的会话文件里掺进生活话题，反思机制把错位上下文喂回 memory，长期被污染。三是**沉默丢消息**：用户加了新群忘配 binding，所有消息进入"无 binding → drop"路径，bot 完全不响应，用户以为坏了。前两种是正确性问题，最后一种是 UX 问题，但都让用户对"我能不能信任这个机器人"产生根本怀疑。

router 对终端用户的产品定位是**身份保真器**：保证"私聊 coding agent 还是私聊 life agent"这个意图不会因为底层数据流变形而错配。它不是性能层、不是抽象层，是产品契约层。

补一句反向论证。如果 PM 觉得"router 不就是个 if-else 吗"，可以试着回答这几个问题：用户改了 binding 顺序，路由结果应不应该变？同一 channel 加了第二个 bot token，原 binding 应不应该自动适配？用户在群里 thread 里说话，binding 配在父 channel 上算不算命中？答案不同会导致不同的 router 形态，且每条答案都对应一类用户场景——这就是为什么 router 是产品决策而不是工程细节。

再补一层：router 是**最早暴露 harvey 多 agent 抽象是否成立的模块**。如果 router 写得清晰可维护，未来加 channel、加 binding 维度都是局部改动；如果 router 写成一团 if-else，未来加任何东西都要先改 router——router 会变成产品演化的瓶颈。所以 PM 在 v0.1 评审 router 设计时是在评审"未来 6-12 个月产品迭代速度的天花板"，不是在评审一个 if-else 的实现细节。这是 PM 应该愿意花 2 小时仔细 review 的模块，而不是"工程师自己看着办"的模块。

---

## 2. 两个参考产品的产品定位与能力

两个参考产品在 router 这一层的姿态完全相反，刚好夹住 harvey 的位置。openclaw 是"路由是产品定位的核心，所以做到 5 维 8 层"；hermes 是"路由会让多 agent 真正落地，但今天还能不做就不做"。harvey 介于两者之间——必须做、但不做到 8 层，因为它的用户场景边界比 openclaw 窄。

读 §2 时的视角调换：不要把 openclaw 当"工程过度设计的反例"，也不要把 hermes 当"轻量化的榜样"。每个产品的路由形态都是它面向的用户场景的精确投影——openclaw 服务企业，5 维 8 层是必需；hermes 服务个人开发者自用，单 agent 是必需。harvey 的产品定位（个人多 agent）决定了它要从两者各取一半：从 openclaw 取"路由作为一等公民、显式 tier、normalize-first、matchedBy debug"四件套，从 hermes 取"不做企业级 guild/role/team 维度、不做 runtime 动态绑定、不做缓存"。

### 2.1 openclaw 在这个模块解决什么用户问题

openclaw 是企业级多 agent / 多 channel / 多账户 hub。典型用户场景：一家公司有 5 个 agent（客服、SRE、HR、研发、销售），公司接了 telegram、discord、slack、line 四个通道，每个通道又有多个 bot token，每个 discord 服务器还要按角色（owner / member）区分谁能召唤哪个 agent。用户的痛点是"我不想为每个通道、每个群、每个角色重新 onboarding 一遍 agent，我想在一份 config 里描述完整的分发规则"。

openclaw 的能力是把这套分发规则做成**显式 8 层优先级匹配**：精确 peer → peer 父级（thread 继承父 channel 的 binding）→ peer 通配（同 ChatType 任意 peer）→ guild + roles（discord 服务器 + 角色组）→ guild → team（slack workspace）→ accountId（单 bot token 兜底）→ channel（整个通道兜底）。

机制层叙述：每条 inbound 消息进入 router 时，先把 channel 名、accountId、peer id、guild id、team id、role id 列表全部走一次 normalize（小写 trim、字符集白名单、原型污染键拒绝、channel registry 规范名替换），失败的字段视作"该 binding 无效"被跳过；然后按 8 层顺序逐层扫描，每层从 config 数组里第一个满足该层断言的 binding 命中即停。同层多个 binding 命中时按 config 数组顺序——用户在 config 里调换两条 binding 的位置就能改变路由结果，这是刻意保留的"所见即所得"产品契约。命中时返回的对象上挂一个标签（譬如"binding.peer"或"binding.channel"），用于 debug log 解释"这条消息为什么进了 A 不是 B"。

此外 openclaw 还有一条独立分支：runtime 动态绑定。用户在某个会话里敲一句斜杠命令绑定 agent，会持久化一条 SessionBindingRecord，下次同 conversation 自动落到那个 agent，并附带 idle 过期、自动 spawn 子 agent、fork vs isolated 上下文等生命周期策略。harvey 完全不做这条。

### 2.2 hermes-agent 在这个模块解决什么用户问题

hermes 是 Hermes Conversation Agent，单 agent 多 platform 多 chat 形态。典型用户场景：一个开发者把 hermes 同时接到 telegram、discord、whatsapp、IRC、家庭 HomeAssistant，希望"我在哪个通道说话，agent 都能用统一的人格和记忆响应"。

hermes 的能力定位是反 router 的：**故意不做"用哪个 agent 跑"这一层**。所有消息只问一个问题——"用哪个 session 跑"——而 session 永远是同一个 agent 的不同上下文切片。

机制层叙述：消息进入后先过一次平台 allowlist 鉴权（每个 platform 一个用户白名单环境变量 + 一个总开关 + 群聊另有 group 白名单），不通过则丢弃。通过后构造 session_key，格式是"agent : main : platform : chat_type : chat_id"再视情况追加 thread_id 与 participant_id。注意"agent"和"main"都是字面量字符串，没有任何分支选 agent。DM 总是 per-peer 隔离，群聊默认 per-(chat, user) 隔离，thread 默认 per-thread 共享。WhatsApp 因为内部有 JID/LID 两种 id 形态，做了一次 canonical id 规范化，避免同一用户的 session 因 id 形态不同而分裂成两份。

与 router 相邻的还有一个细节：早期 hermes 用环境变量传"当前消息属于哪个 platform"，结果 asyncio 并发下消息 A 的环境变量被消息 B 写覆盖，工具调用回到错误的 chat。后来改成 task-local 上下文变量，每次入站调用前置位、finally 复位。这是个"router 的反例的反例"——即使你不做 router，并发隔离仍然是产品级问题。

session_key 写成"agent : main : ..."而不是直接"main : ..."是 hermes 留给未来切到多 agent 的扩展位，但代码里至今是字面量没参数化。可以理解为产品方知道总有一天要做 router，但单 agent 形态目前还能撑住所有需求。

### 2.3 三者横向对比表

| 维度 | openclaw | hermes-agent | harvey 当前设计 |
|---|---|---|---|
| **路由抽象** | 一等公民。`route(input) → {agentId, matchedBy, sessionKey}` 纯函数 | 不存在。所有消息走同一 agent | 一等公民。`route(msg) → {agentId, matchedBy}` 纯函数 |
| **binding 数据源** | config 静态数组 + runtime 动态持久化 | 无 binding 概念 | config 静态数组 |
| **匹配维度数** | 5 维：channel / accountId / peer / guildId\|teamId / roles | 1 维：platform allowlist | 3 维：channel / accountId / peer |
| **优先级层数** | 8 tier 显式数组 | N/A | 3 tier |
| **同层裁决** | 按 config 数组顺序 stable merge，每条 binding 启动时打 order 索引 | N/A | 按 config 数组顺序（必须实现 order 索引） |
| **通配符** | 支持 `accountId: "*"` 与 `peer.id: "*"`，但 wildcard 受 ChatType 兼容门约束 | N/A | 不支持，用"省略字段"等价表达 fallback |
| **fallback** | 8 层全空 → defaultAgentId（agents.list 里 default:true 的条目） | platform allowlist 通过即跑唯一 agent | defaultAgentId → 仍无则 drop+warn log |
| **动态绑定** | 支持斜杠命令持久化 SessionBindingRecord，含 idle 过期 + spawn policy | N/A | 不支持 |
| **ChatType 兼容** | `group ↔ channel` 视为等价（line/matrix 等平台两个概念互通） | N/A | MVP 仅 `direct`，保留 ChatType enum |
| **缓存** | 三层：cfg WeakMap → (channel, accountId) 桶 → 完整 key 解析缓存（4000 条上限重置） | N/A | MVP 不缓存，O(N) 直扫（binding < 20 条预期） |
| **debug 标签** | matchedBy 8 enum + verbose log 模式绕过缓存输出每条评估细节 | N/A | matchedBy 4 enum：peer / account / channel / default |
| **并发隔离机制** | TS Promise 链 + `Map<(agent, peer), p-queue>` 串行 | task-local 上下文变量（修复全局 env 污染） | TS Promise 链 + per-(agent, peer) p-queue |
| **跨模块边界** | router 不 import channel adapter；channel 提供投影函数喂入 | 高度耦合 | router 在 lib/router 纯逻辑包，channel 在 app/channels |
| **测试覆盖** | normalize 单测 + 反向查询 16 case + 架构防腐测试 | 无（无 router） | 阶段 3 必出 ≥ 12 case：3 tier × happy/edge + 4 fallback/error |

横向看的核心信号：openclaw 与 hermes 在路由这一层是**两个极端**——一个是 5 维 8 层全开，一个是直接砍掉这一层只保留单 agent 多 session。harvey 的 3 维 3 层处在中间偏 openclaw 的位置：保留路由作为一等公民，但维度数量按个人场景裁剪。这个定位意味着 harvey 不能学 hermes "省一个模块"，但也不必扛 openclaw "8 层心智"的复杂度税。

---

## 3. 关键机制与产品发现

### 3.0 概览：14 条机制按"决策杠杆"排序

§3 接下来 14 条机制不是平等列举，而是按"PM 拍板的杠杆大小"降序排列。前 4 条（tier 数量、normalize、fallback 语义、thread parent）决定 router 的产品边界——拍错任一条都会让 v0.3+ 扩展成本翻数倍。中间 4 条（ChatType 兼容、matchedBy、缓存、ContextVar 教训）是工程范式选择，每条对应一类未来场景的成本曲线。最后 6 条（启动期校验、hermes 不做 router 的代价、adapter 契约、反向查询、schema forward-compat、测试金字塔）是落地纪律——不拍这些 v0.1 也能跑，但跑出来的产品质量天花板被压低。

PM 在 read-through 时建议先看每条的"对 harvey 的产品含义"段，定位到自己最不确定的几条再回头细读机制。每条 mechanism 的字数密度大致与决策杠杆正相关，最长的是 §3.1（tier 数量）和 §3.10（hermes 不做 router 的代价）。

阅读建议：第一遍只看每条的标题和"对 harvey 的产品含义"末段，10 分钟过完 14 条；第二遍回头细读自己拍不准的 3-5 条机制。这种二次阅读能让 PM 在 plan review 时用最小时间获取最大决策依据。完整通读 14 条 + §4 + §5 大约 90 分钟，作为 v0.1 router 设计评审的预备工作是合理的时间投入。

机制的相互依赖：§3.2 normalize 是 §3.1 8 层匹配的前提；§3.6 matchedBy 是 §3.9 启动期校验失败时的输出格式依赖；§3.11 adapter 投影是 §3.4 thread parent + §3.13 schema forward-compat 的责任面。如果 PM 想跳读，至少 §3.1 / §3.2 / §3.6 三条不能跳——这三条是其他机制的支撑。

### 3.1 8 层优先级 vs 3 层简化：层数本身是产品边界声明

openclaw 用 8 层 tier 解决"消息分发给哪个 agent"。每层独立断言 + tier 内按 config 数组顺序，命中即停。tier 顺序是：精确 peer、thread parent peer、peer 通配（同 ChatType 任意 peer）、guild + roles（discord 服务器 + 角色组）、guild、team（slack workspace）、accountId 兜底、channel 兜底。

机制详解：每层结构上是同一个对象——matchedBy 标签 + enable 条件 + scopePeer 约束 + 候选数组 + predicate 断言；主循环是个 iterator，加一层就是 push 一个对象，主循环代码不动。tier 与 tier 之间不靠"层数大小"决出胜负，而是顺序遍历短路；同 tier 内多 binding 命中时返回 config 数组里出现位置最早的那条，因此用户调换 config 顺序就能改路由结果——这是刻意保留的"所见即所得"产品契约，避免出现"binding 写了为什么没生效"的玄学问题。

为什么这么设计：原始 pain point 是"产品里有 5 种 agent，每种该出现的场景不同，又不能让用户一种一种 onboarding"。8 层覆盖了 enterprise 真实场景——同一团队不同群、同一群不同角色、私聊与群聊行为不同、thread 自动继承父 channel 行为、跨 workspace 的兜底默认。

tradeoff：层数越多调试越复杂——PM/工程师回答"这条消息为什么走 A 不是 B"时必须把 8 层心智模型在脑里跑一遍；但维度漏掉一个就有真实场景跑不通，譬如去掉"guild + roles"层，"群里只有 owner 能召唤 agent"就实现不了；去掉"thread parent"，slack 用户在 thread 里说话时 agent 不响应（因为 thread 是个新 peerId，binding 是按 channel 父级配的）。

对 harvey 的产品含义：个人多 agent 场景只需要"私聊精确 peer + 账号兜底 + channel 兜底"三层。但**必须保留"同层按 config 数组顺序裁决"这条规则**——v0.1 用户只有 1-2 个 binding 看不出来，binding ≥ 3 后顺序敏感性会变成隐形 bug 源（用户重排 config 后路由突变没 error）。这是 PM 要在 spec 里写死的不变量，否则代码很容易"按字典序"或"哈希顺序"实现，而 hash 稳定性又依赖运行时实现细节。harvey 的 3 层 vs openclaw 的 8 层差距，本质是产品场景边界声明：harvey 主动放弃 thread / guild / role / wildcard / team 5 个维度，意味着这些场景永远不会被 binding 表达，只能靠"加一个 peer"或"加一个 channel"来 workaround——这个代价 PM 要明确知情，写进 §4.4 "主动不做"。

### 3.2 normalize-first 纪律：进算法前每个字段都过一遍

openclaw 在所有匹配之前先把 inbound 消息和每条 binding 的每个字符串字段过一次 normalize 函数。channel 名走 channel registry 拿规范名（"Telegram" → "telegram"，registry 失败时退化到通用小写 trim）；accountId 走"trim → 小写 → 字符集白名单（首字符 a-z0-9，后跟 a-z0-9 加下划线连字符至多 63 字符，超长截断，非法字符替换为 -）→ 空值返回字面量 default → 拒绝原型污染键（双下划线 proto、constructor、prototype）"；peer.kind 走 enum 化；peer.id 走 trim + 把数字/bigint 自动转字符串；roles 空数组当作"无 role 约束"。

机制详解：每个字段单独一个 normalize 函数，每个函数有自己的单测。normalize 失败的语义统一是"该字段 invalid，整条 binding 视为无效"——上层循环跳过该 binding，不抛错也不进 fallback。这保证了"用户在 config 里写 Telegram 和 telegram 等价"、"accountId 写带空格的 default 和 default 等价"、"peer.id 是数字还是字符串都能匹配"这些直觉行为成立。

为什么这么设计：用户写 config 是手工编辑 yaml/json，必然出现大小写不一致、复制粘贴带空格、telegram chat_id 抄进来是数字、看到 channel 名首字母大写的 enum 文档而 config 里小写……如果不在统一入口做 normalize，匹配阶段做大小写对比就要"哪儿用都加 toLowerCase"，散落各处必有遗漏，最后表现为"binding 看起来对但匹配不上"——这是 router 类组件最常见的客户工单。

tradeoff：normalize 集中后每条 binding 在装载期要多走一次预处理，但实际代价不到 1ms；放弃了"用户写什么是什么"的字面量保真——譬如用户故意写带尾空格的 accountId 想区分两个账号，这种意图会被吃掉。但这种用法本身就反人性，代价可接受。原型污染拒绝那条则是直接的安全边界：用户 config 注入"双下划线 proto: { isAdmin: true }"这类不应能改 router 行为。

对 harvey 的产品含义：**全套照搬**。harvey 也是 yaml/json config，用户也会手写大小写混杂值。把 normalize 函数族集中放在一个文件里，每个函数 ≤ 20 行。accountId 64 字符上限、字符集白名单、原型污染拒绝直接复用——成本几乎为零，收益是规避一整类"为什么 binding 不生效"工单。一个反向 sanity check：如果 PM 觉得"normalize 是工程细节不该写在 spec"，可以问"用户写 `accountID` 大小写混拼会发生什么"——答案如果是"看代码"而不是"看 spec"，就说明产品规则被偷藏到代码里了，这种规则一旦改变（譬如未来开放 case-sensitive 模式）没人能预测影响范围。把 normalize 规则上升到 spec §3 的高度是产品决策。

### 3.3 fallback 的三种语义：openclaw 的"省略 vs 通配 vs 不写" 与 harvey 的"只省略"

openclaw 在 binding 表达 fallback 时有三种独立语义——"省略字段"、"显式写星号通配"、"完全不出现这条 binding"——这三种含义不同，引发了 wildcard tier 在 tier 列表里位置反直觉的问题。

机制详解：peer 字段有四个内部状态——none（binding 不限定 peer）、wildcard-kind（peer.id 是星号 + 限定 ChatType）、valid（完整 kind+id 二元组）、invalid（kind 或 id 缺失）。tier 1 用 valid，tier 3 用 wildcard-kind，tier 7（accountId 兜底）用 none。表面上"通配符"应该比"无 peer 约束"更宽，应该排在更后面才对；但实际上 tier 3 排在 tier 7 之前。原因是：wildcard binding 只在 binding 和调用者都声明 peer kind 且 kind 一致时才安全——一条"kind=direct, id=*"的 binding 永远不能被 channel 调用者命中，反之亦然。所以 wildcard 在 openclaw 语义里**不是**"任意 peer"，而是"任意该 kind 的 peer"，比"无 peer 约束"语义窄一档（只接 dm 或只接 channel），优先级高一档是合理的。

为什么这么设计：原始 pain point 是企业场景需要"该 channel 的所有 dm 默认走 agent A，所有群聊默认走 agent B"——这要求"按 ChatType 通配 peer.id"是一个独立优先级，比"完全不限定 peer"更具体。

tradeoff：三种语义混在 binding schema 里的代价是新人读 config 时容易把"省略 peer 字段"和"peer.id = 星号"理解成一回事；openclaw 通过测试用例和注释强行教育——这是产品复杂度税。

对 harvey 的产品含义：harvey **明确不支持通配符**，所有 fallback 一律用"省略字段"表达。这意味着 router 不需要 wildcard tier，schema 里禁掉 peer.id 写星号这种值。但 PeerConstraint 的内部状态机仍然建议保留三态——none / valid / invalid——而不是简单的"peer 字段可有可无"：invalid 用于 normalize 失败时算法跳过该 binding，none 用于"这条 binding 不限定 peer"语义，valid 是完整的精确匹配。三态枚举是产品扩展位，未来如果加 wildcard（譬如 v0.3 多账户后用户要求"该账户所有 dm 默认 agent X"），加一个 wildcard-kind 状态不破坏既有调用方。

### 3.4 thread parent inheritance：peerId 的层级关系是产品决策

openclaw 的 tier 2 是个奇特的概念：消息从 thread 进来时，先用 thread 自身的 peerId 试 tier 1（精确 peer），没匹配再用 thread 父级的 peerId 试一次。用户配"peer: { kind: channel, id: C123 }"一条 binding 就能覆盖该 channel 下所有 thread。

机制详解：thread 在 slack/discord 的数据模型里有自己的 thread_id，但语义上属于父 channel 的子节点。用户配 binding 时直觉是"我配父 channel 就够了，里面的 thread 自动继承"——这要求 router 在精确匹配 thread peerId 失败后，把"父 channel peerId"作为第二次精确匹配的输入再试。openclaw 的实现是 channel adapter 在 inbound 投影时把 parentPeer 作为独立字段传入，router 把"用 thread peerId 跑 tier 1"和"用 parent peerId 跑 tier 1"做成两个 tier，避免主循环里用条件分支。

为什么这么设计：slack 用户在 thread 里抱怨 router 不响应是高频投诉，原因就是 thread_id 与 channel_id 是不同字符串。让用户为每个 thread 单独配 binding 不可能（thread 是动态创建的），所以必须有继承机制。

tradeoff：调用方（channel adapter）必须知道当前消息是不是 thread、thread 的父 peer 是什么——这是个跨层契约。adapter 实现质量参差不齐时，传错 parentPeer 会导致 binding 错配（用户在 channel A 的 thread 里说话，被路由到 channel B 的 agent），且这种错配在日志里只会显示"matchedBy=binding.peer.parent"，调试需要回溯 adapter 的 parent 解析逻辑。

对 harvey 的产品含义：MVP 不需要这一档。telegram 的 supergroup 有 thread 概念（forum topic），但 harvey 阶段 6 的 telegram 适配器仅做 dm，不接 thread；阶段 6 的 discord/飞书 是 stub。**但 PeerKind 这个 enum 必须保留**，不能在 v0.1 写成"direct"字面量——未来加 thread 时不破坏既有 binding schema。tier list 写成显式数组的好处也在这里：v0.5 加 thread parent tier 是 push 一个对象到数组中间，主循环不动。

更深一层：thread parent 这个例子展示了"channel adapter 的语义投影质量决定 router 上限"——adapter 必须知道当前消息是不是 thread、parent 是谁，router 才有可能正确继承。v0.5 接 discord 时，PM 要在 adapter 投影的契约里明确写"thread 消息必须填 parentPeer 字段"，否则 router 拿到的 binding context 不完整，继承机制无法生效。这条契约的责任面在 adapter 不在 router，但破坏的是 router 的产品行为——典型的"上游错配下游背锅"场景，PM 要在 §6.3 跨模块依赖里写明。

### 3.5 ChatType 兼容：group ↔ channel 在不同平台语义等价

openclaw 把"group"和"channel"两个 ChatType 视为等价。binding 里写 kind 为 group 的，调用者传入 kind 为 channel 的也匹配；反之亦然。

机制详解：peer-kind-match 是一个 3 行的小函数——精确相等返回 true，否则检查 (group, channel) 这一对的对称等价。所有 tier 的断言里调用这个函数判定 kind 兼容，而不是直接相等比较。

为什么这么设计：原始 pain point 是 line / matrix / mattermost 等平台里"群聊"和"频道"实际是同一概念的两种命名。用户接 line 时 channel adapter 投影成 kind=group，接 mattermost 时投影成 kind=channel，但用户在 config 里只想写一种。如果不做兼容规则，binding 在不同 channel 间不可移植。

tradeoff：兼容规则是隐性约定，不在 schema 里显式声明——新加 channel adapter 时容易漏掉这条规则的存在，把 dm 投影成 channel（错误地与 group binding 兼容）会引发 silent 错配。openclaw 通过单测固化这条等价规则，没有显式 schema 标注。

对 harvey 的产品含义：MVP 仅 telegram dm（kind 永远是 direct），不需要这条规则；但**保留 ChatType enum 以及 peerKindMatches 函数的位置**，未来加 discord 时直接把这条规则补回。比 openclaw 隐式做更好的做法是在 ChatType enum 上加 alias 注释——schema 文档里一行"group 与 channel 视为同义"——把隐性约定显式化，避免 v0.5 加 channel 时错配。

更广义的产品教训：openclaw 这条等价规则属于"上游的隐性产品约定"——它对用户表现为 binding 跨平台可移植，但实现层是个不在 schema 里的字符串等价表。这种"产品规则只活在测试和注释里"的反模式 PM 要警惕——任何 user-facing 行为契约都应该在 spec 里有显式条目，不在 spec 里的等价/默认/兜底行为长期一定会被无意中破坏。harvey 的 spec §4 binding 通配符策略已经写明"不支持星号通配，省略字段表达 fallback"，这是个好范例；ChatType alias 也应该在 v0.5 加 channel 时写进 spec，不留隐性。

### 3.6 matchedBy debug 标签：调试是产品决策的一部分

openclaw 的 router 返回值上挂一个 matchedBy 标签，取值是 8 个 tier 的 enum 字符串（譬如"binding.peer"、"binding.peer.parent"、"binding.peer.wildcard"、"binding.guild+roles"、"default"）。

机制详解：每个 tier 命中时短路返回前先 set 这个标签；fallback 到 defaultAgentId 时标签是"default"；完全无 binding 也无 default 时标签是"drop"（在 harvey 模型里）。这个标签不是用户可见的——它落在 host log 里，作为"这条消息为什么进了 agent X"的唯一抓手。openclaw 还有 verbose log 模式：开启后绕过缓存，对每条 binding 输出"为什么不匹配"的细节（譬如"channel 不符 / accountId 不符 / peer.kind 不符 / scope 不通过"），关闭时只打 matchedBy。

为什么这么设计：路由错配是 router 类组件最难调的 bug——表面症状只有"消息进了 agent A 不是 B"，但中间过了几层 normalize、几层 tier predicate、几层 scope 检查，没有标签时只能复刻整个状态。matchedBy 把"路由结论"拍平成一行 log，工程师拿到工单第一时间就能定位是哪一层的判定。

tradeoff：每条 inbound 多挂一个字符串字段，内存与 log 体积成本忽略不计；但需要保持 enum 字符串的稳定性——一旦改名会让历史 log 失语义，所以这个字符串就是产品契约。

对 harvey 的产品含义：必做。harvey 有 4 个 enum 值——peer / account / channel / default——加一个特殊的 drop 表示无 binding 也无 default 的情况。host 接到"default"写 info log，接到"drop"写 warn log，并把完整 inbound 字段（channel、accountId、peer）写出来。这是用户加新群聊忘配 binding 时唯一的 root cause 信号——没有这个标签，工程师只能对着空 telegram 屏幕猜。matchedBy enum 字符串本身要进 spec 作为产品契约（见 §5 G）：6 个月后改名"channel"为"channel-fallback"会让所有历史 log 解析脚本失语义，且如果有用户做了告警规则（譬如"matchedBy=drop 触发 PagerDuty"），改名等于破坏外部依赖。harvey 现在 user base 是单人，但 enum 命名一旦发布就当公共契约处理。

### 3.7 缓存层级：openclaw 的 4000 条上限重置 vs harvey 的不缓存

openclaw 给 router 做了三层缓存：(a) 顶层 WeakMap 以 cfg 引用为 key，cfg 重新加载时整体失效；(b) (channel, accountId) 切桶，桶数量上限 2000 条 LRU；(c) 完整 inbound key（channel + accountId + peer + parentPeer + guild + team + roleIds + dmScope）的解析结果缓存，4000 条上限达到时全清重置。verbose log 模式下整套缓存绕过。

机制详解：缓存键的字符串拼装用制表符作为分隔符（避免与字段值冲突），字段顺序固定。cache 命中率在生产环境约 90%（同一 telegram chat 反复发消息，inbound key 完全一致）。缓存失效有两个触发——cfg 引用变化、缓存条数超限。verbose 绕过的设计是为了让"调试时关 cache，看每条 binding 为什么命中或不命中"成立，因为 cache 命中只输出最终结果，看不到中间过程。

为什么这么设计：openclaw 在 enterprise 部署下 binding 数可能 ≥ 1000 条，每条 inbound 全扫 O(N) 在 30 msg/s 流量下会成为热点；缓存把同 chat 的反复消息降到 O(1)。

tradeoff：缓存正确性依赖 cfg 引用稳定——这要求 cfg 加载是纯不可变（每次 reload 是新对象）；如果有人原地 mutate cfg 字段，缓存不失效会导致永久错配。openclaw 通过 schema 校验后 freeze 整个对象规避。

对 harvey 的产品含义：v0.1 不做。binding 数预期 < 20，每次 O(N) < 0.1ms，加缓存收益极小、复杂度成本不小（要正确处理 cfg reload、要处理缓存键碰撞）。但**在 router 出口处加一行耗时 log，超过 1ms 就 warn**——这是早期发现 binding 数膨胀的雷达。trigger 条件：用户实际 binding 数 ≥ 100 且 P99 路由耗时 > 5ms 时再加缓存。值得提的反面教训：openclaw 缓存正确性依赖"cfg 引用变了就清"，但如果未来 harvey 引入 hot reload，新 cfg 替换旧 cfg 是原子操作还是渐进操作决定了缓存一致性策略——所以**v0.1 即使不做缓存，也要把 router 写成"接受 cfg 参数的纯函数"形态**（不是模块级单例从 import 拿 cfg），这样 v0.3 加 hot reload + 缓存时不动 router 内部。这是同类项目里"形态决定未来扩展成本"的典型杠杆点。

### 3.8 hermes 的 ContextVar 教训：router 不应共享全局可变状态

hermes 早期用环境变量传"当前消息属于哪个 platform / chat"，工具调用时从环境变量读取。asyncio 并发下消息 A 在 set 后还没读，消息 B 已经 set 覆盖，结果工具调用回到错误的 chat。

机制详解：修复方案是改用 task-local 上下文变量原语——每个并发任务有独立副本。每次入站调用前置位 5 个字段（platform、chat_id、user_id、thread_id、message_id），finally 块复位。整套修复触及约 150 行代码。

为什么会出错：原始设计假定"每条消息处理是同步的，环境变量设了立刻读完"，但 LLM call 引入异步等待，第一条消息在等待期间第二条已经进入并 set 同一个变量。这是典型的"全局可变状态遇到并发"事故。

tradeoff：task-local 比环境变量贵一点（per-task copy），但完全消除并发污染。代价是所有读环境变量的代码都要改成读 ContextVar——不能渐进迁移。

对 harvey 的产品含义：harvey 用 TypeScript Promise 链 + 结构化 closure 传递 inbound 上下文，天然不会有这类全局污染问题。但**警惕任何"全局 mutable 状态在并发 inbound 之间共享"的设计**——譬如把"current agent"塞到模块级变量、譬如用 process.env 传 sessionId、譬如在 transformContext hook 里 closure 一个外部 mutable 对象。spec §3.1.1 列出的"transformContext 是纯函数"不变量正是为了堵住这类隐患。router 自身也要保持纯函数性质：相同输入永远相同输出，不读全局、不写全局。一个 PM 可观测的具体征兆：如果工程师在 PR 描述里写"把 currentAgentId 提到模块顶层方便子模块读"，PM 在 review 时直接拒。这条规则 5 年后回看会比"用 ts 而不是 js"更重要——并发污染 bug 在用户视角下表现为"agent 偶尔回复错人"，复现概率随并发流量上升，到生产规模才暴露已经晚了。

### 3.9 启动期校验：spec 里的 typo 应该启动期 fail，不应 inbound 期 silent fallback

openclaw 用 schema 校验 config 结构，但 schema 不能表达"binding.agentId 必须存在于 agents.list 中"这类 cross-field 约束——这部分校验是启动 hook 手工做的。一旦 binding 写了不存在的 agentId，启动期立刻退出并打印"binding[2].agentId='codign' (typo) not found in agents.list"。

机制详解：cross-field 校验在 schema validate 通过后立即跑，遍历 bindings 数组检查每条的 agentId 是否在 agents id 集合里、检查 defaultAgentId 是否存在、检查同一 channel 下 accounts 是否声明。失败立即退出进程并写 host.log。

为什么这么设计：如果不在启动期拒绝 typo，inbound 期 router 走完所有 tier 都没匹配（agentId 错的 binding 永远命不到），fallback 到 default——表现是"消息进了错的 agent"，且日志里只有 matchedBy=default，看不出来真实意图是哪条 binding 配错了。这种 silent fallback 在用户视角下完全无感知，调试需要逐条对比 config 与 agents.list。

tradeoff：启动期严格校验意味着改 binding 后 reload 失败时整个 host 拒绝启动；但这正是用户期望的——hot reload 失败不应该让 router 沉默地降级。

对 harvey 的产品含义：必做。spec §7 已写"schema 校验失败立即退出"，但要扩展到 cross-field 校验：(a) bindings 里每条的 agentId 必须在 agents 列表里；(b) defaultAgentId 必须存在；(c) 同 channel 下 accountId 必须在 channels.<channel>.accounts 里声明。这三条用启动 hook 实现，不依赖 schema 内置能力。失败时打印的错误信息要包含"哪条 binding（数组下标 + agentId 字符串）+ 期望值（已知 agent ids 列表）"，让用户能直接 diff config 改正。

### 3.10 hermes 不做 router 的产品代价：长期看是"延迟做"不是"不做"

hermes 没有路由层这件事本身值得拆出来谈：hermes 的 session_key 字面量前缀是"agent : main : ..."而不是"main : ..."——这个"agent"前缀和"main"占位符就是 hermes 留给未来切到多 agent 的扩展位，但代码里至今写死。

机制详解：hermes 单 agent 形态把"用户能感知的 agent 切换"完全交给 prompt engineering——同一个 LLM 通过 system prompt 切风格，没有独立的 memory 域、没有独立的 session 边界、没有独立的 tool 集合。所有 platform 的所有 chat 共用一个 agent runtime，靠 session_key 把对话切片成不同的上下文窗口。

为什么这么设计：hermes 是个人开发者项目，作者自用为主，单人多 platform 的需求被"我用同一个 persona 在所有地方说话"覆盖了 90%，剩下 10% 通过 prompt 临时切换可以扛过去。少做一个模块的工程收益（router 是 router 类项目最复杂的部分之一）压过了产品收益。

tradeoff：当用户真的需要"工作群里的我和生活群里的我用不同 memory"时，hermes 必须先做出 router 才能继续。前缀字面量是承认"这个产品扩展位提前留好了，但今天还不到时候"。等到那时再做 router 的代价——所有 session 文件路径、所有 tool 调用上下文、所有 memory 读写都要追溯改造，比 day 1 就有 router 高 5-10 倍。

对 harvey 的产品含义：harvey 的产品定位**直接以多 agent 为前提**——多个独立人格 + 独立 memory + 独立 session 是产品本身，不是扩展位。这意味着 router 必须 day 1 就在，不能学 hermes 推迟。但也要从 hermes 学一条：**所有 (agentId, peer) 复合键必须从 day 1 全链路贯通**——session 文件路径、jsonl 行、memory 文件路径、reflection candidate 路径、tool 调用上下文都要带上 agentId 而不是把"current agent"放到任何全局状态里。这条不变量违反一次，将来想拆 agent 就要做 hermes 那种"翻所有路径"的迁移。

延伸推论：hermes 这个例子告诉 PM "推迟做 router" 是个负杠杆决策——表面上少做一个模块，实际是把成本推到未来 + 利息。harvey 的对偶决策是 §4.1 M5 必做项："（agentId, peer) 复合键全链路贯通"，本质就是"现在为 router 把所有下游接口形态打好"。即使 v0.1 阶段只跑 1 个 agent，所有下游接口签名也要写成接受 agentId 参数的形态，不能为了"v0.1 简单"省略。这是 hermes 教训直接落地到 harvey 的具体形式。

进一步推论：hermes 的 `agent:main:` 字面量前缀模式有借鉴价值——harvey 的 session 文件路径里也应该带"agent/<id>/"前缀（spec §1 已写），这是"提前为多 agent 留数据 layout"的版本。reflection candidate 路径同理（pending/<sessionId>-<ts>.md，sessionId 含 agentId）。这些路径形态一旦发布就是数据契约，发布前 PM 要确认，发布后改名等于数据迁移。

第三层推论，针对 PM 长期产品规划：hermes 的"延迟做"模式适合"产品定位允许不做"的场景；harvey 不是。但反过来，harvey 也存在某些"未来一定会做、但 v0.1 不做"的模块（譬如 §4.3 的 D1-D9 defer 列表）。PM 在拍 defer 决策时要参考 hermes 的教训——defer 不等于不做，要给 trigger 条件一个**可观测信号**（譬如 D2 缓存的 trigger "binding ≥ 100 且 P99 > 5ms"），否则 trigger 等于 PM 主观判断，再次重蹈"延迟到不可避免才做、做的时候痛苦"的覆辙。这条 §4.3 开头已经写明，hermes 这个例子是它的根因证据。

最后一层延伸：hermes 单 agent 形态意味着所有 platform 共用一份 memory + 一份 reflection 行为，"今天我学到的事"被无差别注入到所有 chat。harvey 多 agent 形态下 core/MEMORY.md 是跨 agent 共享层、agents/<id>/MEMORY.md 是单 agent 私有层——这个分层就是"主动放弃 hermes 的统一记忆"换"按身份隔离"。PM 要警惕的反模式是 v0.5 用户提"我想让 coding agent 知道我在 life agent 里说过的事" → 工程师顺手把 life 的 MEMORY.md 也喂进 coding 的 transformContext → 等于慢慢回到 hermes 的统一记忆。这种 drift 要在 spec §3.1.1 写死边界："cross-agent memory leak 是产品 anti-pattern"。

### 3.11 channel adapter 与 router 的契约：投影函数是路由正确性的隐性前提

openclaw 的 router 不直接读 telegram/discord/slack 原生消息对象，而是要求 channel adapter 先把消息投影成统一的 `ChannelMessage` 形态：channel 名、accountId、peer (kind+id)、parentPeer、guild/team、roles、attachments 等字段全部 normalize 后送进来。router 看到的永远是这个投影对象，不感知平台差异。

机制详解：投影函数是 channel adapter 的对外契约，每个 adapter 一个。telegram adapter 把 chat_type=private 投影成 peer.kind=direct，chat_type=supergroup 投影成 peer.kind=channel；discord adapter 把 dm 投影成 peer.kind=direct，guild text channel 投影成 peer.kind=channel + 同时填 guildId。peer.id 的命名空间约定是"<channelName>:<原生 id>"——避免不同 channel 的 peer.id 撞车（telegram 的 chat_id 123456 和 discord 的 channel_id 123456 不能视为同一 peer）。

为什么这么设计：如果 router 直接读原生消息对象，每加一个 channel 都要在 router 里加一段平台特定的判断分支——router 会膨胀成"if telegram { ... } else if discord { ... }"的巨型 switch。投影函数把"平台细节"和"分发逻辑"切开，router 是纯逻辑、adapter 是纯翻译。

tradeoff：投影函数的实现质量决定了 router 的判定质量。adapter 把 dm 错误地投影成 channel kind，会让 binding 在不同语义下错配；adapter 漏填 parentPeer，thread 里的消息永远不能继承父 channel 的 binding。openclaw 通过 adapter 单测固化每条投影规则，但跨 adapter 的一致性（譬如所有 dm 都该投影成 direct kind）只能靠人工评审。

对 harvey 的产品含义：必须照搬这个契约。harvey 的 lib/router 包不依赖任何 channel 包，channel adapter 在 app/channels 里实现 inbound 投影。peer.id 命名空间约定 v0.1 必须落定——telegram 是"tg:<chat_id>"，未来 discord 是"dc:<channel_id>"，飞书是"fs:<chat_id>"。这条命名空间一旦发布就是数据契约：用户的 session jsonl 文件路径、reflection candidate 文件名都用这个 id 拼成，改名等于丢历史数据。

延伸一条架构原则：harvey 的 lib / agent / app 三层包结构（CLAUDE.md "架构"段已写）的边界正是这种契约的工程实现——lib/router 不知道 telegram 存在，app/channels/telegram 不知道 router 内部数据结构，两者通过 ChannelMessage 类型契约通信。这种边界对 PM 的产品意义是"加新 channel 不用改 router"——v0.5 加 discord 时改 app/channels/discord 不动 lib/router，是个加速产品演化的杠杆点。CLAUDE.md 写的"lib 不知道 Pi 存在"就是这个原则的另一个面向。

PM 在 PR review 时的具体可观测信号：如果工程师在 lib/router 文件里 import 了任何 app/channels 或 packages/agent 的符号，PR 直接 reject——破坏了 router 纯逻辑性。反之 app/channels 可以 import lib/router 是允许的（下游消费上游契约）。这条规则可以用 ESLint import 规则或 nx boundary 工具自动 enforce，不依赖人工 review。

### 3.12 反向查询：出站消息时 agent 该用哪个 accountId / channel？

openclaw 的 router 不止做"消息进来分给哪个 agent"（forward）这件事，还做"agent 主动出站时挑哪个 accountId、哪个 channel"（reverse）。reverse 路径是个独立模块，输入是 (agentId, targetPeer)，输出是 (channel, accountId)——譬如 coding agent 想给"tg:user-123"发一条 reminder，reverse 查询告诉它该走 telegram channel 的 default account。

机制详解：reverse 查询遍历所有 binding，找出"agentId 匹配 + peer 匹配（含 wildcard 与省略）"的 candidates，按精确度排序（peer 精确 > 通配 > 省略），返回第一个的 (channel, accountId)。如果完全找不到，fallback 到 defaultAgentId 的 default account。openclaw 这部分有 16 个测试 case，覆盖了"agent 同时绑了多个 account、agent 只绑了 wildcard、目标 peer 没有显式 binding 但有 channel fallback"等组合。

为什么这么设计：企业场景里 agent 主动外发是常态——客服 agent 收到工单系统的 webhook 触发，需要主动 ping 用户；SRE agent 监控告警触发，需要找当事人。这时候 agent 知道"我要找谁"但不知道"该用哪个出口"，必须有 router 反查。

tradeoff：forward 与 reverse 共用一份 binding 数据，但语义不完全对称——一条 binding 写"peer=tg:user-123 → coding agent"是 forward 语义（这个 peer 的消息进 coding），但 reverse 时它也意味着"coding 想找这个 peer 该走 telegram"——这是 forward/reverse 互为对偶的隐式假设。如果用户只想配 forward 不想配 reverse，需要额外的 schema 字段标记，openclaw 没做这个区分，简单认为 binding 双向有效。

对 harvey 的产品含义：MVP 不需要。harvey 阶段 1-5 都是 user-initiated（用户先说话 agent 才回），没有 agent 主动外发场景；阶段 5 的 memory nudge 是 inbound 消息触发后挂载在 reply 上，不是真正的"无外部触发主动发"。defer 到 v0.3+ 用户提出"我希望 coding agent 每天早上发一条今日待办"这种需求时再做。**但保留 binding schema 的双向可用性**——不要在 schema 里加"forward only"字段，未来加 reverse 时不破契约。

预测 reverse 引入的时机：harvey v0.3+ 加 multi-account（同 channel 多 bot token）后，agent 主动发消息要决定用哪个账号。譬如用户配了 `accounts: { default: <token1>, business: <token2> }`，agent 决定给某个 peer 发 reminder 时该用哪个 token？反向查询给出答案。所以 reverse 的引入时机绑定 multi-account 落地，不是单独决策。

延伸一个 PM 视角的总结：forward 和 reverse 是路由的"双向投影"——forward 决定 inbound 进谁，reverse 决定 outbound 走哪。openclaw 把它们做成共用 binding 数据 + 两套查询函数；hermes 不需要 reverse（单 agent 没有"挑账号"问题）；harvey 现在不需要但要为它留位。在产品语义上，binding 一旦写出"agent X 服务 peer Y"，其反向"agent X 找 peer Y 时该走 Y 所在 channel"是天然成立的，所以共用数据是合理的产品契约。

### 3.13 binding schema 的 forward-compat 设计：可选字段是产品扩展位

openclaw 的 binding schema 大部分字段是可选的——roles 可选、guildId 可选、teamId 可选、accountId 可选（缺省字面量"default"）、parentPeer 可选。schema 校验阶段不要求这些字段必填，运行时按"字段存在 vs 字段缺失"分支。

机制详解：可选字段在 schema 里用 `Type.Optional(...)` 标记，反序列化后是 `field?: T` 形态。匹配阶段检查 `if (binding.roles && binding.roles.length > 0) { ... }`——字段缺失走"无约束"分支，字段存在走"约束生效"分支。这种"可选 = 不约束"的语义是 router schema 演化的关键：v0.1 的 binding 不写 roles 字段，到 v0.5 加 roles 维度时既有 binding 自动落到"无 role 约束"分支，向后兼容。

为什么这么设计：schema 字段必填会让"加新维度"成为破坏性变更——既有用户的 config 全部失效，必须手动补字段。可选字段把"加新维度"降级为"既有 binding 不需要改、新 binding 可以选用"。openclaw 在 1.x → 2.x 加 thread parent 时正是用这个机制实现零迁移。

tradeoff：可选字段太多会让 binding schema 看起来"什么都可以省"，新人读 spec 时不清楚哪些字段是必需的、哪些是可选的，需要文档辅助说明每个字段的"缺省语义"。openclaw 通过 schema 旁边的注释 + 一份 binding 字段语义表解决这个问题。

对 harvey 的产品含义：harvey 的 binding schema v0.1 必填字段应该最小化——agentId 必填，channel 必填，accountId 可选（缺省 default），peer 可选（缺省 = 该 channel/account 全部命中）。其他维度（guildId、roles、parentPeer）v0.1 不在 schema 里出现，v0.5 加 discord 时再扩。**关键约束：可选字段一旦在 v0.x 引入就不能改成必填**——必填会让所有旧 binding 失效。所以 v0.1 决策每个字段是必填还是可选时，要按"未来 5 年是否一直必填"来选。

补一个反向例子：openclaw 早期把 accountId 设为必填，每条 binding 都要显式写 default，结果用户反馈"为什么我必须写一个我都不理解的字段"——这是个直接的 UX 痛点。后来改成可选 + 缺省 default，老 binding 兼容，新 binding 可省。harvey 不要重复这个错误：v0.1 直接把 accountId 设为可选，缺省值为字面量 default。一个字段是必填还是可选决定了用户写 binding 的 ergonomics，是产品决策不是 schema 细节。

### 3.14 测试金字塔：normalize 函数族的单测密度决定 router 长期稳定性

openclaw 的 router 测试分布是反金字塔的：normalize 函数族单测约 40 case（accountId 一个文件就 16 个），主算法集成测试约 20 case，反向查询另有 16 case，加上架构防腐测试约 5 case。normalize 单测多到看起来过度，但这是有意为之。

机制详解：normalize 函数族测试覆盖每个边界——空字符串、全空白、首字符非法、超长截断、原型污染键、非字符串类型、null/undefined。每个边界一个独立 test，失败信息直接指向该字段的具体规则。集成测试只覆盖 happy path + 主要 fallback 路径，因为 normalize 一旦保对，主算法的逻辑分支就少很多。

为什么这么设计：router 类组件的 bug 90% 出在 normalize 的边界——用户写了一个奇怪的 accountId（带 emoji、带尾空格、纯数字字符串），normalize 行为不一致就会引发"明明字段长得一样但匹配不上"的玄学问题。把测试压力前移到 normalize 层，集成测试只验证"normalize 对了主算法就对"，比反过来效率高很多。

tradeoff：normalize 单测多意味着加新字段时测试工作量大——加一个 roleId normalize 函数要写 5-10 个 case；但这个工作量是一次性的，且测试本身就是产品规则的可执行文档（"accountId 接受什么、拒绝什么"看 test 文件最快）。

对 harvey 的产品含义：阶段 3 测试 plan 必须**明确每个 normalize 函数的 case 数下限**——每个函数 ≥ 5 case（empty / whitespace / illegal char / overlong / valid happy path）。集成测试 ≥ 12 case 是底线，但 normalize 单测应该到 25-30 case 才算覆盖到位。这是阶段 3 验收的隐性 gate，spec §9 已写"先列 test case 再写代码"，但没明示密度——PM 在 review 阶段 3 plan 时要把这个数字写死。

进一步落地建议：测试用例的命名应该按"输入特征 + 期望行为"两段式命名（譬如 `accountId / overlong / truncated to 63 chars`），而不是按"测试 1 / 测试 2"这种数字命名。这样 CI 失败时一眼能看出哪个语义规则被违反，不需要去读测试代码。openclaw 的 normalize 测试就是这个风格，可以直接抄命名约定（虽然不抄实现）。这是个微小的 ergonomic 决策，但对维护期的 debugger 价值大。

附带一个 PM 评审 plan 时的 checklist：(a) router 主算法 case ≥ 12？(b) normalize 函数族每个 ≥ 5 case？(c) cross-field 校验 case ≥ 2（一条 binding agentId typo + 一条 defaultAgentId typo）？(d) drop 路径 case 验证 host warn log 的字段完整性？(e) M5 (agentId, peer) 复合键穿透测试用 stub 验证下游签名？5 项不全 reject plan。

---

## 4. 对 harvey 的产品决策建议

### 4.0 建议清单总览

下面 6 条 must、3 条 nice、7 条 defer、3 条主动不做。决策原则：

- **must**：违反任一条都会在 v0.2+ 触发"重写 router 或重写下游"级别的代价，或者在 v0.1 就让用户感知到"产品不靠谱"
- **nice**：不做 v0.1 能跑，但 v0.3+ 补的成本 ≥ v0.1 一次写对的 5 倍
- **defer**：v0.1 用不到，且 trigger 条件清晰可测，不是"等用户喊了再说"
- **主动不做**：明确切掉某类用户场景的能力，且这个场景对个人用户零价值

PM 在 v0.1 plan review 阶段对照这份清单，每条说"接受"或"挑战"。挑战必须给替代方案（譬如挑战 M3 显式数组结构 → 提议 if-else 嵌套）+ 替代方案的未来扩展成本估算。无替代方案的挑战不接受。

### 4.1 v0.1 必做

**M1. normalize-first 函数族 + 启动期预 normalize 一次**

- **用户/产品影响**：用户写 config 时 channel 名大小写不一致、accountId 带空格、peer.id 抄成数字——这些都是高频低意识错误。如果不在 router 入口做统一 normalize，每条 binding 的字面量比较都会失败，用户只能感知到"binding 看起来对但路由没生效"，且日志里没有 root cause 信号（matchedBy 只能告诉你最终命中了什么，不能告诉你"为什么 X binding 没命中"）。机制上是把 5 个 normalize 函数（channelId、accountId、peerKind、peerId、roles）集中放一个文件，binding 在装载期预 normalize 一次，inbound 在 router 入口 normalize 一次。失败的 binding 装载期跳过并 warn log，inbound 字段失败时整条 inbound 走 default fallback。
- **工程量级**：小（5 个 normalize 函数 + 1 个 binding 装载预处理 hook，总改动约 80 行）。
- **优先级**：v0.1 must。
- **不做的代价**：用户加的每条 binding 都有约 50% 概率因为大小写/空格不生效；user-facing 表现是"我配了 binding 怎么没用"，且没有任何日志线索能让用户自查。这是产品级 trust 杀手，不是性能问题——用户会推断 harvey 这个产品不靠谱，而不会推断"我可能写错了"。
- **决策杠杆**：normalize 函数族的 5 个细分（channelId / accountId / peerKind / peerId / roles）每个都要单独写，集中在一个文件。如果工程师提议"按需 normalize"（每个 tier 自己处理大小写），PM 直接拒——分散 normalize 是 router 类组件最常见的"看起来灵活实际成隐性 bug 源"反模式，openclaw 早期踩过这个坑后才集中。

**M2. matchedBy 标签 + drop/warn log 字段标准化**

- **用户/产品影响**：当用户问"为什么这条消息没进 coding agent"时，matchedBy 是唯一答案。harvey 的 4 个标签——peer / account / channel / default + 特殊的 drop——把 router 的判定结论拍平成一行 log。drop 标签触发时 host 必须 warn log，并打印完整 inbound（channel、accountId、peer），让用户看一眼就能定位"我没给 default agent 配 binding"或"我 peer.id 抄错了"。机制上是 router 返回值带一个枚举字段，host 在调度前判断该字段决定 log 级别。
- **工程量级**：小（router 返回值加一个 enum 字段，host 加一段 log 路由，总改动约 30 行）。
- **优先级**：v0.1 must。
- **不做的代价**：路由错配是 router 类组件最难调的 bug，没有 matchedBy 工程师只能复刻整个 inbound 状态机；用户更糟——只能看到"bot 没反应"或"bot 进了错 agent"，不知道是 binding 错还是 default 没配。把 root cause 后置到调试阶段会把每条工单的解决时间从 5 分钟拉到 30 分钟。
- **决策杠杆**：4 个 enum 字符串不是工程师内部命名，是 PM 写进 spec 的契约（见 §5 G）。PM 在 review M2 实现 PR 时要确认这 4 个字符串与 spec §3.5 一致，否则上线后改名等于破坏历史 log 与潜在的告警规则。

**M3. tier list 显式数组 + iterator 主循环**

- **用户/产品影响**：直接的用户影响为零（这是工程结构决策）。但间接影响是 v0.3+ 加新维度（thread parent、ChatType 兼容、role 约束）的成本——如果 v0.1 写成三层 if-else 嵌套，v0.3 加 thread parent 要重写整个匹配函数；写成显式数组则是 push 一个对象到数组中间。机制上是每个 tier 一个对象（matchedBy 标签 + candidates 数组 + predicate），主循环遍历这个数组、第一个命中即返回。
- **工程量级**：小（结构差异，3 tier 写成 if-else 与写成数组代码量相当）。
- **优先级**：v0.1 must。
- **不做的代价**：v0.3 加新维度时被迫重写主循环 + 重新过测试，2-3 人天 vs 数组结构下半天。早期成本相同，晚期成本差异 5-10 倍——这是 PM 在 v0.1 用 5 分钟评审就能锁住的杠杆。
- **决策杠杆**：这是个"形态决定未来"决策。判断标准不是"v0.1 是不是过度设计"，而是"v0.3 加 thread parent / wildcard / role 时算法骨架是否要动"。形态选对，新维度等于配置变更；形态选错，新维度等于 router 重写。

**M4. 启动期 cross-field 校验**

- **用户/产品影响**：用户改 config 后重启 harvey，如果某条 binding 的 agentId 拼错（譬如把 coding 写成 codign），host 应该立即退出并打印"binding[2].agentId='codign' not found in agents.list (known: coding, life, default)"——而不是启动成功，inbound 时 silent fallback 到 default。silent fallback 对用户来说完全无感知，他会以为 binding 生效但 agent 行为异常，调试方向被引偏。机制上是 schema validate 通过后立刻跑一段手工校验，遍历 bindings 检查 agentId / defaultAgentId / accountId 三个字段在对应集合里存在。
- **工程量级**：小（一段约 40 行的校验函数，跑在 doctor 与 host 启动两处）。
- **优先级**：v0.1 must。
- **不做的代价**：每次用户改 config 拼错都会引发一轮"为什么不生效"的诊断；harvey doctor 命令不能在启动前发现这类问题（因为只校验 schema 不校验跨字段引用），用户需要实际发消息才能发现错配。
- **决策杠杆**：harvey doctor 命令是用户的"自检入口"，spec §6 列出的 doctor 输出必须包含 cross-field 校验结果。如果 doctor 通过但 host 启动时 cross-field 失败，等于 doctor 失职；反之亦然。两者必须共享同一段校验代码（不允许两份独立实现），否则会出现 doctor 报 OK 但 host 起不来的诡异情况。

**M5. (agentId, peer) 复合键全链路贯通**

- **用户/产品影响**：harvey 的产品定位是多 agent，意味着 session 文件路径、jsonl 行、memory 文件路径、reflection candidate 路径、tool 调用上下文都要带 agentId。如果哪一处偷懒把 agentId 写成"current agent"模块变量或函数 closure，并发 inbound 时（用户在两个 agent 同时收消息）会发生 hermes 早期那种 env 变量被覆盖的事故——一个 agent 的 tool 调用回到另一个 agent 的 session。机制上是 router 输出 (agentId, peer) 后所有下游模块都接收这个二元组作为参数，不允许任何模块从全局/单例/process.env 读 agentId。具体落地点：session 模块的 append/load 函数签名都接受 (agentId, peer)；memory 模块的 transformContext hook 接受 agentId 作为 closure 参数；reflection 任务在 enqueue 时把 agentId 打进 task payload；tool 调用上下文（Pi 的 transformContext）通过 closure 注入 agentId 而不是从全局拿。
- **工程量级**：中（贯穿 session、memory、reflection、tool 几个模块的接口签名）。
- **优先级**：v0.1 must（day 1 不做后期改造成本 10 倍）。
- **不做的代价**：v0.2 加第二个 agent 时所有需要 agentId 的下游模块都要追溯加参数，触发大面积 refactor + 测试 + 风险——hermes 现在不敢做 router 主要是因为这条没贯通。即使 v0.1 实际只跑 1 个 agent（spec 阶段 1 单 agent + telegram），接口形态也必须是 (agentId, peer) 元组，不能为了"v0.1 简单"而省略 agentId 参数。

**M6. peer.id 命名空间约定（"<channel>:<原生 id>"）**

- **用户/产品影响**：直接零（用户不会手抄 peer.id，都是从 telegram 转发过来）。但间接影响是 v0.5 加 discord 时的数据安全——如果 v0.1 没有命名空间，telegram 的 chat_id 123456 和 discord 的 channel_id 123456 在 router 看来是同一个 peer，binding 错配的概率随 channel 数量平方增长。机制上是 channel adapter 在 inbound 投影时把原生 id 拼接 channel 前缀，router 全程只看拼接后的字符串。session jsonl 文件名、reflection candidate 文件名也都用这个拼接 id，是数据契约。
- **工程量级**：极小（adapter 投影函数加一行字符串拼接，router 只认拼接后的）。
- **优先级**：v0.1 must。
- **不做的代价**：v0.5 加第二个 channel 时所有历史 session 文件路径都要迁移（加前缀），且迁移期间用户的 reply 可能找不到 session（path 不一致）。这是个 day 1 决策、晚做就是数据迁移噩梦的典型。
- **决策杠杆**：v0.1 只有 telegram 一个 channel，PM 第一反应可能是"加前缀没意义反正只有一个"；正确反应是"前缀就是为多 channel 准备的，第一个 channel 不加，第二个加，所有历史数据要迁移"。命名空间约定的价值在于"提前付一份免费税"，不是优化当下。

### 4.2 v0.1 可做可不做

**N1. order 索引 + stable merge**

- **用户/产品影响**：spec §4 写"同优先级按 config 数组顺序在前者胜"。3 条 binding 时用户大概率不会重排顺序也感知不到差异；binding ≥ 5 后会出现"我把 A binding 移到 B 之前路由就变了"——这是 spec 承诺的产品契约。机制上是 binding 装载时打 0-based order 索引，每个 tier 的 candidates 数组按 order 升序排序，find 返回 order 最小的命中。
- **工程量级**：小（binding 装载期加一个 forEach 打 order，tier candidates 排序，总改动约 20 行）。
- **优先级**：v0.1 nice。理由：v0.1 实际 binding 数 1-2 条用不到，但写法决定 v0.3 的 deterministic——TypeScript 默认 array.find 按数组顺序遍历，只要 candidates 数组本身按 order 排序，这条契约就自动成立；不写的话 v0.3 引入 (channel, accountId) 桶切分后 candidates 顺序与 config 顺序解耦，需要补 stable merge。
- **不做的代价**：v0.3 桶切分后用户重排 config 路由不变（候选数组的顺序由桶切分顺序决定）——用户感知是"我改 config 没效果"，工程师感知是"哪个桶的顺序决定的得 trace 三层"。可以 v0.3 补，但补的成本比 v0.1 一次写对高约 5 倍。

**N2. PeerConstraint 三态枚举（none / valid / invalid）**

- **用户/产品影响**：直接零。间接影响是 v0.3+ 加 wildcard 时的扩展性——如果 v0.1 用"peer 字段可有可无"的简单建模，v0.3 加 wildcard 要把 peer 字段扩展成 union；用三态枚举则加一个 wildcard-kind 状态不破坏既有调用方。机制上是 normalize 阶段把 peer 字段映射到 enum 之一，匹配阶段按 state 分派。
- **工程量级**：小（多写一个 type alias + 几行 dispatch 代码）。
- **优先级**：v0.1 nice。
- **不做的代价**：v0.3 加 wildcard 时要把 peer 字段类型从二元结构改成 union，所有用 peer 的地方都要适配——工作量约半天。

**N3. router 出口耗时 log（>1ms warn）**

- **用户/产品影响**：直接零。间接影响是早期发现 binding 数膨胀的预警——v0.1 binding 数 < 20 时每次 < 0.1ms，warn 永远不会触发；当用户 binding 数突破 100 后第一次警告出现，PM 知道该考虑加缓存了。机制上是 router 入口取 hrtime，出口 diff 一下，超过阈值打 warn log。
- **工程量级**：小（5 行）。
- **优先级**：v0.1 nice（成本几乎为零，不做也行但有它就是装了个免费雷达）。
- **不做的代价**：缓存的 trigger 条件失去观测信号，要等用户报告"bot 反应慢了"才能介入——介入时已经晚了。
- **决策杠杆**：N3 是 D2 router 缓存的 trigger 信号源，二者绑定决策。如果 PM 决定"v0.2+ 永不加缓存"（譬如 harvey 永远是单人产品 binding 数有上限），那 N3 也可以省。但只要 D2 在 defer 列表里，N3 就值得 v0.1 装上。

**N4. binding schema 必填字段最小化（agentId + channel）**

- **用户/产品影响**：直接的用户影响是 binding 写法可以省字段——`{ agentId: "coding", channel: "telegram" }` 是合法的 binding，意思是"telegram 上所有 default account 的所有 peer 默认进 coding"。这种简洁写法对单 agent 用户友好；对多 agent 用户来说，"省略字段 = 通配 fallback" 的直觉一致性是产品契约。机制上是 binding schema 的 accountId / peer 字段标 optional，匹配阶段按"字段缺失走兜底层、字段存在走精确层"分支。
- **工程量级**：极小（schema 字段标 optional，匹配阶段已经是按字段存在 vs 缺失分支）。
- **优先级**：v0.1 nice。理由：v0.1 用户可能习惯把所有字段都写全，但 v0.3+ 加 binding 数后简洁写法的价值显现。早期建立"省略 = 通配"的产品语义，避免 v0.5 加 wildcard 时与"显式星号"语义冲突（见 §3.3）。
- **不做的代价**：accountId 必填后用户每条 binding 都重复写 `accountId: "default"`——是噪声且容易误解为"必须显式声明 account"。如果 v0.5 想引入星号通配（譬如 `accountId: "*"`），与必填语义冲突要做 schema 迁移。

### 4.3 v0.2+ defer

每条 defer 项后面的 trigger 条件是"什么信号出现就要做"，不是"等用户喊"。PM 在 v0.2 release plan 里要把这些 trigger 条件做成**可观测指标**——譬如 D2 缓存的 trigger 是 "binding ≥ 100 且 P99 > 5ms"，那就要保证 N3 耗时 log + binding 数 metric 都在 telemetry 里能查到，否则 trigger 条件等于 PM 的主观判断。

**D1. order 索引（如未在 v0.1 做）— trigger：用户 binding ≥ 5 条且报告"我重排 config 没效果"。**

**D2. router 缓存 — trigger：实际 binding ≥ 100 条且 P99 路由耗时 > 5ms。**v0.1 不做，但保留 router 出口耗时 log（N3）作为雷达。

**D3. ChatType 兼容（group ↔ channel）— trigger：加第二个 channel adapter（discord 或飞书）时同步落地。**MVP 仅 telegram dm，没有 group，没有 channel ChatType 出现。

**D4. thread parent inheritance — trigger：用户在 telegram supergroup forum topic 里反映 binding 不生效，或加 slack/discord 适配器时。**MVP 阶段 6 telegram 仅做 dm，不接 forum topic。

**D5. wildcard peer — trigger：multi-account（同 channel 多 bot token）落地后，用户要求"该 account 所有 dm 默认 agent X"。**v0.1 用"省略字段"等价表达。

**D6. router 反向查询（"agent X 出站发消息挑哪个 accountId"）— trigger：multi-account 后 agent 主动发 reminder 这类需求。**MVP telegram 单 token，accountId 永远是 default，反向查询等价于常量。

**D7. binding hot reload — trigger：用户 binding 数 ≥ 30 且报告"重启 harvey 中断会话太频繁"。**v0.1 纯启动期加载，改 binding 必须重启。

**D8. matchedBy verbose log 模式 — trigger：用户报告"binding 配了不知道为什么没命中"且单纯靠 matchedBy 标签无法定位（譬如同 channel 多 binding 互相遮蔽）。**v0.1 只输出最终 matchedBy；verbose 模式按 binding 输出每条不命中的原因（譬如"binding[2] 因为 peer.kind 不符 skip"）。复用 openclaw 的"verbose 时绕过缓存"模式。

**D9. binding alias / 命名 — trigger：用户 binding 数 ≥ 20 且 log 里 `binding[7]` 这种数字下标不易识别。**v0.1 binding 用数组下标作为 log 引用；v0.3+ 给 binding 加可选 `name` 字段，log 里输出 `binding["work-coding"]` 而非 `binding[7]`。这是个 UX 小改进，但对 debug 工单效率影响明显。

### 4.4 主动不做（含产品代价）

"主动不做"和"defer"的区别在于 trigger 条件：defer 的 trigger 出现就会做，主动不做没有 trigger，永远不做。对 PM 来说"主动不做"是个负空间决策——明确切掉一类用户场景，换简洁与产品定位锐利。每条主动不做都附带"永久切掉的场景"清单，这是产品定位的负向声明。


**X1. runtime 动态绑定（斜杠命令绑定 agent + 持久化 SessionBindingRecord）**

- 产品代价：用户不能在会话里临时切换 agent。"我在生活群里突然想让 coding agent 帮我看一段代码"这类场景需要新建一个 peer 或改 config 重启。harvey 的产品定位是"个人 agent，绑定关系是慢速决策"——用户偶尔切 agent 不应该是常态，所以这个代价可接受。
- 永久切掉的场景：会话期临时 delegate / spawn 子 agent / fork 上下文这类企业级流程。

**X2. guild / team / role 三个匹配维度**

- 产品代价：如果未来加 discord，"该服务器的 owner 才能召唤 agent"这类细粒度权限不可表达——harvey 用 channel 层 allowlist（spec §9）做 binary 准入，过了就无差别使用。
- 永久切掉的场景：企业多角色权限模型。harvey 是个人产品，这个代价对终端用户零影响。

**X3. dual sessionKey（main + per-peer 双键）**

- 产品代价：openclaw 的 dmScope 配置允许"该 channel 所有 dm 共享一个 session"——这对企业客服场景有用（一个 agent 看全局上下文）。harvey 一律 per-peer 隔离，不同 peer 的 session 完全独立。
- 永久切掉的场景：跨 peer 共享 session。harvey 个人场景下 peer 数有限，每个 peer 独立 session 反而更符合"我在 X 群和 X 是不同对话"的直觉。

**X4. multi-channel 跨平台共享 session（同一用户在 telegram 和 discord 共用 session）**

- 产品代价：用户即使在 telegram 和 discord 都用同一个 agent，session 也是分离的——telegram 上聊到一半切到 discord 不能续上下文。openclaw 默认也分离，但有显式配置项允许跨 channel 合并 session（用户身份认证后视为同一 session）。harvey 不做。
- 永久切掉的场景：跨平台 session 续接。理由：harvey 没有用户身份认证体系（peer = (channel, id) 二元组就是 identity），跨 channel 合并需要引入 identity provider，复杂度跳一档。如果将来真的要做，应该作为 v1.0 大改动而不是 v0.x 增量。

**X5. binding 的条件断言（譬如"包含某关键词的消息才走该 binding"）**

- 产品代价：openclaw 没做这个，但企业客服类产品常见——譬如"消息含'退款'走客服 agent，含'报错'走 SRE agent"。harvey 的 binding 只看 (channel, accountId, peer)，不看消息内容。
- 永久切掉的场景：消息内容驱动的路由。harvey 用 agent 内部的 reflection / sub-agent dispatch 模式承接（agent 自己根据消息内容决定调谁），不在 router 层做。这是个清晰的责任分层——router 决定 identity，agent 内部决定 capability。混合在一起会让 router 膨胀、且与 agent 自治原则冲突。

---

## 5. 待 PM 拍板的开放问题

### A. accountId 在 harvey 模型里有什么意义？是否缩成两层？

- **现状**：spec §4 与 CLAUDE.md 都写 router 三层 = peer 精确 > accountId 精确 > 仅 channel。但 spec 的 telegram config 示例只有 accounts.default 单账号，阶段 3 验收"两个 peer 路由到不同 agent"也只用单 account。
- **选 A：保留三层，accountId 现阶段冗余**：好处是 router 接口对 v0.3+ multi-account 友好（加 accounts.business bot 时不动算法、不破 binding schema）；坏处是当前 binding 写 `accountId: "default"` 是噪声，用户每条都重复一次。
- **选 B：缩成两层（peer > channel），accountId 进 channel 命名空间**：把 multi-account 表达为"channel = telegram-business"这种带后缀的 channel 名。好处是 binding schema 更扁平、用户少打一个字段；坏处是 channel 名变成"channel + account"的合成体，未来加 discord-server-A、discord-server-B 时 channel 名爆炸，且与 hermes 的 platform 概念语义偏离。
- **选 C：accountId 字段保留但 v0.1 不当作 tier**：保留 schema 字段但 router 只走 peer > channel 两层，accountId 仅用于"出站发消息时挑哪个 token"。好处是简化 router；坏处是 binding 字段语义分裂（同一字段在 inbound / outbound 含义不同）。
- **作者倾向**：A。理由：spec 已经写了，更改 spec 引发的连锁修改（doctor 校验、log 字段、测试 fixture）成本不小；router 是 stable 接口，多一档代码不复杂；future me 加 multi-account 时不动算法。
- **追加考量**：CLAUDE.md "架构"段已经写了 router 优先级 = peer 精确 > accountId 精确 > 仅 channel 匹配，与 spec §4 一致。这是个约束 PM 决策的隐性事实——如果选 B 缩成两层，CLAUDE.md 也要同步改，连带影响所有未来 sub-agent 读 CLAUDE.md 的行为。这条 lock-in 不是技术 lock-in，是文档 lock-in。倾向 A 的另一个论据。

### B. slash 命令的路由是否走 router？fallback 不到时反馈机制？

- **现状**：spec §3.5 写"slash 命令仍走 router，作用在该 peer 绑定的 agent"，但 spec §6.1 列的 /new /rename /undo 没说"如果 peer 没有 binding 怎么办"。
- **选 A：slash 命令走 fallback 链（与普通消息一致），fallback 不到时静默 drop**：好处是行为一致性强；坏处是用户敲 /help 在未配 binding 的 peer 收不到任何反馈，会以为命令坏了。
- **选 B：slash 命令走 fallback 链，fallback 不到时 channel 回复"no agent bound to this chat"**：好处是用户有反馈；坏处是 router 需要区分"普通消息 drop"和"slash drop"两种语义，channel 层多一个分支。
- **选 C：slash 命令绕过 router，直接路由到 defaultAgentId（即使没 binding）**：好处是 slash 命令永远可用，等于"系统级命令"语义；坏处是 slash 与普通消息行为不一致——同一 peer 普通消息进 agent A、slash 进 default agent 让用户困惑。
- **作者倾向**：B。理由：slash 是用户主动触发的命令，对反馈敏感度比普通消息高；静默 drop 对 trust 杀伤大于一致性收益；channel 层加一个分支成本可控。
- **追加考量**：B 与 C 在用户体感上的区别是 C 让 slash 行为脱离 router 心智模型（"slash 命令永远工作即使没 binding"），B 保持 slash 与普通消息行为一致只是反馈方式不同。从产品定位角度，harvey 的 slash 命令是"会话级管理"（/new /rename /undo 都作用在当前会话），定义上就依赖 binding 提供的 (agent, peer) 上下文——没有 binding 的 peer 上敲 /new 没有"该新建哪个 agent 的 session"的答案，强行让它工作会引发更深的歧义。所以 B 在产品语义上更自洽。

### C. drop 在 telegram 上的体感：静默还是回话？

- **现状**：spec §7 写"无 binding 也无 default → drop+warn log"，但没规定 channel 层是否给用户反馈。
- **选 A：完全静默 drop**：与 hermes 一致行为。好处是不被滥用为 echo bot；坏处是用户加新群忘配 binding 时 bot 完全无响应，用户怀疑 bot 挂了。
- **选 B：drop 时 channel 回一句固定文案，譬如"no agent configured for this chat (admin: check ~/.harvey-agent/config.json bindings)"**：好处是用户立刻知道是配置问题；坏处是如果有人恶意把 bot 拉到陌生群，bot 会持续刷文案。
- **选 C：drop 时回固定文案，但 per-peer 节流（同 peer 60s 内只回一次）**：折中。好处是用户初次加群有反馈，恶意刷不起来；坏处是节流状态机要持久化（重启后是否清零）。
- **作者倾向**：C。理由：harvey 是个人产品，恶意拉群场景概率极低；首次反馈对用户体感价值高；节流用进程内 Map 即可，不持久化（重启清零的代价是用户重启 harvey 后第一次会再看一遍文案，可接受）。
- **追加考量**：节流文案的措辞要让用户 actionable——"no agent configured for this chat" 远不如 "this chat has no binding in ~/.harvey-agent/config.json (peer: tg:<id>); add a binding or set defaultAgentId" 有效。反馈文案的设计本身是个 PM 决策，不是工程文案——错的反馈文案会让用户走错调试方向。

### D. binding hot reload 是否做？

- **现状**：spec 没明确写 binding 是启动期一次性加载，还是支持 SIGHUP 或文件 watch reload。CLAUDE.md 只写 router 优先级。
- **选 A：纯启动期加载，改 binding 必须重启 host**：好处是 cfg 引用不可变，缓存与并发隔离都简单；坏处是用户每次改 binding 都要重启，断 telegram 连接、丢正在处理的消息。
- **选 B：SIGHUP 触发 reload，原子替换 cfg 引用**：好处是改 binding 不重启；坏处是要保证"正在处理的 inbound 用旧 cfg、新进入的 inbound 用新 cfg"——TypeScript closure 天然支持，但需要把 router 写成接受 cfg 参数的纯函数（不是模块级单例）。
- **选 C：文件 watch + debounce reload**：好处是用户改 config 文件立即生效；坏处是 fs.watch 在 macOS 不可靠，需要 polling fallback；且 debounce 期间用户可能误以为已生效。
- **作者倾向**：A v0.1，B v0.3。理由：v0.1 binding 改动频率低（用户加 binding 后通常稳定数周）；重启代价是几秒断连，对个人产品可接受；v0.3 后用户 binding 数增加才有 hot reload 价值。
- **追加考量**：v0.3 加 hot reload 时的隐性前提是 router 已经写成"接受 cfg 参数的纯函数"——如果 v0.1 把 cfg 当模块级单例 import，v0.3 加 reload 要先重写 router 形态。所以 v0.1 即使不做 hot reload，**router 函数签名也要写成接受 cfg 参数**，不为了简洁省略。这条是 §3.7 缓存讨论里已经提到的"形态决定未来"原则的另一个具体落地点。

### E. router 测试用例最少应覆盖哪几条？

- **现状**：CLAUDE.md "实施阶段"写"每阶段：先列 test case，再写代码"，但没指定 router 最低覆盖。
- **选 A：仅 happy path（3 tier 各一条）**：3 case，覆盖率低但足够 smoke。
- **选 B：happy + 主要 edge（normalize 大小写、order 同层裁决、空 peer trim）**：≥ 8 case。
- **选 C：happy + edge + fallback + error（含 cross-field 校验失败、binding 全 normalize 失败、order 边界）**：≥ 12 case。
- **作者倾向**：C。理由：router 是 stable 接口，bug 进了上层难调；阶段 3 plan 里 spec 已要求"先列 test case 再写代码"，多写 4 个 case 不到 1 小时；少写代价是后续 silent 错配难定位。
- **追加考量**：12 case 是底线，§6.4 已经列出具体骨架。如果工程师写 plan 只列了 8 case 就开始写代码，PM 在 plan review 时直接退回——这种"省测试"早期感觉不到代价，半年后 router 加新维度时回来补测试比一次写到位贵 3 倍（要先逆向猜原作者意图）。

### F. peer.id 命名空间约定写在 spec 哪一节？

- **现状**：M6 必做项把 peer.id 命名空间约定（"tg:<chat_id>"）锁死，但 spec 现有版本没有显式条目。这是个数据契约，发布后改名等于丢历史 session。
- **选 A：写在 spec §3.1（router 入口契约）**：好处是和 router 行为放在一起，工程师写 channel adapter 时会看到；坏处是 spec §3.1 是 router 设计，把 channel adapter 的责任写进去稍显错位。
- **选 B：单独开 spec §3.6 "channel adapter 投影契约"**：好处是责任清晰，未来加 discord/飞书 时直接对照该节列前缀；坏处是 spec 章节多一节。
- **选 C：写在 docs/reference/peer-id-namespace.md 单独 reference 文档**：好处是给非 spec 读者也好查；坏处是 spec 与 reference 双份维护。
- **作者倾向**：B。理由：channel adapter 投影是个独立责任面，未来一定会扩，单独章节是合理的演化方向；reference 文档可以从 spec §3.6 链过去，不需要分裂内容。

### G. router 的可观测信号：除了 matchedBy 还要打哪些 metric？

- **现状**：M2 必做项把 matchedBy 标签 + 完整 inbound 写进 host log，但 spec 没规定 metric（数值化指标，譬如 router 调用计数、binding 数、耗时分布）。N3 nice 项打了耗时 log，但单点 log 不能聚合。
- **选 A：v0.1 只打 log，不做 metric**：好处是简单；坏处是 D2 缓存 trigger（"binding ≥ 100 且 P99 > 5ms"）失去观测信号，PM 只能凭直觉拍板。
- **选 B：v0.1 加 5 个核心 metric——router 调用次数、binding 数、平均/P99 耗时、drop 率、按 matchedBy 拆分的命中分布**：好处是 v0.2+ defer 决策有数据依据；坏处是要引入 metric 库（或自己用计数器）+ 输出位置（stdout、文件、prometheus）也要决策。
- **选 C：复用 host.log 自己 grep + awk 算 metric**：好处是零新依赖；坏处是 P99 这种统计指标 grep 算不准（需要采样器），且 log 格式一旦变 grep 脚本就坏。
- **作者倾向**：A v0.1，B v0.3。理由：v0.1 binding < 20、流量 < 1 msg/s，metric 还没价值；v0.3 binding 数和流量上来后再加。**但 v0.1 必须保证 log 格式机器可解析**（譬如 JSON 一行一条），这样 v0.3 加 metric 时可以从历史 log 里 backfill 数据。

### H. matchedBy enum 字符串是否进 spec 作为契约？

- **现状**：M2 必做项把 matchedBy 写进了 host log，但 enum 字符串"peer / account / channel / default / drop"是否写进 spec 没明确。
- **选 A：写进 spec §3.5 作为产品契约**：好处是后续改名要走 spec 修订流程，不会无意中破坏历史 log 解析脚本；坏处是 spec 文档变长一点。
- **选 B：只写在代码注释里，字符串可以随版本演化**：好处是灵活；坏处是 6 个月后没人记得"为什么是 channel 而不是 channel-fallback"，改名时不知道有谁依赖。
- **选 C：用数字 enum 不用字符串**：好处是 type-safe；坏处是 log 里看到数字工程师还要查表，丢失"一眼看懂"的产品价值。
- **作者倾向**：A。理由：matchedBy 就是给人看的，字符串语义化是核心价值；spec 多 5 行换长期不破契约值得。
- **追加考量**：matchedBy 的 5 个值（peer / account / channel / default / drop）是用户可观测的产品契约。spec 写明后，未来加新 tier（譬如 v0.5 加 thread parent）要新增 matchedBy 值（譬如"peer.parent"）也要走 spec 修订流程——这是好事，强迫 PM 思考"加这一档对用户体感的影响"。如果 enum 字符串只在代码里，工程师顺手加新值不通知 PM 的概率高，慢慢就 drift。

### I. binding 字段是否支持注释（譬如 yaml 里的 # 行内注释）？

- **现状**：spec 没明确 config 文件格式（json / yaml / toml 任选），不同格式对注释的支持不同。json 不支持注释，yaml 支持，toml 支持。
- **选 A：用 json（不支持注释）**：好处是 schema 验证库支持最广；坏处是用户写 binding 想加注释（"这条是临时的，月底删"）只能写在 README 里。
- **选 B：用 yaml（支持注释）**：好处是用户可在 binding 旁边写"为什么这么配"；坏处是 yaml 有诸多坑（缩进敏感、字符串引号）+ schema 库少。
- **选 C：json + 在 schema 里加 description 字段，每条 binding 有 description 用作自注释**：好处是 json 的兼容性 + schema 友好的注释；坏处是 description 字段是数据不是注释，会进 normalize 链。
- **作者倾向**：C。理由：harvey 用 typebox（默认 json schema），加 description 字段成本极小；description 不参与匹配，normalize 直接 ignore；用户能在 config 里写"为什么这么配"对长期维护价值高。

### J. config schema 版本号字段是否引入？

- **现状**：spec 没提 schema 版本。如果 v0.1 不带 version 字段，v0.2+ schema 演化（譬如加新维度）时无法判断 config 是哪个版本写的。
- **选 A：v0.1 加 `schemaVersion: 1` 必填**：好处是 v0.x 演化可显式 migration；坏处是 v0.1 用户每个 config 都要写一行 schemaVersion，仪式感强。
- **选 B：v0.1 不加，未来用"字段存在 vs 缺失"判断版本**：好处是简洁；坏处是 schema 演化复杂时（譬如重命名字段）判断不清。
- **选 C：v0.1 加 `schemaVersion` 可选，缺省 1**：折中。
- **作者倾向**：C。理由：单字段成本几乎为零；缺省值让 v0.1 用户无感；future-proof 价值高。


---

## 6. 工程实现深度（附录）

### 6.1 上游必读文件清单

**openclaw 源码（只读消费）：**

- `src/routing/resolve-route.ts` — `resolveAgentRoute` 主算法，含 8 tier 显式数组、cache 实现、stable merge、二级桶
- `src/routing/account-id.ts` — 默认 accountId 常量、normalize 字符集 + 长度 + 原型污染拒绝
- `src/routing/binding-scope.ts` — normalize-failure-skip 入口
- `src/routing/peer-kind-match.ts` — group ↔ channel 等价规则
- `src/routing/bindings.ts` — (channel, accountId) 桶切分辅助
- `src/routing/bound-account-read.ts` — 反向查询（出站方向，harvey 暂不需要但形态可参考）
- `src/routing/account-id.test.ts` — normalize 单测，可直接抄测试 case
- `src/routing/bound-account-read.test.ts` — 16 case 完整覆盖反向查询
- `src/config/types.agents.ts` — `AgentRouteBinding` / `AgentBindingMatch` schema 类型
- `src/bindings/records.ts` — runtime 动态绑定 facade（harvey 不抄）
- `src/channels/conversation-binding-context.ts` — channel inbound → binding context 投影（adapter 侧契约）
- `src/channels/thread-bindings-policy.ts` — thread binding 生命周期（harvey 不需要）
- `src/agents/acp-binding-architecture.guardrail.test.ts` — 架构防腐测试，思路可借鉴

**hermes-agent 源码（只读消费）：**

- `gateway/session.py` — session_key 单 agent 证据（agent:main 字面量前缀）+ 多 platform 隔离规则
- `gateway/session_context.py` — task-local 上下文变量替代环境变量解决并发污染（router 反例参考）
- `gateway/platform_registry.py` — platform adapter 注册表（不是 agent router）
- `gateway/run.py` — `_is_user_authorized` platform allowlist 实现 + `_running_agents` 字典（key 为 session_key 而非 agent_id）+ session agent runtime 解析（语义是 model/provider 解析，不是 persona）
- `agent/prompt_builder.py` — single agent prompt 构造，无 agent persona 切换分支（确证 hermes 单 agent 形态）
- `gateway/platforms/telegram/` — telegram adapter 投影实现，可对照 harvey 的 telegram adapter 设计

**harvey-agent 设计上下文：**

- `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md` §1, §3.1, §3.5, §4 (Bindings 通配符策略 + bindings 示例), §9 阶段 3, §10
- `CLAUDE.md` — Router 优先级行（peer 精确 > accountId 精确 > 仅 channel 匹配）

### 6.2 实现 invariants（不可违反）

1. router 是纯函数：相同 (cfg, msg) 永远返回相同 (agentId, matchedBy)，不读全局、不写全局
2. 每个字符串字段进 router 前 normalize 一次，归一化后比较
3. binding 装载时打 order 索引，候选数组按 order 升序遍历
4. tier list 是显式数组，主循环是 iterator；新增维度等于 push 一个 tier 对象
5. matchedBy 标签是产品契约字符串，改名等于破坏既有 log 语义
6. 启动期 cross-field 校验失败立即退出，不允许 silent fallback
7. router 出口加耗时 log，> 1ms warn（早期发现 binding 数膨胀）
8. PeerConstraint 至少三态 enum（none / valid / invalid），保留 wildcard 扩展位
9. drop 路径必须 warn log 完整 inbound（channel + accountId + peer），是用户自查唯一线索
10. ChatType 字段保留 enum 不写字面量，即使 v0.1 只有 direct
11. (agentId, peer) 复合键贯穿 session / memory / reflection / tool 所有下游模块，不允许任何下游从全局读 agentId
12. router 函数签名接受 cfg 作为参数（不是模块级 import 单例），为 v0.3 hot reload 留扩展位
13. lib/router 不 import packages/agent 或 packages/app 任何符号，下游 import 上游是允许的
14. doctor 与 host 启动期共享同一段 cross-field 校验代码（不允许两份独立实现）
15. peer.id 命名空间约定（"<channel>:<原生 id>"）发布后即数据契约，session jsonl 路径与 reflection candidate 文件名都用这个 id 拼成

### 6.3 跨模块依赖关系

- **router ↔ channel adapter**：channel adapter 负责把平台原生消息投影成 ChannelMessage，包括 normalize peer.id 为 namespace 字符串（譬如 tg:123456789）。adapter 实现错误会让 router 永远收不到正确 peer，但 router 自身没有验证手段。校验责任在 channel adapter 单测。
- **router ↔ agent manager**：router 输出 agentId，host 用 AgentManager.get(agentId) 取实例。AgentManager 是 lazy singleton（首次访问时创建 Pi.Agent）。router 保证 agentId 在 agents.list 里（启动期校验），AgentManager 保证 agentId 不变时返回同一实例。
- **router ↔ session 持久化**：router 不直接写 session，但输出的 (agentId, peer) 是 session jsonl 路径的 key（agents/<agentId>/sessions/<peer>.jsonl）。peer 字符串在 router normalize 后传给 session 模块，session 模块不再二次 normalize。这是契约，破坏会导致同一 peer 在两个 jsonl 文件里分裂。
- **router ↔ memory 模块**：router 决定哪个 agent 接收消息，memory 的 transformContext hook 在 prompt 前注入该 agent 的 MEMORY.md + core/MEMORY.md。两者解耦——transformContext 是纯函数，不读 router 状态。但都依赖 (agentId, peer) 这个键的稳定性。
- **router ↔ reflection**：router 不感知 reflection；reflection 在 agent_end 事件钩子上触发，参数是消息快照 + agentId（从 Pi.Agent 实例读），与 router 无运行时依赖。
- **router ↔ host 调度层**：router 输出后 host 决定如何分发到 agent runtime。host 实现 per-(agent, peer) 的 p-queue 串行（CLAUDE.md 已写），保证同一 (agent, peer) 的消息按到达顺序处理。router 不感知队列，但 host 用 router 输出的 (agentId, peer) 作为队列 key——这是个隐性契约。
- **router ↔ slash 命令处理器**：spec §3.5 + §6.1 定义的 /new /rename /undo 命令仍走 router 决定 agent 上下文。slash 处理器接收 router 输出后，根据命令名调用对应 agent 的 session 操作（new session、rename session、undo last turn）。slash 命令在 router 层与普通消息无差异，差异在 host 调度后的处理分支。
- **router ↔ doctor**：doctor 命令（npx tsx packages/app/src/bin/harvey.ts doctor）调用 router 模块的启动期校验函数（M4 cross-field 校验），输出哪些 binding 配置正确、哪些有问题。doctor 与 host 共享同一段校验代码，避免双份维护。

### 6.4 阶段 3 测试用例骨架（最低 12 case）

阶段 3 验收的 router 测试用例骨架，供工程师写 plan 时直接挪用：

**Tier 命中（3 case，对应 §3.1）：**

1. peer 精确命中：config 有 binding `{ agentId: coding, peer: { kind: direct, id: tg:user-1 } }`，inbound peer = tg:user-1，期望 agentId=coding，matchedBy=peer
2. accountId 兜底命中：config 有 binding `{ agentId: life, channel: telegram, accountId: default }`（无 peer），inbound peer = tg:user-2，期望 agentId=life，matchedBy=account
3. channel 兜底命中：config 有 binding `{ agentId: catch-all, channel: telegram }`（无 peer 无 accountId），inbound peer = tg:user-3，期望 agentId=catch-all，matchedBy=channel

**Normalize 边界（3 case，对应 §3.2）：**

4. channel 名大小写不敏感：config 写 channel=Telegram，inbound channel=telegram，期望命中
5. accountId 带空格：config 写 accountId="default "，期望 normalize 后等价于 default
6. peer.id 数字 vs 字符串：config 写 id=12345（number），inbound id="12345"（string），期望命中

**Fallback 与 drop（2 case，对应 §3.6 / §3.9）：**

7. 走 default agent：所有 binding 都不命中，但 config 有 defaultAgentId=fallback-agent，期望 agentId=fallback-agent，matchedBy=default
8. drop：所有 binding 都不命中，无 defaultAgentId，期望 agentId=null，matchedBy=drop，host warn log 包含完整 inbound

**Order 同层裁决（2 case，对应 §3.1 / §4.2 N1）：**

9. 同 peer 两条 binding，第一条命中：config 顺序 [A, B] 都匹配同一 peer，期望命中 A
10. 重排后变 [B, A]，期望命中 B（验证 order 索引按 config 顺序）

**Cross-field 校验（2 case，对应 §3.9 / §4.1 M4）：**

11. binding.agentId 不在 agents.list：启动期 exit(1)，错误信息含数组下标 + 拼错 id + 已知 ids 列表
12. defaultAgentId 不在 agents.list：启动期 exit(1)

加分项（≥ 12 case 后再补，对应 §3.14 测试金字塔）：

- normalize 函数族每个 ≥ 5 case：empty / whitespace / illegal char / overlong / valid happy path
- 每条 binding 装载期 normalize 失败的 fixture（peer.id 含原型污染键、accountId 含 emoji 等）
- (agentId, peer) 复合键穿透测试（M5 不变量）：mock 一个 stub session 模块，验证 router 输出的 agentId 被传给 session.append() 时签名正确

### 6.5 invariant violation 的检测手段

invariant 写在 §6.2 是"工程师不该违反"，但 PM 拿不到代码 review 权时怎么知道工程师有没有违反？三种可观测信号：

- **invariant 1（router 纯函数）**：随机 inbound 重复调用 100 次 router，结果应完全一致。集成测试可加一个 fuzz case。
- **invariant 5（matchedBy 字符串稳定）**：CI 里加一个 snapshot test，把所有可能的 matchedBy 值序列化成 JSON 文件，PR 改动这个文件需要 PM approve。
- **invariant 11（agentId 全链路贯通）**：架构防腐测试——禁止在 lib/router 之外的模块用 `process.env` 或模块级 mutable 变量存 agentId。openclaw 用 ts-morph 写过类似的 guardrail test，可借鉴。

其他 invariant（normalize-first、tier 数组结构、PeerConstraint 三态等）在代码里都是结构性的，code review 阶段一眼能看出违反，不需要专门测试。

### 6.6 跨调研报告依赖

router 模块与其他 harvey 模块的设计互相牵引，本报告决策需要与下列调研对齐：

- **memory 模块调研**（待写）：transformContext hook 是 router 输出 (agentId, peer) 的下游消费方，hook 接受 agentId 作为 closure 参数是 router 的 invariant 11 的具体落地点。memory 报告 §3 应该出现"transformContext 不读全局 router 状态"的对应 invariant。
- **session 模块调研**（待写）：session jsonl 文件路径用 (agentId, peer) 作为 key 是 router invariant 11 + M5 + M6 三条共同决定的数据契约。session 报告 §3 应该出现"peer.id 在 session 模块不二次 normalize"对应规则。
- **reflection 模块调研**（已写：2026-05-10-reflection-pi-fork.md）：reflection 任务在 enqueue 时把 (agentId, sessionId) 打进 task payload，sessionId 含 agentId + peer。本报告 §4 M5 与 reflection 报告的"任务隔离"建议相互印证。
- **channel adapter 模块调研**（待写：telegram 优先）：adapter 投影函数的契约（peer.id 命名空间、parentPeer 字段语义、kind 与平台原生 chat_type 映射）是本报告 §3.11 的具体实现责任面。

PM 在 review 这几份调研时要交叉验证：router 的 invariant 在下游模块的对应位置有没有出现匹配的约束。如果出现"router 报告说 X 但下游报告没提"的情况，说明 invariant 没贯通，会成为 v0.5 的隐性 bug 源。

### 6.7 v2 工程版到 v4 PM 版的内容映射

为了让 PM 与工程师在两版之间快速切换：

- v2 §1 算法骨架 → v4 §3.1 + §3.3
- v2 §2 normalize 函数族细节 → v4 §3.2
- v2 §3 缓存层级 → v4 §3.7
- v2 §4 hermes ContextVar 修复 → v4 §3.8
- v2 §5 上游 file:line 引用清单 → v4 §6.1
- v2 §6 启动期校验代码片段 → v4 §3.9 + §4.1 M4
- v2 §7 测试用例完整列表（含每条 expected output）→ v4 §6.4 骨架 + 注解

PM 拍板后工程师写代码时，主要参考 v2 §1 + §2 + §6 的代码层指引；PM 在新场景下推断扩展决策时，参考 v4 §3 + §4。两版同步维护：v4 改产品判断需要回头检查 v2 是否仍有效，v2 改实现细节需要回头检查 v4 §6 是否需要更新。

### 6.8 实施阶段的 router 工作量预估（人天）

按 CLAUDE.md "实施阶段"段，router 主要落地在阶段 3（多 agent + router + session 命令）。本报告 §4 决策对工作量的影响：

- **M1 normalize-first 函数族**：0.5 人天（5 个函数 + 单测 25-30 case）
- **M2 matchedBy + drop log**：0.3 人天（含 host log 路由 + 单测）
- **M3 tier 显式数组**：0.5 人天（结构 + 主算法 + 单测 12 case）
- **M4 cross-field 校验**：0.3 人天（doctor + host 两处 + 单测 2 case）
- **M5 (agentId, peer) 全链路**：1 人天（贯穿 session / memory / reflection / tool 接口签名）
- **M6 peer.id 命名空间**：0.2 人天（telegram adapter 投影 + 测试）
- **N1 order 索引**：0.2 人天
- **N2 PeerConstraint 三态**：0.2 人天
- **N3 耗时 log**：0.1 人天
- **N4 schema 必填最小化**：0.1 人天

合计约 **3.4 人天**。这个量级与 spec 阶段 3 的 plan（"双层 memory + tools" 预估 3-5 人天，加 router 后总量 6-8 人天）一致。PM 在 plan review 阶段看到工程师报"router 实现 1 周以上"应该追问——大概率有过度设计。

工作量预估的反向用法：如果工程师只报 1 人天，大概率漏掉了 M5 全链路或 M1 normalize 单测密度，PM 应该追问"M5 怎么实现"和"normalize 单测多少 case"。

### 6.9 router 模块的验收 checklist

阶段 3 验收时 PM 用这个 checklist 逐项确认：

- [ ] router 是纯函数（相同 cfg+msg 永远返回相同结果），有 fuzz test 验证
- [ ] normalize 函数族 5 个函数都集中在一个文件，每个 ≥ 20 行 ≤ 50 行
- [ ] 每个 normalize 函数 ≥ 5 单测 case
- [ ] router 主算法 ≥ 12 集成测试 case（覆盖 §6.4 骨架）
- [ ] matchedBy enum 5 个值（peer/account/channel/default/drop）写进 spec §3.5
- [ ] drop 路径 host warn log 包含 channel + accountId + peer 完整字段
- [ ] tier list 是数组结构，主循环是 iterator
- [ ] cross-field 校验在 doctor 和 host 启动两处共享同一段代码
- [ ] (agentId, peer) 复合键贯穿 session / memory / reflection / tool 接口
- [ ] peer.id 命名空间约定（"tg:<chat_id>"）写进 spec §3.6
- [ ] router 出口耗时 log，超 1ms warn
- [ ] PeerConstraint 是三态 enum
- [ ] ChatType enum 保留（即使只有 direct）
- [ ] router 函数签名接受 cfg 参数（不是模块级单例）
- [ ] 架构防腐测试：lib/router 不 import app/channels 或 packages/agent

任一项未达标 → 阶段 3 不验收，回去补。

### 6.10 给读 v2 工程版的工程师

完整 file:line 引用、code snippet、TypeScript 类型签名见本文件 git 历史中的 v2 工程版。v2 包含：

- `resolveAgentRoute` 主算法的完整伪代码（8 tier 数组结构）
- `buildEvaluatedBindingsByChannel` 的桶切分逻辑详解
- `mergeEvaluatedBindingsInSourceOrder` 的 stable merge 实现细节
- `NormalizedPeerConstraint` 四态枚举的 TypeScript 类型
- `peer-kind-match.ts` 完整 3 行函数体
- `account-id.ts` 完整 normalize 逻辑（含原型污染拒绝实现）
- openclaw 缓存层级的 WeakMap key 拼装格式
- hermes ContextVar 修复的 5 个字段清单
- 以及所有上述文件的 file:line 精确指针

工程师在 plan 阶段写测试 fixture 时建议直接对照 v2 工程版的引用清单，不要重新逆向上游源码。schema 库选择（typebox vs zod）等工程层面取舍亦见 v2，PM 视角不构成产品决策。

### 6.11 v4 与 v2 之间的差异说明

v2 是工程版，v4 是 PM 版。两者的核心差异：

- **v2 包含完整代码 / file:line / 类型签名**，v4 删除所有代码细节，保留机制叙述与数字
- **v2 按算法层次组织（normalize → 主算法 → 缓存 → 测试）**，v4 按"决策杠杆"组织（每条机制对应一个 PM 拍板点）
- **v2 受众是工程师**（plan 阶段拿来写测试 fixture / 实现），**v4 受众是 PM**（plan 阶段拿来定 v0.1 scope / 拍 defer / 写 spec 修订）
- **v2 完整长度约 480 行**，v4 完整长度 800-1200 行——v4 更长是因为每条机制要带 tradeoff + 对 harvey 的产品含义两段，工程版可以省

两者**互不替代**：工程师只读 v4 写代码会缺少 file:line 引用 + 类型签名，效率低；PM 只读 v2 拍决策会陷入工程细节，遗漏产品取舍。理想工作流是 PM 用 v4 拍 plan，工程师用 v2 找代码起点；plan review 时 PM 与工程师各自带自己的版本来对账。

v2 与 v4 的同步纪律：v4 改产品判断（譬如 §4 必做/defer 调整）需要 v2 同步更新算法骨架的相关部分；v2 改实现细节（譬如新发现一个 openclaw 边界）需要 v2 直接 update + 在 v4 §3 / §6 加 1-2 行机制描述。两版长期保持的方法是把 v4 当"决策档案"、v2 当"实现档案"，前者很少改、后者随实现演化。

### 6.12 next steps after this report

PM 在读完本报告后建议的具体动作：

1. 把 §4.1 M1-M6 必做项写入阶段 3 的 plan（按 spec §10 阶段 3 做拆解）
2. 把 §5 A-J 开放问题在 1 周内拍板，写进 spec 修订
3. 把 §3.0 提到的 invariant（特别是 invariant 11 全链路 agentId 贯通）补充到 spec §3.1 或新增 §3.1.2 章节
4. 把 §6.4 测试用例骨架交给阶段 3 工程师作为 plan 起点
5. 在 plan review 阶段用 §6.9 验收 checklist 逐项检查
6. 6 个月后回顾本报告，确认 §4.3 defer 项的 trigger 条件是否触发，按需启动 D1-D9 落地

如果以上 6 步不全部走完，本报告的产品价值会折损一半——决策没落地等于没决策。

### 6.13 报告本身的边界

本报告是 router / bindings 模块的产品调研，不覆盖以下相邻议题（各自有独立报告或待写）：

- **agent runtime 模块**：Pi.Agent 集成层、tools 注册、slash command 实现——见 docs/superpowers/research/2026-05-10-agent-runtime.md（待写）
- **memory 模块**：双层 MEMORY.md（core + agent 私有）、transformContext hook、remember tool——见 docs/superpowers/research/2026-05-10-memory.md（待写）
- **reflection 模块**：agent_end → waitForIdle → p-queue → LLM call → pending candidate——见 docs/superpowers/research/2026-05-10-reflection-pi-fork.md（已写）
- **session 模块**：jsonl 持久化、超 1000 行滚动、turn counter——见 docs/superpowers/research/2026-05-10-session.md（待写）
- **channel adapter 模块**：telegram inbound 投影、outbound 渲染、断线重连——见 docs/superpowers/research/2026-05-10-channels.md（待写）

本报告的核心议题是"消息进来分给哪个 agent"，不回答"agent 收到消息怎么回"、"agent 学到的东西怎么记"、"agent 之间怎么协作"——这些都是相邻议题，互相依赖但不在本报告 scope。

读者如果在本报告里找不到某个议题（譬如"reflection 失败时该不该 retry"），不是本报告遗漏，而是它不属于 router 模块。请去对应模块的报告查阅。

### 6.14 对未来 PM / 接手者的提示

如果你是接手 harvey 的下任 PM 或工程师，读到本报告时已经过了某段时间（v0.5+），下面几条提示帮你判断本报告是否仍有效：

- **本报告写于 2026-05-10**，对应 spec 版本 2026-05-09。如果 spec 已经迭代多个版本，本报告的某些"现状"段可能过时——优先信 spec，本报告作为辅助。
- **§4.3 defer 项的 trigger 条件**是观测信号，不是 PM 命令。即使你接手时 trigger 都没触发，也不需要主动启动 defer 项；反过来 trigger 触发了就该启动，不能因为"前 PM 没说"而拖延。
- **§5 开放问题如果在 spec 里找到了答案**，说明问题已经拍板，不要再回头讨论；如果 spec 没答案，意味着前 PM 拖延了拍板，你接手要先解决这些。
- **§6 工程附录的 invariant 是不可违反的**，违反一定会出生产 bug。如果你在代码里看到违反 invariant 的写法，不要犹豫，写 PR 修复。

router 模块作为产品契约层，长期看是 harvey 多 agent 形态成立的基础。任何破坏 router invariant 的改动都会动摇产品根基——这是 PM 与工程师的共同责任。

### 6.15 关键数字回顾

为方便快速查阅，本报告涉及的数字一处汇总：

- **openclaw tier 数**：8（精确 peer / thread parent / peer 通配 / guild+roles / guild / team / accountId / channel）
- **harvey tier 数**：3（peer 精确 / accountId 精确 / 仅 channel 匹配）
- **harvey 匹配维度数**：3（channel / accountId / peer），openclaw 是 5
- **harvey matchedBy enum 数**：5（peer / account / channel / default / drop）
- **openclaw matchedBy enum 数**：8 + drop = 9
- **accountId 字符长度上限**：63（openclaw 沿用，harvey 照抄）
- **openclaw 缓存条数上限**：4000（命中率约 90%）
- **openclaw 二级桶数上限**：2000（LRU）
- **router 出口耗时 warn 阈值（harvey）**：1ms
- **缓存触发条件（harvey D2）**：binding ≥ 100 且 P99 > 5ms
- **hot reload 触发条件（harvey D7）**：binding ≥ 30 且 user 报告重启太频繁
- **harvey 阶段 3 router 测试 case 下限**：12（集成）+ 25-30（normalize 单测）
- **router 实施工作量预估（harvey）**：3.4 人天（M1-M6 + N1-N4）
- **hermes session_key 字段数**：5（platform / chat_id / user_id / thread_id / message_id），ContextVar 修复涉及 ~150 行
- **必读上游文件数**：openclaw 13 个 + hermes 6 个 + harvey 自身 spec 与 CLAUDE.md

PM 在拍板时引用具体数字比"很多 / 很少"形容词更有说服力——这份汇总可以直接 paste 进 plan review 笔记。

附带一个数字的稳定性提醒：上述数字分两类——一类是 openclaw / hermes 上游的客观事实（譬如 8 tier、4000 条缓存上限、~150 行修复），随上游更新可能变化；另一类是 harvey 自己的产品决策（譬如 3 tier、1ms warn 阈值、12 case 下限），写在 spec 里就是产品契约。区分这两类对未来读者很重要：上游事实过期就更新，自己契约过期就走 spec 修订。

最后一条 meta 提示：如果 6 个月后回看这份报告发现某些数字明显错了（譬如 openclaw 已经从 8 tier 改成 10 tier），应该走"v4 报告归档 + 写新 v5 报告"的路径，而不是原地编辑覆盖——历史 PM 决策的依据需要可追溯。本仓库的 docs/superpowers/research/ 目录是只增不删的归档区。

### 6.16 一句话总结

router 不是个 if-else，是 harvey 多 agent 形态的产品契约层。v0.1 拍 6 条必做（normalize / matchedBy / 显式 tier 数组 / cross-field 校验 / agentId 全链路 / peer.id 命名空间）+ 4 条 nice + 9 条 defer + 5 条主动不做。决策杠杆按"未来 5 年扩展成本"排，不是按"v0.1 实现成本"排。

### 6.17 一句话给工程师

读完本报告再读 v2 工程版，先按 §6.4 测试用例骨架写 TDD，再按 §6.2 invariant 实现，最后按 §6.9 验收 checklist 自检。任何违反 invariant 的写法 PR 不要交。3.4 人天预算如果超 50%，停下来对照 §6.8 工作量预估找出是哪一项膨胀。

实现完成后用 §6.9 的 15 项 checklist 一项一项打勾，自检不通过的项不开 PR。如果某项实在做不了（譬如 fuzz test 库还没引），写在 PR 描述里挂明并附带"何时补"的承诺，PM review 时会决定是否网开一面。invariant 11（agentId 全链路）和 invariant 13（lib/router 不 import 上游）是不可妥协项，其他项可以协商。

PR 描述模板建议：(a) 列本 PR 实现了 §4 哪几项；(b) 列 §6.9 checklist 的勾选状态；(c) 列 §6.4 测试用例的实际覆盖；(d) 如果偏离了 §3 任何 invariant，说明原因 + 补救计划。这个模板让 review 时 PM 与工程师在同一上下文里对账，不会出现"PM 不知道工程师做了什么 / 工程师不知道 PM 关心什么"的双盲。

—— 报告完。
