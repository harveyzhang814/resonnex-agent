# PRD — harvey-agent

> 文档类型：产品需求 / Product Requirements
> 受众：未来的我 + 协作 agent
> 关联：[architecture.md](architecture.md) · [roadmap.md](roadmap.md) · [../rfcs/](../rfcs/)

## 1. 一句话定位

> harvey-agent 是 **个人多分身 AI agent 系统**：跑在自己 Mac 上、通过 Telegram/Discord/飞书等 channel 接入、每个分身有独立 workspace + memory + 人格、长期使用过程中通过异步反思自我提炼记忆。

## 2. 为什么要做

**痛点**：

| 现状 | 问题 |
|---|---|
| Claude/GPT 网页/桌面端开新会话 → 上下文丢失 | 长期偏好/事实每次都要重述，agent 永远像第一次见你 |
| Cursor/Claude Code 集中在编程场景 | 生活、写作、产品管理、私人助理类需求没合适的 agent |
| 跨设备没法用 / 每个 channel 一个 bot | 想随手在 Telegram 问个问题，没有持续的"agent 知道我是谁" |
| Hermes/Openclaw 等开源方案功能丰富 | 学习曲线陡，配置复杂；个人想要的就是"轻一点 + 自己能改" |

**机会**：

- Pi-coding-agent 提供了高质量的 TypeScript agent runtime（tools / streaming / hooks）
- Openclaw 验证了"多 agent + 多 channel + workspace 隔离"的架构可行
- Hermes 验证了"反思 → memory 自我提炼"的学习闭环价值
- 上述三者各自有冗余功能；个人 MVP 只取交集 + 最小自我优化

## 3. 目标用户

**MVP 阶段：单用户（项目作者本人）**。

| 维度 | 描述 |
|---|---|
| 身份 | 软件工程师，会 TypeScript，能改代码 |
| 设备 | 主力 macOS；偶尔在 iOS Telegram 上用 |
| 使用场景 | 编程辅助 / 日常思考记录 / 写作 / 多领域问答 |
| 期望 | "agent 越用越懂我"，但不想牺牲控制感（memory 不能静默乱写） |

非目标用户：团队多人协作、面向终端消费者、企业部署。

## 4. 范围与非目标

### 4.1 In scope（v0.1 MVP）

| 能力 | MVP 形态 |
|---|---|
| 多 agent | 配置文件 1-3 个 agent，平级独立 workspace + sessions + memory |
| Channel | Telegram 实装；Discord/飞书 stub（接口齐全，未实现） |
| 双层 memory | 跨 agent 共享 `core/MEMORY.md` + 每 agent 私有 `MEMORY.md` |
| 异步反思 | 每轮对话结束后后台 LLM 调用，从对话提炼候选 memory 写入 `pending/` |
| 手动 curate | CLI `harvey memory list/promote/dismiss` 是 v0.1 唯一 curation 入口 |
| Slash 命令 | `/help /stop /new /rename /undo` 五个 |
| 工具集 | read/write/edit_file（workspace 白名单）、bash（allowlist + execFile）、remember、search_memory |
| Session 持久化 | jsonl + 行数 rolling，重启可恢复 |
| 启动诊断 | `harvey doctor` 验证 config / env / Telegram 连通 |

### 4.2 Out of scope（明确不做）

| 类别 | 不做的项 |
|---|---|
| **运行时 nudge** | auto-nudge 代码 ship 但 `nudgeEnabled: false` 默认（[ADR-001](../rfcs/2026-05-09-001-nudge-deferred-default-off.md)） |
| **机制 3/4** | skill 自动抽取、跨会话 FTS5 检索 — 留 v0.2+ |
| **Sandbox** | 不做 docker / firejail 隔离；个人本机用 bash allowlist |
| **多账户认证** | 不做 OAuth、不做 multi-account auth profile rotation |
| **Voice** | 不做 STT/TTS |
| **Web/TUI** | MVP 通过 channel 使用，不做 web/desktop UI |
| **Sub-agent spawn** | 接口预留，MVP 不实装 |
| **Context 自动压缩** | 让消息自然增长；超出 provider 限制再人工 `/new` |
| **MCP** | 工具用 npm 直接装，不接 MCP server |
| **跨设备同步** | 用户用 git private repo 自行同步，spec 不规定 |

## 5. 用户故事（v0.1）

```
US-1: 多分身路由
  作为：在 Telegram 用 harvey 的我
  我希望：分别从两个 chat 跟"coding agent"和"life agent"对话
  这样：编程问题不会污染日常记忆，反之亦然
  验证：DoD #1（MVP 退出标准）

US-2: 主动记忆
  作为：跟 agent 对话的我
  我希望：在对话里说"记住 X"后，下一轮 agent 立刻记得
  这样：我不用重启进程也不用等多久
  验证：DoD #2

US-3: 异步学习 + 手动审查
  作为：长期使用 harvey 的我
  我希望：agent 在每次对话后偷偷提炼候选记忆，但不擅自写入正式 memory
  这样：我能定期跑 `harvey memory list` 把好的留下、差的丢掉
  验证：DoD #3

US-4: 中断后能继续
  作为：让 agent 跑长任务时改变主意的我
  我希望：发 /stop 中断后下条消息能正常对话，不报错
  这样：我不用重启进程
  验证：DoD #5

US-5: 跨重启延续
  作为：偶尔重启 Mac 的我
  我希望：agent 重启后会话历史还在
  这样：我可以接着昨天的话题
  验证：DoD #4
```

## 6. 成功指标

### 6.1 功能性 DoD（来自 [spec §9](../superpowers/specs/2026-05-09-harvey-agent-mvp-design.md)）

7 条退出标准全部通过 → MVP 出货。详见 [roadmap.md](roadmap.md#mvp-退出标准)。

### 6.2 体验性指标（v0.1 跑一周后自评）

| 指标 | 目标 | 测量方式 |
|---|---|---|
| Memory 准确率 | 每 10 个 promote 中 ≤ 1 个事后想撤回 | 主观 |
| 反思 EVAL 通过率 | 平均分 ≥ 0.8（[testing.md](../reference/testing.md#反思-prompt-eval)） | 手工评分 |
| 平均响应延迟 | p50 ≤ 3s（短消息 happy path） | 主观 |
| 一周内主动用 CLI curate 次数 | ≥ 3 次 | git log of `~/.harvey-agent/` |
| 一周内崩溃自动恢复次数 | < 3 次 | `~/.harvey-agent/crashes/` 文件数 |

体验指标低于阈值 → 触发 [risks.md](../reference/risks.md) 中对应风险条目。

## 7. 关键决策摘要

详见 [../rfcs/](../rfcs/) 目录每条 ADR；下表是索引。

| ADR | 决策 | 一句话理由 |
|---|---|---|
| [001](../rfcs/2026-05-09-001-nudge-deferred-default-off.md) | nudge 默认关 + CLI 主入口 | 不在没有真实数据时手写 nudge prompt |
| [002](../rfcs/2026-05-09-002-build-on-pi.md) | 基于 Pi 而非 fork Openclaw | 自己写得动 + 影响面小 |
| [003](../rfcs/2026-05-09-003-typescript-monolingual.md) | 全 TypeScript（不混 Python） | Hermes 学习闭环本质是 prompt+存储+调度，跨语言无收益 |
| [004](../rfcs/2026-05-09-004-single-process-multi-agent.md) | 单进程多 agent | Openclaw 验证够个人量级；故障隔离优先级低 |
| [005](../rfcs/2026-05-09-005-3-package-monorepo.md) | 3 包 monorepo（lib / agent / app） | 8 包对 MVP 过度分解 |
| [006](../rfcs/2026-05-09-006-main-thread-async-reflection.md) | 反思跑主线程 async（不开 worker_threads） | LLM 调用纯 I/O，worker 解决不了真正的风险 |
| [007](../rfcs/2026-05-09-007-jsonl-session-storage.md) | jsonl 而非 SQLite | 个人量级简单可读 grep 友好 |
| [008](../rfcs/2026-05-09-008-channel-abstraction-telegram-first.md) | Channel 抽象 day-1，Telegram 先实装 | 接口必须从开始就有 |
| [009](../rfcs/2026-05-09-009-static-system-prompt-dynamic-memory.md) | systemPrompt 静态 + memory 每轮 transformContext 注入 | 让 remember 写入下一轮可见 |

## 8. 与上游项目的关系

| 上游 | 角色 | 我们怎么用 |
|---|---|---|
| Pi-coding-agent | npm 依赖（@earendil-works/pi-agent-core 0.74） | 只读消费，禁改源码 |
| Openclaw | 架构参考（多 agent / bindings / channel） | 借鉴模式，TS 重写关键模块 |
| Hermes | 自我优化哲学参考 | 借鉴 prompt + 调度思路，TS 重写，不复用 Python 代码 |

详见 [tech-stack.md](../reference/tech-stack.md) 和 [architecture.md](architecture.md#10-借鉴对照)。
