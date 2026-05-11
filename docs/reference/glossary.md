# Glossary — harvey-agent

> 文档类型：参考 / Reference
> 受众：未来的我 + 协作 agent
> 用法：术语首字母排序；每条给定义 + 出处 + 反义/相关词

## A

**Agent**  
一个独立的"AI 分身"。拥有自己的 workspace（SOUL + AGENTS + MEMORY）、sessions、auth profile（v0.1 只跟 main provider 走）。Pi.Agent 实例 + harvey 配置组合。  
*出处*：[architecture §1](../explanation/architecture.md#1-顶层架构)、[ADR-004](../rfcs/2026-05-09-004-single-process-multi-agent.md)  
*相关*：agentId, peer, binding

**agentId**  
config 里 agent 的唯一 ID（如 `"coding"` `"life"`）。在文件路径、binding 路由、session map 中作 key。  
*出处*：[tech-stack §配置](tech-stack.md#4-配置-schema)

**AGENTS.md**  
agent workspace 下的行为约束文件（"always run tests after changes" 之类）。Agent 初始化时与 SOUL.md 合并进 systemPrompt，**运行时不变**（改了要 restart）。  
*相关*：SOUL.md, MEMORY.md

**abortCurrentRun**  
公共 abort 函数（`packages/agent/src/commands/abort.ts`），`/stop` / `/new` / `/undo` 共用。流程：同步置 `isAborting = true` → `agent.abort()`（cooperative interrupt）→ 3s 超时后 hard-kill → `waitForIdle()` → dangling tool_use 合成 → `isAborting = false`。ADR-013。  
*相关*：isAborting, orphan tool-use, SessionState

**Anthropic prompt cache**  
Anthropic API 的输入缓存，对相同前缀的 input token 减费。harvey 每轮 transformContext prepend 内容若变化（写入 MEMORY.md / nudge 触发）会击穿 cache，重新计费。  
*出处*：[architecture §4.2](../explanation/architecture.md#42-transformcontext-关键不变量防四方-bug) / [risks R-PI-3](risks.md#21-pi-runtime-集成)

## B

**binding**  
路由规则，把 channel + accountId + peer 映射到 agentId。`config.bindings[]`。  
*出处*：[architecture §3.1](../explanation/architecture.md#31-路径-1用户消息--agent-回复)

**borrow-from**  
源代码文件头部注释约定，标注从哪个上游项目的哪个文件借鉴 + 主动放弃了哪些特性。便于代码 audit。  
*出处*：[architecture §11](../explanation/architecture.md#11-实施纪律) / [tech-stack §7](tech-stack.md#7-上游借鉴对照)

## C

**candidate**  
反思任务从对话里抽出的、还没进正式 MEMORY 的"备选事实/偏好/教训"。文件存于 `agents/<id>/pending/<sessionId>-<ts>.md`，frontmatter+body 格式。frontmatter 含 `scope`（reflection 建议的写入层：core | agent）和 `scopeReason`（≤40 字理由，CLI list 时展示供用户校核）。`<id>` 参数统一使用 frontmatter 的 uuid（`harvey memory list` 显示前 8 位简写）。  
*相关*：promote, dismiss, pending, scope, scopeReason

**Channel**  
消息收发协议抽象。接口 `{id, start, send, stop}`，实现：TelegramChannel（v0.1）、DiscordChannel / FeishuChannel（stub）。  
*出处*：[architecture §3.5](../explanation/architecture.md#35-路径-5-slash-命令)

**ChannelMessage**  
channel 适配层向 router 输出的标准化消息形态：`{channel, accountId, peer, text, attachments?, receivedAt}`。

**CLI**  
`harvey` 终端可执行。子命令：`doctor / start / memory / install-service / restart`。`harvey memory list/promote/dismiss/...` 是 v0.1 主 curation 入口。

**context scrubber**  
channel adapter 输出流上的跨 chunk 状态机。检测并静默丢弃 `<persistent-context>…</persistent-context>` 块，防止 LLM 在被问元问题时原样吐出 memory 注入内容。始终启用，不可配置（关闭会暴露 memory 原文）。  
*相关*：persistent-context, R-SEC-1

**CommandContext**  
slash 命令 handler 接到的参数包：`{agentId, agent, channelMsg, send, args, parsedArgs}`。`parsedArgs` 是 dispatch 层按 `SlashCommand.argsSchema` 解析后的具名参数；若校验失败，dispatch 层自动返回 usage hint 而不调 handler。

**confidence**  
candidate 的 0-1 浮点字段，反思 LLM 估的"这条事实有多确定"。MaxPending 驱逐时按 confidence 升序优先丢。

**core memory**  
跨 agent 共享的事实层，文件 `~/.harvey-agent/core/MEMORY.md`。所有 agent 每轮 transformContext 都读它。  
*反义*：agent memory

**cold-start flood**  
v0.2 启用 nudge 时，N 周积累的 dismiss candidates `nextEligibleTurn` 一次性全过期 → LLM 一次 nudge 收到几十条 → 决策质量崩。预迁移 `harvey memory reset-eligibility` 缓解。  
*出处*：[ADR-001 §失败模式](../rfcs/2026-05-09-001-nudge-deferred-default-off.md) / [risks R-MEM-6](risks.md#22-memory--transformcontext)

## D

**dedup key**  
reflection queue 里识别"同一 session 反思任务"的键。v0.1 用 `sessionId` 单键；新 enqueue 同 key 任务 replace 旧的（不双跑、不丢新）。

**dismissCount**  
candidate 被用户 / LLM 拒绝的次数。≥ 3 则物理删除。每次 dismiss `nextEligibleTurn += interval × 2^dismissCount`（指数退避）。

**Diátaxis**  
文档组织方法论，分 4 类：tutorials（学）/ how-to（做）/ reference（查）/ explanation（懂）。本仓 `docs/` 遵循（外加 `rfcs/` 时间序设计文档）。

**DoD (Definition of Done)**  
退出标准。MVP 7 条 DoD 全过 → ship v0.1。  
*出处*：[roadmap §2.4](../explanation/roadmap.md#24-mvp-退出标准)

## E

**EVAL**  
人工评分流程，验证 LLM-driven 行为质量。MVP 有两个：阶段 4 反思 prompt EVAL（≥ 0.8 通过）、v0.2 启用前 nudge prompt EVAL（≥ 80% 一致率）。  
*出处*：[testing §6, §7](testing.md#6-反思-prompt-eval)

**execFile**  
Node.js `child_process.execFile`：直接 spawn 进程不走 shell。bash 工具用它，避免 `;` `&&` `$(...)` 注入。

## F

**faux provider**  
Pi 提供的伪 LLM provider，自动化测试用。可设 `setStreamDelay()` 模拟慢响应（FIFO 验证必需）。CI 永不用真 LLM。  
*出处*：[testing §4.2](testing.md#42-时序敏感测试需要-faux-provider-stall)

**frontmatter**  
markdown 文件头部 YAML 块（`--- ... ---`）。candidate 文件用 frontmatter 存结构化字段（id、type、confidence、nextEligibleTurn 等），body 存可读文本。

## H

**HARVEY_HOME**  
环境变量，覆盖默认数据目录 `~/.harvey-agent`。仅测试用（每个测试套件用 `os.tmpdir()/harvey-<ts>/` 隔离）。

**Hermes (hermes-agent)**  
Nous Research 开源 Python agent 项目。提供 self-improving learning loop（reflection / memory curation / skill creation / FTS5 cross-session search）的设计哲学。harvey 借鉴算法不复用代码（[ADR-003](../rfcs/2026-05-09-003-typescript-monolingual.md)）。

## I

**isAborting**  
session-level boolean flag，`abortCurrentRun()` 在调 `agent.abort()` 前同步置 true，cleanup 完后 false。`/stop` / `/new` / `/undo` 均通过 `abortCurrentRun` 设置此 flag。reflection listener / task pre-call 都检查，命中则丢弃任务。  
*出处*：[architecture §3.5](../explanation/architecture.md#35-路径-5-slash-命令)、[risks R-PI-1](risks.md#21-pi-runtime-集成)、[ADR-013](../rfcs/2026-05-11-013-new-undo-implicit-stop.md)

**injection scan**  
MEMORY 写入前的安全检查（`lib/memory/injection-patterns.ts`）：5 类正则黑名单（ignore-all-instructions / role-play-override / jailbreak patterns 等）+ Unicode 零宽字符检测。命中 → 返回 toolResult error，不写盘。适用所有写入入口：remember tool / promote_memory / CLI / reflection-agent。黑名单硬编码，不可通过 config 关闭。  
*相关*：R-MEM-7, remember

## J

**jsonl**  
JSON Lines。每行一个独立 JSON 对象。session 持久化格式（[ADR-007](../rfcs/2026-05-09-007-jsonl-session-storage.md)）。

## L

**lib / agent / app**  
3 个 monorepo 包名：
- `lib` — 纯逻辑，无 Pi 依赖
- `agent` — Pi 集成层
- `app` — channel + 进程入口

[ADR-005](../rfcs/2026-05-09-005-3-package-monorepo.md)。

## M

**maxPending**  
单 agent 的 pending candidate 数量上限（默认 50）。超出按 confidence asc + createdAt asc 双键驱逐最低价值的最老的。

**MEMORY.md**  
markdown 格式的事实文件，分两层：`core/MEMORY.md`（共享）、`agents/<id>/workspace/MEMORY.md`（私有）。每轮 transformContext 重读 + 注入到 user message 前缀。

## N

**nextEligibleTurn**  
candidate frontmatter 字段，"该 candidate 下次可被 nudge 注入的最早 turn"。dismiss 后翻倍退避。

**nudge**  
auto-nudge 机制：transformContext 在条件满足时把 `<pending-memory-candidates>` 块注入 user message，让 LLM 自主决定 promote/dismiss。v0.1 默认 `nudgeEnabled: false`（CLI 是主入口）。

**nudgeEnabled**  
config 字段（`agents[].memory.nudgeEnabled`），false 默认 v0.1。详见 [ADR-001](../rfcs/2026-05-09-001-nudge-deferred-default-off.md)。

**nudgeIntervalTurns**  
两次 nudge 之间最小 turn 间隔（默认 10）。全局闸 + 单条闸双层门控。

## O

**Openclaw (openclaw)**  
开源 TypeScript multi-agent 网关，嵌入 Pi。harvey 借鉴它的多 agent + binding routing + workspace 隔离 + channel adapter 模式。  
*出处*：[ADR-002](../rfcs/2026-05-09-002-build-on-pi.md)

**orphan tool-use**  
LLM 已发出 `tool_use` 但 `toolResult` 还没到时被 abort 的 tool 调用。下一条 `prompt()` 直接 append user message → provider 看到 toolUse 没匹配 toolResult → 400 错。`/stop` handler 必须扫尾合成 `isError: true` 的 toolResult。  
*出处*：[architecture §3.5](../explanation/architecture.md#35-路径-5-slash-命令)

## P

**P0 / P1 / P2 / WATCH**  
风险严重度。P0 = 必修；P1 = 修；P2 = 修或文档化；WATCH = 监测不修。  
*出处*：[risks §1](risks.md#1-严重度定义)

**peer**  
channel 中的对话方标识，形如 `{kind: "direct"|"group", id: "tg:123456"}`。binding 路由的最具体一层。

**pending/**  
agent 私有目录 `agents/<id>/pending/`，存 candidate 文件等待 curate。`.broken/` 子目录存 frontmatter 损坏的 quarantine。

**persistent-context**  
transformContext 注入到 user message 前缀的 XML 块。`<core-memory bytes="..." cap="..." pct="...">` 属性始终携带容量信息；pct≥80 时块内注入提示；pct≥100 时 tail 截断 + 截断注释（ADR-011）。块头有固定 authoritative reference 声明，告知 LLM 这是召回信息而非新用户输入。channel adapter 输出流上有 scrubber 静默丢弃此块，防止渗漏给用户。

**Pi (pi-coding-agent)**  
@earendil-works 的 TypeScript agent runtime。harvey 作为 npm 依赖只读消费 `pi-agent-core` + `pi-ai`，禁改源码（[ADR-002](../rfcs/2026-05-09-002-build-on-pi.md)）。

**proper-lockfile**  
npm 包，跨平台文件锁。harvey 用它锁 MEMORY.md / sessions jsonl / candidate frontmatter 写入。

**promote_memory / promote**  
把 pending candidate 提升为正式 MEMORY 的动作。两个入口：CLI `harvey memory promote N --scope agent|core`（v0.1 主入口）/ agent tool `promote_memory({id, scope})`（v0.2 nudge 启用后）。

**prompt queue**  
per-(agentId, peer) 的 p-queue，concurrency=1，序列化两条入站消息（Pi.Agent 不文档化为支持并发 `prompt()`）。

## R

**reflection**  
异步反思任务。每次 agent_end 后从 `state.messages` 切 snapshot → 进 p-queue → 新建一个 reflection-agent（Pi.Agent）执行 → 任务完成后丢弃实例（用完即弃，不维护单例）。reflection-agent 可直接调 remember tool 写 MEMORY.md。  
*出处*：[architecture §3.3](../explanation/architecture.md#33-路径-3agent_end--异步反思)、[ADR-010](../rfcs/2026-05-10-010-reflection-as-pi-agent.md)

**Router**  
`lib/router`，按 most-specific-wins 算法把 ChannelMessage 路由到 agentId。优先级：`peer 精确 > accountId 精确 > 仅 channel 匹配`。

## S

**Session / sessionId**  
一次连续对话的标识。harvey 中 sessionId 通常用 `${agentId}::${peer}` 编码。session 持久化在 `<peer>.jsonl`。

**SessionState**  
host 维护的 per-(agentId, peer) 内存状态：`{isAborting, turnCount, lastNudgeTurn}`。turnCount 也镜像到 meta.json 跨重启持久化。

**Slash command**  
`/help /stop /new /rename /undo` 五个 v0.1 必备的 channel-side 命令。`/` 前缀检测在路由前拦截，不走 LLM。

**SKILLS_INDEX_SLOT**  
`buildSystemPrompt()` 中的空字符串占位常量（ADR-012）。v0.1 为 `""` 不影响现有 systemPrompt 结构；v0.2 实装 skill framework 时填充 skill index 内容。`filter(Boolean)` 自动跳过空字符串。

**SOUL.md**  
agent workspace 下的人格文件。Agent 初始化时与 AGENTS.md 一起进 systemPrompt 静态字段，运行时不变。

**streaming**  
LLM 响应流式输出。harvey 通过 `agent.subscribe(evt → if message_update.text_delta then buf.push(delta))` 收集，turn_end 后整段 send 给 channel。MVP 不做边出边发。

**systemPrompt**  
Pi.Agent 的字符串字段，初始化时设定。**harvey 不把 MEMORY 放这里**——MEMORY 通过每轮 transformContext 注入到 user message 前缀（[ADR-009](../rfcs/2026-05-09-009-static-system-prompt-dynamic-memory.md)）。

## T

**telegraf**  
Telegram Bot SDK（npm 包）。harvey TelegramChannel 不自卷 Bot API，直接用它（[ADR-008](../rfcs/2026-05-09-008-channel-abstraction-telegram-first.md)）。

**toolResult**  
Pi message role，工具调用的返回。`{role: "toolResult", tool_use_id, content, isError?}`。

**transformContext**  
Pi.Agent 的 hook：每次 LLM call 前对 messages 数组做转换。harvey 用它每轮重读 MEMORY 文件并 prepend 到最后一条 user message。**必须是纯函数**——不 mutate 输入，否则 jsonl 写盘会把注入块持久化导致连环 bug。

**turnCount**  
per-(agentId, peer) 的累计 turn 计数器，存 `<peer>.meta.json`。reflection / nudge gating 都用它。

**typebox**  
`@sinclair/typebox` schema 库。harvey config 校验用它（Pi 已依赖，零额外 deps）。

## V

**v0.1 / v0.2 / v0.3+**  
版本里程碑。v0.1 = MVP（CLI curate）；v0.2 = nudge 启用；v0.3+ = 机制 3/4。详见 [roadmap](../explanation/roadmap.md)。

## W

**WATCH**  
风险级别，"不修但监测"。

**workspace**  
单 agent 的代码/文件操作沙盒目录。read/write/edit_file 工具的路径白名单根（不允许 `..` / 绝对路径越界）。

## 缩写

| 缩写 | 全称 |
|---|---|
| ADR | Architecture Decision Record |
| DoD | Definition of Done |
| EVAL | manual evaluation（评分流程） |
| FTS | Full-Text Search（v0.3+ 机制 4） |
| MVP | Minimum Viable Product（v0.1） |
| OV | Outside Voice（独立 reviewer） |
| PR | Pull Request |
| PRD | Product Requirements Document |
| TDD | Test-Driven Development |
