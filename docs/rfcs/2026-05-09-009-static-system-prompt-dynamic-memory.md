# ADR-009：systemPrompt 静态（SOUL+AGENTS）+ memory 每轮 transformContext 动态注入

- **日期**：2026-05-09
- **状态**：Accepted
- **触发**：outside voice review 1 指出 spec 没写清"系统 prompt 静态 vs 动态"——`remember` tool 写完 MEMORY.md 后下一轮能看到吗？

## 1. 上下文

Pi.Agent 暴露 `systemPrompt: string` 字段，初始化时设。通常静态。

我们想要的语义：**用户在对话里说"记住 X" → agent 调 `remember` tool 写 MEMORY.md → 下一轮立即可见**（不重启）。

如果把 MEMORY 拼进 systemPrompt：写了文件之后 systemPrompt 字段还是旧的，要么手动 update 要么等 Agent 重建——都不符合需求。

## 2. 选项

### A. 全部进 systemPrompt，每轮重建 systemPrompt

- 每次 prompt 前重读 MEMORY → 拼新 systemPrompt → 赋值
- **优点**：结构最简单
- **缺点**：
  - Pi.Agent 实例的 systemPrompt 改动语义未文档化（赋值后下一轮立刻生效？还是要重建 Agent？）
  - 如果改 systemPrompt，message 数组里的 system 部分会被 LLM 重新计算 → Anthropic prompt cache 失效更严重

### B. 全部进 systemPrompt，加新事实就 hot-update

- `agent.state.systemPrompt = "..."` 直接 mutate
- **缺点**：Pi 不文档化为支持热更新

### C. 静态 systemPrompt（仅 SOUL+AGENTS） + memory 通过 transformContext 注入到 user message 前缀（**采纳**）

- systemPrompt 在 Agent 初始化时设一次（SOUL.md + AGENTS.md），运行时不变
- 每轮 transformContext 重读 MEMORY 文件，拼成 `<persistent-context>` 块 prepend 到最后一条 `role==="user"` 消息的 content 前
- **优点**：
  - 写 MEMORY 后下一轮自动生效
  - Pi 的 transformContext hook 是文档化的标准用法
  - SOUL/AGENTS 这种"行为约束"永远是常量，确实该静态
- **缺点**：
  - 注入到 user message 而非 system，Anthropic prompt cache 仍可能击穿（但可接受）
  - 对 transformContext 的不变量要求严格（必须纯函数；详见 §4）

## 3. 决定：选 C

### 3.1 分工

| 内容 | 注入位置 | 何时刷新 |
|---|---|---|
| SOUL.md（人格） | Pi.Agent.systemPrompt | Agent 初始化时一次（重启 / SOUL 改了才变） |
| AGENTS.md（行为约束） | Pi.Agent.systemPrompt | 同上 |
| core MEMORY.md（共享事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| agent MEMORY.md（私有事实） | transformContext 拼到 user message 前缀 | **每轮**重读 |
| pending candidate nudge | transformContext 拼到 user message 前缀（命中门控时） | **每轮**判断是否注入 |

### 3.2 注入格式

```
<persistent-context>
  <core-memory>...core/MEMORY.md 全文（≤ byteCap）...</core-memory>
  <agent-memory>...agents/<id>/MEMORY.md 全文...</agent-memory>
  <!-- 仅 nudge 命中时 -->
  <pending-memory-candidates>
    (1) text...
    (2) text...
    Use promote_memory or dismiss_candidate.
  </pending-memory-candidates>
</persistent-context>

<user>...用户原始消息...</user>
```

合并到 `user` role 的 message content 前缀，不创建额外 message。

### 3.3 找哪条 user message 注入

每次 `transformContext` 调用扫 messages 数组，找**最后一条** `role === "user"` 的消息。这覆盖：

- 普通用户消息（tail 是 user）
- tool-loop 中（tail 可能是 toolResult，但找前面的 user）

tool-loop 中 LLM 看到的 persistent-context 与 turn 起点一致——同一轮的工具调用不应看到不同 memory。

## 4. 关键不变量（防四方互动 bug）

四个独立行为（jsonl 持久化 / 重启 reload / 每轮 prepend / reflection snapshot）必须遵守：

| 不变量 | 实现 |
|---|---|
| **transformContext 是纯函数** | 不 mutate input messages；返回新数组 + deep-cloned-and-prefixed 消息 |
| **jsonl 写盘只看 `state.messages`** | persistMessages() 在 turn_end 触发，读 `agent.state.messages`（pre-transform）；transformContext 输出仅给 LLM，不入盘 |
| **重启 reload 干净** | 加载 jsonl 行不会带 `<persistent-context>` 块（从未入盘）；reload 后第一次 transformContext 仍能正确注入 |
| **reflection 拿 pre-transform 切片** | reflection.enqueue() 调用时拿 `agent.state.messages` 的 JSON 深拷贝，不是 transformContext 输出；snapshot 干净 |

破坏任一不变量就会出现 outside voice 1 警告的"MEMORY 内容跑到对话历史里"那个 bug。

## 5. 拒绝 A/B 的核心理由

| 维度 | A（每轮重建 systemPrompt） | B（hot-update） | C（采纳） |
|---|---|---|---|
| 写 MEMORY 后下轮可见 | ✅ | ✅ | ✅ |
| Pi 文档化用法 | ❌（赋值语义未文档化） | ❌（hot update 未文档化） | ✅（transformContext 是 documented hook） |
| Prompt cache 击穿粒度 | system 整段（所有缓存失效） | 同 A | 仅 user message 之后失效（损失更小） |
| 测试 | 复杂 | 复杂 | 纯函数最好测 |
| 失败模式 | Pi 行为变化时全崩 | 同 A | 不变量靠 unit test 锁 |

## 6. 后果

### 6.1 对实现的约束

- `lib/memory/inject.ts` 必须导出纯函数 `injectPersistentContext(messages, input) → newMessages`
- unit test 强制断言"input 不被 mutate"（参见 plan task 2.2）
- jsonl persistence 永远从 `agent.state.messages` 读，绝不从 transformContext 输出读

### 6.2 Cost 影响

- 每轮重读 MEMORY 文件 → 文件 IO 成本（毫秒级，可忽略）
- LLM input token 含 MEMORY 全部（受 `byteCap` 限制 32KB ≈ 8K tokens）→ 每轮 input cost +
- Anthropic prompt cache 在 MEMORY 变化时失效 → 实测 cache hit 率 < 30% 时评估优化（[risks R-PI-3](../reference/risks.md#21-pi-runtime-集成)）

### 6.3 Memory 自我管理责任

用户和 LLM 都该管 MEMORY 体积：

- byteCap（32KB）兜底，超限 tail truncate + warn
- 用户定期手动编辑 MEMORY.md 删冗余
- v0.2+ 加自动 LLM 摘要压缩

## 7. 何时重审

任一信号触发：

- Anthropic prompt cache hit 率持续 < 30% → 评估"把 persistent-context 拆成独立 system message slot"（如果 Claude 支持，按官方建议）
- Pi 0.75+ 引入更好的 hook 暴露动态 system prompt → 评估迁移
- transformContext 注入逻辑单元测试经常崩 → 重新评估不变量是否过于精细

## 8. 关联决策

- [ADR-006](2026-05-09-006-main-thread-async-reflection.md)：reflection snapshot 拿 pre-transform 也是这个不变量的延伸
- [ADR-007](2026-05-09-007-jsonl-session-storage.md)：jsonl 永远写 pre-transform 内容
- [架构 §4.1](../explanation/architecture.md#41-systemprompt-静态-vs-动态注入)
- [架构 §4.2](../explanation/architecture.md#42-transformcontext-关键不变量防四方-bug)
