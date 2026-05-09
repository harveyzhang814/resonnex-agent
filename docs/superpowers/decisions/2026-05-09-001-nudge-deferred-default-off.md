# ADR-001：Auto-nudge 代码 ship 但默认关，CLI curate 作 v0.1 主入口

- **日期**：2026-05-09
- **状态**：Accepted
- **决策者**：harveyzhang96 + Claude
- **触发场景**：MVP spec 独立 review 后，outside voice subagent 提出战略建议
- **关联文档**：`docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md`

---

## 1. 上下文

MVP spec 原方案（brainstorming Q5 选 1+2）让自我优化机制 1（异步反思）+ 机制 2（auto-nudge curation）一起 ship：

- 反思任务结束后产 candidate → 写 `pending/`
- transformContext 周期性把 pending candidate 注入 agent context
- LLM 自主用 `promote_memory` / `dismiss_candidate` tool 决定收编/丢弃

Outside voice subagent 在独立 review 中指出一个未被前两轮 review 抓到的核心风险：

> **手写 nudge prompt 缺乏真实数据基础**——MVP 实施期没有任何真实 candidate 样本，只能猜 prompt 该怎么写。第一版 prompt 大概率质量不行，但因为是 LLM 自动决策（不是用户手动），错误的 promotion 会污染长期 MEMORY，且静默——用户不会立刻发现。一旦数据脏了就很难追溯回滚，因为 promotion 是 append 到正式 MEMORY 文件而非可审计的中间产物。

这指出了一个 spec 没考虑过的失败模式：**EVAL 通过（反思 prompt OK）不代表 nudge 通过（promotion prompt OK）**——它们是两个独立的 prompt，需要两套独立的真实数据驱动的 EVAL，spec 只规划了反思一边。

## 2. 选项

### A. 维持原 spec
- 机制 1 + 机制 2 全做，nudge 默认开
- EVAL gate 卡住反思 prompt 的进入条件
- Nudge prompt 没有 EVAL，依赖手写第一版上线

**赌注**：手写 nudge prompt 第一版能用。  
**失败模式**：错误 promotion 污染 MEMORY，且静默。

### B. 完全采纳 reviewer 建议
- v0.1 只做机制 1（反思→pending）
- Curation 入口是 CLI（`harvey memory list/promote/dismiss`）
- Auto-nudge 整体推 v0.2，等 v0.1 收集真实 pending 数据后基于真实样本设计 prompt

**赌注**：用户能容忍 v0.1 没有 in-conversation auto-nudge。  
**失败模式**：与原始需求"机制 1+2 一起"承诺打折扣；v0.2 加 nudge 时要回过头改 transformContext，结构改动比"flag 切换"重。

### C. 混合（**采纳**）
- 机制 1 + 机制 2 **代码全 ship**——transformContext nudge 注入逻辑、promote/dismiss tool 全部实装
- **新增** CLI（`harvey memory list/promote/dismiss/show`）作为同等 curation 入口
- **新增** config flag `memory.nudgeEnabled`，**默认 false**
- v0.1 ship 出去后用 CLI curate，让 pending/ 累积 1-2 周真实样本
- 真实样本积累 + nudge prompt 跑过 EVAL 后，flip flag 进 v0.2

**赌注**：CLI 在 v0.1 期间可以承担 curation 责任；运行时一行 config 翻转就能启用 nudge。  
**失败模式**：用户懒得用 CLI → pending 堆积无人 curate（但因 maxPending 上限可控）。

## 3. 决定：选 C

理由（按权重排序）：

1. **吸收 reviewer 核心洞见**：nudge prompt 用真实数据调，不靠猜——这是绝对不能让步的工程纪律
2. **不打折用户原始承诺**：机制 1+2 代码全部到位；v0.2 启用是 config 切换，不是新功能开发
3. **CLI 独立有价值**：任何长期跑的 memory 系统都需要 CLI 兜底（debug、批量清理、修复 broken candidate、看库内容）。**没有 nudge 也该有**
4. **flip flag 极其便宜**：v0.2 nudge 启用工作 = 改 config 一行 + 跑 EVAL；不需要"开新 PR 加功能"
5. **失败模式可控**：A 的 promotion 污染是 silent 且 append-only 难撤；C 的"用户懒"是显性可观察问题，且 maxPending 上限 50 兜底

代价：
- MVP 工时 9-11 天 → 10-12 天（+0.5 天 CLI）
- 多一个 config flag 的认知负担（小）

## 4. 后果

### 进 spec 的具体改动

1. **§4 config**：每 agent 加 `memory.nudgeEnabled: false`（默认）
2. **§5 Tool 表 + 新增段**：明确 memory 操作有"agent tool（promote_memory/dismiss_candidate）"和"CLI 子命令（harvey memory ...）"两种入口；CLI 的实现复用 `lib/memory` 接口
3. **§9 阶段 4 EVAL gate**：仍卡反思 prompt 质量（≥0.8），不放松
4. **§9 阶段 5**：nudge 注入逻辑实装但 MVP 退出时 flag default false；新增"CLI 子命令实装"作为阶段 5 的一部分（+0.5 天）
5. **§9 MVP DoD**：第 3 条改为"反思产物落 pending；用 CLI curate（promote/dismiss）后文件正确变化；nudge 代码路径通过单元测试，运行时 disabled"
6. **新增 §13 v0.2 路线图**：列出启用 nudge 的前置条件清单

### 失败模式与缓解

| 失败 | 缓解 |
|---|---|
| 用户从不开 CLI → pending 堆积 | maxPending=50 + 双键驱逐（confidence 升序 → createdAt 升序）+ warn log |
| CLI 体验差导致用户懒 | CLI 命令保持极简（list 列出 5-10 条 + 数字编号；promote 1 直接命中第一条）；做不到再说 |
| 用户期望"自动记忆"的体验破灭 | spec 明文说 v0.1 是数据收集期；用户知情同意 |
| v0.2 启用时 nudge prompt 仍设计不出来 | 退路是永远靠 CLI；nudge 是优化不是必需 |
| **v0.2 cold-start flood**：N 周积累的 dismiss 全过期 → 一次性涌入 LLM | 双层防御：(a) CLI dismiss 即使 nudge off 时也按当前 turnCount 算 `nextEligibleTurn`，天然分散；(b) v0.2 切换前提供 `harvey memory reset-eligibility` 子命令做预迁移；(c) §13 启用步骤将 reset 列为必经环节（即使 (a) 已经把它降为可选） |

## 5. 何时重审这个决定

任一信号触发：

- **正向触发（可以启用 nudge）**：
  - pending/ 累积 ≥ 50 条真实 candidate
  - 反思 EVAL 已通过 ≥ 0.8
  - Nudge prompt 已经过至少 2-3 版迭代（基于真实 pending 调过）
  - Nudge prompt 在 ≥ 20 次模拟会话上手测，promotion 决策与人工判断一致率 ≥ 80%
  - 启用即可：`config.memory.nudgeEnabled = true`，无需改代码
  
- **负向触发（CLI 也不够用）**：
  - 用户自己评估 6 个月内未主动用 CLI ≥ 2 次/周 → 说明手动 curate 摩擦太大，需要重新设计 v0.2 nudge
  - pending/ 堆到 maxPending 后丢弃了价值高的 candidate → 可能要加 confidence-weighted 驱逐（reviewer P1#7 的建议）

- **重新评估方法**：
  - 直接读这份 ADR + spec §13
  - 看 `agents/<id>/pending/` 实际样本，pull 5 条最近的判断质量
  - 看 `~/.harvey-agent/logs/memory.log` 看 maxPending 驱逐警告频率

## 6. 谁会被这个决定影响

- **当前的你（实施期）**：阶段 5 多一个 0.5 天工作量；写代码时不能漏 nudgeEnabled flag 检查
- **未来的你（v0.1 期间使用）**：必须主动用 CLI 才能让 memory 长起来；不会有 in-conversation 自动 nudge
- **未来的你（v0.2 决策点）**：拿真实数据 + 这份 ADR 重审 → 调 nudge prompt → flip flag

## 7. 没选的路保留可能性

- B（彻底砍 nudge 代码）的好处是结构更轻，但代价是 v0.2 启用时要重新引入 transformContext 改造、promote/dismiss tool 注册等。C 选择后，**B 的退路依然存在**——如果 v0.1 跑下来发现 transformContext 注入路径不健康（比如 token 成本失控），可以临时把整个 nudge 注入分支注释掉退化到 B。
- A（默认开 nudge）的退路是手动 `nudgeEnabled: false` —— 等价于现在的 C，所以从 C 升回 A 没有任何技术成本。
