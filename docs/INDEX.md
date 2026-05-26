# docs/ 文档索引

> 项目：harvey-agent — 个人多 agent 系统
> 文档组织：[Diátaxis](https://diataxis.fr/) + 时间序 RFC
> 受众：未来的我 + 协作 agent

## 按使用场景速查

| 我想... | 看哪个 |
|---|---|
| 知道这个项目是干啥的 | [explanation/prd.md](explanation/prd.md) |
| 看架构图和数据流 | [explanation/architecture.md](explanation/architecture.md) |
| 理解安装结构和启动原理 | [explanation/installation.md](explanation/installation.md) |
| 首次安装（dev-setup 脚本 + API key 配置） | [how-to/runbook.md §1](how-to/runbook.md#1-首次安装macos) |
| 装机 / 部署 / 排错 | [how-to/runbook.md](how-to/runbook.md) |
| 看做了什么 + 啥时候做啥 | [explanation/roadmap.md](explanation/roadmap.md) |
| 查各 P 级哪些模块已完成 / 还缺什么 | [reference/implementation-plan.md](reference/implementation-plan.md) |
| 查 config 字段 / 文件格式 / 依赖版本 | [reference/tech-stack.md](reference/tech-stack.md) |
| 写测试或跑 EVAL | [reference/testing.md](reference/testing.md) |
| 知道某个决定为啥这么定 | [rfcs/](rfcs/) 按编号 |
| 查术语 | [reference/glossary.md](reference/glossary.md) |
| 看潜在风险 + 缓解 | [reference/risks.md](reference/risks.md) |
| 看 git 工作流 | [reference/git-workflow.md](reference/git-workflow.md) |

---

## tutorials/ — 教程

引导式步骤，跟着做完成一个具体成果。

| 文件 | 用途 |
|------|------|
| _（暂无）_ | v0.1 跑通后可加"从零跑通 harvey 的 30 分钟"教程 |

## how-to/ — 操作指南

完成具体任务的最短路径。

| 文件 | 用途 |
|------|------|
| [how-to/runbook.md](how-to/runbook.md) | 安装、部署、日常操作、备份、故障排查、升级、卸载 |
| [how-to/analyze-agent-systems.md](how-to/analyze-agent-systems.md) | PM 五阶段研究方法论：地形侦查→机制解剖→取舍审计→产物结构化→闭环验证，含 Prompt 模板库 |

## reference/ — 参考文档

稳定的事实、规范、API 定义。

| 文件 | 用途 |
|------|------|
| [reference/tech-stack.md](reference/tech-stack.md) | 技术栈选型、版本固定、配置 schema、文件系统布局、上游借鉴对照 |
| [reference/implementation-plan.md](reference/implementation-plan.md) | P0-P6 各阶段实施状态（✅/⚠️/❌）+ 缺失项 + 验收标准 |
| [reference/testing.md](reference/testing.md) | 测试金字塔、faux provider、反思 EVAL 协议、nudge EVAL 协议 |
| [reference/stdio-channel-api.md](reference/stdio-channel-api.md) | StdioChannel API 规范：接口签名、数据模型、错误码、约束、测试矩阵 |
| [reference/acceptance-test-p0-p4.html](reference/acceptance-test-p0-p4.html) | P0-P4 产品验收测试方案（HTML 交互式，32 个场景，harvey chat 主路径，含 EVAL 20 轮评分表，localStorage 状态持久化）|
| [reference/acceptance-test-p0-p4.md](reference/acceptance-test-p0-p4.md) | 旧版验收方案（Markdown，已被 HTML 版取代，保留作参考）|
| [reference/risks.md](reference/risks.md) | 已知风险登记（按子系统分类）、phase 1 实测验证清单 |
| [reference/glossary.md](reference/glossary.md) | 项目术语表（A-Z）+ 缩写 |
| [reference/git-workflow.md](reference/git-workflow.md) | 分支命名规范、保护规则、提交格式、合并流程 |

## explanation/ — 理解类

背景、原理、设计原因。

| 文件 | 用途 |
|------|------|
| [explanation/prd.md](explanation/prd.md) | 产品定位、目标用户、范围、非目标、用户故事、成功指标 |
| [explanation/architecture.md](explanation/architecture.md) | 系统架构、组件划分、数据流五条路径、关键不变量、错误分层、安全模型 |
| [explanation/roadmap.md](explanation/roadmap.md) | v0.1 七阶段时间线、v0.2 nudge 启用条件、v0.3+ 机制 3/4 |
| [explanation/installation.md](explanation/installation.md) | 安装结构原理（代码库 vs 数据目录）、HARVEY_HOME 布局、config 四概念、启动序列、多 agent 隔离 |
| [explanation/stdio-channel.md](explanation/stdio-channel.md) | 本地 terminal 模式（`harvey chat`）设计——why 独立模式、busy flag、readline lifecycle、session identity |

## rfcs/ — 决策记录

时间序的设计方案与 ADR（`YYYY-MM-DD-<编号>-<topic>.md`）。

| ID | 主题 | 状态 |
|----|------|------|
| [001](rfcs/2026-05-09-001-nudge-deferred-default-off.md) | Auto-nudge 代码 ship 但默认关，CLI 主入口 | Accepted |
| [002](rfcs/2026-05-09-002-build-on-pi.md) | 基于 Pi 而非 fork Openclaw | Accepted |
| [003](rfcs/2026-05-09-003-typescript-monolingual.md) | 全 TypeScript 单语言栈，不混 Python | Accepted |
| [004](rfcs/2026-05-09-004-single-process-multi-agent.md) | 单 Node 进程承载多 agent + 多 channel | Accepted |
| [005](rfcs/2026-05-09-005-3-package-monorepo.md) | 3 包 monorepo（lib / agent / app） | Accepted |
| [006](rfcs/2026-05-09-006-main-thread-async-reflection.md) | 反思跑主线程 async，不开 worker_threads | Accepted |
| [007](rfcs/2026-05-09-007-jsonl-session-storage.md) | jsonl 而非 SQLite 做 session 持久化 | Accepted |
| [008](rfcs/2026-05-09-008-channel-abstraction-telegram-first.md) | Channel 抽象 day-1，Telegram 先实装，其他 stub | Accepted |
| [009](rfcs/2026-05-09-009-static-system-prompt-dynamic-memory.md) | systemPrompt 静态 + memory 每轮 transformContext 注入 | Accepted |
| [010](rfcs/2026-05-10-010-reflection-as-pi-agent.md) | Reflection 用专用 Pi.Agent 而非裸 LLM call | Accepted |
| [011](rfcs/2026-05-11-011-memory-capacity-degradation-strategy-c.md) | Memory 容量降级选策略 C（80% 注入 system note + 100% 截断+warn） | Accepted |
| [012](rfcs/2026-05-11-012-systemprompt-skill-slot-prereserve.md) | v0.1 在 systemPrompt 预留 SKILLS_INDEX_SLOT（v0.2 填充） | Accepted |
| [013](rfcs/2026-05-11-013-new-undo-implicit-stop.md) | /new 和 /undo 先隐式调用 /stop，再执行 session 操作 | Accepted |

---

## superpowers/ — Implementation notes（不受 Diátaxis 管理）

设计/计划的"工作底稿"——保留两轮 outside voice review 完整迭代过程，作为代码生成的直接依据。规范化文档（上面那些）从这里抽提炼。

### Specs / Plans

| 文件 | 用途 |
|------|------|
| [superpowers/specs/2026-05-09-harvey-agent-mvp-design.md](superpowers/specs/2026-05-09-harvey-agent-mvp-design.md) | MVP 完整设计 spec（901 行）— 详细规格、所有 fold 后的最终形态 |
| [superpowers/plans/2026-05-09-harvey-agent-mvp.md](superpowers/plans/2026-05-09-harvey-agent-mvp.md) | task 级实施 plan（5233 行）— 35 个 task、bite-sized steps、code samples |

### Research — 上游对照调研（2026-05-10 一轮 8 模块）

按模块对照 openclaw（TS）与 hermes-agent（Python）的同名实现，提炼 harvey 应吸收 / 应放弃 / 待澄清的具体清单。每份报告 PM 视角（用户影响 + 工程量级 + 优先级 + 不做的代价四要素），结尾附"待 PM 拍板的开放问题"。**做产品决策前先读对应报告，写代码前再翻 git 历史回溯 v2 工程版**。

写作规范：[research/_pm-voice-spec.md](superpowers/research/_pm-voice-spec.md)（未来新加调研报告时遵循）。

| 模块 | 文件 | 核心发现 |
|------|------|---------|
| Channel 层 | [research/2026-05-10-channel-layer.md](superpowers/research/2026-05-10-channel-layer.md) | ChannelMessage 字段过窄；spec "边出边发" 撞 telegram 30msg/s 限速；缺 4096 字符截断 |
| Router/Bindings | [research/2026-05-10-router-bindings.md](superpowers/research/2026-05-10-router-bindings.md) | openclaw 8-tier 显式数组 + normalize-first 值得照抄；hermes 无路由层 |
| Agent Runtime | [research/2026-05-10-agent-runtime.md](superpowers/research/2026-05-10-agent-runtime.md) | openclaw 不直接消费 pi-agent-core；harvey 必须自己实现 dangling tool_use 兜底 |
| Memory 系统 | [research/2026-05-10-memory-system.md](superpowers/research/2026-05-10-memory-system.md) | harvey 注入模型与 hermes 同构（验证 ADR-009）；4 个 P0 必抄 |
| Reflection | [research/2026-05-10-reflection.md](superpowers/research/2026-05-10-reflection.md) | ⚠️ hermes curator.py 是 skill 库维护器，**不是**反思器；hermes 真正"从对话学习"几乎不存在 |
| Slash 命令 | [research/2026-05-10-slash-commands.md](superpowers/research/2026-05-10-slash-commands.md) | harvey 同步合成 toolResult 兜底比两个上游都稳；可吸收声明式参数 schema |
| Tools | [research/2026-05-10-tools.md](superpowers/research/2026-05-10-tools.md) | 建议 `edit_file` 改 `edits[]` 数组；isError 协议二分 spec §7 应补 |
| CLI | [research/2026-05-10-cli.md](superpowers/research/2026-05-10-cli.md) | 建议拆 `harvey start`（前台）vs `harvey service ...`（后台）避免概念冲突 |
| Skill 框架 | [research/2026-05-10-skill-framework-investigation.md](superpowers/research/2026-05-10-skill-framework-investigation.md) | openclaw/hermes skill 机制剖析；核心模式：SKILL.md + 紧凑 index + read_skill tool；MVP ~125 行 |

> 这些文件**不是**对外文档，是 spec/plan/research 工作产物。需要"对外稳定版"信息，看 explanation/architecture.md 和 explanation/roadmap.md。

---

## 文档维护约定

- **新增 / 修改 / 删除文档**用 `/diataxis-docs` skill 协助分类（详见 [CLAUDE.md](../CLAUDE.md)）
- **`rfcs/` 中决策一旦 Accepted 不删除**，状态可改 Superseded by ADR-XXX
- **架构变更**触发 `explanation/architecture.md` 更新；所有相关 ADR 加链
- **新风险发现**写到 `reference/risks.md`；不修的归 WATCH 类
- **提交时**：文档变更走 `doc/<short-slug>` 分支（详见 [reference/git-workflow.md](reference/git-workflow.md)）
