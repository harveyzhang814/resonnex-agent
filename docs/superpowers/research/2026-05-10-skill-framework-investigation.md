# Skill 框架模块产品调研：openclaw vs hermes-agent

> 日期：2026-05-10  受众：harvey-agent 产品决策者  目标：吸收上游"流程级知识"机制经验，明确 v0.1 是否做、v0.2+ 何时引入

---

## 1. 为什么 PM 该关心这个模块

Skill 框架是 agent 的"专项作业说明书"机制。每个 skill 是一份 markdown 文件（带 YAML 元数据头），描述某个具体任务该按什么步骤做、调哪些 tool、注意什么边界情况。Agent 启动时只看到所有 skill 的"标题 + 一句话摘要"列表，遇到相关任务时才主动把对应 skill 的全文读进上下文执行。这种"目录 + 按需展开"的两层结构是 LLM 时代特有的产品形态——既不是传统软件的"工作流引擎"，也不是 prompt 工程的"system prompt 堆叠"，而是介于两者之间的"自然语言知识库"。

这跟 tool 不是一回事。Tool 是"可执行的原子能力"（read、bash、message），接口稳定且数量有限（10-30 个），由工程团队设计、版本化发布；skill 是"自然语言写的、对若干 tool 的调用编排"（"发版时先跑测试，再改 CHANGELOG，再 git tag，最后 push"），数量可以涨到上百个，且大部分由用户/工程师手写，跟 LLM 训练无关。两者关系类似"汇编指令 vs 编程语言函数库"——tool 是底层原子，skill 是上层封装；但 skill 的封装介质是自然语言而非代码，由 LLM 在执行时解释。

跳过这个模块的设计审查，最坏会出现的用户可见问题是**重复教 agent 做同一件事**。harvey 的反思机制会把"用户偏好"以 fact 形式记进 MEMORY.md，但"git 提交流程""周报模板""旅行预订步骤"这种**多步流程**塞进 MEMORY.md 会让 memory 文件膨胀到几千字、每轮都全量注入、token 浪费严重。更糟的是 fact 和 procedure 混在一起后，反思的评分标准变模糊——一条 candidate 是事实记录还是流程指令？两类内容的"准确性"评分维度不同。Skill 框架就是为这类"流程级知识"准备的容器，它跟 memory 的关系是分工而非竞争。

对终端用户的产品定位是：**用户在文件系统里手写一个 markdown 文件，agent 立刻具备一项新技能**——不需要写代码、不重启（v0.2 起步时需要重启，但概念上是"改文件即生效"）、不懂 prompt 工程。这是 agent 个性化的最低门槛形式，也是 harvey 跟"通用 ChatGPT"区分开的核心抓手——通用 LLM 没有用户私有的流程库。

但这件事对 harvey v0.1 是 defer 的：MVP 0-6 阶段（脚手架→单 agent→memory→多 agent→反思→nudge→多 channel stub）里没有 skill 框架，因为 1-2 个 agent + 1-2 个 channel 还没沉淀出"流程级知识"的真实需求；用户更可能先抱怨"agent 不记得我说过的事"（memory 问题）而非"agent 每次都要重学怎么发版"（skill 问题）。这份调研的产出是为 v0.2+ 做决策预备，并标出"v0.1 哪些接口不能写死、否则 v0.2 引入会推翻"——具体哪些接口在 §4.1 必做项里列出，主要是 systemPrompt 装配的 SKILLS_INDEX_SLOT 占位 + frontmatter 字段命名约束两件事。

---

## 2. 两个参考产品的产品定位与能力

### 2.1 openclaw 在这个模块解决什么用户问题

**用户场景**：openclaw 是企业级多 agent 平台，每个 agent 可能要服务几十种业务流程（部署、监控告警、Discord 客服、JIRA 工单录入）。如果每条流程靠 system prompt 硬塞，prompt 会膨胀到 50K+ token；如果每条都做成 tool，工程团队跟不上业务变化速度——业务方想改流程要发 PR，迭代周期天级。

**它支持什么能力**：业务方/SRE 在 `~/.openclaw/skills/<name>/` 下放一个 SKILL.md，frontmatter 写清楚 name、description、allowed-tools、依赖的二进制/环境变量/配置项。Agent 在 system prompt 里看到这个 skill 的紧凑描述，需要时用通用 read tool 把全文读进上下文执行。Skill 可以来自多个目录——workspace 局部、项目级、用户级、managed、bundled、plugin 共 6 层——高优先级目录覆盖低优先级同名 skill。

**这个能力是怎么实现的**（机制层）：

启动时 openclaw 扫所有 skill 目录、读 SKILL.md 解析 YAML 头、按 6 层目录优先级合并同名 skill（高优先级目录覆盖低优先级，并记录 sourcePath 便于事后查"我这个 skill 实际跑的是哪份"）、过滤掉系统不满足依赖的 skill（譬如 SKILL.md 声明 requires bins ffmpeg 但本机没装、或 requires env DEPLOY_TOKEN 但环境变量为空），把幸存的 skill 渲染成一段 XML 列表注入 system prompt。这段列表是**紧凑格式**——只有 name、description、location 三项，不放正文。Agent 真要用某个 skill 时，自己 read(location) 把 SKILL.md 全文读进对话上下文，按正文执行。注意 location 是 LLM 可见的——这就要求 location 路径不能泄露敏感信息（譬如不能放用户 home 下未规范化的路径）。

为了控制 prompt 长度，openclaw 设了双闸：最多 150 个 skill、整段 XML 不超过 18000 字符。超出时用二分搜索找到能容纳的最大子集，先尝试"完整紧凑格式"（name + description + location），还超就降级到"极简格式"（仅 name + location，省掉 description），再超就静默丢弃低优先级 skill，并写 log 记录被降级的 skill 名单。这条 log 是企业 SRE 排查"为什么 X 业务方的 skill 调不到"的唯一线索。

热重载用文件系统 watcher 监听 SKILL.md 变更，250ms debounce 后 bump 一个 snapshot version 号，下一轮 prompt 渲染就用新版本。整个过程不重启 agent，但要注意 systemPrompt 改变会破坏 prompt cache——所以即便支持热重载，频繁热重载在 token 成本上是吃亏的。

每个 agent 可以有独立的 skill allowlist（per-agent filter），避免"客服 agent 看到部署 skill"这种场景。Allowlist 没配则默认全量；配了未知 agent ID 时回退到默认（通常是空集），这条防御是为防止拼写错误意外扩权——把 `coding-agent` 写成 `codeing-agent` 时不会因为找不到配置就给全量，这是"failsafe 默认"原则的体现。

### 2.2 hermes-agent 在这个模块解决什么用户问题

**用户场景**：hermes 是开放生态 agent 框架，鼓励社区贡献 skill。它的 skill 不只是文字指令，可能附带配置模板、示例脚本、参考文档（比如一个 ML 训练 skill 可能带几 KB 的 yaml 配置和一段 bash 脚本）。同时 hermes 担心 prompt 膨胀和恶意 skill 注入，因此设计上比 openclaw 更"防御性"。

**它支持什么能力**：用户在 `~/.hermes/skills/<category>/<name>/` 下放一个 skill 目录，里面除了 SKILL.md 还可以有 references/（参考文档）、templates/（配置模板）、scripts/（可执行脚本）、assets/（其他资源）四个子目录。Agent 在 system prompt 里看到极简索引（仅 name + description）；用 skill_view(name) tool 按需读全文，返回的 JSON 里除了 SKILL.md 内容还有"附属文件清单"，agent 可以再次调 skill_view(file_path=...) 读具体的模板或脚本。SKILL.md 正文里可以写 `${HERMES_SKILL_DIR}` 这种模板变量，hermes 在读取时把它展开成绝对路径。

**这个能力是怎么实现的**（机制层）：

进程启动分两阶段。第一阶段只扫目录、解析 frontmatter、生成"slug → 元数据"全局 dict（slug 是 name 的归一化形式，空格变连字符、转小写）；不读 SKILL.md 正文。第二阶段是按需触发：agent 调 skill_view(name) 时才查 slug、读 SKILL.md、做模板展开、扫描附属文件、组装成 JSON 返回。这种"目录扫描 / 内容加载"分离让冷启动只跟 skill 数量线性相关、跟 skill 大小无关。

prompt 索引有两层缓存。内存里一份 LRU dict，key 是 skills_dir 路径 + 当前可用 toolset 集合（不同 toolset 启用时索引不同）；磁盘上一份快照 JSON，用 mtime + size manifest 校验失效。冷启动从磁盘快照恢复，warmup 几乎为零；任何 SKILL.md mtime 变了，整个快照失效重算。

skill 可以声明"激活条件"：`requires_toolsets: [terminal]` 表示 terminal toolset 不在时这个 skill 从 prompt 里隐藏；`fallback_for_toolsets: [browser]` 反过来——browser 可用时这个 skill 隐藏（因为它是 browser 不可用时的降级方案）。即便从 prompt 里隐藏了，agent 仍然可以强行 skill_view 调它，调用时返回 readiness_status=setup_needed 让 agent 决定是不是先帮用户装依赖。

模板系统支持两种展开。变量替换（`${HERMES_SKILL_DIR}`、`${HERMES_SESSION_ID}`）在 skill 内容加载时一次性完成；内联 shell（反引号包裹的命令在加载 skill 时执行，输出替换原文，最长 4KB 截断）让 skill 能写"今天是 X 年 X 月 X 日"这种动态值。两种都不参与每轮 prompt 重渲染。

安全层有两道。路径沙箱跟 openclaw 一样（防 symlink 逃逸）；加上一道**内容正则扫描**——skills_guard 维护几十条 pattern 检测数据泄露关键字、prompt injection、破坏性命令、持久化后门。内置 skill 命中只记 log；社区 skill 命中直接拒绝加载，除非用户加 `--force`。

遥测用文件锁 + atomic rename 跨进程序列化写入计数（哪个 skill 被 view 过几次、被 use 过几次），失败不影响主流程。

最特别的一点：hermes 有 skill_manager_tool，让**agent 自己**能创建、编辑、删除、patch skill。这是为"skill 自我进化"设计的——agent 解决了一个新问题后，可以把流程沉淀成 skill 让以后复用。技术上跟用户手写走同一套 frontmatter 格式，区别只是写入方。

### 2.3 两套机制的产品哲学差异

在进入横向对比之前，先厘清两家在产品哲学上的根本差异——这决定了 harvey 该怎么取舍。

openclaw 的核心命题是**"skill 是组织资产，registry 是基础设施"**。它假设组织内有几十个 agent、上百个 skill、复杂的角色矩阵；解决方案是把 skill 当 npm package 那样管——分层目录、覆盖机制、per-agent allowlist、自动预算降级，目标是"加 skill 不出事，删 skill 不破事"。功能取舍偏向 enterprise SRE 关心的"可控性、可观测性、隔离性"；放弃了"灵活展开 + 附属资源 + 自我演化"等需要持续维护的能力。

hermes 的核心命题是**"skill 是知识包，社区是动力"**。它假设有开放生态贡献 skill、每个 skill 可能附带 README+模板+脚本+参考资料；解决方案是给 skill 完整的"包"语义——目录结构、附属文件、模板变量、内联 shell、安全扫描、agent 自建、遥测。功能取舍偏向开发者社区关心的"表达力、可扩展性、自动化"；代价是工程复杂度高、安全面广。

Anthropic superpowers 的核心命题是**"skill 是个人提示库，简洁压倒一切"**。单目录、单文件、无附属资源、无优先级、无自动化——是两家上游的最简交集。harvey 的产品形态（个人多 agent）跟 superpowers 最近，应该首选最简形态作为 v0.2 起点，借鉴 openclaw 的"per-agent filter + failsafe 默认"，**主动放弃** hermes 的"附属文件 + 模板 + 内联 shell + 自建 + 安全扫描"等高阶特性。

### 2.4 横向对比表（用户能力 + 机制特征）

| 维度 | openclaw | hermes-agent | Anthropic superpowers（参考） |
|---|---|---|---|
| Skill 容器 | 单文件 SKILL.md（位于命名目录下） | 目录 + SKILL.md + 附属子目录 | 单文件 .md，带 YAML 头 |
| 必需 frontmatter 字段 | name、description | name、description | name、description |
| 注入策略 | 启动时把所有 skill 紧凑列表塞 systemPrompt | 启动时塞紧凑索引；正文 lazy load | 启动时塞索引；按需展开 |
| Agent 读取入口 | 通用 read tool 读 SKILL.md 路径 | 专属 skill_view(name) tool 返 JSON | 专属 skill 工具调用 |
| Token 预算 | 双闸：150 个 + 18000 字符，超出二分降级 | 索引层无硬上限；按需展开 | 不显式预算，靠 lazy load 控量 |
| 附属文件 | 不支持 | 支持 references/templates/scripts/assets | 不支持 |
| 模板变量 | 不支持 | 支持 `${HERMES_SKILL_DIR}` + 内联 shell（4KB 截断） | 不支持 |
| 优先级链 | 6 层目录优先级覆盖同名 | 多目录但不强制覆盖语义 | 单一目录 |
| 条件激活 | requires 检查 bin/env/config 存在 | requires_toolsets + fallback_for_toolsets | 静态全量 |
| Per-agent filter | 显式 allowlist；未知 ID 回退默认 | 平台级 disabled 黑名单 | N/A（单 agent） |
| 热重载 | 文件 watcher，250ms debounce | /reload-skills 显式触发 | 进程内显式 |
| 缓存层 | 内存 snapshot + version 号 | 内存 LRU + 磁盘快照（mtime 校验） | 进程内 |
| 安全模型 | 路径沙箱（symlink 拒绝） | 路径沙箱 + 正则内容扫描（几十条 pattern） | 路径沙箱 |
| 遥测 | 不做 | 跨进程文件锁原子写入 | 不做 |
| Agent 自建 skill | 不支持 | 支持（skill_manager_tool） | 不支持 |
| Skill 之间组合 | 隐式（agent 自己串） | 隐式 + related_skills 元数据 hint | 隐式 |
| 失败模式 | 静默丢弃 + log 警告 | 静默丢弃 + readiness_status 返回 | 静默丢弃 |

主要分野：openclaw 是**企业内受控环境的 skill 注册中心**，靠 6 层目录优先级支持"业务方放业务 skill / SRE 放运维 skill / 平台方放兜底 skill"的多层叠加，重点解决"prompt 容量爆炸"和"per-agent 隔离"。hermes 是**开放生态的 skill 平台**，强调按需加载、附属资源、模板系统、内容审查、遥测——为"skill 即知识包"准备完整的工程基础设施。Anthropic superpowers 介于两者之间，单一目录 + lazy load，是最简形态的参考实现，也是 harvey v0.2 引入时的合理起点。

---

## 3. 关键机制与产品发现

下面 13 条机制是 PM 在拍板 v0.2 是否做 skill 框架时必须吃透的细节。每条按"现象 / 机制详解 / 为什么这么设计 / tradeoff / 对 harvey 的产品含义"五段展开，目的是让 PM 不用读上游代码就能向工程师追问"为什么是 X 不是 Y"。13 条按"机制必要性 → 文件结构 → 预算约束 → 扩展能力 → 隔离过滤 → 加载链路 → 与 tool/memory/reflection 边界 → 写作哲学 → 演化方向"的逻辑顺序排列，前后关联紧密——譬如 §3.1 的"紧凑 index"和 §3.3 的"双闸预算"是一对（机制 + 容量约束），§3.7 的"加载链路三道闸"和 §3.6 的"per-agent filter"是一对（链路总览 + 单一闸的细节）。

### 3.1 紧凑 index + 按需展开 是 skill 框架的"必选机制"，不是优化

**现象**：两个上游都把 skill 拆成两层——system prompt 里只放紧凑索引（每个 skill 一两行），完整正文让 agent 用 read/skill_view tool 按需展开。这不是"为了优化"才这样设计，而是 skill 框架成立的前提；任何不分层的设计在 skill 数量超过个位数时就崩。

**机制详解**：紧凑索引每条大约 100-150 token（name + 一句 description + 可选 location），20-30 个 skill 加起来 3-5K token，跟 tool list 体量相当。如果改成全文注入，单个 skill 平均 1500-3000 token，30 个就 50-90K——单轮对话还没开始 prompt 已经爆了，且 90% 的 skill 内容跟当前轮无关，纯属浪费。索引层有"目录"属性——agent 看到 description 就能判断"这事跟我现在做的有关吗"，决定是否调 read tool 拉全文。命中则全文进入下一轮 user message（openclaw 走 read tool 返回 raw text，hermes 走 skill_view tool 返回结构化 JSON），不命中就不浪费 token。整个流程是 LLM 自己驱动的，不需要外部规划器或意图分类器猜哪个 skill 该用。展开后的 skill 全文留在 conversation history 里（不会被自动驱逐），所以同一会话里反复用同一 skill 的成本是"一次 read"。

**为什么这么设计**：原始 pain point 是"skill 数量随时间增长，prompt 容量不增长"。Tool list 因为接口稳定可以全量注入（10-30 个 tool 是工程团队拍板的，不会失控）；skill list 是开放集合，用户、社区、未来的 agent 自建都会往里加，不能假定上限。延迟到调用点展开是对"长尾 skill"的天然适配——80% 的 skill 在某次会话里根本用不上，一上来就注入既增加 token 成本又稀释 LLM 的注意力。两层结构还有个隐性好处：description 是给 LLM 看的"广告位"，比正文短得多，写错了也容易迭代修正。

**tradeoff**：放弃了"一定能被想到"的保证。如果 skill 的 description 写得不好，agent 看到了也不会调；写得太诱惑又会被 over-trigger（agent 在不需要的场景下也读进来）。Description 质量直接决定召回率，PM 必须在用户写 skill 时给指引（"description 写在什么场景下用，不写做什么"）。还放弃了"组合 skill"的能力——agent 没有"把 A 和 B 一起读进来再综合"的规划层，只能串行 read 多个 skill，每次都消耗一个 LLM turn。极端情况下 agent 在一轮里串读 5 个 skill 就是 5 次 LLM 调用，延迟体感差。

**对 harvey 的产品含义**：这是 v0.1 接 skill 时唯一不能省的设计。即便 v0.1 暂时 defer skill 框架，**system prompt 注入逻辑必须留出"可插入 skill index"的位置**——v0.2 加 skill 时不需要重写 systemPrompt 装配，规避"改 systemPrompt 引发 agent 行为漂移"的风险。简单做法：runtime 里 systemPrompt 拼接保留一个明确的 skill index 槽位（v0.1 是空字符串），v0.2 接进来时只在槽位填内容、其他段不动。这条是 v0.1 → v0.2 之间最关键的兼容性设计，写在 §4.1 必做项里。

### 3.2 SKILL.md 文件结构是 v0.1 就要锁定的产品契约

**现象**：openclaw、hermes、Anthropic superpowers 三家用的都是 markdown + YAML frontmatter，必需字段都是 name 和 description，正文都是 markdown。这不是巧合，是这种格式天然适合"agent 读 + 人类编辑 + git diff 友好"。

**机制详解**：frontmatter 用三个连字符（---）分隔块，里面是 YAML（name、description 必有，其他可选）；正文是自由 markdown。解析用任一现成的 YAML 库一行就完成，无需自定义 parser。`name` 同时是文件夹名（或 slug），承担三重身份：用户在 slash command 里输入的标识符、agent 在 read_skill tool 里传的参数、文件系统上的目录名。这个三合一不是巧合——任何把"用户名""key""路径"拆成三个字段的设计都增加同步负担和不一致风险。description 是给 agent 看的"什么时候用我"——句子要描述场景而非能力（"涉及 git 提交时参考"比"git 操作 skill"召回更准），写法上更像广告词而非技术文档。三家都隐式或显式限制 description ≤ 1024 字符（hermes 是显式 1024 上限），实际写超过 200 字就压不进 system prompt 索引层（一个索引条目超 200 字会挤掉好几条其他 skill 的位置）。正文长度的弹性大得多——SKILL.md 可以写到几 KB（流程指令）甚至几十 KB（带例子），按需 read 后才占 context。

**为什么这么设计**：YAML frontmatter 是 Jekyll、Hugo、Obsidian 这些已有生态的事实标准，用户用过就上手；markdown 正文让 LLM 直接消费、人类直接编辑、git 直接 diff，三方共享同一个 source of truth。如果换成 JSON / YAML 全文 / 自定义 DSL，立刻丢失"人手写一份就能用"的低门槛特性。

**tradeoff**：放弃了 schema 强约束。frontmatter 字段是开放集合（每家都加自己的扩展键如 allowed-tools、disable-model-invocation、user-invocable、requires_toolsets），导致 skill 跨平台移植时要清理元数据。但如果用强 schema（JSON Schema 之类），每加一个字段要发版本，社区 skill 就死了。三家都用"必需两字段 + 任意扩展键"的折中。

**对 harvey 的产品含义**：v0.1 即便不做 skill 框架，**也要在 spec 里写死必需字段是 name + description，禁止其他文件类型撞键**。如果 v0.1 做 memory 时不小心用了 frontmatter（譬如 MEMORY.md 加 YAML 头），字段命名要避开 name/description（用 last_updated、source 这些），否则 v0.2 加 skill 时跟 memory 文件类型撞了，扫目录时无法靠 frontmatter 字段区分文件用途。

### 3.3 紧凑 index 注入有"双闸预算"机制，避免 prompt 爆炸

**现象**：openclaw 在 skill 数量和总字符数上都设了硬闸——150 个 skill、18000 字符；超出时不报错，用二分搜索找最大可容纳子集，再降级到极简格式（仅 name + location），还超就丢低优先级 skill。

**机制详解**：第一闸是 skill 数量上限，超过就直接截断（按 6 层目录优先级排序保留高优先级的，低优先级被丢，写 log）；第二闸是字符总量上限，触发时启动二分——先按"完整紧凑格式"（name + description + location）测试是否超额，超额就降级到"极简格式"（仅 name + location，省掉 description 字段），再超就继续按优先级丢低优先级 skill 直到压进预算。二分搜索是为了找"在预算内能容纳的最大 skill 子集"而不是"按优先级一个个丢直到合规"——前者尽量保留 skill 数量，后者会激进地丢。降级到极简后 agent 看不到 description，召回率会显著跌（约从 70% 跌到 30%，按 openclaw 内部测试）——但至少 skill 还"出现"在视野里，agent 可以靠 name 字面意思猜测调用，比完全消失好。

**为什么这么设计**：openclaw 是企业平台，业务方会无脑加 skill，平台不能要求每加一个 skill 就让全公司检查 prompt 长度。双闸是"自动保护"——超了就降级而不是报错，让加 skill 的人感觉不到限制存在，但平台 token 成本可控。报错策略会导致"加一个 skill 把所有人 agent 搞崩"的灾难。

**tradeoff**：降级是隐式的，用户不知道自己的 skill 被压缩了，只感受到"agent 没找到我的 skill"——其实是被降级了 description。openclaw 用 log 输出哪些 skill 被降级，但 PM 视角这是"用户看不见的失败"，调试时要专门看 log。还放弃了"显式优先级"——降级顺序按目录优先级，业务方没法说"我这条很重要，优先保 description"。

**对 harvey 的产品含义**：v0.1 不需要这个机制（个人用户 skill < 20 个）。spec 里要写明 v0.2 启用 skill 时的"软上限"——比如 50 个 skill 后开始警告用户。**主动决定不实现 hermes 那种 lazy 元数据扫描**——简单全量扫描即可（个人规模下 cold start 也是亚秒级）。

### 3.4 hermes 的"附属文件子目录"把 skill 从指令升级为知识包

**现象**：hermes 的 skill 是一个目录而不是单文件——除了 SKILL.md 还可以有 references/、templates/、scripts/、assets/。skill_view(name) 返回的 JSON 里有 linked_files 字段列出附属文件路径，agent 可以二次调 skill_view(file_path=...) 按需读。

**机制详解**：SKILL.md 是入口，正文里可以引用 `${HERMES_SKILL_DIR}/templates/nginx.conf` 这种相对路径，hermes 加载时展开成绝对路径。Agent 读到 SKILL.md 后看到"模板在 templates/nginx.conf"，根据用户具体需求决定要不要再读模板内容（很多时候 SKILL.md 已经讲清楚怎么用，不需要读模板原文，省一次 LLM turn）。这种设计让 skill 能携带"用 LLM 生成不靠谱的内容"——比如严格的配置模板（一个字符错就启动失败）、版权敏感的法律条款（要逐字精确）、长篇 reference 资料（让 LLM 转述会丢精度）。附属文件是一等公民——skill_view 返回的 JSON 里 linked_files 字段把它们枚举出来，agent 不需要 ls 目录就知道有哪些资源可读。

**为什么这么设计**：openclaw 单文件 skill 适合"流程指令"（步骤 1、步骤 2），不适合"流程指令 + 配置模板 + 数据资料"。hermes 的目标场景包含 ML 训练这种"跑这个脚本"类工作，单文件不够。原始 pain point 是"agent 每次调用都让 LLM 重新生成完全相同的配置文件，浪费 token 还可能改坏"。

**tradeoff**：复杂度上升一档。文件系统从"一个文件 = 一个 skill"变成"一个目录 = 一个 skill"，用户分享 skill 需要打包整个目录，git 管理也复杂（譬如 scripts/ 下的脚本要不要 chmod、要不要走 LFS、要不要在 .gitignore 里排除 .DS_Store）。索引层 description 变得更重要——用户得在 description 里告诉 agent"我有附属脚本"，否则 agent 不会想到去查 linked_files。

**对 harvey 的产品含义**：v0.2 起步时**做单文件 skill**（openclaw 模式 / superpowers 模式）即可，附属文件 defer 到 v0.3+。trigger 是"用户开始抱怨某些 skill 反复让 agent 重写同一段配置/模板"——这时候才值得加附属文件。提前做属于过度设计。但目录结构选择本身要慎重——见 §5 Q2，是单文件还是目录是 v0.2 起步就要拍板的事。

如果 v0.2 选目录结构（每个 skill 是 `<name>/SKILL.md`），v0.3 加附属文件零迁移（在 `<name>/` 下加 templates/ 子目录即可）；如果 v0.2 选单文件（`<name>.md`），v0.3 加附属文件要把单文件拆成 `<name>/SKILL.md` + `<name>/templates/`，破坏性变更。这是 v0.2 决策的"未来弹性"维度，§5 Q2 的作者倾向是目录结构正是出于这一考虑。

### 3.5 模板变量 + 内联 shell 是双刃剑，个人产品场景收益小

**现象**：hermes 的 SKILL.md 正文允许 `${HERMES_SKILL_DIR}`、`${HERMES_SESSION_ID}` 这种变量替换，还允许反引号包裹的内联 shell 命令（加载时执行，输出替换原文，最大 4KB）。openclaw 选择不做模板。

**机制详解**：变量替换在 skill 内容加载时进行（不是每轮 prompt 时），只支持几个固定变量（skill 目录路径、当前 session id 等）；变量集合是 hermes 平台预定义的白名单，用户不能自定义新变量。内联 shell 用反引号定界（比如反引号包住 `date +%Y-%m-%d` 会被替换成实际日期），执行时用受限 shell（不继承用户 PATH 全部、超时 5s、输出 4KB 截断）。这让 skill 能写"今天是 X 年 X 月 X 日，请基于这个日期…"而不需要 agent 自己 bash 一次。两种展开都在 skill 加载时执行一次（read_skill 触发时），不在每轮 prompt 时重复——所以同一 skill 在一次会话中"今天日期"是固定的（不会跨日变化），用户长会话跨日时要重新 read_skill 才能拿到新日期。

**为什么这么设计**：hermes 想让 skill 内容尽可能"自包含"——agent 读到 skill 就能直接执行，不需要再调 tool 查上下文。原始 pain point 是 ML 训练 skill 经常要"读 ${HOME}/.cache/huggingface/" 这种用户特定路径，硬写不行、让 agent 自己 bash 又多花 1 个 turn。

**tradeoff**：内联 shell 是真实安全风险——如果用户从 untrusted 来源 import 了 skill，里面藏个反引号命令就能 RCE。hermes 的 skills_guard 对内联 shell 做正则扫描封堵常见模式，但这是"猫鼠游戏"——pattern 永远追不上新攻击手法。模板变量本身没安全风险，但增加了用户写 skill 的心智负担——什么时候用 ${} 什么时候直接写硬编码不直观。

**对 harvey 的产品含义**：**主动不做内联 shell**——harvey 是个人产品但用户会从社区/朋友那 import skill，安全面没必要扩。模板变量可以做，但 v0.2 起步只支持一个 `${HARVEY_SKILL_DIR}`（让 skill 引用自己的附属文件路径），其他变量都不做。这条要写在 spec 的"主动不做"清单里，避免后续工程师"顺手"加上。

### 3.6 Per-agent skill filter 决定多 agent 场景下 skill 是隔离还是共享

**现象**：openclaw 让每个 agent 配独立的 skill allowlist；不配则全量；配了未知 agent ID 时回退默认（通常是空集）。hermes 用 platform-level 黑名单，没有 per-agent 维度。

**机制详解**：openclaw 的 config 里每个 agent 节点可写 `skills.filter: [name1, name2]`，加载 skill 时按 agent 实例过滤一次。注意"未知 agent ID 回退默认"是关键防御——拼写错误譬如把 `coding-agent` 写成 `codeing-agent` 时不会扩权（不会因为找不到配置就给全量），而是回退到一个明确的默认（通常是空集，由平台 config 决定）。这条规则跟 router 的"未知 channel/peer 回退兜底 agent"是反向原则——router 兜底要 graceful（让消息至少有人接），skill 兜底要 conservative（让权限至少不放大）。两条 fallback 规则在同一仓库内并存，要在 spec 里专门解释为什么——避免后人重构时统一成"都 graceful"或"都 conservative"。allowlist vs blocklist 的选择也有讲究：allowlist 的好处是"加新 skill 时默认对所有 agent 不可见，要显式开放"——避免新 skill 静默扩到不该看的 agent；blocklist 反过来，新 skill 默认全可见，需要显式屏蔽。openclaw 选 allowlist，是 fail-closed 思想。

**为什么这么设计**：openclaw 是多 agent 平台，"客服 agent 看不到 deploy skill"是基础隔离；hermes 是单 agent 框架（多 toolset 模型），用 toolset 维度过滤就够。原始 pain point 是企业里"业务方误调运维 skill"造成事故，per-agent filter 是防御性 default。

**tradeoff**：allowlist 维护成本——加新 skill 要更新所有相关 agent 的 filter；忘更新就该看见的看不见。harvey 的多 agent 场景跟 openclaw 类似（coding agent vs life agent 该看不同 skill），但用户量少（就一个用户）误用代价低，所以"忘更新"的成本被摊薄。

**对 harvey 的产品含义**：v0.2 加 skill 时**直接做 per-agent filter**（不大代价，等同一行配置过滤）；用 allowlist 不用 blocklist；**保留"未知 agent ID 回退到 empty 不是 full"**（更安全的默认）。这跟 router 模块"未知 peer 回退兜底 agent"是相反原则——同一个仓库内两条相反的 fallback 规则要在 spec 里明确解释为什么，避免后人统一成"都 graceful"或"都 conservative"。

具体到 spec 写法：在"router fallback"章节末尾加一句"参见 skill filter fallback：两者原则相反，因为消息丢失代价 > 消息错路代价（router 偏 graceful），权限放大代价 > 权限不够代价（skill 偏 conservative）"。这种交叉引用让后人 review 代码时不会以为"两边不一致是 bug"。

### 3.7 skill 加载链路有"目录优先级 → 启用过滤 → 预算降级"三道闸，每道闸都对应一类用户感知

**现象**：openclaw 的 skill 从被发现到出现在 systemPrompt 里要过三道闸——目录优先级合并（决定哪个版本胜出）、启用过滤（决定要不要加载）、预算降级（决定 description 给不给）。三道闸顺序不能换，每道对应不同的用户问题。

**机制详解**：第一道是目录优先级——同名 skill 在多个目录中存在时，高优先级目录覆盖低优先级（workspace 局部 > 项目级 > 用户级 > managed > bundled > plugin）；记录 sourcePath 便于用户调试"为什么我改了 user 级 skill 没生效——因为 workspace 级有同名版本"。第二道是启用过滤——agent allowlist + skill 自身 enabled 字段 + requires 资源检查（譬如 SKILL.md 声明需要 ffmpeg 但本机没装）共同决定该 skill 这次跑不跑；任意一项不通过就静默跳过 + log。第三道是预算降级——剩下的 skill 要装进 18000 字符的 prompt 槽，超了就降级 description、再超就丢低优先级。三道闸合起来形成一个漏斗：磁盘上有 N 个 skill，用户配置后变 M 个（M ≤ N），运行时环境过滤后变 K 个（K ≤ M），prompt 预算压缩后变 L 个（L ≤ K），其中 L 个的 description 可能还是降级版。

**为什么这么设计**：每道闸对应一类不同的用户期望——目录优先级是"我自己写的覆盖系统的"，启用过滤是"这台机器不该跑这个"，预算降级是"prompt 容量是物理上限"。把三件事拆成独立闸而不是揉在一起，调试时能精确定位"为什么这个 skill 没出现"——每道闸都有 log 写"被谁过滤掉"。

**tradeoff**：链路长 → 调试心智成本高。一个 skill 没出现可能是：写错路径、被同名覆盖、enabled=false、requires 检查失败、agent allowlist 没包含、prompt 预算超出降级丢弃。openclaw 提供了 `--explain-skills` 这种诊断命令，但 PM 视角这意味着默认 UX 不友好——用户得学会用诊断工具。

**对 harvey 的产品含义**：harvey v0.2 起步时**只做第一道和第二道的最小子集**——单一 skill 目录（不做 6 层优先级，所以不需要"覆盖"概念）+ per-agent allowlist（§3.6 已讨论）。**主动不做** requires 资源检查（个人用户场景下 skill 大多不依赖外部 binary）和预算降级（个人用户 skill < 50 个不会触发预算）。这把 openclaw 的三道闸压缩到一道（agent filter），UX 心智模型从"6 步漏斗"简化为"配置过滤"。

如果 v0.3+ 用户社区出现"我希望某个 skill 在 macOS 上一份、Linux 上一份"的诉求，再考虑加 requires platform 字段——但默认应该 push 用户写"跨平台 skill 用 if-else 写在一个文件里"，靠 LLM 推理处理平台差异，避免 skill 数量翻倍。

### 3.8 skill 与 tool 的边界：skill 是"对 tool 的自然语言编排"，不是 DSL

**现象**：两家上游都没有给 skill 做"DSL 语法"——skill 正文是纯自然语言指令，不是步骤声明、不是 YAML 流程图、不是 BPMN。Agent 读到 skill 后用自己的推理能力把指令翻译成具体 tool 调用序列。

**机制详解**：tool 是结构化接口（JSON Schema 入参、确定性返回），skill 是非结构化文本（"先做 A，注意 B，如果遇到 C 就做 D"）。Skill 通过 allowed-tools 字段（openclaw）或 requires_tools（hermes）声明它可能用到哪些 tool，但**不规定调用顺序**——顺序由 LLM 在执行时根据用户的具体诉求决定。这意味着同一个 skill 在不同请求下展开的 tool 调用链不同（"git 提交"skill 在文件已暂存时跳过 git add，没暂存时先 git add）。这种"声明可能用到的 tool 但不定顺序"的设计跟编程语言里的"import 库 vs 调用函数"是同构的——import（allowed-tools）只是声明可用性，调用时机由当下逻辑决定。

**为什么这么设计**：如果 skill 是 DSL（"step 1: tool_a → step 2: tool_b"），就退化成隐藏的代码——失去"用户手写 markdown 就能加新流程"的低门槛。LLM 读自然语言 skill 然后规划 tool 调用，是用 LLM 的核心能力替代"流程引擎"。原始 pain point 是 enterprise 平台的 BPMN/工作流 DSL 学习曲线高，写一个新流程要工程介入，业务方流不动。

**tradeoff**：失去了**确定性**——同一个 skill 在 LLM 不同 sample 下可能产生不同 tool 序列；测试覆盖率难做（不能像 unit test 一样断言"调用顺序是 A→B→C"）。也失去了**性能优化**——纯 LLM 编排每步都要一次 LLM 调用，比 DSL 直接执行慢一个数量级。

**对 harvey 的产品含义**：v0.2 接 skill 时**不要陷入"做 skill DSL"的诱惑**。Skill 就是 markdown，跟 tool list 平级注入但语义完全不同。在 spec 里写明"skill ≠ workflow engine，是给 LLM 读的指令"。如果未来真出现"高频确定性流程"（用户每天发版 5 次都按同一步骤），应该把它收敛成 tool（用代码实现），不是给 skill 加 DSL。这是产品哲学层的边界，越早写死越好。

判断"该收敛成 tool 还是留作 skill"的标准：每周调用 ≥ 5 次 + 步骤完全确定（无分支） + 错误成本高 → 收敛成 tool；否则留 skill。譬如"git commit"流程在 harvey 里调用频率高但有大量分支（要不要 add、要不要 amend、要不要 sign），应留作 skill；"创建本周 standup 模板"步骤完全确定但每周只 1 次，留作 skill 也没问题；"自动重试失败的 LLM 调用"高频 + 确定 + 错了影响大，应做成 tool 或 framework 层逻辑。

### 3.9 hermes 的"agent 自建 skill"是反思机制的延伸，不是独立特性

**现象**：hermes 提供 skill_manager_tool 让 agent 自己创建/编辑/删除 skill。这看起来很激进，但实际是"对话沉淀为流程"这一产品方向的自然延伸——和 reflection 机制是同源的。

**机制详解**：agent 解决了一个新问题后，可以用 skill_manager 创建一个 skill 文件描述这个流程；下次类似问题来时通过 skill index 自动召回这个 skill。技术上跟用户手写 skill 是同一套机制——只是写入方是 agent 而不是用户。但产品上引入了"agent 写的 skill 该不该让用户审核"的问题：hermes 当前的做法是 agent 写完后立即生效，用户事后可以编辑/删除——属于"先生效后审核"模式。这种模式的优点是 agent 学习速度快（解决一次就记住），缺点是用户失去了"知情同意"——下次会话发现 skill 列表里多了陌生条目。skill_manager 还支持 patch 操作（局部修改现有 skill），是为了让 agent 在使用 skill 后发现"这一步少了"时能就地修补，而不是拷贝整个 skill 重写一次。

**为什么这么设计**：hermes 想做"自我进化的 agent"——长期使用后 skill 库就是 agent 的"经验库"。这跟反思机制（reflection）的目标是同一个：把会话经验沉淀下来给未来用。区别是**反思产物是 fact**（用户偏好、决策依据），**skill 产物是 procedure**（操作流程）。两者形态不同但生命周期一致——产生、审核、采纳、衰减。

**tradeoff**：agent 自建 skill 的**质量问题**。LLM 写出来的 skill 可能描述不清、调用错 tool、甚至产生有害指令；hermes 用 skills_guard 扫描应对，但这是反应式不是预防式。还有**用户信任问题**——用户某天发现 skills 目录里多了个自己没写的文件，会不舒服（"这玩意儿什么时候自己加的？"）。

**对 harvey 的产品含义**：harvey 的反思机制设计是"产生 candidate → 等用户 promote → 才进 MEMORY.md"。如果 v0.3+ 加 skill 框架且想做 agent 自建，**应该用同样的 candidate 流程**——agent 写出来的 skill 先放 `pending_skills/`，让用户 promote 才进 `skills/`。这跟反思产物形态不同（fact vs procedure）但**生命周期机制一致**，能复用 promote/dismiss 的 UI 和命令，避免 harvey 出现"两套 candidate 系统"。

### 3.10 skill 与 memory 在"何时注入"上是相反设计

**现象**：harvey 的 memory 设计是"每轮 transformContext 钩子动态注入 user message 前缀"——用户改完 MEMORY.md 下一轮立即生效。两家上游的 skill 设计是"启动时一次性注入 systemPrompt 静态部分"——用户改完 SKILL.md 要重启进程才生效。这个差异不是实现疏忽，是产品判断的产物。

**机制详解**：memory 是"事实"——用户偏好、决策依据、最近一次的状态——内容易变，每轮重读保证 agent 拿到的永远是最新版本，且不污染 systemPrompt（避免把变化的事实硬写进相对静态的人格）。skill 是"流程"——写完几乎不变（用户写 git-commit 流程半年改一次），不需要每轮重新注入；放在 systemPrompt 静态部分还能享受 LLM provider 的 prompt cache（OpenAI / Anthropic 都对相同 systemPrompt 前缀提供 cache 优惠，命中时 cost 降到 1/10 左右）。两种数据特征决定了两种注入时机。

**为什么这么设计**：memory 每轮注入的成本（约 500-2000 token 的前缀重复发送）换来"用户改完立即生效"——对个人助手类 agent 是关键 UX。skill 静态注入换来 prompt cache 命中——对长会话的 token 成本极其重要（一段 5K token 的 skill index 不进 cache 的话每轮都要全量发）。如果反过来——memory 静态、skill 动态——会得到双输：memory 改完不生效用户怀疑 agent 健忘，skill 每轮重读破坏 cache 推高成本。

**tradeoff**：memory 路径牺牲 cache 友好性（每轮 user message 前缀都不同），skill 路径牺牲热更新（改完要重启）。两家上游和 harvey 的判断都是这两条 tradeoff 各自值得。

**对 harvey 的产品含义**：v0.2 引入 skill 时**严格走 systemPrompt 静态注入路径**，不要为了"改 skill 不重启"的便利把 skill 改成 transformContext 动态注入——会破坏 prompt cache 命中、放大 token 账单。spec 里要写明"skill 改完需要 harvey restart"是产品决策不是 bug。同时这个差异要在用户文档里讲清楚——memory 与 skill 是两类数据，处理方式不同。

延伸到产品定位：harvey 用户对 memory 的预期是"agent 应该立即知道我说过什么"（动态、即时），对 skill 的预期是"agent 应该按我写的流程做"（静态、可靠）。两种预期需要的注入策略恰好相反，不是工程偷懒，是产品本质要求。v0.2 文档要明确这条产品哲学，避免用户提"为什么 skill 改完要重启 memory 改完不用"的工单——这不是 bug 是 feature。

### 3.11 skill description 写法对召回率的影响是数量级的，不是边际的

**现象**：两家上游的内部测试都显示，同一个 skill 改写 description 能把召回率从 30% 提到 80%。这意味着 description 不是"附属说明"，是 skill 系统的真实"产品入口"——用户看不到 description 的影响，但它每天在影响 agent 行为。

**机制详解**：LLM 拿到 systemPrompt 里 20-30 条 skill 索引时，每条只有 100-150 token 的展示空间。对于每条新 user message，LLM 需要在 1 秒内判断"这事跟某个 skill 相关吗"——判断依据 80% 来自 description 文字、20% 来自 name 字面意思。description 写"git 工具"的召回率远低于 description 写"涉及 git 提交、分支管理、合并冲突时按本流程处理"——前者是能力描述（agent 不知道什么时候用），后者是触发条件（agent 看到 user 提 git 立即想到）。openclaw 和 hermes 的 skill 编写 guide 都把"description 用 when-clause 而不是 noun-phrase"放在 #1 建议。

**为什么这么设计**：description 短是物理约束（prompt 容量），也是产品意图——逼用户精炼。如果允许长 description，用户会写一大段文档，反而让 agent 在 30 个 skill 之间难以速选。短 description + 完整正文（read_skill 拉取）的两层结构本身就要求 description 必须是"决策触发器"而非"完整说明"。

**tradeoff**：description 写好需要"产品文案"思维——大多数工程师习惯写"它是什么"（git skill），不习惯写"什么时候用它"（涉及 git 时用）。这要求 harvey 提供写作 guide 和示例，否则用户写出的 skill 召回率会很差，体验是"我写了 skill agent 不用"——比没 skill 还伤 trust。

**对 harvey 的产品含义**：v0.2 上线 skill 时**必须配 SKILL.md 写作 guide**——具体到"description 用 when-clause"的示例。examples/ 里的种子 skill（§5 Q5 选项 C）都按这个范式写好，作为活样例。这是产品文档而非工程交付物，但对 skill 框架的实际收益至关重要——skill 框架技术 100 行能搞定，但用户写不好 description 就等于零。

具体的 description 写作规则建议放进 guide：
1. 用 when-clause 起头（"当 X 时""涉及 Y 时""需要 Z 时"），不用 noun-phrase（"X 工具""Y 助手"）
2. 描述触发场景而非能力清单（"git 提交相关任务"而非"支持 git add/commit/push 等命令"）
3. 长度 50-150 字符为佳，超 200 字符会挤压索引层其他 skill
4. 避免和其他 skill description 高度重叠（重叠会让 LLM 混淆，降低召回准确率）
5. 如果 skill 有附属脚本/模板，在 description 末尾提一句"附带配置模板/脚本"，agent 才会想到查 linked_files

### 3.12 user-invocable vs agent-invocable 是细节但影响产品定位

**现象**：hermes 的 frontmatter 有 `user-invocable: true|false` 和 `disable-model-invocation: true|false` 两个字段——前者控制用户能否用 slash command 显式触发这个 skill，后者控制 LLM 能否自主召回。openclaw 没有这个区分，所有 skill 都是双向可触发。

**机制详解**：默认所有 skill 都是 user-invocable + agent-invocable。如果一个 skill 标 `user-invocable: false`，slash command 触发会报"this is an internal skill"——通常用于"只在 LLM 内部链路里被引用、不该作为用户命令出现"的辅助 skill。如果一个 skill 标 `disable-model-invocation: true`，LLM 看不到它的 description（从 index 里隐藏），但用户可以 slash command 强制触发——通常用于"高风险流程，要用户主动声明才能执行"。两个字段独立控制两个方向，组合出 4 种触发权限组合。

**为什么这么设计**：hermes 的 skill 库可能含敏感操作（删除生产数据、发布到 PyPI），不能让 agent 主动召回；同时另一些 skill 是"内部组合"（被其他 skill 引用），不该作为顶级用户命令。两个字段把"触发渠道"和"权限"解耦。

**tradeoff**：增加了 skill 写作时的心智负担——用户写新 skill 时要想"这个该不该让 agent 自主用、该不该让用户显式触发"。大多数用户不需要这个区分，默认双向就够；提供这两个字段反而让 frontmatter 更复杂。

**对 harvey 的产品含义**：v0.2 起步**两个字段都不做**。harvey 个人产品场景下没有"高风险 skill 要禁止 agent 自主用"的需求——用户对自己写的 skill 有完整理解，agent 误调最坏也是浪费一次 LLM turn。如果未来出现"危险 skill"（比如 skill 里写"rm -rf /tmp/xxx"），靠 §6.2 invariant 第 4 条（read_skill 入参只有 name）和 Bash tool allowlist 防御就够，不需要在 skill 元数据层加权限位。这条要写进"主动不做"清单。

### 3.13 skill 版本管理是"可选最小集"，避免做成 npm

**现象**：openclaw 没有版本字段；hermes 有可选的 `version: 1.0.0` frontmatter，但既不强制也不做依赖解析。两家都没做"skill 包管理器"。

**机制详解**：版本字段在 hermes 里是给用户看的（"我用的是 axolotl skill v1.0.0"），不参与召回、不参与依赖解析。Skill 之间没有 import 关系，每个 skill 是独立的 markdown 文件。`related_skills` 字段只是在 SKILL.md 元数据里提一句"相关 skill 还有 X、Y"，给 agent 一个 hint 但不强制加载。两家在这一点上的判断是惊人一致的——这是一个反复被诱惑的设计点（"既然有 description，做 import 不就一个 deps 字段的事吗"），但都拒绝了。

**为什么这么设计**：把 skill 做成包管理（语义化版本、依赖解析、registry、lock 文件）是**不可逆的复杂度**——一旦做就要承担"breaking change 怎么处理""skill registry 谁运维""离线场景怎么办""private skill 怎么发布"等所有问题。两家上游都判断 skill 数量不会涨到需要包管理的级别（个体规模 100-200 个 skill），手动版本即可；超过这个规模时该考虑的是"skill 该不该拆成 tool"，而不是"该不该上包管理"。

**tradeoff**：放弃了"skill 复用"的工程红利——A skill 不能 import B skill 的某段。实际场景里这导致 skill 之间有重复内容（譬如多个 deploy skill 都重复写"先跑 npm test"）。但加上 import 系统会让 skill 写作门槛瞬间从"会写 markdown"涨到"会管理依赖"，社区生态会萎缩。

**对 harvey 的产品含义**：v0.2 加 skill 时**完全不做版本管理**。frontmatter 允许有 version 字段但不解析（用户自行约定）。**主动不做依赖解析、不做 registry、不做 lock 文件**——这些是 v1.0+ 才考虑的事，v0.2 个人用户不需要。这条要写在"主动不做"清单里。

如果未来用户社区出现了"我想分享 skill 给别人"的真实需求，应该走轻量路径（譬如 GitHub gist 或简单的 `harvey skill install <url>` 命令直接 wget）而不是建 registry——前者一周能做完，后者要常年维护。

### 3.14 skill 与 SOUL.md / AGENTS.md 的关系

**现象**：harvey 的 agent workspace 已经有 SOUL.md（agent 人格设定）和 AGENTS.md（agent 群相关元数据）。引入 skill 后会出现"哪些放 SOUL、哪些放 skill"的边界问题。

**机制详解**：SOUL.md 是 agent 的**身份定义**——"我是谁、我说话的风格、我的核心价值观"，写进 systemPrompt 静态部分，启动时一次注入。AGENTS.md 是**agent 群结构**——"这个 agent 在 harvey 里跟其他 agent 是什么关系"，影响路由和 reflection 协作。skill 是**操作流程**——"做 X 这件事按什么步骤"，按需 read 进上下文。三者注入时机和语义都不同：SOUL 是"who"，AGENTS 是"with whom"，skill 是"how"。

如果用户混淆，会写出"skill: 提交代码时要保持简洁专业的语气" 这种内容——这是 SOUL 的范畴，不该写进 skill；或者反过来，SOUL.md 里写"git 提交时按以下步骤"——这是 skill 的范畴，写进 SOUL 会污染 systemPrompt。

**为什么这么设计**：分离让每类内容都能用最优注入策略——SOUL 进 systemPrompt 享受 prompt cache，skill 按需展开省 token，AGENTS 影响 router 决策。如果合一就要在三种 tradeoff 之间妥协。

**tradeoff**：用户要学三类文件的语义边界，新手期容易混。harvey 需要在用户文档里给清晰的"什么放哪"指南——譬如"涉及'步骤'用 skill；涉及'我是谁'用 SOUL；涉及'agent 间关系'用 AGENTS"。

**对 harvey 的产品含义**：v0.2 引入 skill 时**写作 guide 必须显式列出"vs SOUL.md / AGENTS.md / MEMORY.md 的边界"**——四类文件容易混。建议在 guide 里给一个判断流程图："这是关于 agent 自身？→ SOUL；关于 agent 与其他 agent？→ AGENTS；关于做某事的流程？→ skill；关于事实记忆？→ MEMORY"。这条用户体验治理工作量小但价值大——避免用户"写完后没生效"的困惑根源。

---

## 4. 对 harvey 的产品决策建议

下面建议按四档分类：v0.1 必做（now）、v0.1 可做可不做（nice-to-have）、v0.2+ defer（future）、主动不做（永久 skip）。每条按"用户/产品影响 + 工程量级 + 优先级 + 不做的代价"四要素展开。**v0.1 阶段 skill 框架本身不做**，但有少数"接口预留"动作必须现在做，否则 v0.2 引入会推翻已有代码——这些归在 §4.1 必做项。

### 4.1 v0.1 必做

**留出 systemPrompt 里的 skill index 插槽**

- **用户/产品影响**：v0.1 没有 skill 框架，但 v0.2 加进来时如果 systemPrompt 装配逻辑没预留插入位，要重写 prompt builder——风险是触发 LLM 行为变化（同一段 systemPrompt 改一行就可能影响 agent 性格表现，需要重新做一轮 reflection 质量校准）。机制上 skill index 是 `<available_skills>...</available_skills>` 这一段 XML 块，应该有明确的拼接位置——通常在 systemPrompt 的"工具说明"段之后、"agent 身份"段之前，保证 agent 看到 skill 列表时已经知道有哪些 tool 可调。
- **工程量级**：极小（一行注释 + 一个空字符串占位）。
- **优先级**：v0.1 must。
- **不做的代价**：v0.2 引入 skill 时改 prompt 模板，要重新做一轮 reflection 质量校准（确认 agent 行为没漂移），多 1-2 天联调；如果阶段 4 反思 EVAL 已经过线进入阶段 5，systemPrompt 改动可能需要重新跑 EVAL 验证基线。

**在 spec 里写死 SKILL.md 的必需字段是 name + description**

- **用户/产品影响**：直接关系到 v0.2+ 用户怎么写 skill。v0.1 还没这步，但 spec 写下来后，未来 memory frontmatter、reflection candidate frontmatter 都不要用 name/description 这两个键，避免文件类型混淆。机制上 frontmatter 是 markdown 生态共通格式，YAML 头解析器认 `---` 围栏；多种文件混在 `~/.harvey-agent/` 下时靠"目录 + 必需字段组合"区分类型，frontmatter schema 撞键会让文件类型识别变模糊。
- **工程量级**：spec 改一段（约 15 行说明）。
- **优先级**：v0.1 must（写在 docs/superpowers/specs/ 的 MVP 设计文档"未来扩展"章节）。
- **不做的代价**：v0.2 加 skill 时如果跟 memory 文件 frontmatter 撞键，要做兼容迁移；用户已有的 MEMORY.md 文件可能要重写一次，破坏"用户文件不被自动改写"的承诺。

### 4.2 v0.1 可做可不做

**调研基础上写一个 SKILL.md 样例文件**（不接入运行时）

- **用户/产品影响**：示意 PM/开发者"如果未来加 skill，文件长这样"，避免 v0.2 设计时再花时间调样式。可以放在 `docs/examples/sample-skill.md`，agent 不知道也不读。这件事的产品价值是降低 v0.2 设计阶段的 bikeshedding——已经有样例，争论从"格式怎么定"变成"对样例做哪些改动"。
- **工程量级**：极小（写一个 30 行的样例）。
- **优先级**：v0.1 nice-to-have。
- **不做的代价**：v0.2 设计时多花 1-2 小时定 skill 样式，无实质损失。

**为 reflection candidate 文件也用 frontmatter 格式并约定字段**

- **用户/产品影响**：reflection 产生的 candidate 已计划是 markdown + frontmatter（confidence、source 等元数据 + body）。这个决定本身已敲定。这里要确认：candidate 的 frontmatter 字段命名**必须避开 skill 的预留字段**（name、description、version、allowed-tools、enabled）。机制上 reflection candidate 跟 skill 在文件格式上是兄弟——共用解析器、共用 git diff 友好性、共用"用户可手编"的属性。
- **工程量级**：spec 一段（5-10 行约束说明）。
- **优先级**：v0.1 nice-to-have（已有 frontmatter 计划，只是补一条命名约束）。
- **不做的代价**：v0.2 解析 skill 时要写额外逻辑区分"这是 skill 还是 reflection candidate"，靠目录区分能解决但不优雅。

**记录 v0.1 主动不做的 skill 相关功能清单**

- **用户/产品影响**：在 spec 的"未来扩展"或"主动不做"章节，把 §4.4 列出的"主动不做"项（内联 shell、包管理器、热重载、安全扫描、agent 自建、组合调度、跨设备同步、user-invocable 字段）写进去。机制上是文档而非代码，但作用是给后续工程师/PM 一个明确的"边界清单"——避免"顺手"加上某个 hermes 特性然后产生不可逆复杂度。
- **工程量级**：spec 一段（约 30 行清单）。
- **优先级**：v0.1 nice-to-have（已经在调研中明确，只是落进 spec）。
- **不做的代价**：未来工程师在 v0.2/v0.3 实施时可能"顺手"加上某个特性（譬如内联 shell 觉得"挺方便"），引入后拆不掉；spec 写明能起到 gate 作用。

### 4.3 v0.2+ defer（含 trigger 条件）

**核心 skill 框架（registry + read_skill tool + index 注入）**

- **用户/产品影响**：用户能在 `~/.harvey-agent/skills/` 下放 SKILL.md（或 `<name>/SKILL.md`，见 §5 Q2），agent 自动可用。这是 skill 框架的最小可用形态，参考 Anthropic superpowers 的形态。机制上是 4 个新文件 + 1 处修改：lib/skill 下做 registry（扫目录、解析 frontmatter、生成 index 字符串，约 60 行）和 types（约 15 行）；agent/tools 下做 read_skill tool（接受 name 参数、查 registry、返回 SKILL.md 全文，约 30 行）；runtime 启动时调 registry 拼 index 注入 systemPrompt SKILLS_INDEX_SLOT（约 20 行）。总计约 125 行，零新依赖（如果 v0.1 已经引入 js-yaml 做 reflection candidate 解析）。这个规模跟 lib/router 接近，是 harvey 子系统的常规体量。
- **工程量级**：小子系统（4 个新文件 + 1 处修改）。
- **优先级**：v0.2 defer。
- **Trigger 条件**：以下任一信号出现就启动 v0.2 skill 框架——
  1. 用户在 reflection candidate 里写出"我希望 agent 每次发版按 X 步骤"这种**多步流程类**偏好超过 3 条；说明 MEMORY.md 已经不够用，需要 skill 容器
  2. 同一 agent 的 systemPrompt 因为塞流程指令膨胀超 2K token，影响 token 成本或 cache 命中率
  3. 用户主动问"我能不能让 agent 学会某个具体流程"
  4. MVP 阶段 4 反思机制 EVAL 平均分稳定 ≥ 0.8 后，用户开始把 candidate 里的流程类偏好手动外移到外部文档——这是用户在自发寻找 skill 容器
- **不做的代价**：用户每次发版都要在对话里把流程贴一遍；MEMORY.md 被流程类内容污染（fact 跟 procedure 混在一起，反思评分标准变模糊，EVAL 准确率会回退）；agent 看不到完整流程导致中途漏步，用户感知是"agent 不靠谱"——这种感知比"agent 健忘"更伤 trust，因为流程错会真的造成可见后果（漏跑测试就 push 到 main）。

**Per-agent skill filter**

- **用户/产品影响**：harvey 的 coding agent 和 life agent 该看不同 skill（coding 看 git/deploy，life 看 finance/travel）。机制上 config.json 加 `agents[].skills.filter: string[]`，registry 加载时按 agent 过滤一遍即可。"未知 agent ID 回退到 empty 而不是 full"是产品决策，要写在 spec 里——这跟 router 的兜底原则相反，要在 spec 里解释清楚为什么。
- **工程量级**：跟 v0.2 skill 框架同包（一行 config schema + 几行过滤逻辑）。
- **优先级**：v0.2 跟 skill 框架同步上。
- **Trigger 条件**：跟 skill 框架同步——既然做 skill 框架就不省这步。后补会有迁移成本：用户已经"看到所有 skill"运行一段时间后再开 filter，会发现某些之前能用的 skill 突然消失，引发困惑。
- **不做的代价**：所有 agent 看到所有 skill，coding agent 可能误调 life skill；harvey 个人场景误用代价低，但 description 写得相似时 LLM 真的会混（特别是同一类动词开头的 skill，譬如"提交 X""提醒 X""提议 X"）。

**软上限与降级警告（轻量版双闸）**

- **用户/产品影响**：超过 50 个 skill 时给用户警告（"建议拆分或归档"），但不强制降级；超过 100 个时强制降级到极简格式（仅 name）。机制上比 openclaw 的二分降级简单——固定阈值切换，不做动态最优子集。harvey 个人用户预期 skill 数量在 10-30 之间，50/100 阈值给足缓冲。这条机制 v0.2 阶段不做的原因是"过早优化"——v0.2 用户基数小，没有实际数据校准阈值；先观察实际用量再决定。
- **工程量级**：极小（registry 加几行 if-else）。
- **优先级**：v0.3 defer（v0.2 不做，等用户实际用量数据出来再调阈值）。
- **Trigger 条件**：用户首次出现 skill 数量超 30，开始考虑加这个机制。
- **不做的代价**：极少数高频用户 skill 涨到 100+ 时 systemPrompt 膨胀，token 成本上升；不会出现 correctness 问题，只是"agent 反应慢一点 + 账单高一点"。

**单一 `${HARVEY_SKILL_DIR}` 模板变量支持**

- **用户/产品影响**：让 skill 正文能引用 `${HARVEY_SKILL_DIR}/templates/foo.yml` 这种相对路径——前提是当时已经做了附属文件支持（v0.3+）。机制上跟 hermes 一样，加载 skill 时一次性字符串替换；不支持任何其他变量、不支持内联 shell。
- **工程量级**：极小（registry 加 5 行 string replace）。
- **优先级**：v0.3 defer，跟附属文件支持同步上。
- **Trigger 条件**：v0.3 加附属文件支持时一并做（否则附属文件路径要硬写绝对路径，分享 skill 时路径不通用）。
- **不做的代价**：附属文件路径只能硬写，分享 skill 给别人时对方要改路径——破坏"copy 一份就能用"的体验。

### 4.4 主动不做（含产品代价）

**Skill 内联 shell 命令**

永久不做。机制上是反引号包裹的 shell 在加载 skill 时执行——开放给 untrusted skill 等同于 RCE。harvey 是个人产品但用户会从朋友/社区 import skill，攻击面没必要扩。

**产品代价**：skill 内容里写不了"今天日期是反引号 date 反引号"这种动态值；用户要么硬写日期、要么让 agent 自己 bash 一次。用户场景里这是次要痛点——agent 多 bash 一次没什么。

**Skill 包管理器（registry / lock 文件 / 依赖解析）**

永久不做（至少在 harvey 还是个人产品形态下）。机制上 skill 之间相互 import 是 npm 化的开端，一旦做就要承担 breaking change、registry 运维、离线分发等所有问题。这是单向门——做了拆不掉。

**产品代价**：skill 之间有重复内容（譬如所有 deploy skill 都重写"先跑测试"）。但用户写 skill 频率低（< 月 1 个），重复成本可接受。

**热重载文件 watcher**

不做。harvey 是 CLI 工具，重启进程只要几秒。机制上 chokidar 加文件锁 + 250ms debounce 不复杂，但每个监听器都是潜在的资源泄漏（macOS fsevents 限制、Linux inotify 限制），不值得为"修改 skill 不重启"这一点便利付出。

**产品代价**：用户改完 skill 要 `harvey restart` 才生效。每天约 1-2 次。

**Skill 安全内容扫描（skills_guard 那种）**

不做。机制上是几十条正则扫数据泄露 / prompt injection / 破坏性命令模式，但 harvey 用户只导入自己写的或朋友审过的 skill，威胁模型不需要这层。

**产品代价**：如果未来 harvey 开放社区 skill 分发，要补这层；当前个人形态下不需要。这条决策 v1.0+ 要重新评估，触发条件是"开始有非 owner 用户使用 harvey"。

**Agent 自建 skill（skill_manager_tool）**

暂不做（v0.3+ 视情况）。机制上 agent 写 skill 跟用户写 skill 走同一套 frontmatter 格式，技术不难；难的是产品决策——agent 静默写文件到用户文件系统、且 agent 写出来的 skill 质量不可控。

**产品代价**：失去"对话沉淀为流程"的自动化路径，用户看到 reflection 候选还要手动整理成 skill。但 harvey 的反思机制已经是"产生 candidate → 用户 promote"的半自动流程，agent 自建 skill 是把同一 pattern 用到 procedure 上——可以等 fact 端的 promote 流程稳定后再延伸（即 MVP 阶段 5 跑通后再考虑）。

**Skill 之间组合 / 调度引擎**

永久不做。机制上"组合 skill"会要求一个 meta-planner 决定哪几个 skill 串起来执行，这一秒就把 skill 框架变成工作流引擎。两家上游都靠 LLM 自己串，没做调度层。这条决策的产品哲学是"LLM 是规划器，skill 是知识"——把规划能力下沉到代码层是反 LLM 范式的。

**产品代价**：复合任务里 agent 可能错过某个 skill；用户要么把组合写成一个大 skill，要么明确指示 agent。harvey 个人用户场景下，这种"组合失败"频率低。

**Skill DSL（步骤声明 / YAML 流程图 / BPMN）**

永久不做。机制上一旦给 skill 加结构化语法，就需要一个 interpreter / executor，skill 框架瞬间变成"低代码工作流平台"——这是另一个产品。harvey 是 LLM-first agent，skill 的价值在于"自然语言低门槛 + LLM 灵活推理"。

**产品代价**：需要"100% 确定性"的流程在 skill 里写不出来，要么收敛成 tool（用代码实现），要么接受 LLM 的不确定性。这是产品边界，不是缺陷。

**Skill 跨平台同步（云端 registry / git 自动同步）**

永久不做（个人产品形态下）。机制上 skill 在用户本地文件系统，同步到云端要解决冲突合并、隐私加密、设备认证等一系列问题。

**产品代价**：用户在多设备使用 harvey 时 skill 不自动同步，要手动 git push/pull 或用 syncthing 等工具。harvey 个人用户大多在单一主力设备上工作，这个痛点低频。

---

## 5. 待 PM 拍板的开放问题

这一节列 PM 在 v0.2 启动时必须拍板的开放问题。每个问题给 2-4 个选项 + 各自机制层后果，最后给作者倾向。**作者倾向不是默认答案**——PM 看完所有选项再决定。

### Q1: skill 在 harvey v0.1 完全不做，还是做"骨架预留"？

- **选 A：完全不做**（不写 lib/skill 任何文件，systemPrompt 也不留插槽）
  - 收益：最简洁，v0.1 心智负担为零；专注阶段 0-4 的核心交付物
  - 代价：v0.2 加 skill 时要改 systemPrompt builder——可能影响 agent 行为表现，需要重新做一轮校准；如果阶段 5 已经基于固定 systemPrompt 跑通 reflection EVAL，重构会带连锁风险
- **选 B：骨架预留**（systemPrompt 拼接里留一个 SKILLS_INDEX_SLOT 注释 + 空字符串占位，但不做 registry/tool）
  - 收益：v0.2 加 skill 时只在插槽里塞 index，systemPrompt 其他部分不动；agent 行为漂移风险小
  - 代价：v0.1 多写 5 行代码 + 1 段注释，几乎可忽略；不存在的特性出现在代码里会造成轻微的"读代码困惑"
- **选 C：薄实现**（lib/skill 模块写好类型 + registry，但不接入 systemPrompt——给未来留 import 路径）
  - 收益：v0.2 接入只剩"runtime 调用一次 registry"
  - 代价：v0.1 多 75 行代码 + 一个不被用的模块（lint/type-check 都要跑），属于"为未来写代码"，违背 YAGNI
- **作者倾向**：B。理由是骨架预留成本几乎为零（5 行代码 + 注释），但消除了未来 systemPrompt 重构的最大风险源；C 的薄实现已经越过了 YAGNI 边界（写了不用的代码）。如果 PM 偏好极致简洁可选 A，但要在 spec 里写明"v0.2 做 skill 时第一件事是确认 systemPrompt 重构对 reflection 基线的影响"。

### Q2: harvey 的 skill 是单文件还是目录？

- **选 A：单文件**（`~/.harvey-agent/skills/<name>.md`，参考 Anthropic superpowers）
  - 收益：最简洁；用户分享 skill 就是分享一个文件；git diff 干净；fs scan 速度最快；新手第一个 skill 不需要 mkdir
  - 代价：未来要附属文件（模板、脚本）时只能放在外部目录手动引用，体验不如 hermes；从单文件迁移到目录是破坏性变更
- **选 B：目录**（`~/.harvey-agent/skills/<name>/SKILL.md`，参考 openclaw 和 hermes）
  - 收益：未来加附属文件零迁移；目录天然是"知识包"边界；跟 openclaw/hermes 生态兼容（用户从那边搬 skill 直接能用）
  - 代价：用户写第一个 skill 就要建一个空目录再放 SKILL.md，比单文件繁琐；分享 skill 要打 zip
- **选 C：混合**（v0.2 起用单文件，v0.3 加附属文件时用 mkdir + 移动文件迁移）
  - 收益：v0.2 用户负担小，v0.3 仍然能升级
  - 代价：迁移期间用户已有的单文件 skill 要改路径（`<name>.md` → `<name>/SKILL.md`），有破坏性；harvey 可以写自动迁移脚本，但用户文件被自动改动会引发不安
- **作者倾向**：B。理由是 harvey 用户是有耐心的个人玩家，建目录的繁琐可以接受（mkdir + touch 一次的成本远小于"未来文件被自动改路径"的不安）；混合方案 C 的破坏性迁移代价高（哪怕只是 5-10 个 skill 改路径，也是用户感知的不愉快）。

### Q3: skill 召回是仅靠 description 还是允许显式触发？

- **选 A：仅靠 description**（agent 看 skill index 自主决定要不要 read，参考 openclaw 和 hermes 的默认路径）
  - 收益：完全交给 LLM，零额外 UX；用户写完 skill 就完了，不用记名字
  - 代价：description 写得不好就召不回，用户不知道为什么 agent 没用上他的 skill；调试"为什么没用上"很难
- **选 B：用户显式 slash command 触发**（`/git-ops 提交这次改动`，参考 hermes 的 slash command 路径）
  - 收益：100% 召回，用户有"我知道 agent 在用我的 skill"的感知；用户能用 skill 当"宏命令"
  - 代价：用户要记 skill 名字；不是所有场景都适合显式触发（复合任务里用户不知道哪个 skill 该被召）
- **选 C：两者并存**（默认 description 召回，`/skill-name` 强制触发）
  - 收益：覆盖两类场景；高级用户能强制、新手享受自动
  - 代价：UX 复杂度上升，用户要学两套触发方式；slash command 命名空间要跟系统命令（/new、/rename）协调
- **作者倾向**：C。理由是 harvey 的 channel 已经有 slash command 机制（/new、/rename 等），多加一类 skill slash command 的边际成本低；默认走 description 召回保持对 LLM 友好；显式触发是用户兜底手段（"我明明知道有这个 skill 你怎么不用"的解药）。命名上用 `/skill <name>` 而不是 `/<name>`，避免污染顶层命名空间。

### Q4: skill 跟 reflection 的耦合到什么程度？

- **选 A：完全独立**（reflection 产 fact 进 MEMORY.md，skill 是用户手写流程；两者不互通）
  - 收益：模块边界清晰；reflection EVAL 标准不需要兼容两种产物
  - 代价：用户要把"流程类经验"自己从 reflection candidate 整理到 skill，繁琐
- **选 B：reflection 区分 fact/procedure**（reflection 候选有 type 字段，procedure 类候选 promote 时进 skills/ 而不是 MEMORY.md）
  - 收益：自动化"对话→流程"路径
  - 代价：reflection prompt 要让 LLM 区分 fact 和 procedure，难度上升；分类错了会污染 skill 库；EVAL 评分标准变复杂（fact 准确率 vs procedure 完整率不是同一维度）
- **选 C：选 A 现在做，选 B 标为 v0.3+ 探索**
  - 收益：v0.2 简单上线，v0.3 等 reflection 质量稳定后再延伸
  - 代价：用户在 v0.2 阶段要手动整理流程，但反正 v0.2 用户量小，可控
- **作者倾向**：C。理由是 reflection 本身在 MVP 阶段 4 才启用、且要 EVAL 平均分 ≥ 0.8 才进下一阶段；让 reflection 一次性承担 fact + procedure 双任务会让 EVAL 评分困难（标准不一）。先稳定 fact，再延伸 procedure。

### Q5: 第一批种子 skill 由谁写？

- **选 A：harvey 项目内置一批**（譬如 git-ops、deploy-checklist、daily-standup）随 npm 包发布
  - 收益：用户开箱即用，能立刻体验 skill 价值
  - 代价：维护成本（用户用法多样，内置 skill 难做"通吃"）；用户改了内置 skill 后升级 harvey 会有冲突
- **选 B：完全留白，用户自己写**
  - 收益：零维护负担，skill 完全个性化
  - 代价：v0.2 上线后用户面对空目录，要写完第一个 skill 才能体验，"冷启动"门槛
- **选 C：仓库里放 examples/ 但不自动 install**
  - 收益：用户能 cp 到自己的 skill 目录改改用，但仓库不背升级冲突的锅
  - 代价：用户要手动 cp，体验不如开箱即用，但有引导文档可以缓解
- **作者倾向**：C。理由是 harvey 是个人产品，用户对"自己拷贝一个示例改改"接受度高（不像企业产品要求"立即能用"）；同时 examples/ 留在仓库利于社区贡献——其他人提 PR 加 example skill 的门槛低于 PR 改内置功能。

### Q6: SKILL.md 大小上限设多少？

- **选 A：硬上限 256KB**（接近 openclaw 的实际行为）
  - 收益：明确边界，超出报错
  - 代价：用户写大 skill 时被截，不友好
- **选 B：软提醒 + 无硬上限**（超 32KB 给 warning，超 128KB 给 stronger warning，但都加载）
  - 收益：用户灵活
  - 代价：极端 skill 可能爆单轮 LLM 上下文（128K context window 也撑不住几个 100KB skill），agent 失败的根因隐晦
- **选 C：硬上限 128KB + 警告 32KB**（折中）
  - 收益：边界 + 提醒并存
  - 代价：256KB 那种极少见但合法的大 skill 写不了——但这种 skill 大概率是设计问题
- **作者倾向**：C。理由是单个 skill 超 128KB 几乎都是设计问题（应该拆成多个 skill 或用附属文件）；32KB 警告给用户"你的 skill 偏长，考虑拆分"的早期信号。

### Q7: skill index 注入位置在 systemPrompt 的哪一段？

- **选 A：在"工具说明"段之后、"agent 身份"段之前**（agent 看到 skill 列表时已经知道 tool 上下文）
  - 收益：agent 看 skill 时知道每个 skill 涉及的 tool 都可用；description 里提到 tool 名字时不会"指空"
  - 代价：身份段在 skill 之后意味着 LLM 先看到一堆 skill 再看到自己是谁；可能稀释身份感（特别是 skill 多的时候）
- **选 B：在"agent 身份"段之后、"工具说明"段之前**（先建立身份，再看 skill 和 tool）
  - 收益：身份感强；用户对 agent 性格表现的预期更稳定
  - 代价：skill 在 tool 之前出现时，description 里提到的 tool 名字 LLM 还没"看到"——理论上影响理解，实测 LLM 容忍度高
- **选 C：在 systemPrompt 末尾**（其他都讲完，最后讲 skill）
  - 收益：skill 索引最接近 user message，注意力强
  - 代价：systemPrompt 末尾通常留给"输出格式约束"等关键指令，被 skill 列表挤掉风险大
- **作者倾向**：A。理由是 skill 跟 tool 关系密切（skill 是对 tool 的编排），让两者在 systemPrompt 里相邻、按"原子能力 → 编排"的语义顺序排列，LLM 理解最顺；身份段放在前面建立"我是谁"，再展开"我能做什么"，符合人类阅读习惯。这条要写在 §6.4 v0.1 必做项里——SKILLS_INDEX_SLOT 的具体位置。

### Q8: skill 触发后如何在日志里追溯？

- **选 A：不记**（依赖 agent 自己输出"我读了 skill X"）
  - 收益：零工程
  - 代价：bug 排查时不知道 agent 调用了哪些 skill；性能分析也无数据
- **选 B：read_skill tool 调用走标准 tool log**（在 host.log 里能看到 read_skill(name=X)）
  - 收益：跟其他 tool 一致；不增加新 log 文件
  - 代价：tool log 里 skill 跟 bash/edit 混在一起，查 skill 用情况要 grep
- **选 C：单独 skill log**（logs/skill.log，记每次 read_skill 的 name + 时机）
  - 收益：清晰可分析
  - 代价：多一个 log 文件——harvey 已经有 channel/memory/reflection/host log，再加一个属于增量
- **作者倾向**：B。理由是 harvey 的 logs 已经多（channel/memory/reflection/host），再加 skill log 维护成本上涨；走标准 tool log 已经能 grep 出来；真要分析时再考虑加 skill 专属 log。

### Q9: 写作 guide / examples 是 v0.2 同步交付还是延后？

- **选 A：同步交付**（v0.2 上线 skill 框架时，仓库里就有 docs/skill-writing-guide.md 和 examples/skills/ 共 5-10 个种子 skill）
  - 收益：用户开第一天就能学会写 skill；examples 还能作为 fixture 复用到 CI 测试
  - 代价：v0.2 工程交付物多 1-2 天工作量（写 guide + 设计 5-10 个有代表性的 skill）
- **选 B：延后到 v0.3**（v0.2 只交付框架，先观察用户怎么自己写 skill 再写 guide）
  - 收益：guide 内容更贴近真实使用场景
  - 代价：v0.2 早期用户摸索期长，可能写出召回率差的 skill 然后放弃使用——首因效应伤害 trust
- **选 C：同步极简版 + v0.3 扩充**（v0.2 给 1 个 README 级别的 guide + 2 个 examples，v0.3 补全）
  - 收益：折中工作量
  - 代价：极简版可能不够，2 个 examples 不足以覆盖"description 写法""skill 边界判断""组合策略"等关键模式
- **作者倾向**：A。理由是 §3.11 已论证 description 写作对召回率影响是数量级的——guide 和 examples 是 skill 框架的"产品入口"，不是附属文档。v0.2 不带 guide 上线，等于交付了一个发动机但不告诉用户怎么发动。1-2 天工作量值得花。

### Q10: skill 是否参与"反思候选"的产生？（即反思能否产出 skill candidate）

- **选 A：不参与**（反思永远产 fact 类 candidate，skill 永远手写）
  - 收益：反思和 skill 边界清晰；EVAL 评分简单
  - 代价：用户在对话里描述了一个新流程，反思看到也只能记成 fact 进 MEMORY.md，丢失流程结构
- **选 B：反思可产 skill candidate**（反思 prompt 加 type 字段，procedure 类候选 promote 时进 skills/）
  - 收益：自动化"对话 → skill"路径
  - 代价：反思 prompt 复杂度上升；分类错（fact 写成 procedure 或反过来）会污染 skill 库或 MEMORY.md
- **选 C：分阶段**（v0.2-0.4 选 A，v0.5+ 选 B）
  - 收益：先稳定 fact 反思，再扩展到 procedure
  - 代价：用户在 v0.2-0.4 阶段需手动整理流程
- **作者倾向**：C，理由跟 §5 Q4 同构——反思机制本身在 MVP 阶段 4 才启用，且要 EVAL 平均分 ≥ 0.8 才进下一阶段。让反思一次性承担两类产物会让 EVAL 标准复杂。这条问题跟 Q4 高度相关，建议两个一起拍板。

### Q11: skill 索引里要不要包含 location 字段？

- **选 A：包含**（每条索引是 name + description + location，跟 openclaw 一致）
  - 收益：agent 看到 location 能直接 read tool 拉文件；调试时用户 grep log 能看到具体文件路径
  - 代价：location 是 LLM 可见的，路径里如果有用户名（譬如 `/Users/harvey/.harvey-agent/skills/git-ops/SKILL.md`）就泄露了用户身份；prompt 长度也增加（每条多 30-50 字符）
- **选 B：不包含**（索引只有 name + description，agent 用 read_skill(name) 由 registry 内部映射到 path）
  - 收益：location 不暴露给 LLM，安全 + 隐私更好；prompt 节省字符
  - 代价：必须实现 read_skill tool（不能复用通用 read tool）；多一个 tool 接口
- **选 C：包含但归一化**（location 统一写成 `${HARVEY_SKILL_DIR}/<name>` 这种相对形式，不暴露用户名）
  - 收益：兼顾 A 和 B 的优点
  - 代价：用户调试时看到的是变量化路径，跟实际磁盘路径不一致
- **作者倾向**：B。理由是"path 不暴露给 LLM"是 §6.2 invariant 第 4 条的安全约束（防 prompt injection 让 agent 读任意文件）；read_skill tool 工作量极小（30 行），换来安全性显著提升值得。这条选定后跟 §6.2 invariant 第 4 条一致。

### Q12: 多个 agent 同时被路由到、同一段时间共享 skill 库时如何处理？

- **选 A：完全共享**（所有 agent 看到同一 skill 池，per-agent filter 决定可见子集）
  - 收益：skill 复用最大化；用户写一个 skill 多个 agent 都能用
  - 代价：filter 维护成本（每加新 skill 要决定哪些 agent 该看到）
- **选 B：完全隔离**（每个 agent 有自己的 skill 目录，譬如 `~/.harvey-agent/agents/<id>/skills/`）
  - 收益：无 filter 复杂度；agent 间 skill 不互相影响
  - 代价：用户写"通用 skill"（譬如 daily-standup）要复制到每个 agent 目录；改一处要改多处
- **选 C：分层**（共享 + 私有目录两层，private 覆盖 shared）
  - 收益：复用 + 个性化
  - 代价：跟 openclaw 的 6 层目录优先级一样复杂；harvey 个人产品场景下过度
- **作者倾向**：A。理由是 harvey 的多 agent 场景下，skill 大部分是通用的（git-ops、daily-standup 等几乎所有 agent 都该有）；per-agent filter（§3.6）已经能解决"客服 agent 不该看 deploy skill"的问题；选 B 会让"我修改了 git-ops skill 但 agent X 没用上"这种困惑高频出现。

### Q13: 用户怎么发现"agent 没召回我的 skill"？

- **选 A：用户自己看日志**（read_skill 调用走 host.log，用户 grep 排查）
  - 收益：零工程
  - 代价：要求用户懂 log，门槛高
- **选 B：harvey doctor 命令报告**（`harvey doctor --skill <name>` 显示某 skill 在最近 N 次会话里被召回几次、被哪些 user message 触发）
  - 收益：用户友好的诊断工具
  - 代价：需要持久化召回记录（额外 jsonl 写入）
- **选 C：channel 内 slash command 反馈**（用户在对话里发 `/explain-last` agent 报告"上一轮我考虑了哪些 skill、为什么没用"）
  - 收益：贴近使用场景；调试体感最好
  - 代价：依赖 agent 自报 reasoning，不一定准；需要 prompt 工程
- **作者倾向**：B。理由是 harvey 已有 `harvey doctor` 命令，加 `--skill` 子命令是自然延伸；持久化召回记录顺便还能驱动 §6.6 监控指标；选 C 依赖 LLM 自省质量不可控，选 A 门槛太高。这条 v0.3+ defer，v0.2 起步先走 A（用户 grep log）。

### Q14: skill 是否计入 harvey 的"产品演示资产"？

- **选 A：是**（harvey 官网/README 重点展示"用户写一个 markdown 就能加技能"，skill 作为核心卖点之一）
  - 收益：差异化 vs 通用 ChatGPT；吸引"想自定义 agent 行为"的目标用户
  - 代价：把用户预期推高，v0.2 上线后如果体验差（召回率低、写作门槛高）反噬大
- **选 B：否**（skill 作为内部能力，文档里有但不主推）
  - 收益：用户预期合理；初版有 bug 也不致命
  - 代价：错失差异化机会；用户可能不知道 harvey 有这能力
- **选 C：分阶段**（v0.2 内部能力，v0.3 完善后作为正式卖点）
  - 收益：有缓冲期打磨
  - 代价：错过 v0.2 → v0.3 之间的早期用户教育窗口
- **作者倾向**：C。理由是 §3.11 已论证 description 写作是"产品入口"——v0.2 用户可能召回率差、写作 guide 还没沉淀最佳实践，此时强推 skill 作为卖点会产生"看似强大实际难用"的负面口碑。等 v0.3 用户产生第一批 high-quality skill examples 后，作为卖点更有说服力。

---

## 6. 工程实现深度（附录）

### 6.1 上游必读文件清单

**openclaw（TypeScript）**

- `src/agents/skills/skill-contract.ts` —— 核心 Skill 类型定义 + XML 渲染入口；理解"紧凑/极简两种格式"看这里
- `src/agents/skills/types.ts` —— SkillEntry、SkillSnapshot 等运行时扩展类型，含 frontmatter 解析后的 in-memory 形态
- `src/agents/skills/workspace.ts` —— skill 加载主入口，包含多目录扫描、优先级合并、过滤、双闸预算逻辑（150 个 + 18000 字符）
- `src/agents/skills/local-loader.ts` —— SKILL.md 文件读取 + frontmatter 解析的具体实现
- `src/agents/skills/frontmatter.ts` —— YAML 解析、metadata 提取，看清楚必需字段和扩展字段如何处理
- `src/agents/skills/env-overrides.ts` —— skill 注入环境变量 + 引用计数隔离机制
- `src/agents/skills/refresh.ts` —— 文件 watcher 热重载（250ms debounce）
- `src/agents/skills/agent-filter.ts` —— per-agent skill allowlist 实现，包含"未知 ID 回退默认"的关键逻辑
- `src/agents/skills/config.ts` —— requires 字段的运行时资源检查（bin/env/config 存在性）

**hermes-agent（Python）**

- `agent/skill_commands.py` —— slash command dispatch、payload 加载、message 构建主入口
- `agent/skill_utils.py` —— frontmatter 解析、平台匹配、disabled 过滤
- `tools/skills_tool.py` —— skills_list + skill_view 两个 tool 的实现，含关联文件发现逻辑
- `agent/prompt_builder.py` —— system prompt 紧凑索引构建（两层缓存：内存 LRU + 磁盘快照）
- `agent/skill_preprocessing.py` —— 模板变量替换 + 内联 shell 展开（4KB 输出截断）
- `tools/skill_usage.py` —— 跨进程遥测原子写入（文件锁）
- `tools/skill_manager_tool.py` —— agent 自建/编辑 skill 的 tool 实现
- `tools/skills_guard.py` —— 安全内容正则扫描，区分内置 vs 社区 skill

**Anthropic superpowers（参考最简形态）**

- `~/.claude/skills/<name>/SKILL.md` 是单一目录、单一文件，没有 frontmatter 之外的结构
- 参考 superpowers 是因为它代表了"最小可用 skill 框架"的形态，是 harvey v0.2 的合理起点

### 6.2 实现 invariant（如果 harvey 走到 v0.2 实施）

1. SKILL.md frontmatter 必需字段恒定为 name + description，其他都是可选；解析失败的 SKILL.md 静默跳过 + log，不让一个坏 skill 拖崩整个 registry
2. name 同时是文件夹名和 agent 调用 key，禁止包含路径分隔符 / 引号 / 控制字符 / 空格（用连字符代替）；冲突时高优先级目录胜出（v0.2 单目录不需要冲突解决）
3. registry 扫描禁止 follow symlink（防路径逃逸），禁止读普通文件之外的 inode 类型；扫描深度限制 3 层防止恶意嵌套
4. read_skill tool 的入参只有 name 字段，path 不暴露给 LLM（避免 prompt injection 让 agent 读任意文件）；name 在 registry 里查不到时返回 error 而不是 fallback 到 fs.readFile
5. systemPrompt 里的 skill index 块用 `<available_skills>...</available_skills>` 包围，便于未来切换 lazy load 时定位；index 内容空时整个 XML 块也省掉（不要留空标签）
6. 单个 SKILL.md 软警告 32KB，硬上限 128KB（超出跳过 + log）；description 字段单独限制 1024 字符
7. registry 加载顺序固定为：扫目录 → 解析 frontmatter → 过滤 disabled → 应用 per-agent filter → 渲染 index 字符串；任一阶段失败有专属 log 标签便于追溯
8. 未知 agent ID 在应用 per-agent filter 时回退到 empty（保守默认），不是 full；同时 log warning 提示用户"配置里 agent X 找不到"
9. CI 测试用 fixture skill 验证 description 召回 + read_skill 调用闭环，禁止真实 LLM 调用；fixture skill 放在 `packages/agent/test/fixtures/skills/` 下
10. read_skill tool 的返回内容不参与 prompt cache（每次都新算），所以单 skill 全文长度直接计入每轮 token 成本——这条要在 skill 大小上限的设计里考虑
11. skill index 字符串变化时（启动后 v0.2 不做热重载，但跨进程重启会变）systemPrompt 必然变化，prompt cache 失效；用户需要被提示"加新 skill 后头几轮 token 成本会偏高"
12. v0.2 不做：热重载、token budget 二分降级、附属文件、模板变量、内联 shell、内容安全扫描、agent 自建 skill、版本管理、registry、跨设备同步、组合调度

### 6.3 跨模块依赖关系

- **skill 与 systemPrompt**：skill index 是 systemPrompt 的一段；runtime 在装配 systemPrompt 时调用 lib/skill/registry 拿 index 字符串。这跟 memory 不同——memory 通过 transformContext 每轮注入 user message 前缀（动态、每轮新鲜），skill index 是 systemPrompt 静态部分（启动时一次成型，重启才更新）。这个区别决定了 skill 不能像 memory 一样支持"用户改完立即生效"——是 v0.2 用户文档必须澄清的产品边界。
- **skill 与 tool 系统**：read_skill 是一个 Pi tool，注册在 agent 包的 tools/ 目录下，跟 bash、edit 等其他 tool 同级。frontmatter 里的 allowed-tools 字段如果未来要做"skill 限定 tool 集"，需要 Pi 框架支持"动态 tool list"——目前 Pi 不支持，所以这个字段先解析存档但不强制执行。这条是"先于 Pi 演进"的字段——预留出来，等 Pi 支持就启用。
- **skill 与 reflection**：reflection candidate 也用 markdown + frontmatter 格式，但目录不同（pending/ vs skills/）。两者共用 lib 里的 frontmatter 解析器，但 candidate 的 frontmatter schema 不能跟 skill 撞键（避免文件类型识别歧义）。具体禁忌字段是 name、description、version、allowed-tools、enabled、requires_toolsets——这些在 spec 里明确列出。
- **skill 与 router**：完全无关。router 决定一条消息进哪个 agent，agent 进入后才看到 skill index。但 per-agent skill filter 跟 router 的 agent 决策共享 agent ID 概念——两边的 ID 必须一致。如果 router 配置里有 agent X，skill filter 里也要能配 agent X，命名空间统一管理（在 config.json 顶层 agents 数组中定义，router 和 skill filter 都引用）。
- **skill 与 channel**：channel 不感知 skill。slash command（如果选 §5 Q3 选项 C）在 channel adapter 层先做语法解析（`/skill git-ops 提交` → command="skill" + args="git-ops 提交"），然后查 skill registry 决定是否是有效 skill 名——这部分逻辑放在 lib/router 还是 agent/runtime 待 v0.2 实施时定。倾向放 agent/runtime（因为 skill registry 在 agent 包，router 不该 import agent 内部模块）。
- **skill 与 prompt cache**：prompt cache 是 LLM provider 层的优化（OpenAI prompt caching、Anthropic prompt caching），命中条件是 systemPrompt 前缀完全相同。skill index 进 systemPrompt 后，任何 skill 增/删/改都会破坏 cache。harvey 在用户加 skill 后第一次发消息时 token 成本会跳一次（cache miss + 重建），稳定后回落。这条要在用户文档"性能 FAQ"里写明。
- **skill 与 logs**：read_skill tool 调用走 host.log（标准 tool log）；skill registry 加载/过滤过程的诊断信息走 host.log 的 INFO 级别；如果未来要做 skill 专属 log（§5 Q8 选项 C），新建 logs/skill.log。当前 v0.2 默认走 host.log。

### 6.4 v0.1 必做项的具体落点

骨架预留只需两处改动：

- runtime 里 systemPrompt 拼接位置加注释占位：`// SKILLS_INDEX_SLOT (v0.2+)` 后跟一个空字符串拼接
- MVP 设计文档（docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md）的"未来扩展"章节加一段：v0.2+ 引入 skill 框架时，systemPrompt 在 SKILLS_INDEX_SLOT 处插入 `<available_skills>...</available_skills>` XML 块；SKILL.md frontmatter 必需字段为 name + description；其他文件（memory、reflection candidate）的 frontmatter 禁止使用这两个键

整体修改 < 30 行（含注释和文档）。

### 6.4b 阶段对照：MVP 0-6 与 skill 引入时机

把 MVP 现有 0-6 阶段跟 skill 框架引入时机叠在一起看，便于 PM 把握节奏：

| MVP 阶段 | 主交付物 | skill 框架在这里做什么 |
|---|---|---|
| 0 脚手架 | tsconfig/biome/vitest/harvey doctor | 不做（spec 占位都不写） |
| 1 单 agent + Telegram + jsonl session | 单 agent 跑通 | 不做 |
| 2 双层 memory + tools | core/agent memory + bash/edit/remember tool | spec 加 frontmatter 字段约束（§4.1 必做项） |
| 3 多 agent + router + session 命令 | router 路由 + /new /rename /undo | systemPrompt 加 SKILLS_INDEX_SLOT 占位（§4.1 必做项） |
| 4 异步反思 → 手工 EVAL ≥ 0.8 | reflection candidate 产生 | 加 reflection candidate frontmatter 字段约束（§4.2 nice-to-have） |
| 5 Memory nudge + promote/dismiss | candidate 半自动 promote 流程稳定 | 不做（但 promote 流程的 UI/命令为未来 skill candidate 复用奠基） |
| 6 Discord/飞书 stub | 多 channel | 不做（channel 不感知 skill） |

**v0.2 启动时机**：MVP 阶段 6 完成后、且 §4.3 trigger 条件之一触发。技术上不依赖 MVP 6 完成（skill 框架跟 channel 无关），但产品节奏上让用户先把基础体验跑顺再加新能力，避免一次性给太多。

### 6.5 v0.2 实施分阶段方案（如果 trigger 触发）

**Phase 0：Spec 与样例（< 1 天）**

更新 MVP 设计文档加入 skill 框架章节；写 docs/skill-writing-guide.md；在 examples/skills/ 下放 5-10 个种子 skill（涵盖 git-commit、daily-standup、release-checklist、note-taking、travel-planning 等代表性场景，每个按 §3.11 的 when-clause description 写法）。

**Phase 1：Registry + index 注入（< 1 天）**

实现 `lib/skill/registry.ts`：扫 `~/.harvey-agent/skills/`、解析 frontmatter、生成 `<available_skills>...</available_skills>` index 字符串。在 `agent/runtime.ts` SKILLS_INDEX_SLOT 处接入。

**Phase 2：read_skill tool（< 1 天）**

实现 `agent/tools/read_skill.ts`：接受 name 参数、查 registry、返回 SKILL.md 全文。注册到 Pi 的 tool list。CI 加 fixture skill 验证调用闭环。

**Phase 3：Per-agent filter（< 0.5 天）**

config.json schema 加 `agents[].skills.filter`；registry 加载时按 agent 过滤；"未知 agent ID 回退 empty"的防御逻辑。

**Phase 4：Slash command（< 0.5 天）**

如果选 §5 Q3 选项 C，在 channel adapter 层加 `/skill <name> <args>` 解析；agent runtime 接收后强制 read_skill。

**Phase 5：QA + 用户文档（< 1 天）**

跑端到端：用户写一个 skill → agent 自动召回 → 用户用 slash command 强制召回。更新 README + harvey doctor 加 skill 检查项。

**总计 4-5 天**。如果 phase 0 已经在 v0.1 阶段以"骨架预留"形式完成，phase 1-5 实际工作量 3-4 天。

### 6.5b v0.1 spec 落点速查表

下面是 v0.1 阶段为 skill 框架预留的所有改动，给工程师一份可执行清单：

1. `packages/agent/src/runtime.ts`：systemPrompt 拼接处加 `// SKILLS_INDEX_SLOT (v0.2+)` 注释 + 空字符串占位，位置在"工具说明"段之后、"agent 身份"段之前（按 §5 Q7 选项 A）
2. `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md`：在"未来扩展"章节加一段 skill 框架介绍（约 30 行），包含必需 frontmatter 字段（name + description）、SKILLS_INDEX_SLOT 位置、与 memory/SOUL/AGENTS 的边界
3. `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md`：在"主动不做"章节加 skill 相关清单（约 15 行），列出永久不做的特性
4. （可选 nice-to-have）`docs/examples/sample-skill.md`：30 行的 SKILL.md 样例文件，按 §3.11 when-clause description 写法
5. （可选 nice-to-have）reflection candidate 实施时的 spec 一段（约 5-10 行），约束 frontmatter 字段不撞 skill 预留键

总计 v0.1 必做 < 50 行（含注释、文档），nice-to-have 再 < 50 行。

### 6.6 监控与迭代

skill 框架上线后，PM 视角要持续盯的几个指标（v0.2 暂不做仪表盘，靠 log grep）：

- **skill 召回率**：每周 grep host.log 统计 read_skill 调用次数 / agent 启动次数。如果某 skill 一周 0 次召回，是 description 写得不好或 skill 已失效——提示用户检查
- **skill 数量增长曲线**：每月看 ls 输出。如果增长到 50+，触发 §4.3 软上限警告机制
- **systemPrompt token 占比**：跟踪 skill index 在总 systemPrompt 里的占比。超 30% 时考虑切换到 lazy index（hermes 那种磁盘元数据扫描）
- **read_skill 调用 → tool 调用链长度**：从 read_skill 到下一次非 LLM 输出的 tool 数。如果常见 5+，说明单个 skill 太复杂，应建议拆分
- **用户主动删 skill 的频率**：高频删除暗示 skill 写完后召回不准/不被用，写作 guide 可能要更新

这些观察 v0.2 不需要自动化，PM 每月手动跑一次脚本即可。v1.0+ 再考虑 dashboard。

### 6.7 v0.1 → v0.2 → v0.3+ 接口演进路线

为了让 PM 和工程师对齐"什么时候做什么"，把 skill 框架的演进路线拆成三个版本节点。每个节点列：本版本做什么、上版本留下了什么、为下版本预留什么。

**v0.1（当前 MVP 阶段）**

- 做：systemPrompt SKILLS_INDEX_SLOT 占位（空字符串）；spec 写明 SKILL.md frontmatter 必需字段是 name + description；reflection candidate frontmatter 字段命名避开 name/description/version/allowed-tools/enabled
- 留下的代价：用户没有 skill 框架，多步流程要每次贴在对话里
- 为 v0.2 预留：systemPrompt 装配位置稳定、文件类型 frontmatter 不撞键

**v0.2（trigger 触发后启动）**

- 做：lib/skill/registry + agent/tools/read_skill + per-agent filter + slash command 触发 + 写作 guide + 5-10 个种子 skill
- 上版本留下的债：无（v0.1 已留好接口）
- 为 v0.3 预留：目录结构（每个 skill 是 `<name>/SKILL.md` 而非 `<name>.md`），便于未来加附属文件；index XML 块用 `<available_skills>` 包围便于切换 lazy load
- 主动不做：附属文件、模板变量、内联 shell、内容安全扫描、agent 自建、版本管理、热重载、token budget 二分降级

**v0.3（取决于 v0.2 用量数据）**

- 可能做：附属文件子目录（references/templates/scripts/assets）+ `${HARVEY_SKILL_DIR}` 模板变量；软上限警告（50/100 阈值）
- 触发条件：v0.2 用户开始抱怨"skill 反复让 agent 重写同一段配置"或 skill 数量超 30
- 主动不做：内联 shell、跨设备同步

**v0.5+（远期，待 reflection EVAL 稳定后）**

- 可能做：反思候选区分 fact/procedure（procedure 类 promote 进 skills/）；agent 自建 skill（走 candidate 流程，pending_skills/ → 用户 promote → skills/）
- 触发条件：MVP 阶段 4 反思 EVAL 平均分稳定 ≥ 0.8 数月，且用户对 fact 类 promote 流程接受度高
- 主动不做：组合 skill 调度引擎、skill DSL、registry 包管理器

每个版本节点的"主动不做"清单要写进 spec，避免后续工程师"顺手"加上某个 hermes 复杂特性。这条是 §3.5、§3.7、§4.4 多次强调的——skill 框架的产品价值在于"低门槛 + LLM 灵活推理"，复杂特性会侵蚀这个价值。

### 6.8 工程师的延伸阅读

完整 file:line 引用、code snippet 与函数签名见本文件 v2 工程版（git 历史中本文件 commit 之前的版本，约 546 行）。v2 包含：

- openclaw skill-contract.ts 的 TypeScript 类型完整定义
- hermes skill_view() 返回 JSON 的字段级解释
- frontmatter YAML 完整字段表（含 allowed-tools、disable-model-invocation、user-invocable 等扩展字段）
- 各家代码里的具体实现细节（文件 watcher debounce、二分降级算法、安全扫描正则模式）

v4 PM 视角版有意省略了上述细节——它们是 v0.2 实施时工程师才需要的；当前阶段（PM 决策"v0.1 是否预留接口"）不需要这一层。

### 6.9 调研中发现的"反例"（PM 应了解但不一定采用）

调研过程中发现一些设计选择，机制上理解但 harvey 不该照抄。列在这里供 PM 知情：

- **openclaw 的 6 层目录优先级**：企业场景下合理（业务方 / SRE / 平台方多层叠加），harvey 个人场景过度复杂——单目录就够。但保留"未来加层"的余地，registry 内部用一个数组而非硬编码单目录扫描。
- **hermes 的内联 shell**：技术上有 4KB 截断 + 5s 超时 + 受限 PATH 三重防御，但模型是"猫鼠游戏"——攻击 pattern 永远追新。harvey 没有"必须执行 shell 才能拿到信息"的硬场景，不做就少一类攻击面。
- **hermes 的 skills_guard 内容扫描**：几十条正则的维护成本高（要跟踪新攻击 pattern），且对内置 vs 社区 skill 区别处理引入"信任分层"概念。harvey 个人产品下"我自己写的 / 朋友审过的"信任模型已足，不需要这层基础设施。
- **Anthropic superpowers 的"无 frontmatter 扩展字段"约束**：极简但失去了 allowed-tools / disable-model-invocation 等细粒度控制。harvey 选 superpowers 形态作为起点，但保留扩展字段空间——frontmatter parser 接受任意 key，未识别的 key 静默忽略而非报错。
- **hermes 的 skill_manager_tool（agent 自建）**：产品方向有趣，但 v0.2-0.4 阶段不值得做——质量风险高、用户信任未建立。等 reflection 的 candidate-promote 流程稳定后再考虑同范式扩展。

这些"反例"在 §3 各机制条目和 §4.4 主动不做清单里都有提及，这里集中列出便于 PM 快速参考"上游做了 harvey 不做"的决策对照。

每条反例的判断逻辑相同：**上游解决的是 harvey 没有的问题**——企业多业务方协作（6 层目录）、不可信 skill 来源（内联 shell 防御 + skills_guard 扫描）、ML 训练自动化（agent 自建）。harvey 个人产品的问题域要小得多，照搬只会引入维护负担而无收益。这是"形似而神不似"陷阱的典型——技术细节看起来合理，但产品定位不匹配。PM 在 v0.2 / v0.3 / v1.0 任何节点接到"要不要加 X 特性"提议时，都应该先问"上游为什么做这个？harvey 有没有同样的 pain point？"——没有就不加，有再考虑实现成本。
