# TODOS

Post-review deferred items. Each item has enough context to pick up cold.

---

## ~~TODO-1: 更新 spec — `/undo` tombstone 模式~~ ✅ DONE 2026-05-11

**What:** 将 spec §3.6（Session 持久化）和 §6.1（slash 命令集）中的 `/undo` 描述从"从 jsonl 删除"改为 tombstone append 模式。

**Why:** plan-eng-review D5 决定采用 tombstone（`{role: "tombstone", pairsToRemove: 1, ts: ...}` append 到当前 jsonl，reload 时倒序应用），解决 `/undo` 跨 rolling archive 边界时无法操作 archive 文件的问题。当前 spec 语义与决定不一致，会导致开发人员按旧语义实现。

**Depends on:** 无。纯文档更新，不涉及代码。

**Where:** `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md` §3.6 + §6.1

---

## TODO-3: 更新 spec — `harvey doctor` 校验 `_reflection` 误入 bindings[]

**What:** 在 spec §12（harvey doctor 检查项）里加一条：若 `_` 前缀 agent 出现在 `bindings[]` 中，doctor 报错并 `process.exit(1)`。

**Why:** plan-eng-review D2 决定通过 doctor 校验封住这个歧义点（`_reflection` 是内部 agent，无 binding，但 config 格式不禁止用户意外加入）。

**Depends on:** 无。纯文档更新。

**Where:** `docs/superpowers/specs/2026-05-09-harvey-agent-mvp-design.md` §12 harvey doctor 检查项列表

---

## TODO-5: plan 阶段补充测试用例

**What:** 在 writing-plans 产出物（`docs/superpowers/plans/`）中为以下路径补充显式 test case：

1. `dismissCount ≥ 3` → candidate 物理删除（而非只是退避）
2. `maxPending = 50 + 1` → 双键驱逐（confidence 升序 + createdAt 升序），验证高 confidence 老 candidate 不被低 confidence 新 candidate 挤掉
3. jsonl rolling：写入 1001 条 message → `<peer>.jsonl` rename 到 `<peer>.1.jsonl`，新 `<peer>.jsonl` 重置
4. rolling reload 反向遍历：重启后 load 跨两个 archive 文件的 `maxInMemoryMessages` 条
5. harvey doctor 校验：`_reflection` 出现在 bindings[] → 报错退出（新增，D2 决定）
6. tombstone reload：正常 undo → 重启后恢复；tombstone parse 失败 → mv 到 `.broken/` 不 crash

**Why:** 这些路径控制 memory cleanup 和 session recovery 的核心语义，如果静默错误会导致 memory 永不清理或 session 历史不一致。现有 testing.md 未明确列出。

**Depends on:** TODO-1（tombstone 模式 spec 更新完成后再写测试）。

**Where:** 在 implementation plan（writing-plans 阶段）中各阶段 test case 列表里对应位置补充。
