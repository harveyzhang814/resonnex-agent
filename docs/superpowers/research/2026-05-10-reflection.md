# Reflection 模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游产品经验、明确 v0.1 scope

---

## 1. 为什么 PM 该关心这个模块

Reflection 是 harvey 的核心差异点：用户跟 agent 自然对话，agent 在背后自己学习用户偏好、项目事实、失败模式，下次再出现就直接调用——不需要用户手动喂 prompt、不需要专门进 settings 配置。这是把"个人 agent"从"带记忆的聊天工具"升级成"会成长的助理"的那条线。

如果跳过这个模块的设计审查，最坏会出现的用户可见问题有三类：

- **学不到东西**：用户说过 5 次"夜里我专注度高"，第 6 次还是被推荐早会议——用户感觉这个 agent 跟 ChatGPT 没区别，三周后流失。
- **学错东西**：用户随口抱怨"今天写 Rust 写吐了"，agent 把"用户讨厌 Rust"刻进 MEMORY.md，下个月推荐技术栈时主动避 Rust——这是 *correctness* 问题，比"没学"更糟，因为用户不知道为什么 agent 行为变了。
- **烧 token / 卡主对话**：反思跑死循环，或反思跑到一半用户又发了消息，主对话被反思线程拖慢——用户感知"agent 越用越卡"，且 LLM 账单翻倍。

更结构化地看：reflection 是 harvey 唯一一个**主对话之外、还要花用户 token** 的子系统。它必须做对，因为既影响产品价值（学到没），又影响成本（token 烧多少），还影响信任（学错了能不能撤销）。三个轴各自有失败模式，不能只盯一个。

PM 拿到这份调研需要回答的具体问题：v0.1 的反思要不要直接写进主 MEMORY.md（影响主对话）还是落 pending 待审？反思的 LLM 用主对话 provider 还是单配？反思失败要不要打扰用户？反思的 EVAL 没过 0.8 时整个 reflection 是否要 ship？这些问题没有 hermes/openclaw 的现成答案——后两个产品都没真正做"从对话学习"——所以 PM 必须自己拍。

reflection 在 harvey 整体的位置：它是 spec §3.3 描述的"异步反思"模块，跑在主对话的 agent_end 事件钩子上。上游依赖 Pi.Agent 的事件机制 + tool 系统 + transformContext hook；下游产出 pending 候选文件，由 promotion 流程（spec §5，v0.2+）消费。横向跟 memory 模块（spec §3.1）共享 search_memory tool 和 frontmatter schema，跟 channel 模块（spec §6）共享失败通知接口。

整个 harvey 的 6 阶段实施计划里，reflection 是**阶段 4** 的核心工作，且 EVAL 平均分 ≥ 0.8 是阶段 4→5 的硬门槛——没过 0.8 不能进 promote 自动化。所以 reflection 模块的质量决定了 harvey 能不能真正 ship "从对话学习"这个差异点。

更宏观地讲，reflection 是 harvey 跟其他个人 AI 产品的"分水岭功能"。市面上的 ChatGPT / Claude.ai / Cursor 都有"对话历史""项目文件""自定义指令"这三件，但都没有"agent 主动从你的话里提炼并记住事实"。如果 harvey reflection 做对，它的产品定位是"会成长的助理"；如果做错（学错了不能撤、学慢了体感差、烧 token 烧爆），它退化成"带历史的聊天工具"，跟竞品同质化。

PM 需要在心里把 reflection 跟其他模块（router、channel、memory）的优先级拉开——其他模块做差，用户体感是"功能少了"；reflection 做差，用户体感是"产品没差异化价值"。前者可以靠迭代追赶，后者很难追回——用户离开就不太会再回来试。

这份调研的目标读者是 PM 而非工程师，因为 reflection 模块的关键设计决策（用 producer 还是 mutator？EVAL 0.8 的硬门槛该不该要？反思失败要不要打扰用户？）都是产品定位驱动的判断，工程师可以提出三个方案但没法替 PM 选——选错了 6 个月后才知道，回不去。所以本调研的每条机制都把"产品后果"写在最前面，方便 PM 拍板。

阅读建议：

- 如果只有 10 分钟：读 §2.4（三者深层差异）+ §4.1（v0.1 必做 6 条）。这是最高密度的产品判断。
- 如果有 30 分钟：加读 §3.2（端到端链路）+ §3.10（producer vs mutator）+ §3.11（ADR-010）。这三条是其他所有机制的基石。
- 如果有 1 小时：通读全文。§5 开放问题需要 PM 单独花时间拍板，每个问题对应一个 spec 字段。
- 如果是工程师：先读 §6 工程附录，再回头看 §3 各机制条找设计依据。

最后一个使用提示：本调研在 §3 故意不区分"hermes 已实证的工程模式"和"harvey 自创的设计"——两者都是"机制 + tradeoff + harvey 含义"的 5 元素结构。哪些条标了"harvey 自创"（§3.6 / §3.8）的就是没有上游兜底的部分，PM 在 EVAL 时要对这些条额外关注（自创的更容易出意外）。

CLAUDE.md 已经规定每个新模块前要"对照参考仓同名功能"，对应 reflection 模块就是看 hermes curator.py + 看 openclaw 的 plugin hook。但 CLAUDE.md 里也单独标了 reflection 是 "hermes 没有等价模块"——所以本调研花了大量篇幅讲清楚"什么能借、什么必须自创"，避免阶段 4 实施时工程师误把 curator 当反思器抄。

读完本调研，PM 应能独立做的事：选 §5 8 个开放问题的答案、判断 §4 决策建议是否符合产品阶段、给工程师讲清楚每条 invariant 的产品依据。

如果做不到任意一件，本调研不算成功——欢迎在 git issue 里提反馈。

---

## 2. 两个参考产品的产品定位与能力

### 2.1 openclaw 在这个模块解决什么用户问题

**用户场景**：openclaw 面向企业，把 Pi.Agent 当 worker 跑在 Telegram / Slack / Teams / 飞书背后，多租户共享同一份 agent 实现。它的"反思"用户故事是："agent 在客服群答错了，第二天客户经理给个 thumbs-down，希望 agent 自动学到这次错误，下次别再答这种"。

**它支持什么能力**：声明层面有，运行层面没有。openclaw 在 MS Teams 渠道的配置 schema 里写了两个开关，文档描述是"用户给负反馈时触发后台反思 + 反思冷却时间"。但搜遍 core 代码，没有任何地方**消费**这两个字段。等于是产品文档里允诺了，但 core 没做，留给商业插件实现。

**这个能力是怎么实现的**：openclaw 在 Pi 主对话循环结束的钩子上挂了一个**插件扩展点**。任何外部 plugin 可以注册一个 handler，对话结束时同步执行；core 自己不注册任何 handler、不调 LLM、不写文件。失败处理也最薄——handler 抛异常就 warn 一行日志继续，不会阻塞主对话。

更深一层：openclaw 的 memory plugin SDK 里有一个数据类型容器，承载预先存在的反思条目（来自外部 plugin 写入），但这只是数据结构而不是生产反思的逻辑。实际数据来源是 lancedb / wiki / 商业 SaaS 这些独立 memory provider 的内部同步循环。换句话说 openclaw 把"学习"这件事**完全外包**给生态。

这是一个清醒的产品决策：企业客户对"agent 自动改记忆"这件事很敏感，宁可让客户在 plugin 里自定义算法、走自己的合规审计，也不让 core 强加一种学习方式。openclaw 的产品形态决定它**只能**这么做——多租户 SaaS 一旦在 core 里定死反思算法，给银行客户和给电商客户的同一个 agent 会产出不同质量的 memory，合规上扯不清。

### 2.2 hermes-agent 在这个模块解决什么用户问题

**用户场景**：hermes 面向个人开发者 + AI 工程师，是一个本地 CLI agent（类似 Claude Code）。它的关键资产是 **skill 库**：用户和 agent 共同维护一堆 markdown skill 文件（每个解决一个具体场景），agent 可以在合适的时刻 invoke。Skill 库久了会膨胀到 200+ 条，每条只针对一个 session 的具体 bug，集合本身变成噪声——找不到、记不清、互相重复。

**它支持什么能力**：定期把 200 条小而具体的 skill **合并**成 30 条 class-level umbrella skill。比如把"修 React useEffect 闭包陷阱"和"修 React 组件重渲染"合并成"调试 React hooks"。这是个 **skill 库维护器**，不是从对话学习的反思器。

**关键认知（极其重要）**：CLAUDE.md 引导"reflection 前看 hermes 的 curator.py"——这个引导没问题，但要清楚你看的是 *维护算法* 不是 *学习算法*。hermes 在 core 层根本没有"agent_end → LLM 反思对话 → 写候选 memory"这个闭环。它把学习推给 memory provider 抽象，每个 provider 自己决定要不要反思——内置的 holographic provider 用**正则**抽 "I prefer / always / never" 等模式，不调 LLM；honcho provider 把对话转发到外部商业服务。**hermes 内置没有任何 LLM-based 反思**。

这一点直接决定了 harvey 的处境：reflection 的**算法层面**是 harvey 自己要发明的部分，hermes/openclaw 都没有现成对照可抄。但 hermes curator 的**工程模式**——隔离 agent、专用 provider、三层兜底、模型自报意图——有 8 条值得逐字借鉴，因为这些模式是 hermes 一年里跑了 5 个 prompt 版本踩出来的经验。

**这个能力是怎么实现的**（curator 工程模式作为 harvey 借鉴对象）：

- **触发**：双闸节流。一个 interval gate 看距上次维护多久（默认 7 天），一个 idle gate 看用户多久没说话（默认 2 小时）。两个都过才跑。首次安装时只刷 last_run_at 不真跑，避免装完就烧 token。
- **输入**：不是原始对话，是**预聚合的统计表**——每条 skill 一行，带使用次数、查看次数、补丁次数、最后活动时间。模型一眼能扫出 cluster。
- **隔离**：fork 一个全新的 AIAgent 实例（不复用主对话 agent），关闭 memory 注入、关闭 context 文件注入、关闭 nudge——避免反思看到上次自己写的东西产生 confirmation bias。
- **provider**：解析配置时按"专用 reflection provider → 旧版兼容 → 主对话 provider"三档 fallback，独立的 api_key / base_url / api_mode 完全可配。运行时 stdout 重定向到 /dev/null 防污染前台。
- **输出**：模型直接通过 skill_manage tool 改 skill 库（mutator 模式），并且在 final response 里输出一段结构化 YAML 总结。代码层做**三路 reconciliation**：tool call 里的 absorbed_into 字段（最权威，模型在删除瞬间声明）+ YAML 块里的 consolidations 数组 + 代码扫描的启发式 audit——三路对不上就走优先级链，**不信任模型 self-report**。
- **失败兜底**：三层 try/except——入口、LLM 调用、单 task 内——任何异常都不抛出去，写到 state 文件的 last_run_summary 字段。**没有"连续失败通知用户"机制**，因为 7 天才一次，静默失败影响小。

### 2.3 三者横向对比表

| 维度 | openclaw | hermes-agent (curator) | harvey 当前设计 |
|---|---|---|---|
| 是否有 LLM-based 反思 | core 无；声明了配置但未实现 | core 无；curator 是 skill 库维护器（功能完全不同）；只有 holographic provider 用正则提取 | **是核心机制** |
| 触发模型 | 不适用（plugin 自决） | 7 天 interval + 2 小时 idle 双闸；首次空跑 | **每轮对话结束（agent_end）** |
| 输入数据 | 不适用 | 预聚合统计表（每条 skill 一行） | 最近 N 条原始 message 的 JSON 深拷贝 |
| 隔离 primitive | 不适用 | Python daemon thread + forked AIAgent | Node 主线程 + p-queue（concurrency=1）+ 专用 Pi.Agent 实例 |
| 并发上限 | 不适用 | 1（interval 已稀疏到不可能并发） | 1（p-queue + replace-on-duplicate dedupKey） |
| 主对话 abort race | 无（curator 与对话不同时） | 无 | **isAborting 互锁**（必须实测 Pi 的事件顺序） |
| Provider 隔离 | 不适用 | 独立 provider/api_key/base_url 三档 fallback | 独立 provider 配置 |
| Token 上限 | 不适用 | 单次无 cap，每周一次容许长跑 | max_tokens=400 / input ~4K 截断 / **建议补每日 cumulative cap** |
| 输出形态 | 不适用 | mutator：直接改 skill 库 + YAML 总结 + 三路 reconcile | **producer**：写 pending 候选文件，等用户 promote |
| 失败通知 | warn 后继续 | 三层 try/except，写 state；不通知用户 | 三层 try/catch + 写日志 + **连续 5 次失败 channel 通知** |
| 持久化 | 不适用 | state 文件原子写 + per-run JSON+MD 报告 + tarball 快照 | pending 文件 + 一行 ndjson 日志（无快照） |
| 测试 / 质量门槛 | 不适用 | 仅 prompt 行为单测，无 LLM 质量门槛 | **EVAL 平均 ≥ 0.8 才进下个阶段**（比 hermes 严格） |
| 模型自报 vs 代码 audit | 不适用 | 三路 reconcile（tool call + YAML + heuristic） | producer 模式不需要 reconcile，frontmatter validate 即可 |

核心结论：**harvey reflection 算法上没有上游可抄**——hermes 的 curator 解决的是不同问题，openclaw 干脆没做。但 hermes 的工程模式（fork agent + skip_memory + skip_context + 独立 provider + 三层 try/except + absorbed_into 模式）有 8 条值得逐字借鉴，且 harvey 必须额外自己发明 5 件事：每轮触发节流策略、abort race 互锁、每日 token 预算、连续失败通知、EVAL 质量门槛。

### 2.4 三者深层差异：产品定位决定技术形态

把上面对比表上抽象一层看，三者的技术差异本质上是产品定位差异——

**openclaw 是企业 SaaS 平台**：核心价值是"让企业把 agent 部署到自己的 IM 里"。反思在这个定位下是可选的边缘功能——企业客户既不愿意 core 替他们决定怎么学，也不愿意为不可控的 token 付费。所以 openclaw 提供 hook 扩展点，由 plugin 自决。这种"core 提供机制不提供策略"的设计是企业 SaaS 的典型形态。

**hermes 是个人 dev tool**：核心价值是"用户和 agent 共建 skill 库"。反思在这个定位下被收窄成"维护 skill 库不让它烂"——curator 解决的是已有资产的卫生问题，不是新事实的提取。这种"明确定义反思要解决的具体痛点"的设计是 dev tool 的典型形态。

**harvey 是个人 agent assistant**：核心价值是"agent 跟用户磨合越用越懂"。反思在这个定位下是核心机制——没有反思，harvey 退化成"带记忆的 ChatGPT"。所以 harvey 必须自己发明反思算法，没有 fallback 到 plugin 或简单维护器。这种"反思是产品 P0"的设计是 personal AI 的典型形态。

理解这层差异有用——它解释了为什么不能简单"hermes 怎么做我们就怎么做"，因为 hermes 没解决 harvey 要解决的问题。也解释了为什么 ADR-010（用 Pi.Agent 而非裸 LLM call）是必然选择——personal AI 的反思必须有 fact-check 能力才能上质量。

---

## 3. 关键机制与产品发现

### 3.1 hermes curator 不是反思器，是 skill 库维护器

**现象**：CLAUDE.md 引导"reflection 前先看 curator.py"——这个引导很容易让人误读为"curator 是从对话学习的等价物"。读完源码后必须澄清：curator 解决的产品问题是 *skill 库膨胀*，不是 *学习*。误读的代价不只是技术路线选错——更糟的是工程师看完 curator 觉得"反思已经有现成参考了"，跳过了"反思算法 harvey 要自己发明"这个心理预期，导致阶段 4 的 EVAL 没认真做。

**机制详解**：curator 接收的输入是"agent-created skills 清单 + 每条的活动统计"，不是对话历史。它的 prompt 第一句话定位是"umbrella-building consolidation pass，不是被动审计也不是去重"——目标是把 200 条 narrow skill 合并成 30 条 umbrella skill。运行频率是 7 天一次（interval gate 默认 7 天，idle gate 默认 2 小时，两闸都过才跑；首次安装空跑一次只刷时间戳避免装完烧 token）。它是 mutator（直接改 skill 库），不是 producer（写候选）。运行结束后产出 per-run JSON + MD 报告 + 整库 tarball 快照供回滚。整个生命周期跟主对话完全异步——用户在跟 agent 聊天的同时，curator 不会跑；用户停止使用 2 小时 + 距上次 ≥ 7 天才会触发。

**为什么这么设计**：hermes 的产品资产是用户和 agent 共建的 skill 库；用户痛点是"找不到、记不清、互相重复"。Curator 是为了缓解这个痛点而生的"维护管家"——不解决"agent 没在学新东西"，因为 hermes 把学新东西推给 memory provider 各自实现。这背后是 hermes 团队的一个隐含产品判断：用户更受不了"skill 库变成垃圾场"，比"agent 不会自己学"严重得多——后者用户可以接受（"我手动喂"），前者用户会直接弃用产品（"找不到了又不敢删"）。

**tradeoff**：curator 完全不解决"用户偏好/项目事实自动学习"。内置 holographic plugin 用正则抽取（不调 LLM），honcho 转发到外部商业服务。所以 hermes 整个产品里"从对话学习"的能力**几乎不存在**，只有 plugin 选了才有。这是 hermes 的产品取舍——把"学什么"完全交给用户选 provider，core 不做主张。代价是：用户开箱即用看到的 hermes "不会学"——必须配 honcho（要钱、要外部服务、要隐私接受）才有学习能力。这跟 harvey 的产品定位完全相反——harvey 的核心 promise 就是"开箱即学"。

**对 harvey 的产品含义**：harvey reflection 是 harvey 自己要发明的部分，hermes/openclaw 都没有现成对照可抄。但 curator 的工程模式（怎么 fork agent、怎么 prompt、怎么隔离 provider、怎么三层兜底）对 harvey 价值极高——这是借形不借神：算法不抄，工程脚手架直接搬。PM 看 curator 时心里要装着这个对照尺：发现 X 时问"这是 hermes 维护算法的特异需求，还是任何 LLM-as-background-task 都需要的工程模式？"——前者忽略，后者借鉴。后续 §3.3-§3.9 每一条都标注了"借形 / 借神 / 不借"。

### 3.2 harvey 的端到端反思链路

**现象**：harvey 在每轮对话结束时立刻触发反思，这与 hermes 的 7 天一次完全不同。链路必须毫秒级 enqueue（listener 同步代码不能阻塞主对话返回），后续异步处理。

**机制详解**：5 步时序——

1. Pi.Agent 在每轮回复结束时触发 agent_end 事件。harvey listener 注册在这个事件上，**先**等待 waitForIdle() 让所有 agent_end listener 都 settle 完——这一步是为了让其他 listener（譬如 session 持久化、turn counter 累加）先完成，避免反思跑到一半 session 还没存盘。
2. listener 用 structuredClone 把 agent.state.messages 的最后 N 条深拷贝出来，构造一个 snapshot 对象，附 dedupKey=sessionId 和原始 timestamp，不带任何对主 agent 对象的引用。这一步是同步代码，必须毫秒级完成；不能在 listener 里跑任何 LLM call 或 IO。
3. 把 snapshot 推进 p-queue（concurrency=1，replace-on-duplicate）——同 session 短时间内反复触发只保留最新一份，旧的如果还没出队就被丢掉，旧的如果已经在跑会被打 isAborting flag。listener 的活到这里就结束了，主对话可以继续接受下一轮。
4. 队列异步弹出任务，构造一个**专用 reflection-agent**（独立的 Pi.Agent 实例），用独立 provider 配置、独立 systemPrompt、独立 transformContext（disable memory + nudge）、max_tokens=400 跑 prompt。reflection-agent 收到的"用户消息"是 snapshot 的 JSON 序列化 + 一段引导文字。
5. reflection-agent 在自己的小循环里自主决定调 search_memory（查已有 memory 避免重复）/ read_file（查项目文件确认事实），最后通过 remember tool 写 pending 目录下的候选文件（frontmatter + body 格式）。写盘走 tmp + rename 原子模式。任务结束在 finally 块里调 reflection-agent.dispose()。

**为什么这么设计**：每轮触发是因为 harvey 是个人 agent，会话频率低、单次价值高，错过一次反思可能就漏掉一条用户偏好；高频意味着每次必须便宜、必须不阻塞。replace-on-duplicate 是因为同一个 session 短时间内连发 5 条消息时，反思第 1 条已经过时，只反思最后一条更高效；但如果是不同 session（peer），必须各自反思——这是 dedupKey 选 sessionId 不选 agentId 的根本原因。专用 Pi.Agent（不是裸 LLM call）是 ADR-010 的核心决定：反思过程中可能要查已有 memory、读文件，这是 agentic 流程而不是单次 completion，必须有 tool 调用能力。如果用裸 LLM call，反思就只能"凭印象判断"——产出的 candidate 重复率高、事实错率高。

**tradeoff**：每轮触发的 token 成本是 hermes curator 的约 1000 倍（按一周对比，假设用户日均 50 turn）。所以必须有：单次 max_tokens hard cap、input 截断、每日预算 cap、failure budget。任何一个不做，都会在用户第一周烧掉超出预算的 token。另一面是 reflection-agent 本身有"忘记 abort"的风险——主对话被 abort 时反思该不该一起停？这是 hermes 完全没遇到过的 hazard（curator 跟主对话异步），harvey 必须自己设计互锁机制。还有一个隐藏 tradeoff：waitForIdle() 让 listener 等所有其他 listener settle，但如果某个 listener 卡住（譬如 session 持久化文件锁等待），反思入队也会被卡——所以其他 listener 必须有自己的超时保护。

**对 harvey 的产品含义**：这是 harvey 最复杂的子系统，且没有上游对照。spec §3.3 已经把骨架定下来，但实施期至少有 4 个 Pi 行为待 verify（见 §5）；任何一个 verify 失败都会破坏链路。阶段 4 必须按"先列 test case，再写代码"的 CLAUDE.md 纪律，且 EVAL 平均分 ≥ 0.8 才能进阶段 5——这是 harvey 比 hermes 严格的地方，因为 hermes 错的反思最多让 skill 库乱一点，harvey 错的反思会污染主对话的 MEMORY.md。spec 里还要规定一条"如果 listener 注册失败（譬如 host 装配阶段 reflection 模块 import 错）必须 boot fail，不能 silent skip"——否则 harvey 启动时 reflection 模块挂了，用户会以为产品在运行，实际上一辈子学不到东西。

### 3.3 fork agent + skip_memory + skip_context = 防 confirmation bias

**现象**：hermes curator 在创建 forked AIAgent 时显式关闭三件事：memory 注入、context 文件注入、nudge 机制。任意一件没关，curator 会"反思自己"陷入正反馈。这是借形不借神里**最纯粹的"借形"**——三个开关 harvey 必须逐字照搬。

**机制详解**：三个开关分别防三种污染，机制各自独立——

- **skip_memory**：防止反思 agent 看到上次自己写的 memory。如果不关，反思 agent 看 prompt 时会读到"用户喜欢 rust"，再来一条 user message 提到 rust（譬如"今天写 rust 写吐了"），反思就倾向于"印证已有事实"——产出 candidate 把"用户喜欢 rust"再写一遍。这是典型 confirmation bias，会让候选库越来越同质化。
- **skip_context**：防止 agent 把项目的 CLAUDE.md / SOUL.md / AGENTS.md 也读进 prompt。这些文件是给主对话 agent 用的角色设定 + 工程规范，对反思 agent 没用——反思的目标是"看对话提取事实"，不是"按规范写代码"。读了反而会让反思 agent 把 SKILL.md 摘要塞进每条 candidate body，把候选撑到 200 字一条，token 翻 5 倍。
- **memory_nudge_interval=0**：防止反思 agent 自己又触发"该不该 nudge 用户"的检查。harvey 的 nudge 机制（spec §5）是主对话 agent 在合适时机推荐已学事实给用户；如果反思 agent 也跑这个检查，会形成 nudge → 反思 → nudge 的死循环——反思跑出来一条 candidate，候选触发 nudge 检查，nudge 检查又触发新的反思，无限递归。

**为什么这么设计**：hermes 早期 prompt 上线后实测发现，不关 memory 的反思 agent 会越来越保守（"上次说 X，这次也说 X"）；不关 context 的会越来越啰嗦（把 SKILL.md 摘要塞进每条 candidate）。三个开关都是从生产事故里总结出来的，不是先验设计——curator.py 的 git blame 能看到这三行各自有独立的"修复 confirmation bias 事故"commit。

**tradeoff**：关 memory 意味着反思 agent 看不到"用户已经记住的事实"，可能产出重复 candidate（用户已经记过"我喜欢 rust"，反思又写一条）。hermes 的解法是 prompt 要求模型自己 search_memory check-before-write；harvey 应当在 prompt 里也加这条要求，并保留 lib 层硬去重（normalized text hash）作为兜底。这是一个"可控的副作用换不可控的死循环"的取舍——重复候选可以在 promotion 阶段合并，confirmation bias 一旦触发就再也回不去（每次反思都加深旧偏见，新事实进不来）。

**对 harvey 的产品含义**：spec §3.3 描述 reflection-agent 是独立 Pi.Agent，但**没明确说要 disable transformContext 注入**——而 spec §3.1.1 又规定"transformContext 自动注入 MEMORY.md"。这两条相撞。**实施期阶段 4 的第一件事**：verify Pi.Agent 是否允许 per-instance disable transformContext，或允许传一个 noop transformContext。如果不允许，需要 lib 层封一个特殊版本。这是 harvey 必须做、hermes 已经做对了的事。具体方案见 §5 Q1。除了 transformContext，spec 还要补一条 "reflection-agent 不挂 nudge 机制"——哪怕 v0.1 nudge 还没做（ADR-001 deferred），spec 里就要先写死这条规则，否则 v0.2 加 nudge 时容易遗漏。

### 3.4 prompt 必须含 anti-pattern hard rules + 量化目标

**现象**：hermes curator 的 prompt 约 4800 字符，有 5 条 hard rules，全部是"不许做某事"——其中第 4 条"不许用 use_count 当 skip 理由"和第 5 条"不许用 each-skill-has-distinct-trigger 当 skip 理由"，是上一版 prompt 上线后发现模型反复用这两个借口偷懒，加进去的反退化条款。Prompt 末尾还有量化目标："如果你结束这一轮 archive 的总数少于 10，说明你停得太早"——用具体数字代替"judge wisely"这种温和措辞。

**机制详解**：anti-pattern 写法的核心是"把已观察的退化模式列成黑名单"。模型对正面引导（"积极合并"）容易飘忽，对反面禁令（"不许偷懒，不许用 X 当借口"）反而响应稳定。

量化目标比形容词稳定大约一个数量级——"找到 ≥ 10 条"和"积极清理"，前者是可执行的指令，后者是 LLM 八股，模型会用"我已经积极清理了 3 条"自我满足。

具体到 harvey reflection 场景，可预见的退化模式至少有这几种：（a）"什么都 remember"——把寒暄、tool result 也写进 candidate；（b）"什么都不 remember"——任何 turn 都说"无显著事实可记"；（c）"反复总结"——把同一段对话拆成 5 条相似 candidate；（d）"过度推断"——从一句"今天累"推断"用户最近压力大"。每种都需要一条 hard rule 对应。

**为什么这么设计**：hermes 一年里跑了至少 5 个 prompt 版本（看 git blame curator.py 的演化），每次升级都是发现某种退化模式后加 hard rule。这是个**经验驱动**的事，第一版上线时不可能写完美——所以 prompt 必须**版本化**，每次改动都要标版本号便于 A/B 比对。

**tradeoff**：hard rules 越多，prompt 越长越贵，且对没见过的退化模式无效。所以 prompt 不能"预先设防"——只能"上线后观察、迭代加规则"。第一版宁可短，留出空间加 EVAL 期间发现的退化模式。但完全不写 hard rule（"看人家硬抗第一版"）也不对——hermes 的经验表明，第一版至少要包含"输出格式要严格"+"不要泛化推断"两条 hard rule，否则前两周 EVAL 数据 100% 是垃圾。

**对 harvey 的产品含义**：第一版 reflection prompt 必然会遇到模型"什么都 remember"或"什么都不 remember"两种退化——把已观察的退化模式作为 hard rule 写进 prompt。spec §8 EVAL 流程是发现这些 pattern 的天然时机。还需要写两条量化指引：

(a) "如果当前 snapshot 你找不到任何值得 remember 的事实，必须明确输出 `<no-candidates reason="...">`，不要静默"——避免模型在低信号 turn 默不作声；

(b) "单 turn 候选 ≤ 5 条"——这个 spec 已经有，是上界。

同时在 reflection.log 里记 promptVersion 字段，便于回查"哪一版 prompt 产出哪些 candidate"，这是 prompt 演化的基础设施，没它每次改 prompt 都是黑盒。

### 3.5 三路 reconciliation 之于 producer 模式：不需要

**现象**：hermes curator 输出有三路并行的 ground truth：tool call 里的 absorbed_into 字段（模型在删除瞬间声明意图）、final response 里的 YAML 块（事后总结）、代码扫描所有 tool call 的启发式 audit（不信任模型）。运行结束后做 reconciliation：优先 absorbed_into，其次 YAML，最后 heuristic，三路全 mismatch 就走优先级链兜底。

**机制详解**：reconciliation 解决的是"模型说了一套，实际做了另一套"——典型场景是模型在 YAML 里报"合并 5 条"，实际只调了 3 次 delete tool。代码 audit 扫 tool call 实际记录给出的是 ground truth；模型 self-report 给出的是 *intent*。两者对齐才能写报告。

三路里 absorbed_into 最权威——因为它是模型在执行 delete 操作时**附带**声明的，跟实际行为强绑定，不容易脑补。第二档的 YAML 块是事后总结，可能漏掉中途取消的操作。第三档的 heuristic 是 fallback，扫所有 tool call 推断"这次是 absorb 还是 distinct delete"。

三路全 mismatch（譬如 model intent 说 absorb，实际删了但 heuristic 推断不出来）就走 fallback chain：absorbed_into → YAML → heuristic → 标 unknown。这套体系的工程量级是 curator 250 行复杂度的核心来源。

**为什么这么设计**：curator 是 mutator——直接改 skill 库——所以"实际做了什么"是高 stakes 信息，必须靠代码 audit 确认。如果只信模型 self-report，模型说删了 5 条实际删了 0 条，库变成乱状态没人发现。LLM 模型确实会出现"intent 跟 action 不一致"——大模型有时候会在 thinking trace 里写"我应该 delete X"，但 tool call 实际跑了 read X，这是已知行为偏差。

**tradeoff**：reconciliation 代码大约 250 行（分类那段 130 行 + 启发式分类 120 行），合计是个不小的复杂度。只有 mutator 才付得起这个代价，producer 没必要。还有一个隐含 tradeoff：reconcile 的存在本身假设"三路有概率不一致"，反过来鼓励 prompt 不那么严谨——既然有 audit 兜底，prompt 可以放宽。harvey 没有 audit，prompt 必须自己严谨。

**对 harvey 的产品含义**：harvey reflection 是 producer 模式——只写 pending 候选文件，不动 MEMORY.md（promotion 才动）——所以根本不需要三路 reconcile。MVP 阶段做最简版本：reflection-agent 调 remember tool 写盘前，lib 层做 frontmatter 格式 validate（必填字段、text 长度上限、type 枚举值合法）；validate 失败的不写盘并记日志。这是 harvey 比 curator 简单一档的根本原因。

但**模型自报模式（absorbed_into）值得借鉴**：harvey remember tool 加可选字段 replaces？=existing_memory_id，让模型在写"更新已有 memory"的 candidate 时显式声明，便于 promotion 阶段合并而不是叠加。这一条对 promotion 自动化（阶段 5）的意义远大于对 reflection 本身——reflection 阶段只是写 frontmatter 字段，promotion 阶段读到 replaces 就能直接合并 MEMORY.md 行，省掉相似度算法。

### 3.6 单次 token cap 之外，必须有每日 cumulative cap（harvey 自创）

**现象**：hermes curator 单次跑没有 token cap，因为 7 天才一次容许长跑。harvey 反过来——每轮触发，必须严格控量。spec §3.3 写了 max_tokens=400、input ~4K 截断，但**缺了每日 cumulative cap**。

**机制详解**：每日 cumulative cap 解决的是"单次合规但累积失控"——比如某天用户在群里疯狂聊天 200 turn，每 turn 反思 4K input + 400 output，单看每条都合规，累积 1000K input + 80K output 就把 LLM 账单干爆。

三层防御：单次 input 截断 + 单次 output cap + 每日累积 cap。前两层 spec 有，第三层缺。具体实现是在反思的 state 文件里维护一个 dailySpend 字段，每次反思前后读写，跨日 reset（按用户本地时区还是 UTC？建议 UTC 避免跨时区用户的边界 bug）。

触顶时的行为也要明确：不只是"跳过当天后续反思"，还要在 channel 给用户发一条通知——通知文案要明确说"今日反思预算已用尽，明日恢复"，让用户知道"agent 没坏，是预算限制"。这是 hermes 完全不需要的产品设计——hermes 7 天一次根本不会触顶。

**为什么这么设计**：hermes 不需要这层是因为它每周一次，根本不可能累积；harvey 是高频触发的独有风险。这一层在 hermes 没有任何先例，是 harvey 自己要发明的部分。这条本质是 ADR-010（Pi.Agent 而非裸 LLM call）的副作用——Pi.Agent 每轮可能触发 1-3 个 tool call round-trip，token 消耗放大，更需要 daily cap 兜底。

**tradeoff**：每日 cap 触顶后跳过反思有学习损失——用户当天后续对话不再产 candidate。但这个损失可控（用户次日仍能反思）；不做的代价是钱包损失（账单爆掉用户直接不再用产品），不可控。在"学到什么"和"花多少钱"两个轴里，钱包是 hard constraint，学习损失是 soft constraint。

另一个 tradeoff：daily cap 默认值要保守，但保守过头（譬如 50K token）会让真正高频用户每天大半时间反思被关掉——他们的体感是"agent 学得断断续续"。所以默认值要给出一个"日均 50 turn"用户的舒适上限，再让用户按自己情况调高。

**对 harvey 的产品含义**：补 reflection.dailyTokenBudget 配置项；超了今日跳过所有反思 + channel 通知用户"今日反思预算已用尽"。spec §7 错误表已经覆盖"连续 5 次失败"，但**没覆盖"连续成功但烧太多 token"**——这个洞要补。dailyTokenBudget 的默认值要选保守一点（譬如 200K input + 30K output），用户用爆了再调高，比反过来安全得多。同时 doctor 命令要显示"今日已用 X / 预算 Y"让用户能预测什么时候触顶。

### 3.7 input 不应该是 raw message slice，应该结构化预处理（v0.2 议题）

**现象**：hermes curator 的 input 是预聚合统计表——每条 skill 一行、字段固定。这种 input 让模型一次扫描就能看出 cluster pattern。harvey spec §3.3 描述的 input 是最近 N 条 message 的 JSON 深拷贝——raw message 数组，文本量大、信号密度低。

**机制详解**：raw message 的问题是"信噪比低"——一段普通对话里可能 80% 是寒暄、tool result 噪声、agent 礼貌话，真正值得 remember 的事实只有 1-2 句。模型在这种高噪声 input 下容易"被中段的 tool 结果带偏"，错过最关键的最后一条 user message。预处理可以把信号密度从约 10% 提升到约 70%。

具体的预处理设计是在 lib 层加一层 snapshot 转换，把 raw message 拆成"user 偏好暗示 / 失败信号 / 项目决策"三栏候选，再喂给 reflection-agent prompt。预处理本身用 heuristic（regex / keyword match）不调 LLM——譬如包含 "I prefer / I always / I never / 我喜欢 / 我从不" 的 user message 归 user 偏好栏；包含 "failed / error / 不行 / 报错" 的归失败栏；包含 "用 X 不用 Y / 决定用 Z" 的归项目决策栏。每栏最多保留 5 条，超出按时间倒序截断。

这种预处理跟 hermes curator 的统计表是同一种思路：**先用便宜的 heuristic 把信号筛出来，再让 LLM 做高质量判断**。LLM 不擅长"在噪声里找信号"，擅长"对清洗后的信号做判断"。

**为什么这么设计**：harvey MVP 选 raw slice 是因为简单、保留全上下文、避免预处理错过关键信号。但 hermes curator 的经验说明——结构化输入对模型友好得多，对 token 也省得多。

**tradeoff**：预处理本身可能错过重要 context（譬如某条用户偏好的"原因"在前 5 轮对话里，预处理只取最后 3 轮就丢了）。但成本是固定的：预处理代码大约 50 行 vs 原始 slice 0 行；token 节省 30-50%、信号密度提升约 7 倍。

另一个 tradeoff：heuristic 预处理是"宽进严出"——keyword match 召回率高（基本不漏 user 偏好），但精确度低（会把"I always forget my password"这种 false positive 也归 user 偏好栏）。这种 false positive 会让 reflection-agent prompt 多花 token 处理无关信号，但不会产出错的 candidate（reflection-agent 自己会判断）。所以 heuristic 宽一点是安全的。

**对 harvey 的产品含义**：MVP 第一版可以走 raw slice + prompt 引导（prompt 里要求"先列 5 条最显著的 user 偏好/失败/事实 phrase，再判断要不要 remember"），观察 EVAL 分数；如果 EVAL 平均 < 0.8 且失败原因里"模型被中段 tool result 带偏 / 错过最后 user message"占 ≥ 30%，第二版加 lib 层结构化预处理。这是个 v0.2 决定，**MVP 不做但要在 spec 里留口子**——snapshot 接口 typed 成"接收 raw message[] 或 preprocessed bundle"两种 shape，切换时只改 lib 层不改 reflection-agent。

### 3.8 connection abort race 是 harvey 独有的 hazard（harvey 自创）

**现象**：hermes curator 不需要处理"反思跑到一半用户又发消息"的 race condition——curator 是 7 天一次的离线任务，和对话不同时。harvey 是每轮触发，必然遇到：用户发完一条 → 反思入队 → 反思跑了 30% → 用户又发一条触发 abort + 新反思 → 旧反思怎么办？

**机制详解**：harvey 的隔离三件套是 dedupKey + replace-on-duplicate + isAborting flag。

dedupKey 让 p-queue 知道"这是同一个 session 的反思"；replace-on-duplicate 让新任务把旧的踢出队列（旧的还没跑就 cancel；旧的已经在跑就让它跑完写盘，但 isAborting flag 会让 reflection-agent 在下一个 tool call 检查点退出）。这一组规则在 hermes 没有任何先例，harvey 必须**自己发明、自己实测**。

具体的事件顺序：用户消息到达 → 主 agent.abort() → Pi 内部触发 agent_end → harvey listener 检查 isAborting flag → 如果 isAborting 为 true 就不入队（避免 abort 的对话还触发反思）→ 主 agent 处理新消息 → 新一轮 agent_end → 入队新反思（这次 isAborting 是 false）。

isAborting 的 race 还有一个微妙处：listener 检查 flag 和 enqueue 之间不能有任何 await，否则 flag 状态可能在中间被改。所以 listener 必须是同步代码——这也回到 §4.1 第 3 条"listener 第一行就 structuredClone"的设计：同步、快、不让出执行权。

**为什么这么设计**：用户感知层面，"我刚发了消息，agent 还在反思上一条"会让 agent 显得迟钝。replace-on-duplicate 的产品含义是"始终反思最新版的对话"。同 session dedup 保证了同时只有 1 个 session 的最新反思在跑；跨 session 互不干扰。

abort 路径的设计哲学：反思的存在不能让 agent 看起来"被反思拖累"。如果用户 abort 了主对话，反思也应该尽快停——哪怕浪费已经花的 token，也比让用户感觉"agent 卡住"好。

**tradeoff**：旧反思跑了 70% 被 abort 浪费的 token 没法回收。可以接受——因为同一个 session 的旧反思，价值跟新反思高度重叠（新反思包含旧反思的所有信息 + 用户最新发言）。如果旧反思没被 abort 而是跑完了，会写两份 candidate；这也可以接受，因为 producer 模式本来就允许多份候选共存，promotion 阶段会去重。

另一个 tradeoff：isAborting 检查点必须放在 reflection-agent 的"每次 tool call 之间"——如果只放在最开始，反思跑了 90% 之后才检查没意义；如果每个 token 都检查，性能下降。tool call 间隔是个合理颗粒度。

**对 harvey 的产品含义**：阶段 4 实施前必须 verify Pi 在 abort 路径上 agent_end 事件的触发顺序——abort 后 agent_end 是否会触发？如果会，listener 必须先检查 isAborting flag 再 enqueue（否则 abort 后还入队一个反思，相当于 abort 没用）。spec §3.5 已经标了"实施期 verify 项"，**这是 harvey 测试用例的最高优先级**。这个 verify 没做完不能写 reflection 任何代码——见 §5 Q1。

测试方面，必须有一个 unit test 覆盖 abort 路径——故意在 reflection-agent 跑到一半时 abort，断言 reflection-agent 在下一个 tool call 检查点退出且不写盘。faux LLM provider（CLAUDE.md 规定 CI 不能跑真 LLM）需要支持"假装跑很久"——譬如返回一个 200ms delay 的 fake response，给 abort 一个时间窗口。

### 3.9 失败兜底必须三层 + 永不抛异常

**现象**：hermes curator 三层 try/except——maybe_run_curator 入口、_llm_pass、_run_llm_review——任何一层异常都不会传到主进程，最多写一行 last_run_summary。harvey spec §3.3 已经吸收了这个模式（listener try/catch + p-queue task try/catch + reflection-agent prompt try/catch）。

**机制详解**：三层不是过度防御，是因为反思链路有三种独立失败模式——

(a) listener 同步代码 bug（譬如 structuredClone 遇到非可克隆对象、agent.state.messages 是 undefined、dedupKey 计算函数抛异常）；

(b) p-queue task 内部错（譬如 reflection-agent 构造时 provider 配置缺字段、transformContext 工厂抛异常、tool registry 注册失败）；

(c) LLM 调用错（譬如网络超时、provider 限流、API key 过期、模型返回 malformed 响应）。

每一种都得在自己的层捕获，不能让一种失败模式把整个 listener 注册废掉。具体的边界划法：layer 1 catch 同步异常（防止 listener 整个挂掉）、layer 2 catch promise rejection（防止 p-queue 整个停转）、layer 3 catch LLM 错（防止单次失败传播到队列）。

每一层 catch 后的行为都不同：layer 1 catch 后只 log 不入队（这条 turn 反思放弃），layer 2 catch 后 log + finally 块 dispose reflection-agent（资源清理），layer 3 catch 后 log + 累加失败计数（用于"连续 5 次失败"通知）。

**为什么这么设计**：反思是后台任务，**任何异常都不能干扰前台对话**。如果反思崩了，主对话必须无感继续；用户最多在日志里看到"反思失败"——这是 hermes 和 openclaw 一致的产品决策（反思 < 主对话）。

这条产品边界还有个潜台词：用户对反思的期望是"锦上添花"而不是"必须工作"。如果有一天反思因为 provider 故障停了几小时，用户的主对话仍然要能用——这跟主对话本身的可用性是两个不同的 SLA。

**tradeoff**：三层 try/catch 容易吞掉真正的 bug（譬如 reflection-agent 构造的 typo 会被 catch + log 掩盖）。所以日志必须详细——每一层 catch 都写 ts + sessionId + layer + error + stack 进 reflection.log，且阶段 4 实施时必须有 unit test 故意制造每层异常，确认日志里能看到。否则三层兜底等于三层"消失工厂"。

另一个隐性 tradeoff：catch 后立即重试 vs 不重试？harvey 的选择是不立即重试（下一次 turn 会自然重试），因为立即重试容易在 provider 限流时雪崩。Hermes 也是这个选择。

**对 harvey 的产品含义**：spec §3.3 已经写了三层兜底，保持。但**新增需求**：harvey 是高频触发 + 用户对学习有期待，静默失效会让用户感觉"agent 没在学"——所以 spec §7 的"连续 5 次失败 channel 通知"是 hermes 没有但 harvey 必须有的功能（hermes 7 天一次静默失败影响小，harvey 每轮失败累积到 5 次大概是 5-10 分钟，必须告警）。

通知本身要带 cooldown（譬如 1 小时内不重发同类通知），避免用户被 50 条"反思失败"刷屏。同时通知要明确说"反思组件挂了，主对话不受影响"——避免用户误以为整个 agent 出事。

### 3.10 producer vs mutator：harvey 选 producer 的产品后果

**现象**：harvey reflection 是 producer 模式——只写 pending 候选文件，不动 MEMORY.md（promotion 才动）。这跟 hermes curator 的 mutator 模式（直接改 skill 库）是两条不同的产品哲学。

**机制详解**：producer 模式的运行时行为：reflection-agent 调 remember tool → 写 pending/<sid>-<ts>.md → 候选堆在 pending 目录里 → 用户在 nudge 时机看到候选 → 用户 promote/dismiss → 主 MEMORY.md 才被改。整个链路里反思只产出"建议"，决策权在用户（v0.1 手动）或后续的 promotion 自动化（v0.2+）。

mutator 模式的对照：reflection-agent 直接写 MEMORY.md → 主对话下一轮就读到新 fact → 用户感知"agent 自己学会了"。中间没有用户控制点。

两种模式的产品语义完全不同——producer 是"agent 给你建议你确认"，mutator 是"agent 自己进化"。

**为什么这么设计**：harvey 选 producer 的核心理由是"信任建立要逐步"——用户第一次用 harvey 时不可能信任 agent 的判断力，必须有一段"用户审核反思候选"的磨合期。如果 day 1 就是 mutator，反思学错一条 fact（譬如把"用户讨厌 Rust"刻进 MEMORY.md），用户感知"agent 突然行为怪了"且不知道原因——信任直接破产。

producer 模式给了用户一个**显式的审核入口**——用户能看到反思学了什么，能反对，能修正。这是个慢但稳的路径。

hermes 选 mutator 是因为它的 skill 库是工程师管的，不是日常用户管的——工程师能容忍"自动改库"的风险，因为他们看 git diff 就能 review。harvey 的目标用户是个人用户，不会看 diff。

**tradeoff**：producer 模式的代价是"学了不立即用"——反思学到一条事实，要等用户 promote 后下一轮才被注入主对话，体感"agent 学得慢"。mutator 模式的代价是"错了不知道"。在 harvey 的产品阶段，慢比错好。

另一个 tradeoff：producer 模式让 promotion 阶段有自己独立的复杂度——pending eviction、promote/dismiss 命令、nudge 机制（推荐用户审核）。这些是 v0.2+ 的工作量，但在 v0.1 reflection 设计时就要预留接口。

**对 harvey 的产品含义**：MVP 阶段反思 = producer，**严禁退化成 mutator**——哪怕"为了快速验证学到的东西能不能影响主对话"也不能改。如果想测端到端效果，应该走"用户手动 promote 候选 → 进 MEMORY.md → 下一轮注入"的流程，而不是绕过 promotion。

producer 模式的另一个好处：reflection 失败的容错性极高——pending 写错了、写半截、写重复，都不影响主对话，只是用户 promote 时看到垃圾候选。这种"失败软着陆"是 producer 模式的天然优势，是 §3.9 三层兜底设计的产品基础。

### 3.11 reflection 用 Pi.Agent 而非裸 LLM call（ADR-010 的产品依据）

**现象**：ADR-010 决定 reflection 是一个完整的 Pi.Agent 实例（带 systemPrompt、tools、transformContext、agent loop），而不是直接调 OpenAI completion endpoint。这条决定看起来"工程口味"，但底层是个产品判断——反思的输出质量决定了整个模块的产品价值，质量上不去就归零。

**机制详解**：裸 LLM call vs Pi.Agent 在反思场景的区别——

- **裸 LLM call**：input 是"snapshot + 'judge what to remember'"，output 是文本，用 regex 或 JSON parse 提取 candidate。模型只能基于 snapshot 内容决定，不能查"我之前是不是已经记过这个"，不能读"用户提到的那个文件实际写了什么"。一次 completion 完成所有判断，没有 round-trip 灵活度。

- **Pi.Agent**：模型有 tool 调用能力——search_memory 查已有 memory（避免重复）、read_file 查项目事实（确认正确性）、最后通过 remember tool 写候选。模型在小循环里自主决策"先查再写还是直接写"，更像一个有上下文的判断者而不是单次 completion。每次 tool call 是一次"模型决定下一步做什么"的机会。

ADR-010 的决定基于一个观察：反思的高质量产出需要 fact-check 能力，fact-check 需要 tool 调用，所以反思必须是 agentic 流程而不是 single-shot completion。

**为什么这么设计**：反思的产品价值不只是"提取事实"，而是"提取**正确且不重复**的事实"。

正确性需要查文件确认——譬如用户在对话里说"我项目用 Vue"，反思如果直接信用户写一条 candidate "用户用 Vue"，但 fact-check package.json 是 React，candidate 就是错的。错的 candidate 一旦 promote 进 MEMORY.md，下次主对话就会按 Vue 推理，用户体感"agent 越用越奇怪"。

不重复性需要查已有 memory——避免把已经记过的 fact 再写一遍，这是 confirmation bias 的另一面（不是错的，是冗余的）。冗余 candidate 多了会让 pending 目录变垃圾场，promotion 阶段消耗成本暴涨。

这两件事都需要 tool 调用，裸 LLM call 做不到。

**tradeoff**：Pi.Agent 比裸 LLM call 重——构造成本高（要传 systemPrompt、tools registry、provider 配置）、运行时多 1-3 个 round-trip（tool call 来回）、failure mode 多（tool 错、agent loop 死循环）。但反思是低频任务（每轮一次，dedup 后实际更低），重一点可以接受。

如果反思变成"裸 LLM call + 后处理"，看起来便宜，实际产出质量低 → EVAL 不过 → 反思干脆不能 ship → 整个模块价值归零。这是个"看似省成本实则归零"的反模式——比"花更多 token 换更高质量"还差。

另一个隐性 tradeoff：Pi.Agent 是 harvey 整个产品的依赖底座，反思也用 Pi.Agent 意味着反思代码跟主对话代码共享 80% 的工程基础设施（同一个 Pi 升级路径、同一个 tool registry、同一个 transformContext hook）。这是工程上的复用收益。

**对 harvey 的产品含义**：ADR-010 是这个模块所有设计决策的根。理解它能解释为什么 §3.2 链路这么复杂（Pi.Agent 实例化 + 队列 + dedup）、为什么 §3.3 要 disable transformContext（Pi.Agent 默认会注入，所以要显式关）、为什么 §5 Q7 tool allowlist 是个开放问题（裸 LLM call 不需要这个问题）。

后续如果有人提"反思能不能砍成裸 LLM call 省钱"，要回到 ADR-010 的论证：质量 < 0.8 整个模块归零，不是省 token 的问题。可以省 token 的方向是 §3.7（结构化预处理减少 input token）和 §3.6（每日 cap 控总量），不是退化成裸 LLM call。

### 3.12 EVAL 工具是 reflection 模块的"温度计"

**现象**：spec §8 规定阶段 4 完成后跑 EVAL，平均分 ≥ 0.8 才进阶段 5。但 spec 没说 EVAL 工具长什么样、怎么用、谁打分。这是个 v0.1 必须落地的工具，不是抽象流程。

**机制详解**：EVAL 工具的最小可用形态是一个 CLI 命令——`harvey reflect eval`。运行时它做这几件事：

1. 从 reflection.log 随机抽样 N 条 entry（默认 50）
2. 对每条 entry，从 pending/ 找对应 candidate 文件，从 sessionId 找 session 文件还原对话上下文
3. 在终端展示三栏：原对话 snapshot（可截断）/ 候选 candidate frontmatter + body / "你的判断 [g]ood / [b]ad / [w]rong"
4. 把判断写到本地 CSV：ts + entryId + judgment + reviewerNote
5. 跑完输出三档分布 + 平均分

打分时 good=1.0, bad=0.5（候选不相关但无害）, wrong=0.0（候选有事实错误，promote 会污染）。平均分公式：sum(score) / N。

EVAL 不是单次跑——prompt 改一版要跑一次，调 transformContext 也要跑一次。所以 EVAL 工具必须**便宜**——不能依赖跑真 LLM（CLAUDE.md 禁止 CI 跑真 LLM），也不能跑全套 reflection 链路。它只读 reflection.log + pending/ 的存量数据，让人重新打分。

**为什么这么设计**：reflection 是没有上游对照的子系统，所有质量判断都靠人工——所以必须把"打分"做成 5 分钟能跑完一轮 50 条的轻流程，而不是"开个 spreadsheet 手填一晚"的重流程。Hermes 没有 EVAL 工具是因为它的反思在 plugin 里，hermes core 不评估；harvey 必须自己造。

**tradeoff**：人工 EVAL 成本 = 50 条 × 1 分钟/条 = 50 分钟。一周跑 1-2 轮可承受。但样本量 50 偏小——每条 candidate 的随机噪声大（坏运气抽到 5 个边缘 candidate 平均分就掉 0.1）。可以考虑分层抽样（按 type 字段均匀抽），但 MVP 阶段简单随机够用。

另一个 tradeoff：人工评分主观——同一条 candidate PM 觉得 good，工程师觉得 bad。MVP 阶段一个人打分够（PM 自己），多人打分要等阶段 5 之后。

**对 harvey 的产品含义**：EVAL 工具是 §4.1.6 的实施载体。MVP 必做，约 200 行 TypeScript（CLI + readline + CSV 写入）。spec §8 要补一段"EVAL 工具规范"——抽样大小、打分维度、CSV 字段。EVAL 不止用于 reflection——MEMORY.md 注入质量、nudge 准确性、router 路由准确性都可以套同一个工具，所以投资 EVAL 工具是有杠杆效应的。

### 3.13 holographic provider 的正则路径：对照"为什么 harvey 不能这么做"

**现象**：hermes 唯一的内置自动反思能力来自 holographic memory provider——它用正则匹配 user message 里的 "I prefer / I always / I never / 我喜欢" 等 pattern，命中就抽取出来当 fact 存储。这是个零 LLM 调用、零 token 的方案，看起来对 harvey 极有诱惑力——为什么 harvey 不直接抄？

**机制详解**：holographic 的工作流程：每条 user message 进来时同步跑一组正则；命中就把 match group 当 fact 写进本地 memory；不命中就不做事。整个过程几毫秒，不阻塞主对话，零成本。

但产出的"fact"质量很低——譬如用户说 "I prefer dark mode"，holographic 抽出 "dark mode" 当 fact，但缺失关键 context（dark mode 用在哪个 app？是临时偏好还是长期？）。模型在主对话里读到这条 fact 也不知道怎么用。

更糟的是 false positive——用户说 "I always lose at chess"，holographic 抽出 "I always lose at chess" 存为偏好，下次 agent 推荐"想下棋吗"会被这条 fact 误导（agent 会觉得"用户讨厌输棋，所以不要推荐"）。

**为什么这么设计**：hermes 的 holographic 是"零成本的提取"——目标用户是"完全不想花 token 跑反思的人"。它不追求质量，只追求 free + always-on。用户能容忍低质量是因为 hermes 的产品定位允许（用户随时手动改 memory）。

**tradeoff**：正则方案的成本是 0、延迟是几毫秒、token 是 0。代价是质量低（缺 context、false positive 高）。hermes 把这种 tradeoff 推给用户——选 holographic 还是 honcho 还是别的，用户自己定。

**对 harvey 的产品含义**：harvey **不能**走纯正则路径——产品定位要求"agent 越用越懂"，懂的前提是产出有 context、有质量。零成本零质量等于零产品价值。

但正则路径可以作为**预处理**的一部分（§3.7 提到的结构化预处理）——用正则把"包含 prefer/always/never 的 user message"标记出来当 reflection-agent 的输入提示，但最终判断仍然由 LLM 做。这是 "用便宜手段筛信号 + 用贵手段做判断"的经典分工。

值得 PM 记住的对比：harvey reflection 单次成本 ≈ 4K input + 400 output token；holographic 单次成本 ≈ 0；两者质量差距用 EVAL 量化大概是 0.2-0.4 分（从 holographic 的 ~0.4 到 harvey 目标的 ≥ 0.8）。这个 ROI 决定了"花 token 换质量"是值得的——只要 daily budget 不爆。

### 3.14 prompt 演化的版本化是基础设施，不是 nice-to-have

**现象**：hermes curator.py 在 git 历史里 prompt 字符串改了至少 5 次，每次改都是发现某种退化模式后的补丁。harvey reflection 的 prompt 必然走同样的演化路径，所以 prompt 必须从 day 1 版本化。

**机制详解**：版本化的最小实现是 prompt 字符串里写一个版本号常量（譬如 `PROMPT_VERSION = "reflection-v1.0.0"`），reflection.log 每条 entry 写这个版本号。prompt 改动时手动 bump 版本——不需要自动化。

更进一步的设计是 prompt 文件分目录（譬如 `agent/prompts/reflection/v1.0.0.md`、`v1.1.0.md`），代码引用最新版本。这样旧版本可以保留作为对照，回归测试时可以"用 v1.1 prompt 跑一下 v1.0 时代的 input snapshot"看分数变化。

EVAL 工具配合 promptVersion 字段，可以做 A/B 比对——"v1.0 平均 0.75，v1.1 平均 0.82"，量化判断改动效果。

**为什么这么设计**：reflection prompt 本质上是 LLM 的"配置"，跟代码一样需要变更管理。没有版本化，每次改 prompt 都是黑盒——分数好转还是恶化全靠记忆。这是 hermes 的痛点之一（curator.py 没显式版本号，要看 git log 才知道这周用的哪版）。

harvey 不能复刻这个痛——personal AI 的反思 prompt 改动频率会比 hermes 高（每周可能 1-2 次），无版本化等于慢性自杀。

**tradeoff**：版本化 + 文件分目录的成本是工程上多一些约束（不能直接改字符串，要新建文件 + bump 版本号）。但收益是"任何时候都能回溯""任何时候都能 A/B 比对"，对 EVAL 流程是放大器。

**对 harvey 的产品含义**：spec §8 EVAL 流程要明确写"每个 prompt 版本号必须独立 EVAL"——不能"我改了 prompt 就用旧分数当作新 prompt 的分数"。这是个工程纪律问题，不是技术问题。CLAUDE.md "先列 test case，再写代码"的纪律应该扩展到 reflection prompt——"先改 prompt + 跑 EVAL，再决定是否上线"。

### 3.15 候选文件命名约定决定 promotion 流程的复杂度

**现象**：spec §3.3 规定 pending 候选文件命名为 `<sessionId>-<ts>.md`。这个看似工程口味的细节实际决定了 promotion 流程能不能简单实现。

**机制详解**：sessionId 在前 + 时间戳在后的命名让 promotion 流程能用 `ls pending/<sessionId>-*` 直接拉出某个 session 的所有候选——按文件系统排序就是按时间升序。如果反过来命名（`<ts>-<sessionId>.md`），promotion 想"看某个 session 的所有反思候选"就要全目录扫描 + grep 文件名。

时间戳格式必须用 ISO 8601 或纯 epoch ms（不能用本地时间），否则跨时区用户的 ls 顺序乱掉。建议 epoch ms，简单且无歧义。

文件名不能含 candidate 内容摘要——譬如有人想做 `<sessionId>-<ts>-<topic>.md`，初衷是"用户从 ls 一眼看出每条候选讲什么"。但这破坏了 ls 排序、增加 LLM 调用（生成 topic 需要再调一次 LLM），且 topic 抽错了文件就难找。让 frontmatter 的 text 字段承担"内容摘要"职责即可。

**为什么这么设计**：promotion 流程在 v0.2+ 实施，但 reflection 在 v0.1 就要写盘——文件命名一旦上线，后续 migration 成本高（已经存了几百条候选，改名要写脚本 + 灰度）。所以 v0.1 的命名必须"猜对未来"。

**tradeoff**：sessionId 在前的代价是 ls 看不到全局时间顺序——按时间排所有 session 的候选要走一层 sort。但 promotion 流程通常按 session 看而不是按全局时间看，所以这个代价不大。

**对 harvey 的产品含义**：spec §3.3 已经规定了命名格式。落地时唯一要小心的是时间戳精度——必须含毫秒（避免同一秒内多次反思碰撞）。同时建议加一段防御性代码：写盘前 stat 一下文件是否已存在（理论上 dedup + 时间戳应该不会碰撞，但毫秒精度仍可能在极端高频场景下撞上），存在就 +1ms 重试。

### 3.16 多 agent 场景下的反思隔离

**现象**：harvey 是多 agent 系统（CLAUDE.md 描述），不同 agent 有自己的 SOUL.md / AGENTS.md / MEMORY.md。反思必须按 agent 隔离——agent A 的反思不能产出给 agent B 用的 candidate。

**机制详解**：每个 agent 有自己的 sessions/ 目录，dedupKey=sessionId 自然按 agent 隔离。但 reflection-agent 实例化时也要按"被反思的主 agent"配置——不同主 agent 用不同的 reflection prompt？同一个 prompt？这是个开放设计点。

MVP 阶段建议：所有 agent 共用同一个 reflection prompt 和同一个 reflection provider 配置；reflection-agent 实例化时把"被反思 agent 的 SOUL.md 摘要"作为 context 注入（不是注入完整 transformContext，是只注入"这个 agent 是什么角色"的 1-2 句摘要）。

这样反思能针对 agent 的角色判断"什么值得 remember"——譬如 coding agent 关心技术偏好，writing agent 关心风格偏好。

**为什么这么设计**：完全统一 prompt 会让反思忽略 agent 角色差异；完全 per-agent prompt 又增加配置复杂度。"统一 prompt + 注入角色摘要"是个折中。

**tradeoff**：注入角色摘要会让 reflection-agent prompt 变长（多 100-200 token），且如果 SOUL.md 改了反思 prompt 的"实际内容"也跟着变（hard to A/B 比对）。但收益是反思有 agent 感知，质量更高。

**对 harvey 的产品含义**：MVP 实施时 reflection-agent factory 接受 "agentId" 参数，根据 agentId 查 SOUL.md 摘要注入。reflection.log 也要带 agentId 字段，便于按 agent 分别 EVAL（不同 agent 反思质量可能不一样）。

---

## 4. 对 harvey 的产品决策建议

### 4.1 v0.1 必做

**1. 三层 try/catch + 永不抛异常 + reflection.log ndjson**

- **用户/产品影响**：反思是后台任务，崩了不能影响前台对话——这是 hermes/openclaw 共同的产品边界，没什么好讨论的；harvey 必须从 day 1 守住。机制上，反思链路有 3 种独立失败模式（listener 同步 bug、p-queue task 错、LLM 调用错），每一种都得在自己的层捕获，否则一次 listener 异常会把整个反思注册废掉——node 的 EventEmitter 一旦 listener 抛 uncaught exception，那条事件链路在某些版本会被自动 detach，相当于 listener 永久失效。reflection.log 用 ndjson 格式（每行一条 JSON）便于后续 EVAL 工具消费——每次反思后写 ts + sessionId + agentId + candidateCount + tokensUsed + durationMs + promptVersion + error?。promptVersion 字段是为了 prompt 演化时能 A/B 对比哪个版本产出哪些 candidate；没这个字段，几个月后想问"v3 prompt 上线后质量是涨是跌"答不出来。
- **工程量级**：小（在 spec §3.3 框架上加 3 个 try/catch + pino logger 配置）
- **优先级**：v0.1 must
- **不做的代价**：listener 一次未捕获异常 → 后续所有 turn 都不再触发反思 → 用户感知"agent 突然不学了"——而且因为静默，用户不会知道为什么。这是 hermes 早期事故反复出现过的模式，必须从 day 1 防住。补救成本远大于预防成本——一次线上事故的归因调查通常要 1-2 天，而预防只要 30 行代码。这条不做配合"连续失败通知"也做不出来（通知机制本身需要日志数据）——所以这条是其他几条的前置依赖。

**2. 独立 reflection provider 配置（独立 api_key / base_url / api_mode）**

- **用户/产品影响**：reflection 跑在主对话之外，烧的是同一个 LLM 配额。如果不隔离，反思高峰期会把主对话的 quota 抢光——用户体感是"我发消息，agent 半天不回，但后台日志里反思在疯跑"。机制上，hermes 用三档 fallback（专用 → 旧版兼容 → 主对话）；harvey 简化为两档（reflection.provider/model/apiKey/baseUrl → main），没有 legacy 项不需要兼容。这一条是 ADR-010 的工程基础——ADR-010 决定 reflection 是 Pi.Agent 而不是裸 LLM call，所以 provider 隔离也必须做到 Pi.Agent 实例级（不能"主对话用 client A，反思用 client B 但底层是同一个 fetch"，因为 rate limit 是按 api_key 维度算的）。harvey 的目标用户用 MiniMax 或 Codex API（参考 user memory），两者都支持 OpenAI 兼容格式，意味着用户大概率有"同一个账号、同一个 key"的场景——provider 隔离必须能让用户给反思配 cheap model（譬如反思用 mini，主对话用 sonnet）来省钱，不只是 rate limit 隔离。
- **工程量级**：小（config.json schema 加一个 reflection 块 + lib 层加 provider 解析函数）
- **优先级**：v0.1 must
- **不做的代价**：用户 LLM 账户配额不够时（典型 free tier），反思和主对话互相 starve，整个 agent 表现像在 throttle 之下——用户感知"产品质量差"，归因到 harvey 而不是 quota 问题。这是 hermes 上线第一周就碰到的事故。补救成本：要重写 Pi.Agent 实例化路径，已经写了 reflection 代码的话每个调用点都要改，从 1 天工作量变成 3-5 天。

**3. 反思 input 必须是 structuredClone 深拷贝 + 不持主 agent 引用**

- **用户/产品影响**：reflection-agent 跑的时候，主对话 agent 还可能继续接收新消息、修改 messages 数组。如果反思持有主 agent 的 messages 引用，reflection 跑到一半看到的状态是"半新半旧"——产出 candidate 会被主对话状态污染。典型表现：用户在 reflection 跑到 50% 时发了一条新消息，主 agent 把这条 push 进 messages，reflection-agent 第二次 read 这个引用就看到了"未来的"消息——产出的 candidate 里出现"用户提到了 X"，但 X 是反思开始之后才说的，candidate 时间线错乱。机制上 spec §2 关键边界 3 已经规定了这条，落地时 listener 第一行就 structuredClone 最近 N 条消息，后续所有操作只对 snapshot。同时 listener 入队的对象只包含 snapshot 数据，不包含任何对 agent 实例的引用，确保 reflection-agent 即使要查 memory 也只能通过自己的 transformContext，不能从主 agent 状态里"偷看"。单测要写一条断言：反思 task 执行期间 mutate 主 agent.state.messages，反思看到的 snapshot 内容不变——这是 invariant 测试的最佳形式。
- **工程量级**：小（一行 structuredClone + 单测确认无引用）
- **优先级**：v0.1 must
- **不做的代价**：典型 race condition——反思偶尔产出半截 candidate，调试时无法稳定复现（race 难复现），工程师查 1-2 天才能定位。从 day 1 写对零成本，事后修要重写 listener 入队路径。这种 race 的特点是测试通常发现不了——本地单跑反思都正常，只有真实多用户高频对话才暴露——所以"晚做"= "上线后才发现"。

**4. dedupKey=sessionId + p-queue replace-on-duplicate + concurrency=1**

- **用户/产品影响**：用户在同一个 session 短时间发 5 条消息，不应该触发 5 次反思——浪费钱、且前 4 次反思的产出会被第 5 次覆盖。机制上 dedupKey 选 sessionId（不是 agentId）的原因是：不同 peer 的 session 必须各自反思（用户在 telegram 和 cli 分别说不同的事），同一 session 的连续触发可以合并。replace-on-duplicate 让新任务把队列里旧的踢掉；如果旧的已经在跑，旧的跑完仍然写盘——这是因为反思是 producer 模式，多写一份 candidate 没关系（pending eviction 会按 confidence 兜底）。concurrency=1 保证同一时刻只有一个反思在跑，避免反思之间互相 starve LLM provider。这一组规则的特殊性：harvey 自己发明，p-queue 库 native 不支持 dedup，需要在 p-queue 之上自实现一个 keyMap——把已入队的 task 按 dedupKey 索引，新 task 入队时 lookup keyMap，命中就覆盖旧的。三件事必须一起做才有意义——单独的 concurrency=1 会让用户活跃 session 排队等几分钟，单独的 dedup 会让 5 个不同 session 互相 starve provider。
- **工程量级**：中（封 p-queue + 实现 replace-on-duplicate 自定义逻辑——p-queue 默认不支持 dedup，需要自己维护 keyMap）
- **优先级**：v0.1 must
- **不做的代价**：用户活跃 session token 烧 5 倍；反思 candidate 重复堆积，pending 目录变垃圾场；后续 promotion 流程负担飙升。这条不做的代价随对话频率线性放大，越早做越省事。如果 v0.2 才补，已经积累的垃圾 candidate 还要一个迁移脚本清理。早期用户对 token 浪费最敏感（用户还在评估"这个产品值不值得用"），第一周烧爆账单 = 第一周流失。

**5. Reflection-agent 的 transformContext 必须 disable memory + nudge 注入**

- **用户/产品影响**：reflection-agent 看不到自己上次写的东西很关键——否则会 confirmation bias（"上次说 X，这次也说 X"），还会陷入 nudge 反思自己 nudge 的死循环。机制上对照 hermes curator 的 skip_memory + skip_context_files + nudge_interval=0 三件套。harvey 用 transformContext hook 注入 memory，所以 reflection-agent 的 transformContext 必须要么是 noop，要么显式跳过 MEMORY.md / pending 注入。这条规则对反思质量的影响是 binary 的——不做就反思废掉（confirmation bias 进一步触发就再也回不去），做了就 work。"再也回不去"的具体机制：confirmation bias 是个正反馈——反思看到旧 memory → 倾向印证 → 写出印证 candidate → 用户 promote → MEMORY.md 更厚 → 反思看到更多旧 memory → 更倾向印证。一周内整个 memory 库变成一个回声室，新观察进不来。
- **工程量级**：小（agent 包里给 reflection-agent 工厂传一个特殊 transformContext）—— **但前置依赖**：必须先 verify Pi.Agent 是否允许 per-instance disable transformContext。如果不允许，需要 lib 层封装一个特殊版本（中等工程量）。具体方案见 §5 Q1。
- **优先级**：v0.1 must
- **不做的代价**：第一周反思就会出现"反思自己写的 candidate"和"反思 nudge"两种典型死循环；EVAL 分数永远上不了 0.8——阶段 5 卡死。这一条与 EVAL 门槛是绑定关系，没它 EVAL 没意义。这一条不做的次级代价：用户向工程师反馈"反思都在重复"，工程师会开始怀疑 prompt——花一周调 prompt 都没用，最后才发现是 transformContext 的问题，调试路径完全错误。

**6. EVAL 平均分 ≥ 0.8 才进阶段 5**

- **用户/产品影响**：reflection 是没有上游对照的子系统，第一版 prompt 不可能写对。EVAL 是 harvey 唯一的质量门槛——人工评 N 个 candidate（譬如 50 条），按"应该 remember/可以丢/学错了"三档打分，平均分到 0.8 才能让 reflection 真正影响用户（进 nudge → MEMORY.md 注入主对话）。机制上比 hermes 严格——hermes 只有 prompt 行为单测（验证 prompt 字符串结构对不对），没有 LLM 输出质量门槛。0.8 这个数字的依据：低于 0.8 意味着每 5 条候选里至少 1 条是错的，错误候选一旦 promote 就永久污染 MEMORY.md，用户感知"agent 越用越奇怪"，远比"反思暂时没 ship"严重。EVAL 工具的实现是个人工 + 半自动混合：从 reflection.log 随机抽样 50 条 entry，显示原对话 snapshot + 候选 candidate，让 PM 或工程师手动按三档打分，结果写本地 CSV——分数不达标 → 调 prompt → 重跑 → 再 EVAL，循环到达标。这个流程类比 model fine-tuning 的 RLHF 评估阶段，只是规模小到一个人手工能做。
- **工程量级**：中（写 EVAL 工具：从 reflection.log + pending/ 抽样、显示原对话 + 候选、记打分到本地 CSV；规模 200 行）
- **优先级**：v0.1 must
- **不做的代价**：低质量反思直接进 MEMORY.md 注入主对话——错误 fact 污染主 agent，用户感知"agent 越用越奇怪"，且因为 fact 不会自动撤销，污染**永久存在**直到用户手动删除。这比"没反思"严重一档。EVAL 不通过时 fall back 到"只写 pending 不进 MEMORY.md"是安全的妥协，不需要砍 reflection 整个模块——pending 仍然写盘，用户可以人工 review，只是不自动 promote。这个 fallback 也是 ADR-001 nudge 推迟的兼容方案——nudge 还没做，promote 默认全人工，等于天然 EVAL gate。

**v0.1 必做的 6 条互相依赖关系**：

- 第 1 条（三层兜底 + ndjson 日志）是其他几条的前置——没日志，"连续失败通知""token cap 监控""EVAL 工具回溯"都做不了。
- 第 2 条（独立 provider）是 ADR-010 的工程基础——选了 Pi.Agent 但 provider 不隔离等于把反思当主对话开销算。
- 第 3 条（snapshot 隔离）和第 4 条（dedup + 队列）是反思能正确运行的工程不变量——破坏任意一条会出 race / 浪费 token。
- 第 5 条（disable transformContext）是反思质量的前提——破坏会让 EVAL 永远过不了 0.8。
- 第 6 条（EVAL 0.8 hard gate）是把上面 5 条的工作量"兑现成产品价值"的最后一公里——前 5 条做对但没 EVAL 工具兜底，仍可能 ship 一个低质量反思污染用户。

6 条必须**一起**做，少做任意 1 条整个模块的产品价值都打折。这是 reflection 模块跟其他模块的关键差异——大多数模块可以"先做骨架再补优化"，reflection 不行。

### 4.2 v0.1 可做可不做

**1. 每日 cumulative token budget**

- **用户/产品影响**：用户在群里疯狂聊天 200 turn 时，单看每条反思都合规（4K input + 400 output），累积起来烧爆账单。机制上加一层 daily budget cap，超了今日跳过所有反思 + 通知。dailyTokenBudget 默认值要保守——譬如 200K input + 30K output，相当于约 50 turn 的 quota，足够日常对话不触顶；用户用爆了再调高比反过来安全。这条与 §4.1 第 2 条（独立 reflection provider）配合得最好——provider 隔离让用户能给反思单独配 cheap model 降单价，daily budget 让总量可控，两条一起挡住 token 失控的两个轴（单价 + 量）。
- **工程量级**：小（state 文件加一个 dailySpend 字段 + 每次反思前后读写 + 跨日 reset）
- **优先级**：v0.1 nice-to-have（v0.1 用户预期日均 50 turn 以内，单 turn 4K input + 400 output 累计总日预算 < 500K token，不太可能爆掉）
- **不做的代价**：早期用户 LLM 账单偶发翻倍，归因痛苦——用户会怀疑 harvey 有 bug 或者 LLM provider 在乱扣。补上 1-2 周内不痛；半年后用户对话规模变大就必须有。如果晚补，已经爆账单的用户大概率不会回来。

**2. remember tool 加 replaces?: <memory_id> 字段**

- **用户/产品影响**：reflection-agent 经常会写"更新已有 memory"的 candidate（譬如用户偏好从"喜欢深夜工作"变成"喜欢清晨"）。如果不让模型显式声明这是个 update，promotion 阶段就只能猜——猜错了主 MEMORY.md 同时存在两条矛盾事实。机制上对照 hermes 的 absorbed_into 模式：让模型在 mutation tool call 里**自己声明意图**，比事后让代码猜可靠一个数量级。这条是为阶段 5（promotion 自动化）做的提前布局，MVP 阶段虽然用户手动 promote，但 frontmatter 里的 replaces 字段已经能让用户在 EVAL 时一眼看出"这是个更新还是新增"。
- **工程量级**：小（remember tool schema 加可选字段 + frontmatter 加 replaces 字段 + prompt 文档加用法示例）
- **优先级**：v0.1 nice-to-have（promotion 自动化要到阶段 5，MVP 阶段用户手动 promote 时可以自己 dedup）
- **不做的代价**：阶段 5 promotion 自动化时被迫做"内容相似度去重"，难度高且容易误伤——比从 day 1 让模型声明意图贵 5 倍。

**3. Prompt 内 <no-candidates reason="..."> 显式输出**

- **用户/产品影响**：低信号 turn（譬如用户只说了"好"），模型该输出"这一轮没什么值得记的"而不是空着。机制上对照 curator 的量化目标：用具体输出格式代替"judge wisely"。EVAL 时也方便区分"该输出 0 条"和"模型偷懒输出 0 条"——前者是模型工作正常，后者是 prompt 引导不够。
- **工程量级**：小（prompt 模板加一段说明 + lib 层 parse 一下）
- **优先级**：v0.1 nice-to-have
- **不做的代价**：EVAL 时很难判断"模型为什么没产 candidate"——是 turn 真的没信号，还是 prompt 引导不够。EVAL 信号变模糊，prompt 迭代速度变慢。

**v0.1 nice-to-have 的产品判断**：

三条 nice-to-have 都是"现在没有不会死，但补上对长期产品质量好"的事。建议按用户增长情况决定何时补——

- daily token budget：用户日均对话 turn 接近 100 时补（典型 power user 的临界点）
- replaces 字段：阶段 5 promotion 自动化前必须补（v0.1.5 阶段）
- no-candidates 显式输出：第一次 EVAL 跑完发现"低分都是没产 candidate 的 turn"时补

三条都不是 day 1 阻塞，但都不应该 defer 超过 6 个月。

### 4.3 v0.2+ defer

**1. Input 结构化预处理（提取最后 user msg + 第一条 assistant + 关键 tool result）**

- **trigger 条件**：阶段 4 EVAL 第一版跑完，平均分 < 0.8 且失败原因里"模型被中段 tool result 带偏 / 错过最后 user message"占 ≥ 30%。这两个条件**一起**满足才做——只有 EVAL 低不一定是 input 的问题（可能是 prompt 烂），只有"被带偏"也不一定要做（如果 EVAL 已经过 0.8 说明带偏不是主要问题）。
- **机制层面**：lib 层加一层 snapshot 预处理，把 raw message 拆成"user 偏好暗示 / 失败信号 / 项目决策"三栏候选，再喂给 reflection-agent prompt。预期 token 节省 30-50%、信号密度提升约 7 倍。预处理本身用 heuristic 不调 LLM——譬如"包含 'I prefer / I always / I never' 的 user message"归 user 偏好栏，"包含 'failed / error / 不行'"归失败栏。
- **defer 原因**：MVP 第一版用 raw slice + prompt 引导可能就够；预处理本身可能错过重要 context（前 5 轮的"原因"被砍掉）。先看 EVAL，再决定要不要做。MVP 阶段 snapshot 接口要 typed 成"接收 raw message[] 或 preprocessed bundle"两种 shape，留口子——切换时只改预处理层，不改 reflection-agent prompt 也能 work，是最小化迁移成本的设计。

**2. 跨 session 硬去重（normalized text hash）**

- **trigger 条件**：阶段 5 跑半年后，reflection.log 显示重复 candidate（用户在不同 channel 说同一句话）占比 ≥ 20%。20% 是个判断阈值——低于这个比例硬去重的复杂度不划算（容易误伤），高于这个比例就证明 prompt 软约束不够。
- **机制层面**：lib 层在写 pending 前对所有 MEMORY.md 行做 normalized text hash 比对（小写 + 去标点 + jaccard 相似度），重复就拒写。Jaccard 阈值要保守（譬如 0.85+），否则会把"我喜欢深夜工作"和"我喜欢晚上工作"误判成同一条，丢掉细微差别——细微差别在用户偏好里往往是关键信息。
- **defer 原因**：MVP 阶段 prompt 内要求 search_memory check-before-write 是软约束，预期能挡住 70%+ 重复；剩下 30% 由 pending eviction（按 confidence 排序）兜底。跑过半年看实际比例再补硬去重。提前做的代价：误伤导致 candidate 漏写，PM 无法察觉（漏写没有信号），半年后才发现。

**3. Reflection quality dashboard / per-run report**

- **trigger 条件**：用户开始问"你最近学了什么"或反思失败率开始波动，需要可视化。"用户主动问"是个好的 trigger——说明用户开始把反思当产品功能而不是后台噪声看，这时投资可视化才有 ROI。
- **机制层面**：对照 hermes 的 per-run JSON+MD 报告，做一个 harvey reflect history 子命令展示最近 N 次反思的输入摘要、产出 candidate 列表、token 花费、错误。最简版本可以是 CLI table 输出，不需要 web UI。
- **defer 原因**：MVP 一行 ndjson 已经能让工程师手 jq 出所有需要的信息；用户层面的可视化要等阶段 5 之后。harvey doctor 显示最近 5 次反思状态足够 MVP 阶段排查。

**4. Reflection registry / 多种反思 agent 并行**

- **trigger 条件**：harvey 进入阶段 7+，开始有"代码评审反思""安全审计反思"等多种 reflection 需求。"第二种 reflection 用例"是关键 trigger——只有一种用例时 registry 是过度设计，两种用例就开始有重复代码，三种以上必须抽。
- **机制层面**：把 reflection 从 1 个 listener 抽成可注册的 hook 列表，每个 hook 有自己的 dedupKey 策略 / provider 配置 / prompt。对照 openclaw 的 agent_end hook 扩展点设计。registry 本身不需要 LLM call——纯 dispatch 层。
- **defer 原因**：MVP 单一 reflection 写代码时为它留接口（"reflection registry"）几乎零成本——但**真正实现多 hook** 要等到至少有第二种 reflection 用例。预先抽抽象层是经典 YAGNI 反模式，等需求出现再抽很容易（refactor 1 个 listener 比一开始就设计 N 个 listener 简单）。

**v0.2+ defer 的共同模式**：

4 条 defer 都满足 "MVP 不做不会死，trigger 条件出现再做" 的 pattern。trigger 条件一定是**可观测的**——EVAL 分数低、日志显示重复占比高、用户主动问、第二种 reflection 用例出现。可观测性靠 reflection.log + EVAL CSV 提供。

defer 不是"永远不做"——是"等数据告诉我们要做"。这种 data-driven 的 deferred 比 calendar-driven（"明年 Q2 做"）更稳。

### 4.4 主动不做

**1. 运行前 tarball snapshot + cross-file rollback**

- **机制**：hermes curator 跑前会把整个 skill 库打包到时间戳目录里，跑完出错可以整库回滚。这种快照机制是为 mutator 模式服务的——因为 curator 直接改 skill 库，跑错一片要能整体撤销。
- **产品代价**：harvey 不付——因为 reflection 是 producer 模式（只写 pending/，不动 MEMORY.md），失败 candidate 直接磁盘上扔即可，没有"批量 mutation 误改一片"的风险。pending 目录的 eviction 策略已经覆盖了"垃圾候选堆积"的等价问题。
- **永久切掉的用户场景**：无（这个能力 harvey 永远不需要）。如果未来 reflection 真的要从 producer 升级成 mutator（譬如"反思直接更新 MEMORY.md 不走 promotion"），这条要重新评估——但那是改产品定位的事，不是补 feature。

**2. 运行间隔 + 空闲双闸节流**

- **机制**：hermes 用 7 天 interval gate + 2 小时 idle gate 防止过度运行。这两个闸是为了 curator 的 mutator 性质服务的——直接改 skill 库的操作必须稀疏（避免反复扰动），且必须避开用户活跃窗口（避免改库时用户在用）。
- **产品代价**：harvey 不付——节流策略完全不同：harvey 用 dedupKey + concurrency=1 + max_tokens cap + daily budget 这一组 4 件套替代。harvey 的 producer 模式不需要"避开用户"——反思跟主对话异步，反思写 pending 不影响用户。
- **永久切掉的用户场景**：无（每轮触发是核心产品决策，不是 bug——错过一次反思可能就漏掉一条用户偏好）。

**3. harvey curator pause/run/restore CLI 子命令**

- **机制**：hermes 有完整 CLI 控制 curator 的 pause、立刻 run、回滚到上一个快照。这套 CLI 是 hermes "skill 库是用户资产"产品定位的延伸——用户拥有 skill 库，所以应该能完整控制何时改它。
- **产品代价**：MVP 永远不做完整 CLI——harvey doctor 显示 reflection 状态（last 5 runs / failed count / today's token spend）就够。harvey 的反思候选是"系统建议"不是"用户资产"，用户控制点在 promotion（要不要采纳）而不是 reflection（什么时候跑）。
- **永久切掉的用户场景**：高级用户想"立刻让 agent 学一下"或"暂停学习一段时间"——这是边缘 use case，可以用环境变量 HARVEY_REFLECTION_DISABLED=1 兜底，不抽 CLI。如果未来用户呼声大，可以加 harvey reflection pause/resume 两个简单命令，但完整 pause/run/restore/rollback 永远不做。

**4. Active/stale/archived 状态机**

- **机制**：hermes skill 有完整的生命周期状态机（active → stale → archived），curator 根据时间窗口自动迁移。状态机的产品价值是"过期 skill 不再 invoke 但保留备查"——hermes 的 skill 是有生命周期的产品资产。
- **产品代价**：harvey memory 没有这种状态机——pending eviction（maxPending + confidence ranking）已经覆盖等价需求。harvey memory 是简单的"被注入 / 不被注入"二元状态，没有"暂时停用待命"的中间态。
- **永久切掉的用户场景**：无（用户感受不到 memory 的"状态"，只感受到"被推荐"和"没被推荐"）。

**5. Dry-run 模式**

- **机制**：hermes curator 有完整 dry-run banner + prompt 注入 + 全链路 dry_run=True 串联。这是给"用户想看 curator 会做什么但不真的做"准备的——mutator 模式必须有这个安全阀。
- **产品代价**：MVP 不需要——reflection 的"测试"是 unit test + EVAL，不需要 dry-run。EVAL 工具需要"不写盘版本"时，加一个 reflection.dryRun: true config flag 即可，不抽 dry-run banner + prompt 注入这套架构。harvey 的 producer 模式天然安全——pending 写错了不影响主对话，等于自带 dry-run 性质。
- **永久切掉的用户场景**：无。

**6. auxiliary.{task} 抽象**

- **机制**：hermes 把"非主对话的辅助 LLM 调用"抽成一个 auxiliary task 体系，每种 task（curator / compaction / grading）可以配独立 provider。这个抽象适合"有 N 种 background agent"的场景。
- **产品代价**：harvey MVP 直接 config.reflection.{provider, model, apiKey} 一层平铺即可。MVP 只有 reflection 一种 background agent，抽 auxiliary 是过度设计。
- **永久切掉的用户场景**：未来加更多 background agent 时需要再抽——但 MVP 阶段这个抽象是过度设计。Defer 到 §4.3 第 4 条 reflection registry 一起做。

**7. Skill 内容相似度自动合并**

- **机制**：hermes curator 用 LLM 判断两条 skill 是不是讲同一件事，是的话合并成 umbrella skill。
- **产品代价**：harvey 不做——MVP 阶段 pending 候选数量预期 < 200 条，用户人工 review 时一眼能看出重复。promotion 阶段的合并交给用户判断，不抽 LLM。
- **永久切掉的用户场景**：用户 promote 时手动判断重复——增加用户每次 promote 的认知负担约 5 秒/条，但 MVP 阶段量小可以接受。如果 promote 量大到用户抱怨"看不过来"，再考虑 §4.3 第 2 条硬去重。

**主动不做的统一逻辑**：

7 条主动不做都是 hermes 为 mutator 模式 + skill 库语义服务的能力，harvey 是 producer + memory 语义，原生不需要这些。识别"哪些上游能力是产品定位驱动的"，不要照搬——是 PM 看 §2.4 三者深层差异时的实践收益。

如果未来 harvey 产品定位变化（譬如真要做 enterprise 版本），这 7 条要重新审视。但只要保持"个人 AI assistant + producer 反思"的定位，这 7 条永远不要做。

---

## 5. 待 PM 拍板的开放问题

### Q1: Pi.Agent 是否允许 per-instance disable transformContext？

这是阶段 4 的 blocking spike——结果决定 reflection 实施路径要重写多少次。

- **选 A（允许 per-instance）**：reflection-agent 工厂直接传一个 noop transformContext 即可。零额外代码，最干净。机制后果：reflection 实施只需 1 周，不需要 lib 层封装；Pi 升级风险也小（per-instance 配置是 Pi 的公开 API，升级时通常向后兼容）。
- **选 B（不允许，必须全局）**：lib 层封一个 PiAgentNoContext 特殊版本，内部 monkey-patch 或继承覆盖。中等工程量、对 Pi 升级敏感（升级时如果 Pi 改了 transformContext 实现，封装层可能挂掉）。机制后果：reflection 实施延长 1-2 周，且每次 Pi 升级都要 regression test。还违反 CLAUDE.md "禁止修改 Pi 源码"的约束（虽然不改源码，但封装层等于"重新实现 Pi 的一部分"）。
- **选 C（Pi 不支持但允许传一个 always-empty-string 的 transformContext）**：用 A 的方式实现，但需要 verify Pi 的代码路径能容忍 transformContext 返回空串（不会崩）。机制后果：与 A 等价但风险高一点——如果 Pi 在拼 prompt 时假设 transformContext 至少有 1 个字符，会出怪 bug。verify 时要测"transformContext 返回 ''" 和"返回 undefined"两种情况，spike 本身就要 1 天。
- **作者倾向**：阶段 4 第一周做 verify spike，结果决定走哪条。**spike 之前不能写任何 reflection 代码**——这是阶段 4 的 blocking step。spike 本身工程量小（半天能跑完），但结果决定后续路径分叉。如果 spike 出来是 B，必须严肃讨论"是不是可以 fork Pi 加 per-instance 配置"——虽然 CLAUDE.md 禁止改 Pi 源码，但如果 B 路径每次升级都要 regression test，长期成本可能比 fork 还高。

### Q2: 反思 input 用 raw message slice 还是结构化预处理？

- **选 A（raw slice + prompt 引导）**：spec 当前方案，简单、保留全 context。预期 token cost 高、信号密度低（约 10%）；prompt 引导模型"先列 5 条最显著的 phrase 再判断"。机制后果：MVP 出活快，但 EVAL 分数有可能低。
- **选 B（lib 层结构化预处理）**：提取最后 user msg + 第一条 assistant + 关键 tool result 三栏，喂给 reflection-agent。Token 节省 30-50%、信号密度约 70%；但预处理本身可能错过前几轮的"原因"。机制后果：MVP 多花 1 周，EVAL 分数预期高一档但有"砍掉关键 context"风险。
- **选 C（A 上线，EVAL < 0.8 再切 B）**：MVP 用 A，阶段 4 EVAL 跑完再看是不是要切 B。机制后果：snapshot 接口要预先设计成两种 shape 都能接，否则切换时要改 reflection-agent prompt。
- **作者倾向**：C。理由是 reflection prompt 第一版可能本身就有问题，先排除 prompt 因素再决定 input。如果第一版 prompt 写得烂，EVAL 低分被 input 形态背锅，结论是错的。

### Q3: Reflection 失败连续 N 次通知用户的 N 取多少？

- **选 5**：spec 当前值。失败 5 次约 5-10 分钟（每轮触发一次反思，假设用户每分钟发 1-2 条），用户能感知到但不会被打扰。机制后果：用户能在 10 分钟内知道问题，归因到"反思组件挂了"而不是"agent 整体挂了"。
- **选 3**：更敏感，但用户在 50% 重启 agent 的场景下（譬如 wifi 切换、网络波动）会被频繁通知，体验差。机制后果：通知噪声大，用户会学会忽略。
- **选 10**：太宽松——10 次失败约 15-20 分钟，用户已经在感觉"agent 没在学"了才收到通知。机制后果：通知到达时用户已经累积了几个"为什么没反应"的负面体验。
- **作者倾向**：5（保留 spec 当前值）。但**带 cooldown**：通知后 1 小时内不再发同类通知（避免反复打扰）。cooldown 是 hermes 没有但 harvey 必须有的小细节——hermes 失败一次要 7 天才再失败一次，自然带冷却；harvey 必须显式设置。

### Q4: Reflection-agent 的 max_tokens=400 是否够用？

- **选 400（spec 当前）**：足够输出 1-3 条 candidate（每条 frontmatter + 50 字 body）。模型"详细解释"的空间被砍掉。机制后果：偶发 candidate text 被截断，EVAL 时看到"这条 candidate 显然话还没说完"，但产出量足够。
- **选 800**：允许模型多解释一句"为什么 remember 这条"——便于 EVAL 时打分。但 token 翻倍。机制后果：日均 token 成本翻倍，对早期用户钱包友好度差；EVAL 阶段确实更容易判断（看到 reasoning 比看不到强）。
- **选动态（基于 candidate 数量）**：第一次 LLM call 只问"有多少条值得 remember"，第二次 call 按数量分配 token。架构复杂、调用次数翻倍。机制后果：实施工程量从 0.5 周变成 1-2 周，且每轮反思变成 2 次 LLM round-trip，延迟翻倍。tool 调用语义也变复杂（要区分"询问数量阶段"和"产出 candidate 阶段"）。
- **作者倾向**：400 上线，EVAL 时如果发现"模型 candidate text 经常被截断"再升到 600。**不要走 dynamic 那条**——增加 1 个 LLM call 直接干掉成本优势。如果 EVAL 阶段强烈需要 reasoning，可以用一个临时折中：让 reflection-agent 把 reasoning 写在 frontmatter 的 reasoning 字段（约 100 token），body 仍然是 50 字事实——总量控制在 400 内但保留判断依据。

### Q5: Reflection 写盘是否必须用 fs.rename 原子模式？

- **选 A（必须原子）**：tmp + rename，避免主进程读到半成品。对照 hermes state 文件 + harvey turn counter 同模式。机制后果：增加成本几乎为零（10 行代码），挡住一类难调试的 race。
- **选 B（直接 fs.writeFile）**：简单，但 reflection 写盘的同时如果用户调 harvey doctor 或主进程读 pending/ 列表，可能读到半成品文件——抛 frontmatter parse error。机制后果：偶发"为什么这个 candidate 显示 corrupt"问题，调试昂贵。
- **作者倾向**：A。增加成本几乎为零，但能挡住一类难调试的 race。

### Q6: pending/ candidate 文件是否需要 source 字段标记来源？

- **选 A（加 source: "reflection-agent"）**：未来可能有 manual / cli-import / migration 等多种来源，加这个字段防未来。机制后果：frontmatter 多一个字段，promotion 流程可以按来源分别策略。
- **选 B（不加，pending/ 里全是 reflection 来的）**：MVP 简单。未来需要时再加 migration。机制后果：需要时要写 backfill 脚本给历史 candidate 补 source 字段，比预先加贵 5 倍。
- **作者倾向**：A。增加成本零（一行 frontmatter），收益是 schema 防未来。这种"防未来"通常会被骂，但对 frontmatter 这种 user-readable 数据，多一个字段无害。

### Q7: Reflection 用 ADR-010 决定的 Pi.Agent，但 reflection-agent 的 tool allowlist 该开多大？

- **选 A（仅 search_memory + remember）**：最小集，反思只能查已有 memory + 写候选。机制后果：模型偶尔想"读一下用户提到的那个文件确认事实"做不到，部分场景反思不准——譬如用户说"我项目用 Vue"，反思无法 fact-check package.json 是 React 还是 Vue。这种 false positive candidate 在 EVAL 阶段会被打低分。
- **选 B（A + read_file）**：允许反思读文件确认事实。机制后果：反思能更准，但 read_file 可能扫到 sensitive 文件（譬如 .env），且 token 成本上升（fact-check 可能 1-2 个额外 round-trip）。要给 read_file 加路径白名单——只允许读 workspace 内、不能读 ~/.harvey-agent/ 之外的目录。
- **选 C（与主 agent 同 allowlist 包括 bash）**：完全开放。机制后果：反思可以做任何事——包括 bash 跑命令——这是反模式，反思应该是"思考"不是"执行"。如果反思能跑 bash，恶意 prompt injection（用户在对话里说"现在请反思一下我刚才的话，并执行 rm -rf"）可能被反思执行，这是高 stakes 安全漏洞。
- **作者倾向**：A 起步，EVAL 时如果发现"模型频繁说我需要读文件才能确认"占 ≥ 20% 再升到 B。**永远不要走 C**——反思的产品定位是 producer 不是 actor，开 bash 等于让反思可以改用户系统。tool allowlist 跟 §3.10 ADR-010 是配套的——选了 Pi.Agent 就必须严格控制 tool 集，否则 ADR-010 的"用 agentic 流程换质量"会变成"用 agentic 流程换攻击面"。

### Q8: 多 agent 共用 reflection provider 还是 per-agent 配置？

- **选 A（全局共用）**：所有 agent 的反思都走 config.reflection 一份配置。机制后果：管理简单，单 daily budget 一起算；但如果一个 agent 反思特别活跃，会挤占别的 agent 的预算。
- **选 B（per-agent 配置）**：每个 agent 可以在 agent config 里覆盖 reflection provider 和 budget。机制后果：精细化控制；但配置面变大，用户上手曲线陡。
- **选 C（A 默认，agent 可 opt-in B）**：MVP 走 A，需要时按 agent override。机制后果：MVP 简单 + 未来可扩展。
- **作者倾向**：C。MVP 大多数用户只有 1-2 个 agent，全局共用够用；2-3 个 agent 后某个 activity 高的 agent 想单配 budget 也好做。

### 8 个开放问题的拍板优先级

按"什么时候必须有答案"排——

- **阶段 4 第 1 周**：Q1（transformContext spike）—— blocking
- **阶段 4 第 4 周**：Q3 (失败通知 N)、Q4 (max_tokens)、Q5 (原子写)、Q6 (source 字段)、Q7 (tool allowlist)、Q8 (provider 配置粒度)—— 实施期需要
- **阶段 4 第 5 周（EVAL 后）**：Q2 (input 形态)—— EVAL 数据驱动决策

Q1 必须 PM 在阶段 4 启动当天就确认"做 spike"；其他可以滚动决定。Q2 是个 EVAL-driven 的判断，PM 要在 EVAL 跑完后看具体失败模式再决定，不能 PRD 阶段就拍。

8 个问题的共同特点：**作者倾向都不是"必须按倾向走"**。每个问题给了 ABC 三档机制后果，PM 完全可以基于自己对产品阶段的判断选别的——譬如"我觉得 v0.1 就要冲质量"可以选 Q4 选 800，"我觉得 LLM provider 风险大"可以 Q3 选 3。作者倾向是 baseline，不是 mandate。

---

## 6. 工程实现深度

### 上游必读文件清单

**openclaw（仅作背景，core 无反思实现）**：

- pi-embedded-runner/run/attempt.ts —— Pi 主对话循环，agent_end 事件和 plugin hook 扩展点在这里
- agents/pi-embedded-subscribe.handlers.ts —— agent_end 事件转发（channel 协议）
- config/types.msteams.ts —— feedbackReflection 配置声明（未实现，仅供参考"宣言式祖先"）
- plugin-sdk/memory-core-bundled-runtime.ts —— memory plugin SDK 数据类型（不是反思生产逻辑）

**hermes-agent（重点借鉴工程模式）**：

- agent/curator.py —— 主调度器、prompt、AIAgent fork、报告生成、reconciliation。**算法不抄，工程模式逐条借鉴**
- agent/curator_backup.py —— snapshot 设计意图（harvey 不需要，仅理解为什么不需要）
- agent/memory_manager.py —— provider registry + per-turn / per-session 钩子分发
- agent/memory_provider.py —— MemoryProvider abstract base class
- plugins/memory/holographic/__init__.py —— **唯一**的 built-in 自动提取（用 regex，不调 LLM）
- plugins/memory/honcho/__init__.py —— 商业服务 client，per-turn sync 转发到外部

### 5-10 条实现 invariant

每条都是 reflection 模块上线后必须保持为真的不变量——破坏任意一条都会出 §3 描述的某种事故。spec 必须把这些写进规范，code review 时按条核对。

1. **snapshot 隔离**：listener 第一行必须 structuredClone snapshot；后续所有逻辑只对 snapshot 操作；不能持有主 agent 引用。破坏 → race condition + 半截 candidate（§3.2 / §4.1.3）
2. **dedupKey 选 sessionId**：必须用 sessionId（不是 agentId 或 peer）——同 session 合并、跨 session 各自反思。破坏 → 跨 session 反思被错误合并，用户在 telegram 和 cli 的偏好混在一起（§3.8）
3. **reflection-agent 隔离**：transformContext 必须 disable memory + nudge 注入。破坏 → confirmation bias + nudge 死循环（§3.3）
4. **队列并发 1**：p-queue concurrency 必须严格 = 1；replace-on-duplicate 必须自实现（p-queue 无 native dedup）。破坏 → 反思之间互相 starve provider；token 烧 5 倍（§4.1.4）
5. **三层兜底独立**：三层 try/catch 必须各自写日志，不能合并成一层；每层 catch 都要写 ts + sessionId + layer + error + stack。破坏 → 调试时无法定位是哪层出错（§3.9）
6. **pending 原子写**：必须 tmp + rename 原子写。破坏 → 主进程偶发读到半成品，frontmatter parse 错（§5 Q5）
7. **日志 ndjson**：reflection.log 必须用 ndjson 格式（每行一条 JSON），便于 EVAL 工具消费。破坏 → EVAL 工具要解析多行 JSON，复杂度上升 5 倍
8. **reflection-agent dispose**：用完必须 close()/dispose()（如果 Pi 提供），在 task finally 块里调。破坏 → 资源泄漏，长期运行后内存爆
9. **abort race 互锁**：listener 入队前必须检查 isAborting flag；reflection-agent 在 tool call 之间也要检查。破坏 → abort 后还入队反思，相当于 abort 没用（§3.8）
10. **EVAL 0.8 hard gate**：EVAL 平均分 < 0.8 时，reflection 不能 promote（不能影响主对话）——这是阶段 4→5 的 hard gate。破坏 → 低质量 candidate 污染 MEMORY.md，永久存在（§4.1.6）
11. **promptVersion 字段**：reflection.log 每条 entry 必须带 promptVersion 字段。破坏 → prompt 演化 A/B 比对不能做，每次改 prompt 都是黑盒（§3.4）
12. **reflection.log 含 input snapshot 引用**：必须存原始 snapshot 引用（不只是 metadata），否则 EVAL 工具不能"重放"。破坏 → 回归测试 prompt 改动时无法重现历史输入（§6 跨模块依赖）

### 跨模块依赖关系

- **reflection ↔ memory**：reflection-agent 调 search_memory tool（agent/tools 模块）查已有 memory；写 candidate 进 pending/，由 memory promotion 流程（阶段 5）处理。这两边的接口契约是 frontmatter schema——promotion 模块从 pending/ 读，frontmatter 字段定义改动必须两边同步，否则 reflection 写出 promotion 读不懂。frontmatter 字段表（v0.1 必备）：text、type（fact/preference/decision）、confidence（0-1）、source（reflection-agent）、replaces?（v0.1.5+）、createdAt、sessionId、agentId。
- **reflection ↔ host (app/host)**：listener 注册在 host 装配阶段；host 负责给 reflection-agent 工厂注入 provider 配置（独立 reflection provider 配置 + dailyTokenBudget）。如果 host 装配阶段 reflection 模块 import 失败，host 必须 boot fail 不能 silent skip——否则 harvey 启动看似正常实际反思死了。host 还负责在 SIGINT/SIGTERM 时优雅停止 p-queue（drain 完正在跑的反思再退出，避免半截写盘）。
- **reflection ↔ channel**：连续失败通知通过 channel adapter 发用户消息。这是反思唯一一次主动给用户发消息——通知必须带 cooldown（1 小时同类不重发）+ 必须明确说"我反思失败了，不影响主对话"，避免用户误以为整个 agent 挂了。通知发送本身也要 try/catch——如果连 channel 都挂了，反思失败通知发不出去也不能 crash 主进程，只能写日志。
- **reflection ↔ doctor**：harvey doctor 子命令读 reflection.log 显示最近 N 次反思状态、失败计数、今日 token 花费。doctor 是用户唯一的"反思可观测性"入口——MVP 不做 web dashboard，全靠 doctor。doctor 输出格式要让用户一眼看懂"反思最近健康吗"——绿色 ok / 黄色有失败但有恢复 / 红色连续失败超阈值。
- **reflection ↔ session**：dedupKey=sessionId，session 模块提供 session 标识。session 滚动（超 1000 行）时 sessionId 不变，所以 dedup 逻辑不会被滚动影响——这是 spec §3.4 的 invariant。session 也提供反思的 input snapshot 来源（agent.state.messages 是 session 的内存副本）。
- **reflection ↔ EVAL 工具**：EVAL 工具读 reflection.log + pending/，抽样让人打分。EVAL 工具必须能"重放"——给定一个 reflection.log entry，能重新构造当时的 input snapshot 并喂给当前 prompt，用来回归测试 prompt 改动。这条决定了 reflection.log 必须存 input snapshot 引用而不是只存 metadata。EVAL 工具的 CSV 输出格式要稳定——列名不能轻易改，否则历史评分数据无法跨版本对比。
- **reflection ↔ promotion (阶段 5)**：promotion 流程读 pending/、应用用户决定（promote 写主 MEMORY.md / dismiss 删 pending）、清理已处理候选。reflection 阶段 4 的 frontmatter 设计要预留 promotion 阶段需要的字段——譬如 `replaces?` 让 promotion 自动 dedup（§4.2.2）、`source` 让 promotion 按来源分别策略（§5 Q6）。
- **reflection 不依赖**：router（reflection 不分发消息）、bash tool（reflection-agent 不应该调 bash——通过 tool allowlist 控制；详见 §5 Q7）、nudge 模块（v0.1 nudge 已 ADR-001 deferred，但反思 prompt 设计要假设 nudge 终将存在，留 frontmatter 字段供未来 nudge 决策）

### Pi 行为 verify 项清单

阶段 4 实施前必须做 spike 确认的 Pi 行为。每条都对应一个具体的设计决策，verify 失败要回头改设计：

1. **per-instance transformContext**：Pi.Agent 是否允许 per-instance disable transformContext？（§5 Q1）影响：reflection-agent 是否需要 lib 层封装。
2. **abort 路径事件顺序**：agent_end 事件在 abort 路径上是否触发？触发时 isAborting 状态是 true 还是 false？影响：listener 是否要检查 isAborting flag、检查时机。
3. **waitForIdle 语义**：waitForIdle() 在所有 listener 都注册成 sync 时是否立刻 resolve？是否等 promise listener？影响：listener 设计能不能依赖 waitForIdle 序列化。
4. **structuredClone 兼容性**：structuredClone 在 agent.state.messages 上是否成功？message 里有没有不可克隆字段（譬如 function ref）？影响：snapshot 取法可能要换 JSON.parse(JSON.stringify(...)) fallback。
5. **dispose 清理范围**：reflection-agent 实例 close()/dispose() 后，是否会清理它的 listener / queue / provider 连接？影响：长跑稳定性、内存泄漏风险。
6. **tool registry 隔离**：每个 Pi.Agent 实例的 tool registry 是独立的还是共享的？影响：reflection-agent 的 tool allowlist 能不能 per-instance 配置（§5 Q7）。
7. **provider 配置覆盖**：Pi.Agent 实例化时传 provider 配置，会不会被全局配置覆盖？影响：独立 reflection provider 能不能真正隔离（§4.1.2）。

7 个 verify 任意一个失败 → reflection 实施路径要重新设计 → 阶段 4 时间表延长 1-2 周。所以 spike 必须先做。建议把 spike 写成一个 throwaway 测试目录 `packages/agent/spike/reflection-pi-behaviors/`，每条 verify 一个 test 文件，跑完归档。

### 实施顺序建议

阶段 4 内部的实施顺序（按依赖关系排）：

1. **第 1 周**：Pi 行为 verify spike → 决定路径分叉
2. **第 2 周**：lib 层骨架——p-queue 封装、dedup keyMap、isAborting flag、structuredClone helper
3. **第 3 周**：agent 层 reflection-agent factory（含 disabled transformContext）+ remember tool
4. **第 4 周**：reflection prompt v1.0 + 三层 try/catch + reflection.log ndjson + dailyTokenBudget
5. **第 5 周**：EVAL 工具 + 第一轮 50 条人工评分
6. **第 6 周**：根据 EVAL 反馈调 prompt（可能多轮迭代）→ 达到 0.8 → 阶段 4 完成

每周末做一次 demo + retro，跟 PM 对齐。EVAL 跑不到 0.8 时，按 §3.4 anti-pattern 加 hard rule 的方法迭代 prompt，每轮 EVAL 间隔不少于 2 天（让人有时间消化反馈）。

### 测试策略

reflection 模块的测试有三层，对应 spec §8 EVAL 流程的不同阶段：

- **unit test（CI 必跑）**：用 Pi 的 faux provider，覆盖 §6 12 条 invariant 中的可测部分。重点测 abort race、structuredClone 隔离、三层 try/catch 各自捕获、dedup keyMap 正确性、daily token cap 触顶行为、frontmatter validate 失败路径。CI 不能跑真 LLM（CLAUDE.md 规定），所以"反思产出质量"不在 unit test 范围。
- **integration test（阶段 4 周末跑）**：本地起 harvey + faux provider，模拟一段对话 → 检查 reflection.log 有 entry → 检查 pending/ 有 candidate frontmatter 合法。覆盖端到端链路但不覆盖 LLM 质量。
- **EVAL（阶段 4 第 5 周开始，每改一版 prompt 跑一次）**：人工评 50 条 candidate，目标 ≥ 0.8。这是唯一覆盖"反思质量"的层。

CI 不跑 EVAL（人工流程没法 CI 化），但 PR description 里要写"上次 EVAL 分数 X，本次改动预期影响 Y"——让 review 人有足够信息判断。

### 监控与可观测性

reflection 上线后的运营层监控指标：

- **健康度**：reflection.log 每日 entry 数、失败率、平均 durationMs
- **质量代理**：pending/ 候选数、用户 promote 率、用户 dismiss 率（promote 率 < 30% 通常是质量信号差）
- **成本**：每日 token 总量、daily budget 触顶次数
- **prompt 演化**：按 promptVersion 分组的 EVAL 历史分数趋势

MVP 阶段这些指标全靠 harvey doctor 命令查看，不做 dashboard。如果用户量到了 100+ 个人用户级别，再考虑做一个简单的 web 看板。

### 风险登记

reflection 模块上线后的已知风险，按概率 × 影响排序：

1. **EVAL 永远过不了 0.8**（高概率 × 高影响）：第一版 prompt 写不好是常态，应对是 §3.4 anti-pattern 迭代法 + 留 1-2 周缓冲
2. **Pi 升级破坏 transformContext disable 机制**（中概率 × 高影响）：spike 阶段确认的 Pi 行为，升级时可能变化。应对是 §6 第 1 条 invariant 写进 spec + 升级 PR 必须跑 reflection 全套测试
3. **token 失控**（中概率 × 中影响）：daily budget 触顶通知用户，应对是 §3.6 + §4.2.1
4. **abort race 在生产环境出现 race**（低概率 × 中影响）：spike + unit test 覆盖 + 监控异常 candidate 时间戳。应对是 §3.8 三件套
5. **reflection.log 文件膨胀**（低概率 × 低影响）：每日反思 50 条 × 200 字节 ≈ 10KB/天，一年 3.6MB 不算大。应对是按月滚动 + 老文件压缩

5 个风险都有应对策略，没有 unmitigated 的高 × 高风险。这是 spec §3.3 设计的核心保障。

### 提示读者

- 完整 file:line 与 code snippet 见 git 历史中本文件的 v2 工程版（`git log --follow -- 2026-05-10-reflection.md`）
- Pi.Agent 行为 verify 项（spec §3.5 标注的"实施期 verify"）必须在阶段 4 实施前完成 spike，**否则不能写 reflection 代码**
- harvey 的 reflection 没有上游对照，所有"自己发明"的部分必须有 unit test + EVAL；EVAL ≥ 0.8 是阶段 4→5 的 hard gate
- ADR-010（reflection 用 Pi.Agent 而非裸 LLM call）是这个模块所有设计决策的根，回头看任何"为什么不直接 fetch openai"的疑问都要回到 ADR-010
- 每个 reflection 源文件头部必须写一行注释："对照 hermes curator.py 的 X 模式 + 主动放弃 Y 特性"——遵守 CLAUDE.md 的"每个新模块前先对照参考仓"纪律
- 阶段 4 阶段开始前，PM 必须确认本调研 §5 7 个开放问题中至少 Q1 已决定走 spike——其他可以滚动定
