# Roadmap — harvey-agent

> 文档类型：路线图 / Phasing
> 受众：未来的我 + 协作 agent
> 关联：[prd.md](prd.md) · [../superpowers/plans/2026-05-09-harvey-agent-mvp.md](../superpowers/plans/2026-05-09-harvey-agent-mvp.md)（task 级 plan）
> 当前版本：**v0.1 MVP，开发未启动**

## 1. 版本概览

| 版本 | 状态 | 范围 | 触发下一版的条件 |
|---|---|---|---|
| **v0.1 MVP** | 设计完成，开发未启动 | 多 agent + Telegram + dual memory + 反思→pending + CLI curate | 7 阶段 DoD 全过 → ship |
| **v0.2 Nudge enabled** | 设计完成，等待 v0.1 数据 | auto-nudge 启用 + LLM 自主 promote/dismiss | v0.1 跑 ≥ 1-2 周积累真实 candidate + 通过 nudge prompt EVAL |
| **v0.3+ Mech 3/4** | 概念阶段 | skill 自动抽取 + 跨会话 FTS5 检索 | v0.2 稳定 + pending/ 数据足够 ≥ 50 高 confidence candidate |
| **v1.0+ Channel 扩展** | 概念阶段 | Discord / 飞书实装；可能加 Slack | 个人有真实使用诉求 |

```mermaid
graph LR
    V01["v0.1 MVP\nCLI curate\n多Agent+Telegram+反思"]
    V02["v0.2 Nudge\nauto-promote/dismiss"]
    V03["v0.3+ Mech 3/4\nSkill抽取+FTS5检索"]
    V10["v1.0+\nDiscord/飞书实装"]

    V01 -->|"7 DoD 全过"| V02
    V02 -->|"pending≥50\nEVAL≥80%"| V03
    V03 -->|"有真实使用诉求"| V10

    style V01 fill:#4CAF50,color:#fff
    style V02 fill:#2196F3,color:#fff
    style V03 fill:#9C27B0,color:#fff
    style V10 fill:#607D8B,color:#fff
```

## 2. v0.1 MVP（当前）

### 2.1 七阶段时间线

详细 task 级 plan：[../superpowers/plans/2026-05-09-harvey-agent-mvp.md](../superpowers/plans/2026-05-09-harvey-agent-mvp.md)

| 阶段 | 工时 | 分支 | 关键产出 |
|---|---|---|---|
| 0 — 脚手架 | 0.5 天 | `feature/p0-scaffold` | 3 包 monorepo / tsconfig+biome / `harvey doctor` / 更新 CLAUDE.md |
| 1 — 单 agent + Telegram | 2-3 天 | `feature/p1-single-agent` | core types / paths / config loader / jsonl + atomic turnCount / Pi.Agent wrapper / prompt queue / telegraf channel（含 channel allowlist + context scrubber）/ `abortCurrentRun` + dangling tool_use 兜底 / `/help` `/stop` / CommandReplies 常量表 / host |
| 2 — Memory + tools | 2 天 | `feature/p2-memory-tools` | byte-capped memory read（含 ADR-011 容量属性）/ injection 扫描 + 去重 + 原子写入 / inject pure func / file_io + bash + remember + search_memory tools / wire transformContext |
| 3 — 多 agent + 命令 | 1.5 天 | `feature/p3-multi-agent` | router / AgentManager / SessionStateMap / `/new` `/rename` `/undo`（前两者先调 abortCurrentRun） |
| 4 — 反思 + EVAL | 1.5-2 天 | `feature/p4-reflection` | candidate frontmatter IO（含 scope/scopeReason）+ quarantine / 双键驱逐 / 反思 prompt + parser / queue with sessionId-replace / reflection-agent 用完即弃 / listener with try/catch + isAborting / **EVAL ≥ 0.8 hard gate** |
| 5 — Nudge 代码 + CLI | 1.5 天 | `feature/p5-nudge-cli` | promote/dismiss/listPending lib API / nudge gate / promote_memory + dismiss_candidate tools / **`harvey memory` CLI**（含 reset-eligibility）/ nudge bridge `nudgeEnabled: false` 默认 |
| 6 — Stub channels | 0.5 天 | `feature/p6-stub-channels` | Discord + 飞书 stub conforming to Channel 接口 / 集成测试 |

**总工时**：9.5-12 天满负荷工作。

### 2.2 阶段间依赖

```
P0 → P1 → P2 ──┐
               ├→ P3 → P4 → P5 → P6
               │
   (P2 完成后 P3 可启)
```

```mermaid
graph LR
    P0["P0\n脚手架\n0.5天"] --> P1
    P1["P1\n单Agent+Telegram\n2-3天"] --> P2
    P2["P2\nMemory+Tools\n2天"] --> P3
    P3["P3\n多Agent+Router\n1.5天"] --> P4
    P4["P4\n反思+EVAL\n1.5-2天"] -->|"EVAL≥0.8\n硬门槛"| P5
    P5["P5\nNudge+CLI\n1.5天"] --> P6
    P6["P6\nStub Channels\n0.5天"]

    style P4 fill:#FF9800,color:#fff
    style P5 fill:#4CAF50,color:#fff
```

P3 的 `/stop` orphan cleanup 修复 P0-2 race；P4 的 reflection 依赖 P2 的 memory 包接口；P5 依赖 P4 的 candidate 文件格式。

### 2.3 EVAL 硬门槛（P4 → P5 之间）

阶段 4 跑通后必须做 [反思 prompt EVAL](../reference/testing.md#反思-prompt-eval)：

- ≥ 20 次真实对话
- 每个 candidate 评 4 维度（accuracy / type-correct / length / non-redundant）
- 平均分 ≥ 0.8 才进 P5
- 时间预算：2-3 小时（含 prompt 迭代 2-3 版）

未达标先调 prompt 再 EVAL。

### 2.4 MVP 退出标准

详见 [spec §9](../superpowers/specs/2026-05-09-harvey-agent-mvp-design.md#mvp-退出标准dod)。摘要：

1. ≥ 2 agents，2 peers 路由不串
2. 对话中 "记住 X" → 下一轮（不重启）persistent-context 看到
3. `pending/` 长出 candidate；`harvey memory list/promote/dismiss` 闭环
4. 重启 session 历史恢复
5. `/stop` 中断后下条消息不撞 provider 400
6. 模拟 LLM 失败 channel 不卡，错误反馈用户
7. 3 条 200ms 间隔消息按 FIFO 处理（faux provider stall 验证）

全过 → 合并 staging → main → 部署 launchd → v0.1 出货。

## 3. v0.2 Nudge 启用

> [ADR-001](../rfcs/2026-05-09-001-nudge-deferred-default-off.md) 记录 v0.1 默认关闭 nudge 的决策。v0.2 = 启用 nudge。

### 3.1 启用前置条件（全部满足才进）

- [ ] **数据**：`pending/` 累积 ≥ 50 条真实 candidate（fact / preference / failure 各 ≥ 5 条）
- [ ] **反思 prompt**：阶段 4 EVAL 已通过 ≥ 0.8（v0.1 已验过）
- [ ] **Nudge prompt**：基于真实 pending 样本设计 ≥ 2-3 版迭代
- [ ] **Nudge EVAL**：在 ≥ 20 次模拟会话上，nudge 注入 + LLM promote 决策 与 人工判断一致率 ≥ 80%
- [ ] **MEMORY 字节预算**：core/agent MEMORY 大小 < 0.5 × byteCap（启用后增长还有空间）

### 3.2 启用步骤

1. **预迁移**（必须）：跑 `harvey memory reset-eligibility --agent <id>` —— 把所有 pending 候选的 `nextEligibleTurn` 重置为 `currentTurn + nudgeIntervalTurns`，避免 cold-start flood
2. 改 `config.memory.nudgeEnabled: true`
3. `harvey restart`
4. 跑 1 周观察：每天看 `harvey memory log` promotion 变化；如果 LLM 在 promote 垃圾，回滚 flag 继续调 prompt

### 3.3 回滚路径

- 改 `config.memory.nudgeEnabled: false` + restart
- 代码路径无回退成本

### 3.4 体验指标（启用后跟踪）

| 指标 | 目标 |
|---|---|
| Nudge promote 决策与人工判断一致率 | ≥ 80% |
| Cold-start flood（启用第一周）promotion 数 | < pending 总数 30% |
| 用户主动 `dismiss` 频次 | < 每天 5 次 |

## 4. v0.3+ 机制 3/4

### 4.1 机制 3：Skill 自动抽取

**触发**：`pending/` + `MEMORY.md` 累积出现重复模式（手动观察 ≥ 3 次相似 promote）。

**做法**：
- 周期任务（cron 或手动）扫近期 promoted memory + sessions
- LLM 抽出"做某类任务的步骤"写到 `core/skills/<name>.md`（仿 Claude Code skill 格式）
- 加 `harvey skill list/run/edit` CLI

**风险**：skill 抽取 prompt 比反思更难调；EVAL 协议待定。

### 4.2 机制 4：跨会话 FTS5 检索

**触发**：sessions/ 累积到一周看一次具体话题需要 grep 不便（≥ 10000 条消息）。

**做法**：
- SQLite + FTS5 索引每次 turn_end 的 message
- LLM 摘要长 turn 减少索引膨胀
- 加 `recall_session(query)` agent tool + `harvey session search` CLI

**风险**：索引 IO 成本、SQLite vs jsonl 双写一致性、FTS5 中文分词。

## 5. v1.0+ Channel 扩展

按真实使用诉求触发，**不按时间表**。

| Channel | 实装难度 | 触发信号 |
|---|---|---|
| Discord | 中（discord.js + slash command 注册） | 想在 Discord 群跟 agent 互动 |
| 飞书 | 高（OAuth + event subscription + card UI） | 工作场景需要 |
| Slack | 中 | 暂无场景 |
| WhatsApp | 高（不稳定的非官方 lib） | 不主动做 |
| iMessage（via BlueBubbles） | 中（Mac 本地 plugin） | 想从 iPhone 直发 |

每加一个：写 `app/channels/<name>.ts` 实装 `Channel` 接口，更新 INDEX，跑路径 1+5 集成测试。**不动其他包**。

## 6. 长期方向（无承诺）

| 方向 | 描述 | 评估 |
|---|---|---|
| 跨设备同步 | git private repo 自动 push/pull memory | 用户层面手动可解决，工具化未必划算 |
| Voice 输入 | iOS Telegram voice memo → mlx-whisper → agent | 跟 mlx-whisper-server 项目集成 |
| 本地模型 | provider 接 ollama 或 mlx-lm | 隐私场景；性价比待验证 |
| Sub-agent spawn | 主 agent 在对话中拉起专项 sub-agent | 接口预留中；UX 设计待定 |
| RL trajectory export | 把 sessions/ 导出训练数据 | 跟 Hermes Atropos 结合；个人量级 ROI 未必正 |

这些方向**不进 roadmap 时间表**，作为"如果某天有需求且有时间"的备忘。
