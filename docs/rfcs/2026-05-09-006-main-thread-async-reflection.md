# ADR-006：反思跑主线程 async，不开 worker_threads

- **日期**：2026-05-09
- **状态**：Accepted（实现方案被 [ADR-010](2026-05-10-010-reflection-as-pi-agent.md) 部分取代：不开 worker_threads 的结论不变；反思的具体实现从裸 LLM call 改为专用 Pi.Agent）
- **背景**：spec 初版提议用 worker_threads 跑反思任务"避免阻塞用户对话"。深入评估后撤销。

## 1. 上下文

直觉：反思 LLM call 可能耗时几十秒，应该跑后台 worker 避免阻塞。

实际拆开看，worker_threads 解决的问题和我们真正的问题不重叠。

## 2. worker_threads 实际给我们什么

| 风险 | worker_threads 解决吗 |
|---|---|
| 1. 反思 LLM call 阻塞用户对话（延迟） | ✅ |
| 2. 反思误改主线程 Agent state | ✅ |
| 3. 反思崩溃影响主进程 | ⚠️ 部分（OOM 仍拖累父进程；但能 `terminate()`） |
| 4. 反思和用户对话**抢同一个 provider 配额/速率** | ❌ |
| 5. 反思和主线程**同时写同一个 memory 文件** | ❌ |
| 6. 反思读到的 session 是流中半成品 | ❌ |
| 7. 反思 prompt 跑飞→静默烧钱 | ❌ |

worker 解决了 1+2，partial 3，**剩下 4-7 是真正的坑，worker 一点忙都没帮上**。

## 3. 反思工作的 CPU profile

仔细看反思任务做什么：

1. 拼 prompt（字符串操作，纳秒级）
2. **LLM call（网络 I/O，await，CPU 几乎为 0）**
3. parse JSON（毫秒级）
4. 写文件（fs I/O，毫秒级）

**全是 I/O，没一项是 CPU bound**。Node 单线程对 async I/O 就是天生擅长——主线程开 10 个并发 LLM 流也不会卡用户对话。

那 worker_threads 提供的"latency isolation"对我们 **没价值**——本来就不会卡。"mutation isolation"我们只要不传 Agent 引用进去就有了，结构化 clone 一份消息切片就完事。

## 4. worker 的代价（被低估的）

- `structuredClone` overhead 每次都付一次
- MessagePort 的协议要设计、debug 时只能靠 console
- 日志/堆栈跨线程合并
- 测试要起 worker 才能跑（vitest 配置变复杂）
- 加包要考虑 worker 兼容性（有些原生模块在 worker 里行为诡异）

## 5. 真正能解决 4-7 的措施（worker 替代方案）

**方案：MVP 取消 worker_threads，反思用主线程 fire-and-forget + 显式约束**：

1. **handoff barrier（解决 6）**：只在 `agent.subscribe('agent_end')` listener 里同步入队（不 await）；触发时**深 clone** 需要的 message 切片，反思任务从此不再读 Agent state。**禁用 `agent.waitForIdle()`**——会死锁
2. **任务队列（解决 7 部分）**：用 `p-queue` concurrency=1 跑反思；同 sessionId 用 dedup key replace；每任务设 token budget cap
3. **provider 隔离（解决 4）**：config 允许给 reflection 配**独立的 provider/api key**（默认复用主 key，但能拆分）
4. **single-writer-per-path（解决 5）**：
   - 用户态 memory 文件（`MEMORY.md`）：**只能由主线程的 `remember` tool 写**
   - 反思产物：**只能写 `pending/` 子目录**，文件名 = `{sessionId}-{timestamp}.md`，不会撞名
   - nudge 时主线程读 `pending/`，用户决定收编时再 mv 到主 memory 文件
5. **崩溃隔离（解决 3）**：反思任务都包在 `try/catch` + 全局 `unhandledRejection` 里；失败只丢这一次反思、不影响主进程

## 6. 决定：主线程 async + 上述 5 条约束

不开 worker_threads。

### 6.1 关键不变量

- `agent_end` listener 是同步函数，不 await 任何东西
- Listener 内任何异常都被 try/catch 吞，写到 `reflection.log`
- snapshot 用 `JSON.parse(JSON.stringify(state.messages.slice(-N)))` 而非 `structuredClone`（[risks R-PI-2](../reference/risks.md#21-pi-runtime-集成)）
- listener 检查 `sessionState.isAborting` flag（不是 `errorMessage` 字串）
- queue dedup key = sessionId，新 enqueue replace 旧任务

## 7. 什么时候真的要 worker

未来如果加：

- **本地 embedding 模型**（CPU heavy）
- **session FTS5 索引重建**（吃 CPU）
- **大量 markdown 解析/AST 操作**（CPU heavy）

那时 worker 才有价值。MVP 不该为还没出现的需求买单。

## 8. 后果

- 单事件循环跑全部任务（user prompt + reflection + channel I/O）
- 反思任务用 `p-queue` 串行，不并发
- 进程崩溃 = 反思任务和用户对话同生死（OK）
- 没有线程隔离的额外测试复杂度

## 9. 何时重审

任一信号触发：

- 加 CPU-bound 离线任务（embedding / FTS rebuild / 大量 NLP 处理）
- 反思 LLM call 因某种原因变成 CPU 密集（如本地小模型推理）
- 用户对话延迟在反思活跃时显著上升（实测信号，应该不会出现因为反思是 I/O）

## 10. 关联决策

- [ADR-004](2026-05-09-004-single-process-multi-agent.md) 单进程 — 跟这条配套
- [ADR-010](2026-05-10-010-reflection-as-pi-agent.md) — 反思实现改为专用 Pi.Agent；本 ADR §6.1 不变量中"不持有 Pi.Agent 引用"被废弃，其余约束保留
- [risks R-REF-1](../reference/risks.md#23-reflection) — 死锁风险，依靠"listener 同步入队"避免
