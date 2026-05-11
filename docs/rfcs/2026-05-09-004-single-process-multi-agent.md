# ADR-004：单 Node 进程承载多 agent + 多 channel

- **日期**：2026-05-09
- **状态**：Accepted

## 1. 上下文

Pi 的 Agent 是 in-process Node 对象（带 state、tools、event stream）。多 agent + 多 channel 部署形态有几个：

1. 单进程多 agent + 所有 channel（Openclaw 模型）
2. 一进程一 agent + 独立 gateway 进程，gateway → agent IPC
3. 单进程多 agent + worker pool 处理重活

## 2. 选项

### A. 单进程多 agent（全 in-process）

- 一个 Node 进程同时跑 N 个 `Agent` 实例 + 所有 channel adapter
- channel 收到消息按 binding 路由到对应 agent 实例
- session / memory 都是文件落盘
- **优点**：MVP 友好，一条命令起来；进程间无 IPC；agent 之间想"互相对话"最简单（直接函数调用）
- **缺点**：一个 agent 卡住或 panic 影响全家；资源不隔离

### B. 一进程一 agent + 独立 gateway 进程

- gateway 接 channel，按 binding 转发到对应 agent 子进程（stdin/stdout JSON-RPC 或本地 HTTP）
- **优点**：故障隔离；agent 重启不影响其他人；future-proof（agent 可放远程机器）
- **缺点**：MVP 复杂度大幅上升；要定义 RPC 协议；本地调试麻烦

### C. 单进程多 agent + worker_threads pool

- 主进程跑 agent loop 和 channel
- **异步反思 / skill 抽取 / 周期 eval** 这种重活丢到 worker_threads 跑
- **优点**：保留 A 简单性；自我优化任务不阻塞 chat
- **缺点**：比 A 多一层抽象，调试复杂

### D. 单进程多 agent + 主线程 async 反思（**采纳**）

- A 的进化：所有任务（agent loop、channel、reflection）都在同一进程同一线程
- 反思任务走 p-queue（concurrency=1）异步队列，主线程 fire-and-forget
- 不开 worker_threads（详见 [ADR-006](2026-05-09-006-main-thread-async-reflection.md)）

## 3. 决定：选 D（A 的精化版本）

理由：

1. **Openclaw 实测证明单进程跑多 agent 在个人量级足够**（甚至跑团队级也行）
2. **故障隔离对个人 MVP 优先级低**——本机进程崩溃由 launchd / systemd 自启
3. **反思任务是 I/O bound**（详见 [ADR-006](2026-05-09-006-main-thread-async-reflection.md)），不需要 worker
4. **后期想拆 B 的话只要把 agent 包成 worker 即可**，不会推倒重来

## 4. 后果

- 一个 `harvey start` 启动整个系统
- channel adapter / agent / reflection 共用同一个 Node 事件循环
- 进程崩溃 = 全家挂掉；靠 launchd KeepAlive 自启
- session / memory / pending 全部文件落盘，重启从文件恢复

### 隔离手段

虽然单进程，仍有逻辑隔离：

- 每 agent 独立 workspace + sessions + pending 目录
- agent 间通过 binding 路由，不会"窜对话"
- agent 间不直接函数调用（只通过 host 协调），方便未来拆进程

## 5. 何时重审

任一信号触发：

- 单 agent 崩溃**经常**导致全部不可用（频次 > 1 次/月）→ 加 worker_threads 隔离 OR 拆进程
- 需要 agent 跑在远程机器（如 Daytona / Modal serverless 持久化）→ 拆 B 模型
- 多用户场景（不再是个人）→ 拆 B 是必需

## 6. 拆 B 的迁移成本估算

**如果未来必须拆**：

- 每个 agent 包成单独 Node 进程：~半天
- 用 stdin/stdout JSON-RPC 还是 Unix socket：~半天 + RPC schema
- gateway 进程拆出 channel + router 部分：~1 天
- 测试整体可用性：~1 天

总成本约 3 天，前提是 codebase 仍按 [ADR-005](2026-05-09-005-3-package-monorepo.md) 的边界保持干净（router / channel / agent 解耦）。

## 7. 关联决策

- [ADR-005](2026-05-09-005-3-package-monorepo.md) 3 包结构是单进程能演化到拆进程的前提
- [ADR-006](2026-05-09-006-main-thread-async-reflection.md) 反思跑主线程，不引 worker
