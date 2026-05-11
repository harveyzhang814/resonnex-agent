# Slash 命令模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游 slash 命令产品经验、明确 v0.1 scope、把 "channel 输入到 LLM 之前那一层控制面" 的边界画清楚

---

## 1. 为什么 PM 该关心这个模块

slash 命令是用户给 agent 发指令的"控制面"——和"对话"是两件事。`/stop` 中断当前流式输出、`/new` 归档会话、`/undo` 撤回、`/promote` 把 reflection 候选转正。这些动作都不该被 LLM 看见，更不该交给 LLM 推断"用户是在闲聊还是在控制系统"。

跳过这个模块的设计审查，最坏会发生四类用户可见问题：

- **`/stop` 失灵或留下脏 history**：用户按了 stop，agent 还在跑下一个 tool call；或者 stop 之后下一轮对话直接报错"tool_use 没有对应 tool_result"。前者是"agent 不听话"，后者是"agent 坏掉了"，两者都是 trust 杀手。
- **slash 被 LLM 当成普通文本**：用户发 `/promote` 想转正一条 memory candidate，agent 回了一段"我理解你想 promote，请告诉我具体内容"——典型的"控制指令被语义化"事故。
- **未识别命令的歧义**：用户 typo 输 `/heelp`，被静默丢进 LLM 当文本回答，浪费一轮 token + 用户体感"agent 装傻"。
- **平台菜单与实际命令不同步**：telegram 输入框的 `/` 菜单还显示三个月前删掉的命令，用户点了之后 agent 回 "Unknown command"。

控制面这层做不好，agent 的"听话度"和"边界感"就崩了。这个模块产品定位是：**用户和系统之间的快捷指令层**——确定性、即时反馈、可发现、绝不让 LLM 介入解释。

---

## 2. 两个参考产品的产品定位与能力

### 2.1 openclaw 在这个模块解决什么用户问题

openclaw 服务的是"多 channel + 多 agent + 多 plugin"的中型团队场景：用户可能从 telegram 私聊召唤 agent A、在 slack 群里召唤 agent B、在 discord 里跑 plugin 提供的命令。所以它把 slash 命令做成一个**跨 channel 的协议层**——不是"telegram 局部 quick action"，而是一份集中的 catalog，由各 channel 适配层各自把它翻译到该平台的原生 UI（telegram bot menu、Slack manifest、Discord application command），同时每个 channel 在 inbound 路径上都用文本前缀检测兜底。

机制上 openclaw 维护一份单一 catalog，里面声明大约 37 条命令。每条命令是一个"声明对象"——名字、描述、参数列表、所在分类、可见层级（essential / standard / power 三档）、是否只接受文本前缀（不进 native 菜单）、参数解析模式、native alias 与文本 alias 双轨。命令的 handler 是另写的、不绑在声明对象上——这意味着 `/help` 自动列表、telegram 菜单同步、参数解析这三件事都靠读这一份声明完成，加一条命令只改一个文件、自动出现在三处。

`/stop` 的实现是 openclaw 整套体系里最复杂的一条。它不只是"中断当前 run"，而是一套四步动作的组合——

1. 触发本进程的 abort signal（Pi 的 AbortController），让正在跑的 LLM stream / tool call 收到取消信号
2. 在 SessionState 里写入"截止时间戳 + 截止消息序号"（abort cutoff），落盘到 jsonl
3. 把还在 prompt queue 里、但时间戳早于 cutoff 的待处理消息全部丢弃
4. 触发 plugin lifecycle hook（让 plugin 自己 cleanup），并对子 agent（如果当前 agent fork 出过子任务）联级 stop

第 2、3 步是为了解决"用户连发 5 条之后按 stop，结果 stop 之前那 5 条还会一条条进 agent"的真实体验问题——telegram 服务器侧排队的旧消息在 long polling 拉下来的瞬间已经晚于 stop，dispatcher 看到时间戳早于截止线就直接丢弃。

dangling tool call 是另一类工程脏活，但 openclaw **不在 abort 当时同步合成**。它的策略是延迟到下次 prompt 重放历史时修复——一个叫 sanitizeToolUseResultPairing 的扫描器在每次进 LLM 之前跑一遍，对 OpenAI Responses provider 用字符串 "aborted" 补一个空 tool_result，对其他 provider 走"丢弃 + 重排"策略。这是延迟修复路径，依赖"下次 prompt 之前不会有第三方读这段 history"这个隐含假设。

权限上 openclaw 把命令权限独立成一条链路（owner / dm-allow / group-allow 三层 authorizer），不复用普通消息的 mention/allow-from。原因是企业场景里"群里所有人都能 @bot 聊天，但只有 owner 能 `/restart`"是真实需求——把命令的 ACL 和聊天的 ACL 分开是必须的。

openclaw 还做了一个 harvey 短期不会用但值得记住的能力：**自然语言 abort trigger**——维护一份多语言 hashset（约 15 个 token，包括 "stop"、"停止"、"やめて"、"等等"），用户用人话喊停也能触发 abort 路径，不用记 `/stop`。

### 2.2 hermes-agent 在这个模块解决什么用户问题

hermes 的产品定位完全不同：**它首先是一个 CLI 工具**（基于 prompt_toolkit 的终端 TUI，带命令补全、ghost-text 提示、`/` 弹 popover），其次才"通过 gateway 适配到各 channel"。用户主战场是 CLI，channel 是补充。

这个定位决定了 hermes 的命令设计取向：

- 命令数量大（约 70 条），覆盖会话、配置、信息、退出四大类，包括 `/topic /clear /redraw /history /save /retry /undo /title /branch /compress /rollback /snapshot` 这些 CLI 才常用、channel 里很少用的
- 每条命令带 `cli_only` / `gateway_only` / `gateway_config_gate` 三态标签——默认两边都可用，但可以按需收窄
- 命令解析逻辑极简：进入 dispatch 时先 lstrip("/")、再 lower、再 hash 查名，找不到就走 unknown 分支；参数解析散在每个 handler 里、各自 try/except，不做统一 schema

hermes 命令系统的精彩之处在 `/stop` 的实现里写下了一段血泪注释——"agent.interrupt() 不够用，必须 force-clean。"

机制是这样：hermes 的 `agent.interrupt()` 是**协作式**的——依赖被中断的循环主动检查"中断标记位"。当 agent 卡在阻塞 IO（譬如 LLM stream 还没返回、tool 在跑外部子进程、文件 IO）上时，soft interrupt 完全失效。所以 hermes 的 `/stop` 实际做了两件事：先 try 一次 cooperative interrupt，**不论是否成功**都直接强清"running_agents map"里的 entry，把 session 锁释放掉，确保用户下一次发消息时能拿到一个干净的 agent 实例。

hermes 在 dangling tool 这件事上没有显式机制——它依赖 hard kill 之后留下的状态本身是干净的。但这个假设在流式场景下会破——如果 abort 时 LLM 已经发出了 tool_use start event，那个 event 已经被 streaming consumer 写进 history 文件，hard kill 进程清不掉文件里的内容，下次 user 发消息时 agent 就报错给用户。CLI 用户的错误恢复成本低（看到 traceback 就重打命令），但搬到 channel 上就是"用户突然看到一段红色错误信息，不知道发生了什么"。

hermes 的另一个特色能力是 CLI 高级补全 UX——输 `/` 弹出可视化命令列表 + tab 补全 + ghost text 预览 + 子命令路径提示。这套和 channel 无关，是 prompt_toolkit 的特化用法。harvey 没有 first-class CLI（`harvey doctor / start` 只是启动器），channel 里也没有 inline 补全 API，所以这条能力对 harvey 不适用。

### 2.3 横向对比表

| 维度 | openclaw | hermes-agent | harvey 当前设计 |
|---|---|---|---|
| 主要用户场景 | 跨 channel 团队协作 | CLI 终端 + channel 补充 | 个人 telegram + 多 agent |
| 命令数量 | ~37 builtin + plugin 扩展 | ~70 builtin + plugin | MVP 5 条（/help /stop /new /rename /undo），v0.2+ 加 /promote /dismiss |
| catalog 形态 | 单文件声明式（含 args schema、tier、scope、native/text alias） | 单文件 dataclass（含 cli_only/gateway_only/aliases/args_hint） | spec 文字描述，未声明式化 |
| handler 与 catalog 关系 | 解耦（声明在一处，handler 散在 reply pipeline） | 解耦（声明在 cli/commands，handler 在 gateway/run 串字符串分支） | 待定，倾向耦合（命令对象自带 execute） |
| 参数解析 | 统一 parser 按 args 数组 schema 填值，最后一个可 captureRemaining | 仅查名字，参数解析散在各 handler | 首空格切，args 为剩余整段字符串 |
| alias 支持 | nativeAliases + textAliases 双轨 | aliases 单字段元组 | 未规定 |
| 平台菜单同步 | telegram setMyCommands + 自动截断到 100 条/4KB；discord/slack 各自实现 | telegram set_my_commands(max=100)；discord application command；slack manifest YAML | telegram setMyCommands；其他 channel stub |
| 未识别命令处理 | 进入正常 dispatch，可能被 LLM 当文本看 | gateway 当 unknown 处理 | 直接 reply "Unknown command. /help"，**不进 agent**（最严格） |
| `/stop` 实现机制 | abort + cutoff 持久化 + queue 清理 + plugin lifecycle hook + 子 agent 联级 stop | hard kill 正在运行的 agent map + force-release session 锁 | 本地 isAborting flag + agent.abort() + flushPendingPersistence + **同步合成 toolResult 兜底** + isAborting=false |
| dangling tool 修复时机 | 下次 prompt 重放 history 时（延迟修复） | 不显式处理（依赖 hard kill 留下干净状态） | abort 当时同步合成（即时修复） |
| abort cutoff 防过期消息 | 持久化截止时间戳 + 消息序号，dispatcher 比对丢弃 | 无 | 无（依赖 prompt queue cap=10 自然丢弃） |
| 自然语言 abort 触发 | 多语言 hashset（约 15 个 token） | 无 | 无 |
| 权限链 | 独立 authorizer 链（owner / dm-allow / group-allow 三层） | gateway access control + senderAllowed | 复用 channel allowFrom，不加层 |
| 异步命令模式 | ack-then-progress（立即 ack + 后台进展 + followup 推送） | 类似（编辑同一条消息为最终结果） | 未规定，v0.1 全同步可完成 |

---

## 3. 关键机制与产品发现

### 3.1 命令是控制面，必须在 router/LLM 之前拦截

**现象**：openclaw 和 hermes 都把 slash 命令的检测放在"消息进入 LLM 之前"的最早一道关，并且明确不让 LLM 看见这条消息。

**机制详解**：openclaw 的 channel adapter 一收到 inbound 文本就先做"是否 control 命令"的前缀正则匹配（要求 `/[A-Za-z]` 开头），命中即从 dispatch 主路径分叉走 command handler，连 router 的 binding 匹配都不参与。hermes 同样在 gateway 入口做 is_gateway_known_command 检查，命中后直接进 command 分支，不喂给 agent 的 prompt 队列。harvey 当前 spec 走同样路径——channel 拦截，router 之前。这条拦截的特征是"早 + 硬"——早到连"这条消息属于哪个 agent"都还没决定就拦下，硬到不论后面任何 dispatch 逻辑都改不了它的去向。

**为什么这么设计**：slash 命令是"用户对系统说话"而不是"用户对 agent 说话"。如果让 LLM 看到，LLM 可能把 `/stop` 解释成"用户希望我停止"然后用一段自然语言回复"好的我停下了"——但实际上 agent 进程并没有停。这是把控制面问题转成了语义面问题，不可靠。控制面要求**确定性**——同一个输入永远产生同一个动作，不允许概率分布。

**tradeoff**：拦截早 = 命令完全脱离 LLM 上下文，意味着用户输错命令（typo `/heelp`）时 LLM 帮不上忙，必须靠系统给出 "Unknown command. /help" 的硬编码回复。但这是合理代价——控制面应该确定性，模糊性留给对话。同时也意味着"含 slash 字符的对话内容"（譬如用户复制粘贴一段含 `/usr/bin` 的路径）需要前置正则把"第一字符必须是字母"作为门槛过滤掉。

**对 harvey 的产品含义**：完全保留这条原则，spec §3.5 已经这么写。要在 phase 1 测试 case 里加一条："发 `/heelp` 后，agent 完全无感（jsonl history 里看不到这条 inbound）"——确保拦截真的发生在 router 之前。这也意味着 channel adapter 必须比 router 更早判 slash 意图，不能等 router 路由完再判。还有一个隐含含义——harvey 的 channel adapter 即使不知道这条消息属于哪个 agent（router 还没跑），也要能直接 dispatch 命令——所以 slash 命令的 handler 不能依赖"当前 agent 上下文"作为输入参数，命令的作用域在 dispatch 时才解析（譬如 `/new` 需要知道作用于哪个 (agentId, peer)，但这个解析是在命令 dispatch 内部完成的而不是 dispatch 之前）。

### 3.2 声明式 catalog 让 `/help`、平台菜单、参数提示三件事自动同步

**现象**：openclaw 和 hermes 都把命令信息集中到一个 catalog 文件，handler 写在别处。`/help` 输出、telegram setMyCommands、参数补全提示这三件事全部从 catalog 派生，不重复声明。

**机制详解**：openclaw 的 catalog 每条命令带 7-9 个字段——名字、描述、args 数组（每个 arg 是 `{name, type, captureRemaining?, choices?}` 子声明）、tier（essential/standard/power 三档）、scope（菜单可见/仅文本前缀）、category、nativeAliases、textAliases、argsParsing 模式。`/help` 渲染时按 tier 分三档（essential 最优先）+ category 分组。telegram 注册时过滤 scope=text 的（不进菜单）+ 按 100 条上限截断 + 按 4KB payload 上限二次截断。参数解析时从 args 数组按位置 schema 填值，最后一个 arg 可声明 captureRemaining 吞掉剩余字符串。三处全部读同一份。hermes 更轻量但同思路：dataclass 七字段（name/description/category/aliases/args_hint/subcommands/cli_only/gateway_only），子命令从 args_hint 字符串里用正则自动抽取——减少冗余声明。

**为什么这么设计**：命令多了之后（openclaw 37 条、hermes 70 条），手维护"`/help` 列表 + telegram 菜单代码 + 参数解析逻辑"三处一致是反复出 bug 的源头——常见 bug 是删了一条命令但忘了改 telegram 菜单，用户点了之后 agent 回 "Unknown command"；或者改了参数语义但 `/help` 文本还是旧的。集中到一处之后，加新命令只改一个文件、自动出现在三处。

**tradeoff**：声明式 catalog 的代价是抽象层增加——加一个新字段（譬如 `requiresConfirmation: true`）需要同时改解析器、菜单生成器、help 生成器三处的消费逻辑。命令少时（< 10 条）反而比 if-else 一摊代码更绕。声明式还有一个隐藏成本——参数 schema 一旦定型就不容易改，因为有解析层在依赖它的形状。

**对 harvey 的产品含义**：MVP 5 条命令，**声明式带来的好处大于抽象成本**——主要是 `/help` 自动生成 + 参数 schema 让未来加 `/promote <id>` 时不需要改解析逻辑 + telegram setMyCommands 自动同步不会出现"菜单还有 stale 命令"的事故。借鉴 openclaw 的 args 数组 schema（`{name, type, captureRemaining}`），不借 hermes 的 args_hint 字符串正则抽取（那是 CLI 补全场景的特化）。MVP 不必把全部 9 字段都加上，只声明"name + description + usage + args + handler 引用"五字段足够。category / aliases / async 等字段 phase 5+ 再加，schema 设计上预留扩展空间——加字段不破坏旧声明。

### 3.3 解析规则的三层语义边界

**现象**：用户输入到底什么时候算"slash 命令意图"是一道有边界的题。openclaw 用正则 `/(?:^|\s)[/!][a-z]/i` 严格要求 slash 后第一字符是字母；hermes 用 `lstrip("/")` 再 hash 查名，未识别走文本；harvey spec 当前规定"未识别 = 不进 agent"。

**机制详解**：用户输入有三类边界状态需要明确处理——

- **正常命令**（`/stop`、`/new test`）：走 catalog 查名 → 参数解析 → handler
- **typo 命令**（`/heelp`、`/stp`）：catalog 找不到，需要决定是"硬拒绝（reply Unknown）"、"模糊匹配建议（did you mean）"、还是"放进 agent 当文本"
- **歧义输入**（`/`、`/ word`、纯 emoji 开头、`/100% off`）：不应被识别为 slash 命令意图，应当 user message 走

openclaw 的正则把第一类和第二类都识别为 slash 意图，但第二类不在 catalog 里时它的处理是"作为 user text 进入正常 dispatch"——意味着用户可能看到 LLM 回复"我不知道 `/heelp` 是什么命令"，体验不一致。hermes 走 unknown 分支由 gateway dispatch 决定 fallback。harvey 选了最严格路径："未识别一律 reply Unknown，不进 agent"。

**为什么这么设计**：harvey 的严格路径是为了让"slash 命令"在用户心智里成为一个稳定锚点——一旦用 `/` 开头并且第一字符是字母，就一定是控制面，agent 一定不会回复这条消息。这是个人产品场景下的简洁性选择——MVP 用户是自己，记得住命令名，硬拒绝带来的"重打一次"成本远低于"agent 装懂带来的解释成本"。

**tradeoff**：严格模式的代价是"用户聊天里无意打了个 `/` 开头"会触发 Unknown reply。需要前置正则把"第一字符是字母"作为门槛把 `/usr/bin` 这种过滤掉。同时 typo 时少一步 fuzzy 提示——用户犯错后多一次"看错误 + 重打"交互。对 5 条命令的 MVP 来说成本可接受。

**对 harvey 的产品含义**：spec §6.2 加一条 invariant —— "slash 命令意图判定 = 整条消息匹配 `^/[A-Za-z]` 正则"。这条规则把"控制面"的边界画死，避免 phase 1 实施时反复纠结要不要加 fuzzy 匹配。

### 3.4 同步合成 toolResult 兜底是 harvey 比上游更稳的核心机制

**现象**：abort 时上一轮的 LLM 可能已经发出 tool_use 但 tool_result 还没回来。如果 history 里就这么留着，下一轮 prompt 时大多数 provider 会拒绝（schema 错"unmatched tool_use"）。三个产品对这个问题的处理时机和路径完全不同——openclaw 延迟到下次 prompt 时修复、hermes 不显式处理、harvey 在 abort 当时同步合成。

**机制详解**：harvey 的方案是 abort 流程的 step 5——拿到 abort 后，扫一遍最近的 history，对每个"有 tool_use 但没有配对 tool_result"的 entry，原子追加一条 `{role: "toolResult", content: "[aborted by user]", isError: true}` 到 jsonl。这条合成的 toolResult 立即落盘，下一轮 prompt 重读 history 时看到的是合法的、闭合的 tool_use/tool_result 对。整个动作在 `/stop` 返回给用户之前完成，不依赖"下次 prompt 之前没人读 history"的隐含假设。三步动作合在一个原子动作里：(1) 扫描 history 找洞、(2) 写 jsonl 合成 toolResult、(3) 翻 isAborting flag 让下一轮可入。

openclaw 的延迟修复路径（sanitizeToolUseResultPairing 在每次进 LLM 之前跑）有一个隐含风险：reflection 模块如果在两轮 prompt 之间读 history（hermes 的 curator、harvey 计划的 reflection 都会），读到的是带 dangling tool_use 的、技术上 invalid 的 history。如果 reflection 也用 LLM 跑（harvey 的反思就是 agentic 的，要走真实 LLM），那个 LLM 会同样报 schema 错。openclaw 没有 reflection 模块所以踩不到这个坑，但 harvey 有，因此延迟修复不可行。

hermes 的"不修"路径靠 hard kill 留下"看起来干净"的状态——但实际上如果 abort 时 LLM 已经流式发出了 tool_use start event，那个 event 已经被 streaming consumer 写进 history 文件，hard kill 进程清不掉文件里的内容。下次 user 发消息时 agent 会报错给用户。CLI 场景这个错误用户能看懂，channel 场景就只剩"红色错误信息从天而降"的体验。

**为什么这么设计**：harvey 的同步合成是用"多写一条 jsonl"换"任何后续读 history 的人都能拿到合法历史"的不变量。代价是 abort 路径多了一步原子写，但这一步是确定性的、可测的——比"延迟修复 + 信任所有读者都不会在间隙读"更稳。这个选择本质上是用"工程复杂度可见且可测"换掉"工程复杂度隐藏在时序假设里"。

**tradeoff**：合成的 toolResult 内容是固定字符串 "[aborted by user]"，下一轮 LLM 重读时会看到这条字符串——LLM 可能在回复里提到"上次的工具调用被你中断了"，这是用户可见但可接受的副作用。如果想让 LLM 完全无感知，需要在 transformContext 里把 isError=true 的合成 toolResult 折叠掉，但这会增加复杂度，MVP 不做。另一个 tradeoff 是"误合成"——如果 abort 时 tool_result 其实即将到达（譬如延迟 50ms），合成会多写一条无用记录；这是可以接受的，因为 jsonl 是 append-only 而且这种情况下原本的 tool_result 落盘后会同样存在，jsonl 里多一条 "[aborted]" 不影响 LLM 理解。

**对 harvey 的产品含义**：这是 harvey 设计上比两个上游都稳的关键点，必须保留。spec §3.5 已经写了同步合成路径，但需要在 phase 1 测试 case 里覆盖三种状态：

- (a) abort 时根本没 tool_use → 不需要合成
- (b) abort 时有 tool_use 且已有 tool_result → 不需要合成
- (c) abort 时有 tool_use 但 tool_result 缺失 → 必须合成一条

三种 case 都要写测试。再加一条端到端测试："abort 后立刻调 reflection，reflection 读 history 不报 schema 错"。这条端到端是 phase 4 加 reflection 时的回归测试基线——确保同步合成机制在 phase 4 之后仍然有效。

还有一个边角问题需要 phase 1 spec 明确：合成的 toolResult 写入 jsonl 之前是否需要等待 Pi.Agent 内部的 history flush 完成？答案是是——如果 Pi.Agent 自己有 buffered history（streaming chunk 还没落盘），合成动作必须排在 flushPendingPersistence 之后，否则会出现 race 条件——合成的 toolResult 落盘了但对应的 tool_use 还没落盘，下次读到的反而更乱。spec §3.5 路径里已经把 flushPendingPersistence 放在 abort 流程的 step 4，合成放 step 5，顺序是对的。

### 3.5 `/stop` 的"hard kill 兜底"教训

**现象**：hermes 在 `/stop` 实现里写了一段血泪注释——"agent.interrupt() 不够用，当 agent 卡在阻塞 IO 上时 cooperative interrupt 失效，必须直接强清 running_agents map 把 session 锁释放掉"。

**机制详解**：协作式中断依赖被中断方的代码主动检查中断标记位。LLM stream 在 await fetch() 上、tool 执行在 spawn 子进程的 wait 上、文件 IO 在 fs read 上——这些位置都不会主动 yield 检查 flag。Pi.Agent 用 AbortController/AbortSignal，理论上 fetch 会响应 signal、abort 后 throw AbortError——但这只对 fetch 本身有效，对 LLM 包装层、tool handler 内部的同步 IO 都不一定有效。harvey spec §3.5 已经标注 "phase 1 verify Pi abort 时序"——这个验证不能只验"happy path"（agent 在等 LLM stream 时 abort），还必须验 "agent 在长时间 tool 执行时 abort"（譬如 bash 跑 30 秒）。

兜底路径的形状是"timer + 强制重建"：abort 调用之后启 3 秒 timer，3 秒内 prompt() 没有 throw（说明 cooperative 路径失败），timer 触发后强制销毁 Pi.Agent 实例 + 重置 isAborting flag + 用户感知是"Stop 收到，session 已重置"。这条路径的关键不变量是"用户按 stop 后，3 秒内一定能恢复发消息状态"——不论之前 agent 卡在哪种阻塞 IO 上。

**为什么这么设计**：hermes 的教训是"任何 cooperative 机制都要有兜底"。如果 abort 调用后 N 秒内 agent 仍未让出，需要强制销毁 agent state（譬如清空 running map、新建一个干净的 Agent 实例）。这是从"用户按 stop"到"用户重新可发消息"的延迟保证。延迟保证比 happy path 更重要——happy path 失败时用户体验是"agent 死了"，延迟保证保住的是"agent 始终能复活"。

**tradeoff**：hard kill 兜底的代价是销毁 agent 内存状态——任何还没落盘的运行时数据丢失。但 harvey 的 reflection、memory 写入都已经在 step 4 的 flushPendingPersistence 里完成，hard kill 时实际能丢的只有"正在生成但还没写完的 LLM 流式 chunk"，可接受。另一个代价是销毁后第一次 prompt 会比平时慢一点（要重新构造 Agent 实例 + 重新 transformContext 注入），这个延迟用户感知不到。

**对 harvey 的产品含义**：spec §3.5 phase 1 验收标准增补两条：

1. abort 后 3 秒内 agent.prompt() 必须 throw（不论之前在等什么）
2. 如未 throw，触发 hard kill 路径强制销毁 agent state、重置 isAborting=false 让 session 可继续接收新 prompt

phase 1 真测一下"agent 卡在长 bash 时按 /stop"的端到端时延。这个测试比"agent 在等 LLM stream 时 abort"更重要——LLM stream 至少会响应 signal，bash 子进程不会。

3 秒 timeout 这个数字本身也值得拍一下：太短（譬如 1 秒）会在网络抖动 / LLM 首 token 慢的合理情况下误触发 hard kill，损失正常 happy path 的输出；太长（譬如 10 秒）用户感觉 stop 按了没反应。3 秒是个体感平衡点——大多数 LLM stream abort 在 500ms 内完成，bash 的 SIGKILL 也在 1 秒内生效，3 秒覆盖了"正常 abort 应该在内完成"的窗口而不会误触发。spec 里把这个数字记成 commandConfig.abortTimeoutMs = 3000，方便日后调整。

### 3.6 异步命令的"ack-then-progress"模式

**现象**：harvey 即将加的 `/promote <id>` 和 `/dismiss <id>` 是异步命令——不是改一个本地标志位，而是要写文件、可能触发 reflection 重排。同步阻塞用户 5 秒等结果是不能接受的体验。

**机制详解**：openclaw 和 hermes 都用"立即 ack + 后台进展"模式处理这类命令。openclaw 的 `/export-session` 立即回 "Export started, will reply when ready"，后台跑完后用 followup message 推送下载链接；hermes 的 `/compress` 立即显示 "⏳ Compressing..."，完成后编辑同一条消息为最终结果。两者的关键不变量是：**ack 必须在 200ms 内出现**，让用户知道命令被接受了；进度更新可以慢，但首次反馈不能拖。

工程形态上是命令声明加一个布尔字段（譬如 `async: true`），CommandRegistry 看到这个字段时自动把 handler 包装成"立即 ack + queue 后台执行"模式——handler 自己只写"做什么"，不写"怎么 ack"。后台执行完成后调 channel adapter 的 sendFollowup（telegram 是 sendMessage 一条新消息）通知"已完成 / 失败：原因"。

**为什么这么设计**：用户在 channel 里按命令后没有"loading spinner"，唯一的 UI 反馈是消息回复。如果命令同步等 5 秒，用户会以为系统坏了去重复发命令，引入幂等性问题（用户连按两次 `/promote abc`，第一次 ack 之前第二次进来怎么处理？）。立即 ack 解决这个问题——用户看到 ack 就知道系统在处理，不会重复操作。

**tradeoff**：异步模式增加状态管理——如果 ack 之后 process crash，用户看到 "Promoting..." 但实际没生效，没有人通知。需要在 phase 5 spec 里写明：异步命令的执行任务必须在 host 启动时检查"上次中断的待办"——简单做法是把"已 ack 但未完成"的命令记一行 jsonl，启动时扫描 + 用户提示"上次 promote 中断了，重做？"。另一个 tradeoff 是"完成通知"在 channel 上是新消息，可能打扰用户当前的对话流——这个可以通过控制 followup 文本简短（"✓ Promoted X"）减轻。

**对 harvey 的产品含义**：v0.1 五条命令全部同步可完成，不踩这条坑。phase 5 加 `/promote /dismiss` 时把这套模式作为模块默认要求，写进 spec §6.x。命令声明加一个字段 `async: true`——CommandRegistry 看到这个字段时，自动把 handler 包成"立即 ack + queue 后台执行"模式，handler 自己只写"做什么"，不写"怎么 ack"。需要在 phase 5 一并设计的还有：异步命令的 ack 文本格式（"✓ Promoting candidate X..." 还是 "⏳ Working..."）、followup 的合并策略（连续多条 promote 是各自 followup 还是合并为一条 "Promoted X, Y, Z"）、以及失败时的错误粒度（"Promote failed: candidate not found" vs 通用 "Operation failed"）。这些都是 phase 5 的细节，但 phase 1 不需要为它们设计任何东西——三层边界（§3.9）保证 phase 5 的扩展只在 dispatch 层，不动 register / parse。

### 3.7 参数校验失败的 UX

**现象**：用户输 `/rename`（缺参数）或 `/promote abc`（id 不存在）时，最差体验是 agent 沉默；次差是返回栈 trace；最佳是返回"用法提示 + 当前可选值列表"。

**机制详解**：openclaw 的 parseCommandArgs 在参数缺失或类型不匹配时返回 null，dispatch 层捕获后返回 "Usage: /rename <name>"——但不会列出当前 session 的现有名字。hermes 的散在各 handler 的解析在缺参时各 handler 自己 try/except 返回错误信息，不一致——有的 handler 写得详尽（带 example），有的只回 "Invalid arguments"。harvey 应该用统一的"友好错误"——参数缺失返回完整 usage（含命令的 description）；参数无效（譬如 `/promote unknown-id`）返回 "Candidate <id> not found. Available: <列出最近 5 个 id>"。这种"错误时给上下文"的 UX 比单纯报错好很多。

实现上是命令声明里把 usage 字段强制——`{name: "rename", usage: "/rename <name>", description: "Rename current session", args: [...]}`，统一的错误处理路径在 args schema 校验失败时直接拼 `Usage: ${usage}\n${description}`，不到 handler。handler 内部的"id 不存在"这种业务校验需要 handler 自己处理，但同样规范——返回字符串包含"具体错的是什么 + 用户该看哪里"。

**为什么这么设计**：channel 里没有 tab 补全，用户记不住每个命令的参数顺序。错误反馈即文档——犯一次错就学一次用法，比读 `/help` 更高效。这是"在出错的瞬间教育用户"——出错时用户的注意力在屏幕上，是最适合学习的时刻。

**tradeoff**：好的错误信息要写代码（每个命令的 usage 模板 + 错误时的上下文查询）。MVP 5 条命令，每条多写 3-5 行 usage 文本不算贵；超过 20 条命令时考虑模板化（譬如自动从 args schema 生成 usage，handler 自定义只放在 description）。

**对 harvey 的产品含义**：v0.1 把"usage 模板"作为命令声明的必选字段——每条命令的 description 之外加一个 `usage: "/rename <name>"` 字段。参数解析失败时统一返回 `Usage: ${usage}\n${description}`。错误反馈成本极低、UX 收益大。这条规则作为命令声明 schema 的一部分写死。phase 5 加 `/promote <id>` 时进一步——业务校验失败（id 不存在）的错误反馈也包含上下文（"Available: <最近 5 个 id>"），让用户从错误中学到当前 state。这种"错误即文档"的模式比维护一份单独的"如何使用"文档高效得多——用户在出错的瞬间获得最针对性的指导。

### 3.8 命令影响 session 的语义边界

**现象**：`/new`（开新会话）、`/undo`（撤销上一对消息）、`/rename`（改 session 名）这类命令直接改 session 状态。如果 agent 当前还在跑（prompt queue 非空 / Pi.Agent.busy），这些命令的语义是"立即生效"还是"等 agent 跑完再生效"？

**机制详解**：hermes 走"立即生效 + 强制中断"路径——`/new` 命令本身先 hard kill 当前 agent，再开新 session；这意味着用户按 `/new` 时会丢掉 agent 正在生成的回复。openclaw 走更细的分支——`/stop` 立即生效（abort），`/new` 先尝试 graceful（等 agent_end），超时后才 hard kill。harvey spec §3.5 当前没明确——`/new` 在 agent busy 时的行为待定。

三种合理选择：

- **A：等 agent_end**（最安全，但用户按了 /new 后还得等几秒，期间 agent 生成的内容可能误导用户以为新 session 已经开始了）
- **B：立即 abort + 走 `/stop` 同步合成 toolResult 路径 + 开新 session**（响应快，复用已有 abort 路径）
- **C：拒绝 + 提示**（"Agent is busy. Try /stop first."，把决策推给用户）

B 是工程量最小且 UX 最好的——`/new` 内部第一步就调 `/stop` 的 abort 子流程，第二步开新 session。复用而非新写。把 `/stop` 的 abort 步骤抽成 `abortCurrentRun(sessionState)` 函数，`/new` 和 `/undo` 在 handler 第一步调用它，第二步做自己的事。

**为什么这么设计**：会话操作类命令的"立即生效"比"等待"更符合用户直觉——按 `/new` 的人通常已经决定放弃当前 agent 输出，不想再等。`/rename` 不一样——它是元数据操作，不需要打断 agent 当前对话，可以直接改 session metadata 的 name 字段，agent 完全无感。

**tradeoff**：B 路径的代价是当前轮次 LLM 输出的 token 全部丢弃，没有"保存草稿"的机会。可以接受是因为 channel 用户的 retry 成本低。`/rename` 不复用 abort 路径意味着如果 agent 正在引用 session name（譬如 systemPrompt 里有 session 名），下一轮 transformContext 会读到新 name——这可能让 agent 困惑，但 harvey 的 systemPrompt 里不放 session name，所以无影响。

**对 harvey 的产品含义**：spec §6.x 明确写 `/new` 在 agent busy 时走 B（先 abort 后开新 session），`/undo` 同理（先 abort 后撤回最后一对消息），`/rename` 走 A（rename 是元数据操作不需要打断 agent）。三条命令的语义在 spec 里写一张小表，避免实施时反复纠结。这张表形如：

| 命令 | agent idle | agent busy |
|---|---|---|
| /stop | 直接走 abort 路径 | 直接走 abort 路径 |
| /new | 直接开新 session | 先 abort 再开新 session |
| /undo | 直接撤回最后一对 | 先 abort 再撤回 |
| /rename | 直接改 metadata | 直接改 metadata（不打断 agent） |
| /help | 直接 reply | 直接 reply |

这张表是 phase 1 命令系统设计的核心规范——5 条命令 × 2 状态 = 10 个 cell，每个 cell 都明确了行为，不留空白。phase 5 加 `/promote` 时再扩两行，相同表格结构。

### 3.9 命令注册、解析、调度三件事的边界

**现象**：spec 写 "5 条命令" 听起来简单，但实际工程里"命令"涉及三个独立动作——注册（catalog 怎么填）、解析（用户输入文本怎么变成"命令名 + 参数"结构）、调度（怎么找到对应 handler 并执行）。openclaw 把三件事都集中实现，hermes 把注册和解析集中实现、调度散在 gateway/run。

**机制详解**：

- **注册层** = 启动时构造 CommandRegistry——读 catalog 声明、检查每条命令的字段完整性（usage 字段非空、args schema 合法、handler 引用存在）、把 alias 拍平进 lookup hash、把 telegram 菜单候选筛出来准备 setMyCommands。这层只跑一次，慢一点没关系，但要把所有"声明错误"在启动时暴露——MVP 用户是自己，看到 "command 'rename' missing usage field" 立刻知道改哪儿。
- **解析层** = 每条 inbound 消息走一次——先正则判 slash 意图（`^/[A-Za-z]`），再 split 出"命令名 + raw args"，再 lookup hash 找到 CommandDef，再按 args schema 解析 raw args。解析失败（缺参 / 类型错）立刻返回 usage 文本，不到 handler。
- **调度层** = 解析成功后调用 handler——传入 `(args, ctx)`，ctx 包含当前 session、agent、channel adapter 引用，让 handler 可以读 session state、写 jsonl、调 channel adapter sendFollowup。

三层边界画清楚之后，加新命令只动注册层（声明 + 写一个 handler 函数）；改解析规则只动解析层（譬如以后想支持 `--flag` 风格参数）；改 ack/followup 协议只动调度层。

**为什么这么设计**：三件事混在一起的代价是"我想加 alias，结果改了三个文件"——这是 hermes 早期遇到的问题，因为 alias 注册在 commands.py、解析逻辑在 gateway/run、help 渲染又在另一处。三层边界画清后，每一层的 invariant 独立可测：注册层的测试是"启动时所有声明都通过 schema check"；解析层的测试是"给定输入产生正确的 (name, args) 结构"；调度层的测试是"给定 (name, args) 调用了正确的 handler"。

**tradeoff**：三层边界的代价是抽象成本——MVP 5 条命令时直接 if-else 也能写完，三层结构看起来重。但加到 10 条时收益就显现了——而且 phase 5 加 `/promote /dismiss /confirm` 时更明显，因为 confirm 类命令需要复用现有解析层但加新调度逻辑（callback）。

**对 harvey 的产品含义**：phase 1 把 CommandRegistry 拆成 register / parse / dispatch 三个文件——即使 MVP 5 条命令、每个文件只有 30-50 行代码，结构上要立。这条不是"过度设计"——是给 phase 5 的异步命令、callback 命令铺路。spec §6 增加一条 invariant —— "命令系统三层边界：注册（catalog + 启动检查）、解析（regex + args schema）、调度（handler 调用 + ack-then-progress 包装）"。

### 3.10 平台菜单同步的"断开但不挂"原则

**现象**：telegram 的 setMyCommands、discord 的 application command、slack 的 manifest 都是"远程注册一次、用户输入框 `/` 弹菜单选"。这层注册和命令本体逻辑独立——就算菜单同步失败，命令前缀检测仍然有效，用户依然可以打全名触发。openclaw 和 hermes 在这点上做法一致：菜单注册失败 = swallow + warn log + 继续启动。

**机制详解**：openclaw 的 setMyCommands 调用包在 try/catch 里——telegram API 失败（网络、token 错、超频）就 log "menu sync failed, commands still work via text prefix"，channel 启动流程继续。hermes 同样设计——set_my_commands 失败的话 gateway 照常起，CLI 用户也不受影响（CLI 的 popover 是本地渲染，不依赖远程注册）。telegram 这一头还有两条隐形上限要遵守：菜单条数 ≤ 100、payload size ≤ 4KB。openclaw 注册时按 tier 排序，essential 优先入菜单，超出上限的 standard / power 命令降级为"仅文本前缀"——用户在菜单里看不到，但打全名仍可触发。

**为什么这么设计**：菜单是 UX 增强，不是命令系统的必要条件。如果把菜单注册做成"启动前提"，channel 在网络波动时起不来，用户连"用 /help 看看"的能力都没有。"断开但不挂"的原则保证：菜单是 progressive enhancement，命令系统是 graceful degradation 的——降级体验是"输入框没自动菜单提示，但命令本身能用"。

**tradeoff**：菜单失败时用户看不到提示，发现命令的成本变高（必须知道 /help 的存在）——首次用户尤其受伤。openclaw/hermes 的解法是首次启动后台 retry 几次，多数情况下菜单最终会同步上。harvey MVP 用户是自己已经知道命令名，不会感知。

**对 harvey 的产品含义**：spec §6 加一条 invariant —— "setMyCommands 失败 swallow + warn log，不阻塞 channel start"。telegram 菜单同步路径加 console warn 即可，不需要 retry——MVP 自己用，下次启动重试就行。100 条 / 4KB 上限对 MVP 5 条命令完全无感，等扩到 30+ 条命令时再加截断逻辑。

还有一个产品取舍：菜单只展示 essential tier，还是展示全部？openclaw 的做法是 essential + standard 都进菜单，power 命令仅文本前缀。harvey MVP 全部 5 条都是高频常用，统一进菜单。phase 5 加 `/promote /dismiss` 时它们也是常用命令，进菜单；如果未来加 `/dump-state`（debug 用）这种低频命令，可以声明 `tier: power` 让它不进菜单——保持菜单清爽。这个 tier 字段在 phase 1 不需要实现，但命令声明 schema 上预留（默认 essential）。

### 3.11 命令文案集中管理与多语言隐含 trade

**现象**：openclaw 的命令 reply 文本（"⚡ Stopped."、"Session renamed to X."、"Unknown command."）全部从一处常量表读，不允许 handler 内硬编码字符串；hermes 是散在 handler 里、各 handler 自己写文案。harvey spec 当前未规定。

**机制详解**：集中常量表的形态是一个 commandReplies 对象——字段 stopAck、unknownCommand、sessionRenamed、abortFinishedDirty 等，每个值是字符串模板（带占位符）。handler 调用时不写字面量，只 `replies.stopAck()` 或 `replies.sessionRenamed({name})`。集中管理给三件事铺路——

1. 一致性：避免一处写 "⚡ Stopped." 一处写 "Agent was aborted." 两种文案不一致
2. 改文案不改 handler：改"Stop 收到，session 已重置"的具体措辞只动一个文件
3. 未来加多语言（i18n）：把常量表变成按 locale 索引的 map，handler 完全无感

hermes 的散落写法导致 "/help 的 reply 与 telegram description 字段措辞不一致"这种 bug 在他们的 issue 里出现过几次——同一个命令的描述在两处略有不同，用户感觉系统"有点怪"。

**为什么这么设计**：channel 是用户和 agent 互动的全部界面，文案不一致 = 系统不一致。MVP 即使是个人用，也要在自己反复看到自己写的不同措辞时不糊涂。

**tradeoff**：集中常量表的代价是抽象——MVP 5 条命令时直接在 handler 里写字符串简单 3 行，集中后多一层"打开常量表查文案"的动作。但这层抽象成本极低（一个文件 50 行常量），收益是命令到 10+ 条时不会出现"文案漂移"。

**对 harvey 的产品含义**：phase 1 把命令 reply 文案集中到 `command-replies.ts` 单文件，所有 handler 通过引用而非字面量返回文本。这条作为 §6 invariant 第 10 条已经写下。多语言 defer 到 v0.2+，但常量表的形态已经预留了 i18n 化的能力——届时只需把常量表变成按 locale 索引的 map。MVP 5 条命令的 reply 文案估计 30-50 行常量，集中管理后总文件长度可控；命令到 30+ 条时再考虑按 category 拆成多个常量表文件。

### 3.12 命令 vs tool 调用的边界

**现象**：harvey 的 Pi.Agent 也有 tools（read / write / bash / remember 等），由 LLM 在推理过程中自主调用；slash 命令则由用户输入触发。两者都"做事"，但触发方、可见性、错误处理、UX 完全不同。spec 没明说边界，phase 1 实施时容易混淆——譬如把 `/promote` 既做成 slash 命令又做成 tool。

**机制详解**：

| 维度 | slash 命令 | tool |
|---|---|---|
| 触发方 | 用户（channel 输入） | LLM（agent 推理决定调用） |
| 可见性 | 用户能看自己输入的、能看 reply；LLM 看不到 | LLM 看 tool_use + tool_result；用户在 telegram 不直接看，但能看 agent 文本回复里 LLM 是否提及 |
| 错误处理 | 失败时直接 reply 用户 "Usage: ..." | 失败时返回 isError=true 的 tool_result，LLM 自己决定如何向用户解释 |
| 拦截位置 | channel adapter（在 router / agent 之前） | Pi.Agent 内部，运行 LLM 时 |
| 副作用范围 | 改 session state、控制 agent 生命周期 | 改 workspace 文件、写 memory、外部 IO |
| 是否进 history | 否（不让 LLM 看见 slash 命令原文） | 是（tool_use + tool_result 都进 history） |
| 同名是否允许 | slash 命令名独占 | tool 名独占 |
| 跨 agent 共享 | 是（所有 agent 共享同一份 catalog） | 否（每个 agent 自己声明 tools 列表） |

**为什么这么设计**：slash 命令是"系统级操作"——开新 session、停止 agent、改名——这些动作不应该被 LLM 学习或推理，必须由用户直接发起。tool 是"agent 自己的能力"——读文件、跑 bash、写 memory——这些是 LLM 在对话过程中根据上下文自行决定调用的。混淆边界的后果是 LLM 学会"用户问我开新 session，我去调一个开新 session 的 tool"——但这不可能稳定（LLM 可能不调、可能误调），破坏控制面的确定性。

**tradeoff**：边界画死意味着不能让 LLM 触发系统级操作——譬如用户对 agent 说"帮我开新 session"，agent 没办法真的开（只能回复"请按 /new"）。可以接受，因为这是"人机分工"——人负责系统操作、agent 负责对话内容。

**对 harvey 的产品含义**：spec §6 增加一条边界 —— "slash 命令名集合与 tool 名集合不允许重叠（同名歧义会让用户混淆）"。phase 1 启动时检查：CommandRegistry 注册完之后扫一遍 Pi.Agent 的 tools 列表，发现同名直接 fail-fast。另外明确"slash 命令的 handler 不通过 LLM 中转，直接执行"——譬如 `/new` handler 直接调 SessionStore.create()，不构造一条"请帮我开新 session"的 prompt 给 agent。这条边界还有一个隐含价值：未来加 `/promote` 时不会和 reflection 模块的 `promote_candidate` 内部 helper 混淆——slash 命令是用户面，tool 名是 LLM 面，内部函数名是工程面，三者命名空间各自独立。

### 3.13 命令的"幂等性"与 retry 行为

**现象**：用户在 channel 上按命令的物理动作不一定完全幂等——telegram 用户可能"双击"按钮、网络抖动重发同一条 inbound、自己手快重打。命令 handler 必须在设计上承担"同一条命令在很短时间窗口内重复触发"的可能性。

**机制详解**：openclaw 对幂等的处理是分类的——

- **天然幂等的命令**（如 `/help`、`/whoami`）：handler 不带状态副作用，重复执行结果一样。直接重复执行即可。
- **状态切换类**（如 `/stop`）：handler 第一步检查 isAborting 是否已经 true，是则直接 ack "already stopping" 不重复跑后续；否则执行完整 abort 路径。
- **生成类**（如 `/new`）：每次都开新 session——重复触发会开多个 session。需要在 dispatch 层加 200ms 节流（同一命令同一 sender 在 200ms 内的第二次触发直接忽略）。
- **异步进度类**（如 `/promote`，phase 5）：用 ack-then-progress 模式 + 一个"in-flight set"——已 ack 但未完成的命令重复触发时直接 reply "already processing X"。

hermes 这块没有显式分类机制，靠每条 handler 自己写 try/except。结果是有些命令在重复触发时返回不同消息（一次 ack 一次 error），用户不知道哪次生效。

**为什么这么设计**：channel 上的"按一下"不是 atomic 操作——telegram bot API 是 long polling，重发请求是常态。必须假设任何命令都可能在毫秒级被触发两次。

**tradeoff**：分类幂等的代价是每条命令都要明确归类——MVP 5 条命令各自定一次，约 10 行代码；命令多到 20+ 条时需要在声明里加 `idempotency: "natural" | "guarded" | "throttled" | "in-flight"` 字段统一管理。

**对 harvey 的产品含义**：phase 1 给每条命令隐式归类（`/help` natural、`/stop` guarded、`/new /undo` throttled 200ms、`/rename` natural），不引入声明字段——MVP 5 条手工管理够用。phase 5 加 `/promote` 时再引入 in-flight set 机制。spec §6 加一条 invariant —— "命令 handler 必须假设可能在毫秒级被触发两次，按 natural / guarded / throttled / in-flight 四类之一处理"。200ms 这个 throttle 窗口是按照"用户手快双击"的物理上限挑的——telegram 客户端发送 inbound 间隔再短也不会少于 100ms，200ms 留 2x 余量。

### 3.14 用户输入的标准化与边角字符

**现象**：用户输入命令时常带"看不见"的污染——telegram bot 在群里被 @ 时消息形如 "/stop@MyBot"、复制粘贴时带 trailing 空格、移动端输入法可能插入 unicode 零宽空格、或者在 `@bot` 后跟全角空格。openclaw 用 normalizeCommandBody 一次性处理这些边角，hermes 在解析层只做 lstrip。

**机制详解**：openclaw 的标准化做四件事——

1. trim 首尾空白
2. 剥离 `@bot_username` 后缀（telegram 群里 @bot 触发命令时的标准格式）
3. unicode 空白规范化（零宽空格 / 全角空格 / NBSP 全部转标准空格）
4. 多个连续空格折叠为单空格

这套规范化跑在所有解析之前——slash 意图判定、命令名查找、参数解析都看到的是清洁后的文本。hermes 只做 lstrip("/") 不做后两条，导致 telegram 群场景下的 "/stop@MyBot" 命中需要靠前置正则配合（hermes 的实际解决方式是要求用户在 channel 里直接 `/stop` 不带 mention，或者 gateway 层先剥离）。

**为什么这么设计**：channel 输入的"脏数据"特征不是 bug 而是正常情况——telegram 在群里的 bot 命令必带 @ 后缀，输入法 / 复制粘贴也是日常。把标准化集中在一个函数里，保证后面所有解析逻辑只面对干净输入，能避免每个解析环节都各自处理一次的 N×N 复杂度。

**tradeoff**：标准化层多一道函数调用，对单条命令开销忽略不计。隐含成本是要正确识别"什么是该剥的边角"——譬如用户故意命令名带空格的怪行为不能识别，但这种 case 不存在。

**对 harvey 的产品含义**：phase 1 就实现 normalizeCommandBody——四步标准化逻辑约 30 行。Telegram 群场景 v0.1 不在 MVP 内（私聊为主），但 @bot 后缀剥离这步还是要写——避免后期加群聊时再回来打补丁。spec §6 加一条 invariant —— "命令解析前先经过 normalizeCommandBody（trim + @bot 剥离 + unicode 空白规范）"。

还有一个 corner case 需要 phase 1 写测试：如果用户输 "/stop  /new"（两个命令拼一起），normalize 之后变成 "/stop /new"，命令名查找找到 "stop"，剩余 " /new" 走 captureRemaining 进入 stop 的参数（如果声明了的话）——但 /stop 不接受参数。这种情况应该 reject 还是只认前一个？倾向 reject —— "/stop accepts no arguments. Did you mean to send /new separately?" 让用户重打。这是"一条 inbound 一个命令"的不变量延伸。

---

## 4. 对 harvey 的产品决策建议

### 4.1 v0.1 必做

#### 1. 声明式 SlashCommand 接口加 args schema

**用户/产品影响**：用户输 `/rename` 不带参数时立即看到 "Usage: /rename <name> — Rename current session" 而不是沉默或栈 trace。机制上是命令声明里加 `args: [{name: "name", required: true, captureRemaining?: false}]`，CommandRegistry 在 dispatch 前先做 schema 校验，缺参直接走 usage 反馈路径，不到 handler。这把"参数错误"的统一处理从五条命令各自的 if-else 抽到一个地方。同时 `/help` 输出可以自动生成 `/rename <name>` 而不是手写。声明式还为 phase 5 加 `/promote <id>` `/dismiss <id>` 铺路——届时只声明 args 不需要写新解析代码。

**工程量级**：小——加 1 个 schema 类型定义 + 1 个 parseArgs helper + 5 条命令各自的声明从"自己解析"改成"声明 args 数组"。整体 60-80 行代码。

**优先级**：v0.1 must。

**不做的代价**：未来加 `/promote <id>` `/dismiss <id>` 时，每条命令都写一次自己的解析、自己的错误反馈，5 条加到 10 条时已经很难维护一致性。MVP 5 条不做也能用，但代价是 phase 5 加 reflection 命令时返工——届时已经有 5 条命令在用旧风格，迁移成本远高于现在直接做。

#### 2. abort 同步合成 toolResult 兜底

**用户/产品影响**：用户按 `/stop` 后下一条消息一定能正常 prompt，agent 不会因为 dangling tool_use 报错"提示词格式无效"。机制上是 abort 流程的 step 5——扫 history 找 tool_use 缺 tool_result 的洞，原子追加 `{role: "toolResult", content: "[aborted by user]", isError: true}` jsonl。所有后续读 history 的人（下一轮 prompt、reflection、debug 工具）都看到合法的、闭合的对。这比 openclaw 的"延迟到下次 prompt 修复"和 hermes 的"不修依赖 hard kill 干净"都稳——尤其因为 harvey 有 reflection 模块在两轮 prompt 之间会读 history（openclaw 没 reflection 所以踩不到这个坑）。

**工程量级**：小——abort 路径里加一个 `repairDanglingToolUse(history)` 函数，约 40-50 行 + 3 个测试 case 覆盖三种状态。

**优先级**：v0.1 must。

**不做的代价**：phase 4 加 reflection 时立刻踩坑——reflection 在两轮 prompt 之间读 history，读到 dangling tool_use 时 reflection 自己用的 LLM 也会拒绝，整个反思链路直接断。届时还要被迫做这件事，但已经多写了几个模块，重构成本高。MVP 阶段这条 case 不会暴露（没 reflection），但 phase 1 做了在 phase 4 才显现价值。

#### 3. 未识别命令一律不进 agent

**用户/产品影响**：用户输 `/heelp` 看到 "Unknown command. /help to list available commands."，不会被 LLM 回一段"我理解你想要..."的自然语言糊弄。机制上是 channel 拦截层在路由之前用正则 `^/[A-Za-z]` 判定 slash 意图，进入 catalog 查名；找不到时直接 reply Unknown，不构造 ChannelMessage 不进 router 不到 agent。这是 harvey 比 openclaw 更严格的设计点——openclaw 把未识别 slash 当 user text 进 dispatch，harvey 一律拦截在 channel adapter。控制面/对话面的边界画死。

**工程量级**：极小——拦截层加 if-else 分支，约 10-15 行 + 1 个 invariant 测试。

**优先级**：v0.1 must。

**不做的代价**：用户对"slash 命令是什么"的心智模型崩塌——typo 后被 LLM 看见，下次他就不知道哪些 slash 是真命令、哪些是 LLM 在装懂。控制面/对话面的边界一旦糊掉就回不来——用户开始用自然语言代替命令、或对命令的可靠性失去信任。

#### 4. /stop 的 hard kill 兜底 + phase 1 验收测试

**用户/产品影响**：用户按 `/stop` 后 3 秒内一定能恢复发消息状态——不论之前 agent 卡在 LLM stream 还是 tool 执行还是奇怪的阻塞 IO。机制上是 abort 调用之后启 3 秒 timer，超时未拿到 prompt() throw 时强制销毁 Pi.Agent 实例 + 重置 isAborting flag + 用户感知是"Stop 收到，session 已重置"。这条来自 hermes 的血泪教训——他们的注释明确写了"interrupt 不够用，必须 force-clean"。harvey 一开始就把兜底做进去，避免 happy path 测试通过后真实场景翻车。

**工程量级**：中等——abort 路径加 timeout watcher + Agent 重新构造逻辑，约 80-100 行 + 一个集成测试（agent 跑长 bash 时 abort）。

**优先级**：v0.1 must。

**不做的代价**：用户按 stop 后 agent "看起来停了"但 isAborting 卡死、新消息无响应，必须 doctor restart 整个进程。这是 trust 杀手——一旦发生用户就不再相信 stop。MVP 用户是自己，但自己被坑一次也会损害对系统的信心。

#### 5. /new /undo 在 agent busy 时复用 abort 路径

**用户/产品影响**：用户按 `/new` 不需要先按 `/stop`——`/new` 内部自己先走 abort 子流程再开新 session，立即生效。`/undo` 同理。机制上是把 `/stop` 的 abort 步骤抽成 `abortCurrentRun(sessionState)` 函数，`/new` 和 `/undo` 在 handler 第一步调用它，第二步做自己的事。这避免"用户必须按两次"的体验。`/rename` 是元数据操作，不复用 abort 路径——直接改 SessionStore 的 name 字段。

**工程量级**：小——抽函数 + 改两个 handler，约 30-40 行。

**优先级**：v0.1 must。

**不做的代价**：用户在 agent 跑的时候按 `/new` 会卡住或被拒绝（"Agent busy"），需要手动按 stop 后再按 new——两步操作，用户体验拉胯。MVP 自己用也会嫌烦。

#### 6. 命令系统三层边界（注册 / 解析 / 调度）

**用户/产品影响**：phase 1 把 CommandRegistry 拆成 register / parse / dispatch 三个文件——即使 MVP 5 条命令、每个文件只有 30-50 行代码，结构上要立。这条对用户没直接影响，但给 phase 5 的异步命令、phase 6 的 callback 命令、未来 alias 加入留出干净的扩展点。机制上是把"声明检查 + 启动注册"、"输入文本变结构化命令"、"调用 handler + ack-then-progress 包装"三件事在代码上分开，每一层独立可测——注册层测"声明合法 + 启动 fail-fast"，解析层测"输入文本变 (name, args)"，调度层测"调用了正确的 handler"。

**工程量级**：小——结构上拆三个文件，比写一个文件多几行 import 而已。约 10-20 行额外代码。

**优先级**：v0.1 must。

**不做的代价**：phase 5 加异步命令时被迫重构——譬如要给 `/promote` 加 ack-then-progress 包装，结果发现这层逻辑混在 handler 调用里，每个 handler 都要改。三层边界画了之后只在 dispatch 层加包装，所有 handler 不变。这是典型的"今天 1 小时 vs 明天 1 天"的取舍。

#### 7. 命令文案集中常量表

**用户/产品影响**：用户在 channel 里看到的所有命令 reply（"⚡ Stopped."、"Session renamed to X."、"Unknown command. /help to list."）从单一 commandReplies 常量表读取。机制上是 handler 不写字面量字符串，全部通过 `replies.stopAck()` 或 `replies.unknownCommand({input})` 调用。一致性收益：用户不会在不同场景看到不同措辞的"已停止"。改文案不改 handler——譬如想让 "Stopped" 变更友好的 "你按下了 stop，session 已重置"，只动一个文件。还为 phase 6+ 的 i18n 留路——常量表变成 locale-indexed map，handler 完全无感。

**工程量级**：极小——单文件 commandReplies 对象，约 30-50 行常量。

**优先级**：v0.1 must。

**不做的代价**：handler 内硬编码字符串散落在 5 个文件里，命令到 10+ 条时必然漂移——"已停止" / "Stopped" / "Stop received" 三种说法并存，用户感觉系统不一致。MVP 5 条做这件事成本几乎为零，不做的话以后回头改要碰每个 handler。

#### 8. 输入标准化（normalizeCommandBody）

**用户/产品影响**：用户在不同环境复制粘贴、移动端输入法插入零宽空格、telegram 群里 `@bot` 后缀都不影响命令识别。机制上是命令解析前一次性 normalize——trim + 剥离 `@bot_username` 后缀 + unicode 空白规范化 + 折叠连续空格。后面的解析逻辑只面对清洁输入。MVP v0.1 telegram 私聊为主不撞 @bot 场景，但这步成本极低、写了之后 phase 6 加群聊时无感支持。

**工程量级**：小——一个 normalize 函数 + 4 个测试 case 覆盖四种污染。约 30 行。

**优先级**：v0.1 must。

**不做的代价**：phase 6 加群聊时所有命令都识别不到（"/stop@MyBot" 不命中 catalog 里的 "stop"），届时回头加 normalize 要确认现有所有命令都能正确剥离——多一轮 regression 测试。MVP 阶段 1 写 30 行省后期 1 天。

### 4.2 v0.1 可做可不做

#### 1. 命令 alias 字段

**用户/产品影响**：`/n` 触发 `/new`、`/u` 触发 `/undo`，频繁用命令的用户少打字。机制上是命令声明加 `aliases: ["n", "shorthand"]` 字段，CommandRegistry 注册时把 alias 也加到查名 hash。`/help` 输出时把 aliases 列在主命令旁边——`/new (alias: /n)`。

**工程量级**：极小——5-10 行。

**优先级**：v0.1 nice-to-have。

**不做的代价**：用户每次输完整命令名，不致命。MVP 用户量小、命令名都短（最长 `/rename` 7 字符），痛感低。命令到 10+ 条且名字变长时再加。

#### 2. /help 的简单分类

**用户/产品影响**：5 条命令全平铺也能看，但分成"会话操作（/new /rename /undo）"和"运行控制（/stop）"两组让用户更快找到。机制是命令声明加 category 字段，help 渲染时按 category 分组。

**工程量级**：极小——命令声明加 category 字段，help 渲染时分组，约 15 行。

**优先级**：v0.1 nice-to-have。

**不做的代价**：5 条命令时的可读性差异微小——一屏就能扫完。命令到 10+ 条时再加。

### 4.3 v0.2+ defer

#### 1. 多语言自然语言 abort trigger

**trigger 条件**：用户开始用 `"stop"`、`"停止"`、`"等等"` 这种自然语言期待 agent 中断（spec §3.5 后实测，自己用一段时间发现想这么做）。

**用户/产品影响**：用户不需要记 `/stop` 命令，直接说"停下"也能 abort。机制上是在 channel 拦截层加 hashset 判定（约 15 个 token）+ 同样的 abort 路径。

**工程量级**：小——hashset 30 行 + 一个测试。

**为什么 defer**：MVP 用户是自己，记得住 `/stop`。先验证核心 abort 路径稳定，再扩自然语言。自然语言 abort 引入误判风险（用户对 agent 说"我希望你停止做 X 但继续做 Y"，hashset 误命中），需要额外的语义判断，工程价值低于 MVP 优先级。

#### 2. abort cutoff 持久化

**trigger 条件**：用户报告"按 /stop 之后还跑了好几条消息"（telegram 队列里堆积的旧消息）。

**用户/产品影响**：解决"用户连发 5 条后按 stop，之前 5 条还会一条条进 agent"的边界问题。机制上是 SessionState 加 abortCutoffTimestamp 字段，dispatcher 比对每条 inbound 时间戳早于 cutoff 的丢弃。

**工程量级**：中等——session state schema 改 + dispatcher 加比对 + 持久化测试。约 100 行。

**为什么 defer**：MVP prompt queue cap=10 + 用户量小（自己），撞上这个边界的概率近零——要触发需要"agent 连续处理 10+ 条消息 + 中间被 abort"，正常聊天不会发生。等真撞上再做，工程量也不大。

#### 3. /promote /dismiss 异步命令模式（ack-then-progress）

**trigger 条件**：phase 5 加 reflection candidates UI。

**用户/产品影响**：异步命令立即 ack（200ms 内）、后台执行、完成时 followup 通知。机制是命令声明加 `async: true`，CommandRegistry 自动包成 ack-then-execute 模式。

**工程量级**：中等——CommandRegistry 改造 + sendFollowup 接入 + 已 ack 未完成的恢复机制（启动时扫待办 jsonl）。约 200 行。

**为什么 defer**：phase 5 才会出现需要异步的命令——v0.1 五条全部是同步秒回的（改本地 state、写一个 jsonl entry）。phase 1-4 全同步，phase 5 加 reflection 时一并做，不提前。

#### 4. 命令权限分级

**trigger 条件**：harvey 演化出"多用户共享同一个 agent binding"的场景（譬如把某个 agent 接入家人共用的 telegram 群）。

**用户/产品影响**：群里所有人能 @bot 聊天，但只有 owner 能 `/restart` 或 `/promote`。机制上是命令声明加 `permission: "owner" | "all"` 字段，dispatch 前查 SenderId 是否在 owner 列表。

**工程量级**：小——加字段 + dispatch 前 if 检查 + sender id 来源已经在 channel layer 有。约 30 行。

**为什么 defer**：harvey 个人产品场景里 channel 层 allowFrom 已经过滤到唯一用户，命令权限分级是冗余的。等真有"多用户共享 binding"需求再加——这本身已经是产品定位变化，不只是命令模块的事。

### 4.4 主动不做

#### 1. argsMenu auto + telegram inline keyboard 渲染

**用户场景代价**：用户按 `/think` 后弹出 inline keyboard 选 high/medium/low——在 openclaw 里这是 power user 的 UX。harvey 不做意味着任何带枚举值的命令用户必须打全（譬如 `/rename mysession` 不能用 picker）。MVP 5 条命令都不带枚举值，无影响；将来加 `/model gpt|claude|minimax` 时会感知，但可以先用文本完整名替代，不致命。永久切掉的是"telegram 里带 picker UX 的命令"——这个体验在个人产品里 ROI 低。

#### 2. plugin 命令体系

**用户场景代价**：openclaw 支持 plugin 注册自己的 slash 命令、动态启用/禁用。harvey 没 plugin 概念也就不需要这套。永久切掉的是"第三方扩展命令集"——这个用户场景在个人 agent 项目里不存在。如果未来真要加扩展，更可能是通过 tool 而非 slash 命令——slash 是用户控制面，tool 是 agent 能力面，扩展属于后者。

#### 3. session key 双轨（slash 命名空间 vs 作用对象）

**用户场景代价**：openclaw 里 `/stop` 在 forum thread A 里只 abort thread A 的 run，不影响 thread B。harvey MVP 一个 (agentId, peer) 一条 session，没有 thread 概念。永久切掉的是"telegram forum / discord topic 内的 thread 隔离"——MVP 不支持，phase 6 加 forum 时再看。届时也未必复用 openclaw 的双轨抽象，可能直接把 thread id 嵌入 sessionKey。

#### 4. command-gating authorizer 链

**用户场景代价**：openclaw 支持"群里所有人能聊天但只 owner 能 /restart"——独立的命令 authorizer 链（owner / dm-allow / group-allow 三层）。harvey 个人产品里 channel 层 allowFrom 已经过滤到唯一用户，不需要再加一层命令权限。永久切掉的是"多用户共享 binding 时的命令权限分级"——个人场景永远不会用到。如果未来真要做（见 §4.3 的 defer 项），用一行 `permission: owner` 字段就够，不需要独立 authorizer 链架构。

#### 5. hermes 的 cli completer / popover / autosuggest

**用户场景代价**：hermes 终端里输入 `/` 弹出可视化命令列表 + tab 补全 + ghost text 预览。harvey 没有 first-class CLI UI（`harvey doctor / start` 只是启动器），channel 里也没有 inline 补全 API（telegram 输入框命令菜单是浏览式不是输入预测）。永久切掉的是"CLI 高级补全 UX"——不在 harvey 产品定位内。telegram 的 setMyCommands 已经提供"输入 `/` 弹菜单"的浏览式 UX，对个人产品足够。

#### 6. 命令使用频率统计与分析

**用户场景代价**：openclaw 内部记录每条命令的调用次数 + 失败率 + 平均执行时长，方便后台调优。harvey 个人场景没有这个数据消费方——自己用一段时间就知道哪条命令常按。永久切掉的是"运营式命令分析"——不影响个人用户体验，未来如果 harvey 演化成多用户产品再加。

#### 7. 命令的"撤销链"（undo 的 undo）

**用户场景代价**：少数产品（如某些 IDE）支持 /undo 之后再 /redo。harvey MVP 只做单层 /undo（撤回最后一对消息），不维护操作 stack。永久切掉的是"多层撤销"——单层 /undo 撤回错了用户只能重打。考虑到 channel 上输入成本低（不像 IDE 里改代码贵），可以接受。

---

## 5. 待 PM 拍板的开放问题

### Q1：未识别命令的 fallback 是硬拒绝还是模糊匹配建议？

- **A（硬拒绝）**：未识别一律 reply "Unknown command /heelp. Run /help to see all commands."
  - 优点：实现极简、行为确定、用户学一次就记住；与 harvey "控制面绝对不进 LLM" 的原则最一致
  - 缺点：typo 时多一步交互（看错误 + 重打）；命令名相近时无任何提示
- **B（模糊匹配建议）**：用 Levenshtein 距离找最近的命令，reply "Unknown command /heelp. Did you mean /help?"
  - 优点：typo 体验更友好，少一步交互
  - 缺点：增加一个 fuzzy 匹配实现 + 边界 case（多个候选时怎么排序？距离阈值多少？）+ 可能误导（用户原本想打 /helz 是另一个未来命令，被建议改成 /help）
- **C（硬拒绝 + 完整命令列表）**：reply "Unknown command. Available: /help /stop /new /rename /undo"
  - 优点：用户立即看到所有选项不需要再 /help
  - 缺点：命令多到 20+ 条时这条消息会很长（telegram 4096 字符限制）；MVP 5 条时刚好够用
- **作者倾向**：A，理由是 MVP 5 条命令场景下用户记得住命令名，硬拒绝是最低成本最确定的路径；命令到 15+ 条时再考虑 B 或 C。

### Q2：/undo 撤销最后一对消息的"对"如何定义？

- **A（最近一条 user + 紧随其后所有 assistant/tool 直到下一条 user 之前）**：保守定义，撤销一整轮对话
  - 优点：语义清晰、用户预期一致（撤销我刚说的那句话和 agent 的所有回应）
  - 缺点：如果 agent 还在跑、tool_use 没完成时按 /undo，需要先 abort 再撤销，三步联动
- **B（最近一条 user + 最近一条 assistant text）**：只撤这两条，留下 tool_use/tool_result 历史
  - 优点：撤销速度快，jsonl 操作量小
  - 缺点：留下"上下文不连贯"的 history（tool_use 还在但对应的 user/assistant 不在了），下一轮 LLM 看到会困惑——可能 hallucinate 解释那些 dangling tool 调用
- **C（最近一条 user + 时间窗口内的全部消息）**：按时间戳删
  - 优点：处理乱序场景（reflection 异步插入消息时）
  - 缺点：边界模糊——窗口多大？跨 reflection 写入怎么算？
- **作者倾向**：A，理由是"撤销一轮对话"是最符合用户心智的定义；agent busy 时 /undo 复用 abort 路径（同 §3.8）。B 留下的 history 不连贯对 LLM 不友好，C 的时间窗口边界讨论会无止境。

### Q3：/help 的 reply 长度上限（telegram 4096 字符）怎么处理？

- **A（命令少时一次性输出，超长时截断 + "更多见 /help full"）**：MVP 5 条不会撞 4096，但加到 20 条可能撞
  - 优点：默认体验最简单，实现成本零（不写分页代码）
  - 缺点：命令多了之后需要分页机制；截断逻辑也要写
- **B（始终分页，每页 5 条）**：永远不会撞上限
  - 优点：永远不需要担心长度；扩展性好
  - 缺点：MVP 5 条命令时多此一举——按一下就出第二页很怪
- **C（按 category 分组，每组单独消息）**：openclaw 风格
  - 优点：分类清晰，自然不撞上限
  - 缺点：MVP 5 条命令分不出 3 组，category 抽象空跑
- **作者倾向**：A，理由是 MVP 不会撞限制；命令到 30+ 条时再加分页。spec 加一行注释"如未来超 4096 字符，加分页"。

### Q4：/new 是否带可选 name 参数？

- **A（不带，命名延后）**：`/new` 只开新 session，name 由用户后续 `/rename foo` 设定
  - 优点：参数 schema 简单，没有可选参数的边界
  - 缺点：用户必须连续按两个命令；如果忘记 rename，session 用 timestamp 默认名
- **B（带可选 name）**：`/new` 等价 `/new <空>`，`/new foo` 等价 `/new` + `/rename foo`
  - 优点：单步完成；name 即"打 new 的瞬间脑子里想的主题"，更准
  - 缺点：参数 schema 多一个分支（required 字段从 true 变 optional）
- **作者倾向**：B，理由是"开新 session 同时命名"是常见操作，单步完成 UX 更好；解析层 args 数组的 captureRemaining 字段能自然支持（最后一个 arg 可选 + capture remaining = 整段当 name）。

### Q5：reflection 候选的 promote/dismiss 是用 /promote /dismiss 命令还是 inline 按钮？

- **A（slash 命令）**：用户输 `/promote <id>` 转正、`/dismiss <id>` 拒绝
  - 优点：与 harvey 现有 channel 层架构一致、命令记录在 history 可审计、复用 §4.1 的 args schema 基础设施
  - 缺点：用户需要输 id（不友好），或在 candidate 通知里附 id（视觉噪音）
- **B（inline keyboard 按钮）**：reflection 通知附 [Promote] [Dismiss] 按钮，点击触发
  - 优点：单击体验好，不用记 id
  - 缺点：需要做 telegram callback_query 处理（新增一类 channel 输入），harvey 当前没设计；callback id 也要落盘以恢复
- **C（双轨：命令 + 按钮）**：两者都支持
  - 优点：兼顾命令 power user 和 GUI 用户
  - 缺点：最大工程量；callback 和命令两条路径要保持语义一致
- **作者倾向**：phase 5 阶段做 A，phase 6+ 看用户反馈再加 B。理由：A 复用现有命令架构，工程量极小；B 引入 callback_query 是新模块，应该独立评估。

### Q6：声明式 catalog 里的"启动检查"严格到什么程度？

- **A（严格 fail-fast）**：启动时声明里有任何错（usage 字段缺、args schema 不合法、handler 引用不存在、命令名与 tool 同名）直接 throw、`harvey start` 失败
  - 优点：错误提前暴露，运行时没有惊喜；harvey doctor 也能复用同样检查给出清晰诊断
  - 缺点：一条命令的小错让整个 host 起不来，对开发期不太友好
- **B（warn + skip）**：声明错误的命令 warn log + 跳过注册，其他命令照常起
  - 优点：开发期容错好；其他命令可以继续测试
  - 缺点：用户运行时按了那条没注册的命令会看到 "Unknown command"，但其实是 spec 错——debug 路径长
- **C（环境分模式）**：dev 模式 warn + skip，prod 模式 fail-fast
  - 优点：兼顾两边
  - 缺点：harvey MVP 没 dev/prod 区分概念，引入这个是多余抽象
- **作者倾向**：A，理由是 MVP 用户是自己——看到 throw 立刻知道改哪儿，比"跑起来后用户点了才发现"高效得多。

### Q7：abort 时合成的 toolResult 内容文本是什么？

- **A（"[aborted by user]" 字面量）**：所有合成 tool_result 用同一字符串
  - 优点：简单、可识别；下一轮 LLM 看到能理解"上次的工具调用被你中断了"
  - 缺点：固定文案，多语言场景会突兀
- **B（按工具类型定制）**：bash 类合成 "[bash aborted, exit code: -1]"，read 类合成 "[file read aborted]"，等等
  - 优点：信息密度更高
  - 缺点：每加一个 tool 类要补一条文案；合成函数需要识别 tool 类型
- **C（空字符串）**：合成 `{role: "toolResult", content: "", isError: true}`
  - 优点：LLM 完全无感知（content 为空看起来像 noop）
  - 缺点：部分 provider 对空 content 也报 schema 错（实测 OpenAI Responses 接受、Anthropic 不接受）
- **作者倾向**：A，理由是 MVP 简单可靠；多语言 defer 到 v0.2+ 再统一抽到 commandReplies 常量表。

### Q8：/help 输出是否包含命令的"使用频率"或"最近使用"提示？

- **A（不包含，按 catalog 顺序输出）**：固定顺序
  - 优点：行为确定，用户多次使用 /help 看到一致顺序，记忆负担低
  - 缺点：不个性化
- **B（按"最近使用"动态排序）**：常用的命令排前面
  - 优点：高频命令易找
  - 缺点：需要落盘命令使用计数；动态顺序让用户每次看到的 /help 不一样，反而难记忆
- **C（按 category 分组 + 组内固定顺序）**：折中
  - 优点：可扫性好
  - 缺点：MVP 5 条命令分组无收益（同 §4.2 第 2 项）
- **作者倾向**：A，理由同 Q3——MVP 不需要个性化。命令到 30+ 条且确实有热度差异时再考虑 B。

---

## 6. 工程实现深度（附录）

### 6.1 phase 1 实施序（粗排）

按优先级 + 依赖关系，phase 1 命令系统的实施序大致如下——

1. 定义 SlashCommand schema（type 定义 + args 子结构）。约 30 行。
2. 实现 normalizeCommandBody（4 步标准化）+ 单元测试。约 50 行。
3. 实现 CommandRegistry register 层（catalog 加载 + 启动 fail-fast 检查 + 命令名 vs tool 名去重）。约 80 行。
4. 实现 parse 层（regex slash 意图 + lookup hash + args schema 校验）。约 100 行。
5. 实现 dispatch 层（handler 调用 + 幂等保护 + reply 文案集中表）。约 80 行。
6. 实现 5 条 builtin 命令的 handler（/help /stop /new /rename /undo）。每条约 30-60 行。
7. 接入 channel adapter（telegram 拦截 + setMyCommands 同步）。约 100 行。
8. 实现 abort 同步合成 toolResult + hard kill 兜底。约 100 行。
9. 写 §6.4 测试 case 清单的全部测试。约 200 行测试代码。

总规模约 800-1000 行 + 200 行测试。整个 phase 1 命令模块工作量预计 2-3 天，包括 phase 1 验收测试。

### 6.2 上游必读文件清单

#### openclaw

- `commands-registry.shared.ts` — defineChatCommand 抽象 + 全部 builtin 命令声明，是整个 catalog 的单一来源
- `commands-registry.data.ts` — builtin + plugin dock 命令拼装、缓存与版本失效逻辑
- `commands-registry.ts` — parseCommandArgs / serializeCommandArgs / resolveCommandArgMenu，统一参数解析层
- `command-detection.ts` — hasInlineCommandTokens / isControlCommandMessage，slash 意图判定的正则规则
- `commands-registry-normalize.ts` — normalizeCommandBody（trim + @bot 后缀剥离 + unicode 空白规范化）
- `bot-native-commands.ts`（telegram extension）— 1300+ 行，最完整的 channel 适配实现，含 setMyCommands、bot.command handler、菜单上限截断逻辑
- `commands-session-abort.ts` — handleStopCommand 全链路，abort target 解析、queue 清理、cutoff 持久化
- `abort-cutoff.ts` — AbortCutoff 类型 + read/write SessionEntry + shouldSkipMessageByAbortCutoff
- `abort-primitives.ts` — ABORT_TRIGGERS 多语言 hashset + isAbortTrigger 判定
- `replay-history.ts` — sanitizeToolUseResultPairing 延迟修复 dangling tool_use 的位置
- `command-gating.ts` — resolveControlCommandGate 命令权限链
- `native-command-session-targets.ts` — sessionKey 双轨（执行环境 vs 作用对象）

#### hermes-agent

- `hermes_cli/commands.py` — COMMAND_REGISTRY 全量、CommandDef dataclass、resolve_command 解析器、_build_command_lookup 拍平 alias
- `hermes_cli/plugins.py` — PluginContext.register_command，plugin 命令注册接口
- `gateway/run.py` — /stop /new /restart 三命令的 hard kill 分支与"interrupt 不够用"教训注释
- `gateway/platforms/telegram.py` — set_my_commands 调用、telegram_menu_commands 截断
- `gateway/platforms/discord.py` — _register_slash_commands、application command 注册
- `hermes_cli/tips.py` — 用户文档显示 slash 用法

#### harvey-agent spec

- `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md` §3.5 — 路径 5 + dangling tool 同步合成扫尾
- 同上 §6 — 命令集 + 解析规则 + CommandContext
- 同上 §9 — 阶段 1 + 3 实施序

### 6.3 实现 invariant

1. slash 命令意图判定 = 整条消息匹配正则 `^/[A-Za-z]`，否则当 user message
2. 未识别命令一律 reply "Unknown command. /help to list."，不构造 ChannelMessage 不进 router 不到 agent
3. 命令拦截发生在 router 之前——agent 永远看不到 slash 命令的原文
4. abort 流程必须同步合成缺失的 tool_result 后才返回给用户，确保 history 在 abort 完成时已闭合
5. abort 调用 3 秒超时未让出时，触发 hard kill 重新构造 Pi.Agent + 重置 isAborting=false
6. /new /undo 在 agent busy 时第一步调 abortCurrentRun，第二步做自己的事；/rename 不复用 abort 路径
7. 命令声明带 args schema 时，CommandRegistry 在进入 handler 前完成参数校验，缺参/类型错走统一 usage 反馈路径
8. setMyCommands 失败时 swallow + warn log，不阻塞 channel start——这只是菜单 UX 退化、命令前缀仍可用
9. 命令的 description + usage 字段是 channel reply 的唯一来源，不允许 handler 内硬编码 usage 字符串
10. 所有命令 reply 文本集中在一处常量表，避免散落的"Agent was aborted." vs "⚡ Stopped."不一致
11. CommandRegistry 启动时检查命令名集合与 Pi.Agent tools 名集合不重叠，发现同名 fail-fast
12. 命令系统三层文件边界（注册 / 解析 / 调度）独立可测，三层各自的测试套互不依赖

### 6.4 跨模块依赖关系

- slash 命令模块 → router：拦截发生在 router 之前，但需要 router 解析出的 (agentId, peer) 来知道命令作用于哪个 agent；解决方式是 channel adapter 先调 router 拿 agentId 再判断是否 slash，slash 的话直接 dispatch 命令、否则 prompt agent
- slash 命令模块 → session：/new /undo /rename 直接改 SessionStore；/stop 改 SessionState.isAborting 与 abort 同步合成 toolResult 路径上的 history append
- slash 命令模块 → reflection（phase 4+）：/promote /dismiss 改 reflection candidate 列表；reflection 模块需订阅 stop 事件提前 cancel pending 反思任务（或用 isAborting flag 防御）
- slash 命令模块 → channel adapter：每个 channel 实现 setMyCommands / setNativeCommands，以及处理"未识别命令" reply 的入口；async 命令的 followup 推送也走这一层
- slash 命令模块 → memory（phase 2+）：/promote 转正 memory candidate 时调 memory 模块的 promoteCandidate；memory 模块的 transformContext 钩子读 candidates 状态
- slash 命令模块 → Pi.Agent tool 集：CommandRegistry 启动时反查 tool 名集合做去重检查；运行时不交互

### 6.5 phase 1 测试 case 清单（必须覆盖）

下面这些 case 是从 §3 各条机制推出来的最小验收集合。phase 1 实施前先列出来，再写命令系统代码——确保实现完成时这一组测试同时通过。

**slash 意图判定**

- 输入 "/stop"（标准命令）→ 走命令分支
- 输入 "/heelp"（typo）→ 命中 slash 意图但 catalog 找不到 → reply Unknown
- 输入 "/usr/bin/foo"（含 slash 的路径）→ 第一字符不是字母 → 走 user message
- 输入 "/"（裸 slash）→ 不命中 slash 意图 → 走 user message
- 输入 "/100% off"（slash 后是数字）→ 不命中 → 走 user message
- 输入 "你好/stop"（slash 不在开头）→ 不命中 → 走 user message

**未识别命令拦截**

- 发送 "/heelp" 后查 jsonl history → 这条 inbound 不出现（拦截发生在 history append 之前）
- 发送 "/heelp" 后查 agent.prompt 调用记录 → 没有此次调用
- reply 内容必须包含 "/help" 提示

**abort 同步合成 toolResult**

- abort 时根本没 tool_use → history 不变、不合成
- abort 时有 tool_use 且已有 tool_result → history 不变、不合成
- abort 时有 tool_use 但 tool_result 缺失 → 合成一条 isError=true tool_result，下一轮 prompt 不报 schema 错
- abort 后立刻调 reflection → reflection 读 history 不报 schema 错

**hard kill 兜底**

- agent 在等 LLM stream 时按 /stop → 3 秒内 prompt() throw → 用户立即可发新消息
- agent 在跑 30 秒 bash 时按 /stop → 3 秒内 prompt() throw 或触发 hard kill → 用户 3 秒内可发新消息
- 触发 hard kill 后 isAborting=false 重置、Pi.Agent 重新构造、下一轮 prompt 正常

**/new /undo 复用 abort**

- agent busy 时按 /new → 内部先调 abortCurrentRun → 第二步开新 session → ack 在 200ms 内
- agent busy 时按 /undo → 同上 → 撤回最后一对消息
- agent idle 时按 /new → 直接开新 session（不走 abort 路径）
- agent busy 时按 /rename foo → 直接改 metadata（不走 abort 路径）

**args schema 校验**

- /rename（缺参数）→ reply "Usage: /rename <name>\nRename current session"
- /rename my session（捕获多词）→ captureRemaining 生效，name = "my session"
- 启动时 catalog 声明缺 usage 字段 → 启动 fail-fast

**catalog 与 tool 名去重**

- 启动时 catalog 注册命令名集合与 Pi.Agent tools 名集合有重叠 → 启动 fail-fast
- 改名后再启动 → 通过

**幂等性**

- 200ms 内连发两次 /new → 第二次被 throttle 忽略 → 只开一个 session
- 200ms 内连发两次 /stop → 第二次 reply "already stopping"
- 连发两次 /help → 两次都正常 reply（natural 幂等）

**normalizeCommandBody**

- "/stop "（trailing 空格）→ 命中 stop
- "/stop@MyBot"（@bot 后缀）→ 命中 stop
- "/stop​"（零宽空格）→ 命中 stop
- "/stop  "（双空格）→ 命中 stop

**channel 菜单同步降级**

- telegram setMyCommands 失败（mock 网络错）→ channel 启动成功 + warn log
- 用户输入 "/help"（菜单未同步状态下）→ 仍能正常触发

### 6.6 提示

完整的 file:line 引用、code snippet、函数签名、上游具体实现细节见 git 历史中本文件的 v2 工程版（commit 3d5883e 之前的版本）。v4 报告主要回答"PM 该决策什么、为什么"，工程师实施时仍需读 v2 的引用清单 + 上游源码起点。

特别提示几个上游容易看漏的点：

- openclaw 的 `commands-registry.shared.ts` 文件接近 2000 行，主要是 builtin 命令声明 + 全部 args schema 实例。看 catalog 形态时只需看前 200 行的 defineChatCommand 抽象 + 一两个具体命令声明，剩下的是模板化重复。
- openclaw 的 `bot-native-commands.ts` 长 1300+ 行，是单一最复杂的 channel 适配文件。分四块——setMyCommands 同步、bot.command handler 注册、命令路由 dispatch、错误处理。harvey 借鉴时只看 setMyCommands 和命令路由两块即可，错误处理是 openclaw 自己的特化。
- hermes 的 `gateway/run.py` 在 5215-5258 段附近的注释里写下了 `/stop` 的血泪教训——"interrupt 不够用，必须 force-clean。"这段注释是 hermes 整个 slash 命令系统最有价值的"为什么"文档，值得单独读一遍。
- 三个产品的 `/stop` 实现是看清"控制面"哲学的最佳切入点——openclaw 复杂、hermes 简单粗暴、harvey 同步合成。读完三个 stop 路径再回来读其他命令，整个模块的设计 trade 一目了然。
- openclaw 的 args schema 系统在 `commands-registry.ts` 的 parseCommandArgs 函数里——这是 harvey 借鉴最直接的源头，看实现长度估计 80 行，包括 captureRemaining 处理 + 类型转换 + null fallback。
- hermes 的 `commands.py` 顶部有一段 dataclass 定义示例，5 行就能看懂他们的命令声明形态——比 openclaw 的 defineChatCommand 抽象更轻，但 harvey 不抄它的 args_hint 字符串方案。

### 6.7 phase 5+ 命令系统的扩展形态

phase 5 加 reflection 命令时，命令模块预期增长到 7-8 条：

- `/promote <id>` async, in-flight set 防重，dispatch 层包成 ack-then-progress 模式
- `/dismiss <id>` 同上
- `/candidates` 列出当前 pending candidates（natural 幂等，同步秒回）

这三条命令的扩展不需要动 register / parse / 文案集中表，只在 dispatch 层加 `async: true` 字段处理 + 三条新 handler。证明 phase 1 三层边界的设计选择是值的——phase 5 的工作量是"加 3 个 handler + dispatch 层 30 行包装代码"，不是"重构整个命令系统"。

phase 6+ 的命令系统再扩展时（譬如加 callback_query 支持给 `/promote` 配 inline button），主要工作量在 channel adapter 层——telegram callback_query 是 telegram 特化输入类型，需要在 channel inbound 路径加一个新分支，但命令本体的 register / parse / dispatch 不动，handler 也不动（callback 触发时模拟一条 `/promote <id>` 的 inbound 文本即可复用）。

加 discord / 飞书 channel 时同理——channel adapter 各自实现 setMyCommands 等价物（discord 的 application command、飞书的 / 菜单 API），但命令 catalog 只声明一份，所有 channel 共享。

这条复用关系在 phase 6 实施时是核心收益——加一个 channel 不重写命令系统，只写 channel-specific 的菜单同步路径。预估每个新 channel 的命令系统接入工作量在 100-200 行，主要是菜单 API 的差异适配 + 每个 channel 的 inbound 拦截路径接入（slash 意图判定 + dispatch 调用）。

phase 1 把命令系统结构立起来，是后续所有 phase 受益的基础。
