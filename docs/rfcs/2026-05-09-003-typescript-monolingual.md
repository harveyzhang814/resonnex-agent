# ADR-003：全 TypeScript 单语言栈，不混 Python

- **日期**：2026-05-09
- **状态**：Accepted
- **背景**：harvey-agent 借鉴 Pi（TypeScript）+ Openclaw（TypeScript）+ Hermes（Python）。要不要为了"借鉴 Hermes 的自我学习功能"用 polyglot（TS 主体 + Python 微服务）？

## 1. 上下文

直觉看，混合语言可以"取每个项目的精华"。深入分析后发现这是错觉。

## 2. 选项

### A. 全 TypeScript（**采纳**）

- 主进程、tools、reflection、CLI 全 TS
- Hermes 的 prompt 和算法用 TS 重写，**不**复用 Python 代码
- Pi npm 依赖直接用

### B. 多语言（TS + Python）

- 主进程 TS（嵌入 Pi）
- 自我优化（reflection / memory curation / skill extraction）跑 Python 微服务
- 通过文件 / IPC 通信

## 3. 决定：选 A

### 3.1 Hermes 的 Python 代码不是库

看 `hermes-agent/agent/` 下的 curator.py、memory_manager.py、context_engine.py、insights.py，"自我学习"全部依赖：

- `hermes_state.py` `hermes_constants.py` `hermes_logging.py` ——Hermes 自己的全局状态
- 自己定义的 message / session 格式
- 自己的 anthropic_adapter / 各 provider adapter

要"复用"必须：vendor 一大块代码 → 撕掉 hermes 内部依赖 → 适配我们的 session / message 格式。这跟"读它的 prompt 和算法、用 TS 重写"工作量基本等价，但前者多了"持续吃上游 hermes 改动 vs 维护本地 fork"的长期负担。

### 3.2 Hermes 真正有借鉴价值的东西跟语言无关

| Hermes 能力 | 实现内核 |
|---|---|
| 任务后异步反思 | 一次特定 prompt 的 LLM call，结果写文件 |
| Memory nudge | 周期性往 system prompt 注入"是否要记住" |
| Skill 自动抽取 | LLM 分析 session → 生成 SKILL.md |
| 跨会话检索 | SQLite FTS5 + LLM 摘要 |
| 用户建模 | Honcho（独立微服务） |

这些是 **prompt + 存储 + 调度** 的组合，没有任何一项需要 Python 特性。Honcho 本来就是独立服务，A 和 B 都能挂。

### 3.3 Openclaw 这边 B 反而吃亏

Openclaw 是 TS，嵌入 Pi 的方式我们直接抄结构最省事。如果走 B，TS 核心和 Python 优化层分家以后：

- session 存储归谁？文件 → 跨进程竞争；DB → 双方都要 schema 锁
- memory 写入路径冲突需要协调协议
- 异步反思要拿到完整对话上下文 → 多一次 IPC 传输

### 3.4 操作成本（个人 MVP 视角）

B 永久带两套：构建/测试/依赖/进程管理。个人项目常态是某天回来想加 channel，结果发现 Python 服务挂了一周没人发现，curator 没跑，memory 越来越乱。

## 4. 后果

- 整个仓库 100% TS
- Hermes 的 reflection / nudge 算法用 ~200-500 行 TS 重写（详见 [plan phase 4-5](../superpowers/plans/2026-05-09-harvey-agent-mvp.md)）
- 共享 Pi tooling（biome、tsconfig、vitest、faux provider）
- 单进程、单 lockfile 体系、单 deploy 体系

### A+ 退路（未来需要 ML/RL）

如果 v0.3+ 加机制 3/4 时发现需要：
- 本地 embedding（CPU heavy）
- RL trajectory training（Atropos）

→ 那时**单独引入 Python 工具链**作为离线 batch job，**不**改变运行时主体。Session jsonl 已是结构化格式，可以直接喂 Python pipeline。

## 5. 何时重审

任一信号触发：

- 出现某个 Python-only 库对核心场景至关重要（如 LLM 微调、本地 embedding 没好的 TS 替代）→ 评估单独 batch job 模式
- TS 重写 Hermes 算法发现某段逻辑非常依赖 numpy / scipy / huggingface / torch → 评估同样

但**主进程一定保持 TS**——重审只针对"是否加边路 Python 离线工具"。

## 6. 关联决策

- [ADR-002](2026-05-09-002-build-on-pi.md) 基于 Pi 而非 fork Openclaw（让 TS 选择更顺）
- [ADR-005](2026-05-09-005-3-package-monorepo.md) 3 包 monorepo 都是 TS
