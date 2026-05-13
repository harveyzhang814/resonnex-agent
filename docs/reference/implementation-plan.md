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

## P2 — 双层 memory + 基础 tools ✅

### 已完成

| 模块 | 文件 | 状态 |
|------|------|------|
| `lib/memory/memory.ts`：`appendMemory`（原子 tmp→rename）, `isDuplicate`, `loadMemory`, `buildPersistentContext` | `lib/src/memory/memory.ts` | ✅ |
| `lib/memory/injection-patterns.ts`：5 类注入检测 + Unicode 零宽 | `lib/src/memory/injection-patterns.ts` | ✅ |
| `agent/tools/bash-tool.ts`：Pi AgentTool wrapping checkBashAllowlist + spawnSync | `agent/src/tools/bash-tool.ts` | ✅ |
| `agent/tools/read-file-tool.ts`：Pi AgentTool wrapping checkWorkspacePath | `agent/src/tools/read-file-tool.ts` | ✅ |
| `agent/tools/write-file-tool.ts`：workspace 内写文件 | `agent/src/tools/write-file-tool.ts` | ✅ |
| `agent/tools/edit-file-tool.ts`：workspace 内精确字符串替换 | `agent/src/tools/edit-file-tool.ts` | ✅ |
| `agent/tools/remember-tool.ts`：Pi AgentTool wrapping appendMemory + injection check | `agent/src/tools/remember-tool.ts` | ✅ |
| `createAgent` 接线：`transformContext` 注入 persistent-context + tools 注册 | `agent/src/runtime/create-agent.ts` | ✅ |
| P2 集成测试（T2-1/T2-2/T2-3） | `tests/integration/memory-tools.test.ts` | ✅ |

### 缺失 ❌

| 缺失项 | 影响 |
|--------|------|
| **`search_memory` tool**：用于反思 agent 去重检查（P4 依赖） | reflection 去重路径，P4 再实现 |

### 验收标准

1. ✅ 用户在对话里说"记住我喜欢 X"，`appendMemory` 写入，`buildPersistentContext` 下轮包含
2. ✅ bash 命令不在 allowlist 时，LLM 收到 `toolResult isError=true`
3. ✅ 构造注入 payload 调 `remember`，tool 返回 error，MEMORY.md 无写入

---

## P3 — 多 agent + router + 会话命令 ✅

### 已完成

| 模块 | 文件 | 状态 |
|------|------|------|
| `lib/router/router.ts`：3 层优先级路由 | `lib/src/router/router.ts` | ✅ |
| `/new`, `/rename`, `/undo` handler 逻辑 | `agent/src/commands/` | ✅ |
| `AgentManager`：lazy init + Map 缓存 + per-(agentId,peer) session restore | `app/src/host/agent-manager.ts` | ✅ |
| `host.ts` P3 重写：router + AgentManager + 全 5 命令 + synthesizeDanglingToolResults | `app/src/host/host.ts` | ✅ |
| P3 集成测试（T3-1/T3-2/T3-3） | `tests/integration/multi-agent.test.ts` | ✅ |

### 验收标准

1. ✅ 两个 peer → 两个 agent，JSONL 文件按 agentId 隔离，无串话
2. ✅ turn counter 按 (agentId, peer) 独立计数（meta.json 各自 turnCount=1）
3. ✅ `/new` 归档 + 重置；`/undo` 写 tombstone；`/rename` 重命名文件

---

## P4 — 异步反思（机制 1）⚠️

### 已完成

| 模块 | 文件 | 状态 |
|------|------|------|
| `reflection.ts`：p-queue dedup + 5次失败通知 | `agent/src/reflection/reflection.ts` | ✅ |
| `REFLECTION_SOUL` 常量：约束反思深度和 candidate 格式 | `agent/src/reflection/run-reflection-task.ts` | ✅ |
| `buildReflectionPrompt`：对话快照 → prompt（strip `<persistent-context>`） | `agent/src/reflection/build-reflection-prompt.ts` | ✅ |
| `createWriteCandidateTool`：Pi tool 写 `pending/` frontmatter | `agent/src/reflection/write-candidate-tool.ts` | ✅ |
| `createReflectionTaskRunner`：`ReflectionAgentCreator` 工厂模式 | `agent/src/reflection/run-reflection-task.ts` | ✅ |
| `app.ts` / `host.ts` 接线：turn 完成后同步 enqueue（不 await） | `app/src/host/app.ts`, `host.ts` | ✅ |
| P4 集成测试（T4-1/T4-3） | `tests/integration/reflection.test.ts` | ✅ |

### 缺失 ❌ / ⚠️

| 缺失项 | 影响 |
|--------|------|
| **EVAL 硬门槛**：≥ 20 次真实对话手工评分，平均 ≥ 0.8 才进 P5 | P4 质量门控，代码就绪，质量待验 |

### 验收标准

1. ✅ turn 完成后 `pending/` 长出 candidate；或 reflection agent 自判断不写
2. ✅ candidate frontmatter 含正确 `type / confidence / scope / scopeReason`
3. ✅ 5 次连续失败触发 `onFailure` 回调
4. ⚠️ EVAL 手工评分平均 ≥ 0.8（代码就绪，需真实对话验收）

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
