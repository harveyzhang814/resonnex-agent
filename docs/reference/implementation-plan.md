# 实施计划 — harvey-agent v0.1 MVP

> 文档类型：参考 / 实施状态
> 受众：开发 agent + 未来的我
> 更新规则：每个阶段完成后更新状态列；不改已完成条目的描述
> 关联：[roadmap.md](../explanation/roadmap.md)（版本路线图）· [testing.md](testing.md)（测试规范）

---

## 状态图例

| 符号 | 含义 |
|------|------|
| ✅ | 已实现并有测试覆盖 |
| ⚠️ | 代码已写，但未接入运行时（"空转"） |
| ❌ | 尚未实现 |

---

## P0 — 脚手架 ✅

| 模块 | 状态 |
|------|------|
| npm workspaces 3 包骨架（lib / agent / app） | ✅ |
| tsconfig / biome / vitest workspace | ✅ |
| `harvey doctor` CLI | ✅ |
| 启动错误格式化（`lib/diagnose/format-error`） | ✅ |

**验收**：`harvey doctor` 运行输出 node 版本检查，exit 0。✅ 已过。

---

## P1 — 单 agent + Telegram + jsonl session

### 已完成

| 模块 | 文件 |
|------|------|
| lib/types, lib/paths, lib/config schema | `lib/src/types/`, `lib/src/paths/`, `lib/src/config/` |
| jsonl session 读写（`appendJsonl`, `loadSession`） | `lib/src/session/jsonl.ts` |
| turn counter（`<peer>.meta.json`） | `lib/src/session/turn-counter.ts` |
| Pi.Agent 包装（`createAgent`, `runTurn`, `restoreSession`） | `agent/src/runtime/` |
| prompt 串行队列（`PromptQueueManager`） | `agent/src/runtime/prompt-queue.ts` |
| system prompt 构造 | `agent/src/runtime/system-prompt.ts` |
| `/help`, `/stop` 命令 handler | `agent/src/commands/` |
| Telegram channel（allowFrom 过滤 + long-poll） | `app/src/channels/telegram.ts` |
| `<persistent-context>` 输出 scrubber | `app/src/channels/scrubber.ts` |
| host 基础配线（单 agent 硬编码） | `app/src/host/host.ts` |

### 缺失 ❌

| 缺失项 | 影响 | 位置 |
|--------|------|------|
| **dangling tool_use 合성**：abort 中断后如果 `state.messages` 尾部留有未匹配 `tool_use`，下一条 `prompt()` 会撞 provider 400 | `/stop` 后继续对话必现 bug | `agent/src/runtime/run-turn.ts` 的 abort 路径 |
| **`/new`, `/rename`, `/undo` 注册进 host** | 三个命令 handler 已实现但未在 host 的 `CommandRegistry` 中注册 | `app/src/host/host.ts` |
| **P1 verify 项**：验证 `agent.state.messages.push(synth)` 是否可以外部 mutate | 若 Pi 把 state 设为只读，dangling toolResult 合成方案需切换为 Plan B（agent 重建 + reload） | 开发期一次性验证 |
| **集成测试激活**：`basic-conversation`、`fifo-queue`、`stop-abort` 三个文件均为 placeholder | 无端到端覆盖，阶段永远无法真正验收 | `tests/integration/` |

### 验收标准

1. 能与 hardcoded agent 在 Telegram 对话，session 重启可恢复
2. 快速连发 3 条消息按 FIFO 顺序处理（第 2 条在第 1 条 `turn_end` 后才开始）
3. `/stop` 中断流式输出后，再发新消息**不**触发 provider 400
4. 三个集成测试全部 pass（faux provider，不走真实 LLM）

---

## P2 — 双层 memory + 基础 tools

### 已完成（模块级）

| 模块 | 文件 | 状态 |
|------|------|------|
| `lib/memory/memory.ts`：`appendMemory`, `isDuplicate`, `loadMemory`, `buildPersistentContext` | `lib/src/memory/memory.ts` | ✅ 单测通过 |
| `lib/memory/injection-patterns.ts`：5 类注入检测 + Unicode 零宽 | `lib/src/memory/injection-patterns.ts` | ✅ 单测通过 |
| `agent/tools/bash.ts`：allowlist 检查 + metachar 拒绝 | `agent/src/tools/bash.ts` | ✅ 单测通过 |
| `agent/tools/read-file.ts`：workspace 路径白名单 | `agent/src/tools/read-file.ts` | ✅ 单测通过 |

### 缺失 ❌（全部是接线层）

| 缺失项 | 影响 |
|--------|------|
| **`transformContext` hook**：`createAgent` 里 `tools: []` 且无 `transformContext`，LLM 每轮看不到 MEMORY.md | 即使写了 remember，下一轮也没有 memory 注入 |
| **`remember` Pi tool 注册**：LLM 无法调用 `remember` | 用户说"记住我叫 X"，LLM 收不到这个工具 |
| **`write_file` tool** | workspace 内文件写入能力缺失 |
| **`edit_file` tool** | workspace 内文件编辑能力缺失 |
| **`search_memory` tool**：用于反思 agent 去重检查 | reflection 去重路径依赖此 tool |
| **`appendMemory` 原子写入**：当前用 `appendFileSync`，应改为 tmp → fsync → rename | 写入中断时文件损坏 |
| **tools 注册进 `createAgent`**：`initialState.tools: []` 需填充 MVP tool 集合 | 所有 Pi tool 均无效 |

### 验收标准

1. 用户在对话里说"记住我喜欢 X"，**同一会话下一轮**（不重启）可在 `<persistent-context>` 看到
2. bash 命令不在 allowlist 时，LLM 收到 `toolResult isError=true`，告知用户
3. 构造注入 payload 调 `remember`，tool 返回 error，MEMORY.md 无写入

---

## P3 — 多 agent + router + 会话命令

### 已完成（模块级）

| 模块 | 状态 |
|------|------|
| `lib/router/router.ts`：3 层优先级路由，config 数组顺序 tie-break | ✅ 单测通过 |
| `/new`, `/rename`, `/undo` handler 逻辑 | ✅ 单测通过（`commands.test.ts`） |

### 缺失 ❌

| 缺失项 | 影响 |
|--------|------|
| **`AgentManager`**：当前 host 硬编码单个 agent 实例；需改为 lazy init + Map 缓存（按 agentId） | 多 agent 路由无法工作 |
| **host 接入 router**：入站消息需先过 `route(msg, bindings)` 再查 AgentManager | 当前所有消息都落到同一 agent |
| **`/new`, `/rename`, `/undo` 注册进 host** | 三个命令无法被用户触发 |
| **`SessionStateMap`**：per-(agentId, peer) 的 `isAborting` + `turnCount` 内存缓存 | abort 和 turn counter 在多 agent 场景下会串 |

### 验收标准

1. config 写两个 agent + 两个 binding，两个 Telegram peer 路由到不同 agent，对话不串
2. turn counter 按 (agentId, peer) 独立计数
3. `/new` → abort 当前 → 归档 session；`/undo` → 追加 tombstone；`/rename` → 重命名文件

---

## P4 — 异步反思（机制 1）

### 已完成（模块级）

| 模块 | 状态 |
|------|------|
| `agent/reflection/reflection.ts`：p-queue concurrency=1，dedup by dedupKey，5 次连续失败通知 | ✅ 单测通过 |

### 缺失 ❌

| 缺失项 | 影响 |
|--------|------|
| **`_reflection` Pi.Agent 装配**：每个反思任务 `new Pi.Agent(...)` + 配 `read_file / search_memory / remember` tools + reflection SOUL.md | `runReflectionTask` 的调用方根本不存在 |
| **reflection SOUL.md**：约束反思深度、输出格式（不写废话，只写高 confidence 发现） | 没有这个文件反思 agent 行为不可控 |
| **reflection prompt 构造**：对话快照 + 当前 agentId 上下文拼成 prompt | |
| **`agent_end` 监听器接入 host**：`turn_end` 后同步 enqueue（JSON.parse round-trip 切片，不持 Agent 引用） | 反思队列永远空转 |
| **EVAL 硬门槛**：≥ 20 次真实对话手工评分，平均 ≥ 0.8 才进 P5 | P4 验收的质量门控，未过不能进 P5 |

### 验收标准

1. 每次完整 turn 结束后，`pending/` 长出 candidate 文件（或 reflection-agent 自判断质量不足不写）
2. candidate frontmatter 包含正确的 `type / confidence / scope / scopeReason`
3. 5 次连续失败后，channel 收到通知消息
4. reflection EVAL 手工评分平均 ≥ 0.8

---

## P5 — Memory nudge + CLI

### 已完成（模块级）

| 模块 | 状态 |
|------|------|
| `lib/memory/candidate.ts`：`listCandidates`, `dismissCandidate`, `promoteCandidate`, `evictIfNeeded` | ✅ 单测通过 |
| `harvey memory list / show / promote / add / reset-eligibility` CLI | ✅ 集成测试通过 |

### 缺失 ❌

| 缺失项 | 影响 |
|--------|------|
| **`harvey memory dismiss` CLI 子命令** | CLI 无法退避 candidate |
| **`promote_memory` Pi tool**：LLM 主动 promote candidate 到 MEMORY.md | agent 无法在对话中处理 nudge |
| **`dismiss_candidate` Pi tool**：LLM 退避 candidate | 同上 |
| **nudge 注入**：`transformContext` 增加 nudge 门控路径（双闸：全局 turn 间隔 + 单条 `nextEligibleTurn`），受 `nudgeEnabled` 控制 | nudge 机制的运行时路径完全缺失 |
| **nudge 单元测试**：`nudgeEnabled=true` 场景下 `transformContext` 注入逻辑覆盖（代码就绪，运行时默认关） | |

### 验收标准

1. `harvey memory list` 列出 pending candidate
2. `harvey memory promote <id>` → body 追加到正确 MEMORY.md + pending 文件删除
3. `harvey memory dismiss <id>` → `dismissCount +1` + `nextEligibleTurn` 正确更新；dismiss 3 次后物理删除
4. 单元测试覆盖 `nudgeEnabled=true` 的注入路径（不在运行时验）

---

## P6 — Discord / 飞书 stub ✅

| 模块 | 状态 |
|------|------|
| `app/src/channels/stubs.ts`：`createDiscordStubChannel`, `createFeishuStubChannel` | ✅ |
| `start()` 抛 `Error("not implemented; PR welcome")` | ✅ |

**验收**：单测通过。✅ 已过。

---

## MVP 退出标准（DoD）

来源：[spec §9](../superpowers/specs/2026-05-09-harvey-agent-mvp-design.md)

- [ ] ≥ 2 agent，2 个 Telegram peer 路由到不同 agent，对话不串
- [ ] 对话中说"记住我喜欢 X"，**下一轮（不重启）** `<persistent-context>` 能看到
- [ ] `pending/` 长出 candidate；`harvey memory list/promote/dismiss` 闭环
- [ ] 重启后 session 历史恢复（含合成 toolResult 也已持久化）
- [ ] `/stop` 中断后再发消息，**不**触发 provider 400
- [ ] 模拟 LLM 失败：channel 不卡住，错误反馈用户
- [ ] 3 条 200ms 间隔消息按 FIFO 处理（faux provider stall 验证）

---

## 关键教训（本文档写作时复盘）

测试全绿 ≠ 阶段完成。当前 198 个测试全过，但以下问题真实存在：

1. **集成测试全是 placeholder**：`basic-conversation`、`fifo-queue`、`stop-abort` 通过是因为没有真实断言，给了虚假的完成感
2. **阶段定义是模块边界，不是用户行为**："P2 双层 memory" 被理解为"memory 模块写完"，而非"用户说记住 X 下一轮能看到"
3. **接线层没有归属**：`transformContext`、tool 注册、host AgentManager 这些粘合代码没有对应的测试 case，也没有被某个 P 明确 own

**每个 P 的验收标准才是真正的 Done 定义**，不是"测试通过"。
