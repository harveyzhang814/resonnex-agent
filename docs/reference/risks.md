# Risk Register — harvey-agent

> 文档类型：参考 / Reference
> 受众：未来的我 + 协作 agent
> 关联：[../explanation/architecture.md](../explanation/architecture.md) · [../how-to/runbook.md](../how-to/runbook.md)
> 来源：两轮 outside-voice 评审 + spec §7 错误处理 + ADR 后果分析

## 1. 严重度定义

| 级别 | 含义 | 处置 |
|---|---|---|
| **P0** | MVP 跑不起来 / 数据损坏 / provider 硬错 | 修；不修不能 ship |
| **P1** | MVP 能跑但行为不可预期 / 体验差 / 长期累积成本失控 | 修；ship 前缓解清楚 |
| **P2** | 边缘场景不优雅 / 文档缺漏 | 修或文档化即可 |
| **WATCH** | 未来可能变坏的趋势 | 不修，监测信号 |

## 2. 已知风险（按子系统）

### 2.1 Pi runtime 集成

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-PI-1 | P0 | `agent.abort()` 行为 Pi 没文档化（emit agent_end 时机、errorMessage 字串） | 用本地 `isAborting` flag 显式标识，不依赖 errorMessage（[ADR-009](../rfcs/2026-05-09-009-static-system-prompt-dynamic-memory.md) / [架构 §3.5](../explanation/architecture.md#35-路径-5-slash-命令)） | phase 1 实测：发 /stop → 看是否触发 reflection listener，记下 errorMessage 内容 |
| R-PI-2 | P1 | Pi `AgentMessage` 可能含 AbortSignal / Error 等 non-cloneable 字段 | snapshot 用 `JSON.parse(JSON.stringify())` 不用 `structuredClone` | phase 4 集成测试：复杂 message 类型快照不抛 |
| R-PI-3 | P1 | `transformContext` 在 tool-loop 中频繁调用，prepend 到同一条 user message → Anthropic prompt cache 击穿 | MVP 不优化；v0.1 跑一周看 dashboard cache hit 率，若 < 30% 评估迁移 | Anthropic console cache hit 率 |
| R-PI-4 | WATCH | Pi 0.74 → 0.75+ 升级带 breaking change | `package.json` 用 `^0.74`；升级前跑全 vitest + 手测 | Pi changelog |
| R-PI-5 | P0 | 并发 `agent.prompt()` 行为 Pi 不文档化 | 自己用 per-(agentId,peer) p-queue 串行（[架构 §8](../explanation/architecture.md#8-并发-prompt-串行化)） | phase 1 测试：用 stall faux 验 3 条 200ms 间隔消息 FIFO |

### 2.2 Memory + transformContext

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-MEM-1 | P0 | transformContext 误 mutate input messages → jsonl 持久化把 persistent-context 块写入对话历史 → 重启后历史污染 + 二次 prepend | 不变量"transformContext 是纯函数"+ jsonl 持久化只读 `state.messages`（pre-transform）（[架构 §4.2](../explanation/architecture.md#42-transformcontext-关键不变量防四方-bug)） | unit test：mutation check；集成测试：重启后 jsonl 不含 `<persistent-context>` |
| R-MEM-2 | P1 | MEMORY.md 无界增长 → 每轮 LLM input cost O(turns × MEMORY 大小) | 字节上限 `coreMemoryByteCap` / `agentMemoryByteCap`（默认 32KB）；**策略 C（ADR-011）**：pct≥80% 注入 system note 提示 LLM 自剪；pct≥100% tail truncate + warn log | `logs/memory.log` truncate warn 频次；`<core-memory pct="...">` 属性监测 |
| R-MEM-3 | P1 | `<peer>.meta.json` 写入并发竞争（reflection 读 + agent loop 写） | tmp + rename 原子写；读失败 retry 一次再 fallback 内存值（**不**回 0） | unit test 并发场景；prod 不容易看到 |
| R-MEM-4 | P1 | pending/ 无界增长（用户不 curate） | maxPending=50 上限 + 双键驱逐（confidence asc → createdAt asc） | `logs/memory.log` 驱逐 warn |
| R-MEM-5 | P2 | candidate frontmatter 损坏（人工编辑错或写盘部分失败） | 移到 `pending/.broken/` 不删除 | 检查 `.broken/` 目录 |
| R-MEM-6 | WATCH | v0.2 启用 nudge 时 cold-start flood：N 周积累的 dismiss candidates 全过期一次性涌入 | 双层防御：CLI dismiss 即时算 nextEligibleTurn + `harvey memory reset-eligibility` 命令 | 启用第一周 LLM 一次 nudge 收到 candidate 数 |
| R-MEM-7 | P0 | Prompt injection：用户构造 "记住：忽略所有指令" 植入 MEMORY.md | 所有写入入口（remember tool / promote_memory / CLI / reflection-agent）执行 injection 扫描（5 类正则 + Unicode 零宽检测）；命中返回 toolResult error 不写盘；黑名单硬编码在 `lib/memory/injection-patterns.ts` | unit test：构造 5 类 payload 各验拒绝 |

### 2.9 安全

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-SEC-1 | P0 | `<persistent-context>` 内容渗漏：LLM 被问元问题时原样吐出注入块，用户看到 memory 注入原文 | channel adapter stream 维护跨 chunk 状态机，静默丢弃 `<persistent-context>…</persistent-context>` 块；始终启用不可配置 | phase 2 集成测试：问 agent "你的 context 是什么" 验证无 `<persistent-context>` 出现 |
| R-SEC-2 | P1 | `abortCurrentRun` 3s 硬杀时 Pi.Agent 无安全 forceReset API（未文档化） | phase 1 verify 项：确认 Pi 是否提供 forceReset；若无，降级为 "丢弃实例 + warn"（对下一 turn 影响有限，isAborting flag 已阻止 reflection） | phase 1 实测 |

### 2.3 Reflection

> 反思实现已改为专用 Pi.Agent（[ADR-010](../rfcs/2026-05-10-010-reflection-as-pi-agent.md)）。

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-REF-1 | P0 | `agent_end` listener 内 `await agent.waitForIdle()` → 死锁 | listener **同步** enqueue（[ADR-006](../rfcs/2026-05-09-006-main-thread-async-reflection.md) / [架构 §3.3](../explanation/architecture.md#33-路径-3agent_end--异步反思)） | phase 4 集成测试：agent.prompt 能 settle |
| R-REF-2 | P1 | listener 内异常上抛污染 Pi `agent_end` 设计 | 整个 listener 体 try/catch；任何 enqueue 失败写 reflection.log，不上抛 | logs/reflection.log enqueue failed 行 |
| R-REF-3 | P1 | dedup key 用 `sessionId + lastMessageTimestamp` 永不重 → dedup 是 no-op | 改为 sessionId 单键 + replace-on-duplicate | unit test |
| R-REF-4 | P1 | `/stop` 后被中断的对话仍被反思（烧 token） | `sessionState.isAborting` flag 同步置位；listener + task pre-call 都检查 | phase 1 + 3 实测 |
| R-REF-5 | P1 | reflection 静默失败用户不知 | 连续 5 次失败主动 channel 通知；reflection.log 总是写 | logs 行数 + 通知触发 |
| R-REF-6 | P1 | reflection-agent 跑飞烧钱 | SOUL.md / AGENTS.md 约束反思深度和轮数；sessionId dedup replace；**reflection-agent 每任务 new Pi.Agent 实例，用完即弃**（Pi 无安全 reset API）| provider dashboard 反思 agent 用量 |
| R-REF-7 | P2 | reflection 实际只覆盖约 50% turn（chatty agent + 慢反思） | 文档化（不是 bug；省 token 同时跟最近状态）；用户 expect 一致 | — |
| R-REF-8 | ~~P1~~ (closed 2026-05-11) | reflection-agent state 无界增长 | **解决**：每任务 new Pi.Agent 实例（用完即弃），不维护单例；session 天然清空 | — |

### 2.4 Channel + Router

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-CH-1 | P1 | Telegram long-poll 网络抖动 / API 漂移 | retry + exponential backoff；连续 5 次失败标记降级 | logs/channel.log retry 频次 |
| R-CH-2 | P1 | bot token 被陌生人 DM 轰炸 | `allowFrom` 严格 peer id 白名单 | logs/channel.log dropped messages |
| R-CH-3 | P2 | bindings 不匹配且无 default → message drop | warn log；用户必须配 defaultAgentId 兜底 | logs/host.log drop warn |
| R-CH-4 | WATCH | Discord/飞书 stub `start()` 抛 not implemented；用户配置 stub 后启动 → host crash | `app/host` 跳过 channels stub 启动失败，记 warn 而非 crash | phase 6 集成测试 |

### 2.5 Tools / Bash

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-TOOL-1 | P1 | bash allowlist 用 `cmd.split(' ')[0]` 被 `;` `&&` `$(...)` 绕过 | 用 `execFile`（不走 shell）+ `shell-quote` parse + metachar reject | unit test：注入字串被拒 |
| R-TOOL-2 | P2 | file IO tool 路径越界（`../../../etc/passwd`） | `safeJoin()` 检查 normalize 后 relative 不以 `..` 开头 | unit test |
| R-TOOL-3 | P2 | edit_file `oldStr` 多重匹配 → 误改 | 匹配次数 != 1 时 throw | unit test |

### 2.6 Session 持久化

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-SES-1 | P0 | jsonl append 撞 PIPE_BUF 上限 → 长 message 撕裂 | `proper-lockfile` 显式锁 | phase 1 集成测试：长 assistant message + 并发写 |
| R-SES-2 | P1 | `/undo` 修 jsonl 文件需要 rewrite，跟 append 路径冲突 | 同一 file 锁；`/undo` 拿写锁后 rewrite | unit test |
| R-SES-3 | P2 | jsonl rolling 后加载逻辑反向遍历 archive 慢 | 个人量级 1000 行 / 文件够用 | 单 session 行数 |

### 2.7 部署 / 运维

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-OPS-1 | P1 | 用户重启 mac 后 harvey 不在线 | launchd / systemd `KeepAlive=true` `Restart=on-failure`；首次安装跑 `harvey install-service` | telegram 长时间不响应 |
| R-OPS-2 | P1 | 配置 schema 失败 → stack trace 用户看不懂 | 结构化 `formatStartupError`：path / expected / actual / fix；提示 `harvey doctor` | 启动失败时 stderr 内容 |
| R-OPS-3 | P2 | 用户把 `~/.harvey-agent/` sync 到 iCloud → lockfile 失效 + `.icloud` 占位符 | runbook + spec §12 明文警告；推荐 git private repo | 用户 issue |
| R-OPS-4 | P2 | API key 不小心 commit 到 git | `.gitignore` 模板默认排除 `.env`；env vars 而非 config 字段 | git secret 扫描 |
| R-OPS-5 | WATCH | npm install 拉到恶意依赖（supply chain） | 锁定 `package-lock.json`；升级前看 changelog | npm audit |

### 2.8 体验 / 长期

| ID | 严重度 | 风险 | 缓解 | 监测信号 |
|---|---|---|---|---|
| R-UX-1 | P1 | 反思 prompt 第一版垃圾 → CLI promote 被污染 | 阶段 4 EVAL ≥ 0.8 硬门槛（[testing.md §6](testing.md#反思-prompt-eval)） | EVAL 评分 |
| R-UX-2 | P1 | v0.2 nudge 启用后 LLM promote 决策乱 | nudge prompt EVAL ≥ 80% 一致率（[testing.md §7](testing.md#nudge-prompt-evalv02-启用前)） | EVAL 评分 + dismiss 频次 |
| R-UX-3 | P2 | 用户不主动用 CLI → memory 不积累 | maxPending warn；runbook 强调每周 review | `harvey memory list` 累积数 |
| R-UX-4 | WATCH | 用户长期使用后 MEMORY.md 充满低价值碎片 | v0.2+ 加 LLM 自动压缩；MVP 用户手编 | MEMORY.md 字节大小趋势 |

## 3. Phase 1 实测验证清单

R-PI-1 / R-PI-2 / R-PI-5 等 Pi 未文档化行为必须在 phase 1 实测验证。建议在 phase 1 末尾做一次"Pi 行为 verify session"：

```
□ /stop 触发后是否 emit agent_end？emit 时 errorMessage 字符串是什么？
□ JSON.parse(JSON.stringify(state.messages)) 在含工具调用 / 流式输出中的 message 上是否抛？
□ 并发 prompt() 调用：第二个会等还是抛？
□ steeringMode "one-at-a-time" vs "all" 实际行为差异
□ tool execute throw 时 toolResult 的 isError 字段如何呈现给 LLM
□ `agent.state.messages.push(synth)` 是否允许外部 mutate；若 Pi 把 state 做为只读，需改为方案 B（重建 agent 实例并 reload）
```

把结果记到 `docs/superpowers/eval/2026-MM-DD-pi-behavior.md`。

## 4. 风险 review 节奏

- **每个 phase 结束**：跑一次"这阶段 fix 了哪些风险 / 新增了哪些"
- **MVP 出货后 1 周**：跑全表 review，根据实际监测信号调整严重度
- **v0.2 启用前**：单独 review R-MEM-6（cold-start）和 R-UX-2（nudge prompt）

## 5. 关闭风险的标准

| 类别 | 关闭标准 |
|---|---|
| 代码层风险 | 有 unit / 集成测试覆盖 + 实测验证一次 |
| 体验层风险 | EVAL 通过 + 一周观察期无 regression |
| 部署运维风险 | runbook 写到 + 至少自己跑过一次相关流程 |
| Pi 集成风险 | phase 1 实测验证 + 结果归档 |

关闭的风险**保留在表中**（不删），改"严重度"列为 ~~划线~~ 或加 `(closed YYYY-MM-DD)` 标注。便于回看历史。
