# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

`harvey-agent` — 个人多 agent 系统。Node 单进程，agent 间通过 binding 隔离 workspace 和 session。设计文档：`docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md`。

## Commands

```bash
# 开发（无需构建，直接跑 tsx）
npm install
npx tsx packages/app/src/bin/harvey.ts start

# 测试
npm test                          # 全部
npm test -w packages/lib          # 单包
npx vitest run packages/lib/src/router/router.test.ts  # 单文件

# 诊断
npx tsx packages/app/src/bin/harvey.ts doctor

# 格式化 / lint（复刻 Pi，用 biome）
npx biome check --write packages/
```

## 架构

**3 包 monorepo**（npm workspaces）：

| 包 | 职责 | 关键约束 |
|---|---|---|
| `packages/lib` | 纯逻辑，不依赖 Pi，不做 IO（除文件锁） | 唯一可被所有包 import 的层 |
| `packages/agent` | Pi 集成层，tools、slash commands、reflection | **唯一** import `@earendil-works/pi-agent-core` 的地方 |
| `packages/app` | Channel adapters、host 装配、CLI bin | 依赖全部三包 |

**Memory 注入**：`transformContext` 每轮注入 core/MEMORY.md + agents/\<id\>/MEMORY.md + pending candidates 作 `<persistent-context>` 前缀；`remember` tool 写完后下一轮即生效。

**Reflection**（异步，主线程）：
- listener **同步**入队（**不** `waitForIdle()` —— 死锁）；snapshot 用 `JSON.parse(JSON.stringify(...))` 非 `structuredClone`（后者在 AgentMessage 含 AbortSignal/Error 时 throw）
- p-queue concurrency=1，dedup by sessionId；反思任务只持有消息快照，不持有 Agent 引用

**文件系统布局**（`~/.harvey-agent/`）：
```
config.json
core/MEMORY.md
agents/<id>/{workspace,sessions,pending}/
logs/{channel,memory,reflection,host}.log
crashes/<ts>.log
```

**Router 优先级**：`peer 精确 > accountId 精确 > 仅 channel 匹配`，同优先级按 config 数组顺序

**Bash tool allowlist**：取 `cmd.split(' ')[0]`（或完整前缀）与 `tools.bash.allow` 比对；不在 allowlist 时 `throw new Error(...)` 让 Pi 把 toolResult 标记 isError=true，**不返回** 带错误内容的成功 result

## 关键约束

- **禁止修改 Pi 源码**（`/Users/harveyzhang96/Repositories/pi`）—— 只读消费
- **`lib` 不知道 Pi 存在**，`app` 也不直接 import Pi
- 写每个新模块前先对照参考仓同名功能，模块对照表见 `docs/superpowers/research/2026-05-10-*.md`。
  ⚠️ reflection 无 hermes 等价模块——借鉴 `curator.py` 的**工程模式**，不是反思算法。
- 每个源文件头部写一行注释：对照了哪个上游 + 主动放弃了哪些特性
- CI **禁止**跑真实 LLM call；所有自动化测试用 Pi 的 faux provider
- v0.1 默认 `config.memory.nudgeEnabled: false` —— auto-nudge 代码 ship 但运行时关，CLI（`harvey memory ...`）是主 curation 入口；启用条件见 ADR-001

## 测试索引

| 类型 | 文件 | 使用场景 |
|------|------|----------|
| 单元 / Component 索引 | [`docs/reference/unit-tests.md`](docs/reference/unit-tests.md) | 开发某模块时，按包/模块名定位测试文件 |
| 集成 / E2E 索引 | [`docs/reference/integration-tests.md`](docs/reference/integration-tests.md) | 验证完整流程时，按场景定位集成测试 |
| 测试规范 | [`docs/reference/testing.md`](docs/reference/testing.md) | 测试金字塔、隔离模式、faux provider、EVAL 协议 |
| 手测方案 | [`docs/reference/manual-test-plan.md`](docs/reference/manual-test-plan.md) | 需真实 Telegram/LLM 的 case，含自动化状态注释 |
| 目录结构规范 | [`docs/reference/test-structure.md`](docs/reference/test-structure.md) | 新增测试文件时的目录和命名规则 |

## 文档

`docs/` 遵循 **Diátaxis** 方法论，索引见 [`docs/INDEX.md`](docs/INDEX.md)。新建/修改/删除文档时使用 `/diataxis-docs` skill。`docs/superpowers/` 不受 Diátaxis 管理。

## Git 工作流

分支命名规范、保护规则与合并流程详见 [docs/reference/git-workflow.md](docs/reference/git-workflow.md)。

## 实施阶段

0. 脚手架（tsconfig/biome/vitest/harvey doctor）  
1. 单 agent + Telegram + jsonl session  
2. 双层 memory + tools  
3. 多 agent + router + session 命令（/new /rename /undo）  
4. 异步反思 → 手工 EVAL 平均分 ≥ 0.8 才进阶段 5  
5. Memory nudge + promote/dismiss  
6. Discord/飞书 stub  

每阶段：**先列 test case，再写代码**。
