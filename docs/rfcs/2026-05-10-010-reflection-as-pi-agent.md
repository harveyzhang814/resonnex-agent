# ADR-010：Reflection 用专用 Pi.Agent 而非裸 LLM call

- **日期**：2026-05-10
- **状态**：Accepted
- **部分取代**：[ADR-006](2026-05-09-006-main-thread-async-reflection.md) 的实现方案（"不开 worker_threads"的结论不变；反思的具体实现从裸 LLM call 改为 Pi.Agent）

## 1. 上下文

ADR-006 决定反思跑主线程 async，并将实现描述为：

1. 拼固定 prompt
2. **单次裸 LLM call**（max_tokens=400）
3. 解析 JSON → 写 `pending/` 文件

这个描述来自对反思任务的过度简化。实际上，高质量的反思需要：

- **读取对话快照**（已有）
- **对比已有 memory**（判断是否重复、是否矛盾）
- **跨 session 检索相关历史**（`search_memory`）
- **按需写入 memory**（`remember` / `promote_memory` / `dismiss_candidate`）
- **多步推理**（fact / preference / failure 分类，置信度评估）

这是一个典型的**有工具调用的 agentic 流程**，不是一次性的 JSON 生成任务。用裸 LLM call 实现，结构上需要把所有工具结果自己拼进 prompt，等于手工模拟了一个简化版 agent loop。

## 2. 决定

**Reflection 使用专用 Pi.Agent（`reflection-agent`）**，配备 `read_file`、`search_memory`、`remember` 工具。

`agent_end` 触发后，把对话快照作为 prompt 喂给 reflection-agent，由其自主决定读哪些上下文、写什么 memory。

## 3. 实现要点

### 3.1 reflection-agent 配置

在 `config.agents` 中添加一个特殊 agent，**不绑定任何 channel**（无 binding 项）：

```jsonc
{
  "id": "_reflection",
  "workspace": "~/.harvey-agent/agents/_reflection/workspace",
  "tools": {
    "allow": ["read_file", "search_memory", "remember"]
  },
  "memory": { "nudgeEnabled": false }
}
```

`workspace` 下放 `SOUL.md`（反思行为约束）和 `AGENTS.md`（反思 prompt 模板），作为静态 systemPrompt 注入。

### 3.2 反思触发流程

```
agent_end listener（同步、try/catch）
   │
   ▼ if isAborting → return
   ▼ snapshot = JSON.parse(JSON.stringify(state.messages.slice(-N)))
   ▼ ReflectionQueue.enqueue({agentId, sessionId, snapshot})
   │
   ▼ p-queue concurrency=1，replace-on-duplicate（sessionId 单键）
   ▼ 执行前再次检查 isAborting
   │
   ▼ reflectionAgent.prompt(buildReflectionPrompt(snapshot, agentId))
      │  （reflection-agent 自主调用 search_memory、remember 等工具）
   ▼ waitForIdle()
   ▼ 完成（写入由 remember tool → lib.appendMemory 统一走）
```

### 3.3 包边界调整

原 ADR-006 不变量"agent/reflection 不持有 Pi.Agent 引用"被废弃——reflection 模块现在**拥有并管理** `reflection-agent` 这一 Pi.Agent 实例，但该实例与主对话 agent 完全隔离（独立 state、独立 session）。

Single-writer-per-path 规则不变：`remember` tool 写 MEMORY.md 路径依然只有一条。

### 3.4 provider 配置

reflection-agent 可在 config 中配独立 provider（用更便宜的模型），也可复用 `providers.main`。Pi 的 provider 机制（含 MiniMax、OpenAI 兼容格式）直接可用，无需另写 LLM HTTP client。

## 4. 放弃的方案

### 方案 A：保持裸 LLM call + 手动多步

在 reflection 代码里自己实现 tool loop（调 search_memory、拼结果、再调 LLM）。代价：手写简化版 agent loop，重复 Pi 已有的逻辑，且难以维护。

### 方案 B：直接调 `@earendil-works/pi-ai` 底层 API

绕过 Pi.Agent，直接用 `pi-ai` 的 `streamSimple()` 等低层接口。可以灵活控制，但依然需要自己处理 tool loop、状态管理、错误重试，比用 Pi.Agent 复杂得多。

## 5. 后果

**正面：**
- reflection 天然获得 Pi 的全部 provider 支持（MiniMax、OpenAI 兼容等）
- 多步推理和工具调用由 Pi 管理，reflection 代码大幅简化
- SOUL.md / AGENTS.md 可以随时调整反思行为，不改代码

**负面 / 注意：**
- reflection-agent 占用一个 Pi.Agent 实例（内存 + 状态），进程启动时需初始化
- reflection-agent 的 session（state.messages）会持续增长；需配置 `maxInMemoryMessages` 上限并定期清理，或每次反思结束后 reset state
- token 消耗上限不再是 `max_tokens=400`，而是 reflection-agent 完整一轮的用量；需通过 Pi.Agent 的 `steering` 或 system prompt 约束反思深度

## 6. 何时重审

- reflection-agent 的 session state 管理出现内存问题 → 考虑每轮反思后 reset state
- 反思质量评估（EVAL）显示 Pi.Agent 带来的工具调用开销不值得 → 退回方案 A/B

## 7. 关联决策

- [ADR-002](2026-05-09-002-build-on-pi.md) — 基于 Pi；reflection-agent 同样遵守"不改 Pi 源码"约束
- [ADR-006](2026-05-09-006-main-thread-async-reflection.md) — 主线程 async 结论不变；本 ADR 只改实现方式
- [ADR-009](2026-05-09-009-static-system-prompt-dynamic-memory.md) — reflection-agent 同样遵守 systemPrompt 静态 + memory 动态注入规则
- [risks R-REF-*](../reference/risks.md#23-reflection) — 风险项随本 ADR 更新
