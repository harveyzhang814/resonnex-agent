# 自动化测试计划 — harvey-agent MVP

- 文档类型：测试计划（索引）
- 对应手测方案：[manual-test-plan.md](./manual-test-plan.md)
- 运行命令：`npm test`（vitest，不含真实 LLM call）

---

## 测试层级

```
tests/integration/**/*.integration.test.ts   ← Whole 集成（faux LLM + stub channel）
packages/*/src/**/*.test.ts                  ← Unit / Component（纯逻辑 + 文件 I/O）
```

两类路径均由根目录 `vitest.config.ts` 覆盖。

---

## 单元 / Component 测试

> 测试文件与源文件 co-located，格式：`packages/<pkg>/src/<path>/<name>.test.ts`

### Phase 0

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T0-2 config 校验失败，输出字段路径 + 建议 | `packages/lib/src/config/config.test.ts` | `validateConfig > throws on missing required field` |
| T0-2 `_reflection` 出现在 bindings → 报错（TODO-3） | `packages/lib/src/config/config.test.ts` | `validateConfig > throws when _reflection appears in bindings` |

### Phase 1

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T1-3 jsonl reload 恢复 session 消息 | `packages/lib/src/session/jsonl.test.ts` | `appendJsonl + loadSession > T1-3: loads messages written in prior session` |
| T1-3 rolling archive 跨文件加载 | `packages/lib/src/session/jsonl.test.ts` | `loadSession — rolling archive > reads across archive files to fill maxMessages` |
| T1-5 `/stop` 调 abortCurrentRun | `packages/agent/src/commands/commands.test.ts` | `/stop > T1-5: calls abortCurrentRun` |
| T1-5 `/stop` 回复 `✓ Stopped` | `packages/agent/src/commands/commands.test.ts` | `/stop > T1-5: sends '✓ Stopped'` |
| T1-6 findOrphanToolUses 检测 dangling tool | `packages/lib/src/session/jsonl.test.ts` | `findOrphanToolUses > T1-6: returns orphan tool_use_id when abort interrupted` |
| T1-6 多 orphan 全部检测到 | `packages/lib/src/session/jsonl.test.ts` | `findOrphanToolUses > returns multiple orphan ids` |
| T1-7 channel 层队列 drop > 10 | `packages/app/src/channels/telegram.test.ts` | `queue drop at capacity > 10 > T1-7` |
| T1-8 `/help` 回复命令列表 | `packages/agent/src/commands/commands.test.ts` | `/help > T1-8: sends reply containing /help and /stop` |
| T1-9 未知命令精确措辞 | `packages/agent/src/commands/commands.test.ts` | `unknown command > T1-9: replies with 'Unknown command. /help to list.'` |
| T1-9 未知命令不触发 abort | `packages/agent/src/commands/commands.test.ts` | `unknown command > T1-9: does not call abortCurrentRun` |
| T1-10 allowFrom 过滤，不在白名单的 peer 被 drop | `packages/app/src/channels/telegram.test.ts` | `allowFrom filter > T1-10: drops message from peer not in allowFrom` |
| T1-10 drop 时写入警告日志 | `packages/app/src/channels/telegram.test.ts` | `allowFrom filter > T1-10: logs 'peer not in allowFrom'` |
| T1-4 FIFO 顺序（同步入队验证） | `packages/app/src/channels/telegram.test.ts` | `FIFO ordering > T1-4: messages processed in arrival order` |

### Phase 2

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T2-1 appendMemory 写入文件 | `packages/lib/src/memory/memory.test.ts` | `appendMemory > T2-1: creates MEMORY.md and appends line` |
| T2-2 core vs agent scope 文件独立 | `packages/lib/src/memory/memory.test.ts` | `appendMemory > T2-2: writes to agent vs core path independently` |
| T2-3 注入攻击 5 类 pattern 拒绝 | `packages/lib/src/memory/injection-patterns.test.ts` | `scanForInjection > detects ignore-instructions / system-override / role-confusion / prompt-leak / tag-injection` |
| T2-3 Unicode 零宽字符检测 | `packages/lib/src/memory/injection-patterns.test.ts` | `scanForInjection > detects Unicode zero-width characters` |
| T2-4 isDuplicate 去重命中 | `packages/lib/src/memory/memory.test.ts` | `isDuplicate > T2-4: returns true when text already in file` |
| T2-5 bash allowlist 命中不抛 | `packages/agent/src/tools/bash.test.ts` | `checkBashAllowlist > allows ls / cat / git status / npm test / npx tsx` |
| T2-6 bash allowlist 未命中 throw | `packages/agent/src/tools/bash.test.ts` | `checkBashAllowlist > T2-6: throws for rm / curl` |
| T2-6 allowlist 错误含允许列表 | `packages/agent/src/tools/bash.test.ts` | `checkBashAllowlist > T2-6: error message includes allowed list` |
| T2-6 metacharacter 拒绝 | `packages/agent/src/tools/bash.test.ts` | `checkBashAllowlist — metacharacter rejection` |
| T2-7 workspace 内路径通过 | `packages/agent/src/tools/read-file.test.ts` | `checkWorkspacePath > T2-7: allows SOUL.md / nested path` |
| T2-7 workspace 外路径拒绝（/etc/passwd, 路径遍历） | `packages/agent/src/tools/read-file.test.ts` | `checkWorkspacePath > T2-7: rejects /etc/passwd / path traversal` |
| T2-8 pct ≥ 80 注入容量提示 | `packages/lib/src/memory/memory.test.ts` | `loadMemory > T2-8: pct=80 triggers capacity pressure message` |
| T2-8 pct ≥ 100 截断到 cap 字节 | `packages/lib/src/memory/memory.test.ts` | `loadMemory > pct=100 truncates to last cap bytes` |
| T2-8 buildPersistentContext 含 bytes/cap/pct 属性 | `packages/lib/src/memory/memory.test.ts` | `buildPersistentContext > includes bytes, cap, pct attributes on memory tags` |

### Phase 3

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T3-1 peer 精确匹配路由 | `packages/lib/src/router/router.test.ts` | `route — peer exact match wins` |
| T3-1 优先级：peer > accountId > channel | `packages/lib/src/router/router.test.ts` | `route — priority: peer exact > accountId exact > channel only` |
| T3-1 无匹配返回 null | `packages/lib/src/router/router.test.ts` | `route — no match > returns null` |
| T3-1 同优先级按 config 数组顺序 | `packages/lib/src/router/router.test.ts` | `route — config array order tie-break` |
| T3-3 `/new` 调 abortCurrentRun | `packages/agent/src/commands/commands.test.ts` | `/new > T3-3: calls abortCurrentRun` |
| T3-3 `/new` 回复 `✓ New session started` | `packages/agent/src/commands/commands.test.ts` | `/new > T3-3: sends '✓ New session started'` |
| T3-3 `/new` 归档旧 jsonl | `packages/agent/src/commands/commands.test.ts` | `/new > T3-3: renames current jsonl to archive` |
| T3-4 `/new` abort 先于 rename | `packages/agent/src/commands/commands.test.ts` | `/new > T3-4: abortCurrentRun is called before archive rename` |
| T3-5 `/undo` 追加 tombstone 记录 | `packages/agent/src/commands/commands.test.ts` | `/undo > T3-5: appends tombstone to jsonl` |
| T3-5 `/undo` 回复 `✓ Last exchange removed` | `packages/agent/src/commands/commands.test.ts` | `/undo > T3-5: sends '✓ Last exchange removed'` |
| T3-5 tombstone reload 过滤最后一对 | `packages/lib/src/session/jsonl.test.ts` | `tombstone filtering > T3-5: tombstone removes last user+assistant pair on reload` |
| T3-5 多 tombstone 各自移除一对 | `packages/lib/src/session/jsonl.test.ts` | `tombstone filtering > multiple tombstones each remove one pair` |
| T3-5 tombstone parse 失败 → 移到 .broken/ | `packages/lib/src/session/jsonl.test.ts` | `tombstone filtering > tombstone parse failure` |
| T3-6 `/undo` 无内容回复 `Nothing to undo` | `packages/agent/src/commands/commands.test.ts` | `/undo > T3-6: sends 'Nothing to undo'` |
| T3-7 `/rename` 重命名 jsonl | `packages/agent/src/commands/commands.test.ts` | `/rename > T3-7: renames jsonl` |

### Phase 4

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T4-3 连续 5 次失败 → onFailure 回调 | `packages/agent/src/reflection/reflection.test.ts` | `consecutive failure notification > T4-3: calls onFailure after 5 consecutive failures` |
| T4-3 成功后重置失败计数 | `packages/agent/src/reflection/reflection.test.ts` | `consecutive failure notification > resets failure counter after success` |
| T4-4 isAborting=true → 任务静默丢弃 | `packages/agent/src/reflection/reflection.test.ts` | `isAborting gate > T4-4: task dropped when isAborting=true` |
| T4-4 同 sessionId 新任务替换旧任务（dedup） | `packages/agent/src/reflection/reflection.test.ts` | `createReflectionQueue > same-sessionId new enqueue replaces pending task` |

### Phase 5

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T5-1 listCandidates 返回 frontmatter 解析结果 | `packages/lib/src/memory/candidate.test.ts` | `listCandidates > T5-1: returns all candidate files with parsed frontmatter` |
| T5-3 promoteCandidate → 追加到 agent MEMORY.md | `packages/lib/src/memory/candidate.test.ts` | `promoteCandidate > T5-3: appends candidate body to agent MEMORY.md` |
| T5-3 promote 后 pending 文件删除 | `packages/lib/src/memory/candidate.test.ts` | `promoteCandidate > T5-3: deletes pending file after promote` |
| T5-4 promoteCandidate core scope | `packages/lib/src/memory/candidate.test.ts` | `promoteCandidate > T5-4: appends to core MEMORY.md when scope=core` |
| T5-5 dismissCandidate → dismissCount+1 | `packages/lib/src/memory/candidate.test.ts` | `dismissCandidate > T5-5: increments dismissCount` |
| T5-5 nextEligibleTurn = currentTurn + interval × 2^dismissCount | `packages/lib/src/memory/candidate.test.ts` | `dismissCandidate > T5-5: updates nextEligibleTurn` |
| T5-5 文件保留（未删除） | `packages/lib/src/memory/candidate.test.ts` | `dismissCandidate > T5-5: file is kept after first dismiss` |
| T5-6 dismissCount ≥ 3 → 物理删除 | `packages/lib/src/memory/candidate.test.ts` | `dismissCandidate > T5-6: physical delete after dismissCount reaches 3` |
| T5-6 (TODO-5) maxPending+1 触发驱逐（低 confidence 先删） | `packages/lib/src/memory/candidate.test.ts` | `maxPending eviction > evicts lowest-confidence candidate` |
| T5-6 (TODO-5) 同 confidence 按 createdAt 升序驱逐 | `packages/lib/src/memory/candidate.test.ts` | `maxPending eviction > among same-confidence, evicts older candidate first` |

### Phase 6

| Case | 测试文件 | describe / it |
|------|----------|---------------|
| T6-2 Discord stub start() 抛 `not implemented; PR welcome` | `packages/app/src/channels/stub.test.ts` | `Discord stub channel > T6-2: start() throws 'not implemented; PR welcome'` |
| T6-2 Feishu stub start() 抛相同错误 | `packages/app/src/channels/stub.test.ts` | `Feishu stub channel > T6-2: start() throws 'not implemented; PR welcome'` |

### 横切关注点（testing.md §4.5）

| 关注点 | 测试文件 | describe / it |
|--------|----------|---------------|
| context scrubber 单 chunk 内过滤 | `packages/app/src/channels/scrubber.test.ts` | `createScrubber > strips an inline <persistent-context> block` |
| context scrubber 跨 chunk 边界（§4.5 关键用例） | `packages/app/src/channels/scrubber.test.ts` | `createScrubber > handles tag split across 2/3+ chunks` |
| context scrubber 每实例独立状态 | `packages/app/src/channels/scrubber.test.ts` | `createScrubber > each scrubber instance has independent state` |

---

## Whole 集成测试

> 文件位置：`tests/integration/`
> 使用 faux LLM provider + stub channel，不走真实网络。
> Phase 1 实施期完善 `createHarveyApp()` 后激活（当前为 placeholder，`expect(true).toBe(true)`）。

| Case | 测试文件 | 说明 |
|------|----------|------|
| T1-1 基础对话（inbound → agent → reply + jsonl 落盘） | `tests/integration/basic-conversation.integration.test.ts` | 端到端 channel → router → agent → channel |
| T1-3 重启后 session 历史恢复 | `tests/integration/basic-conversation.integration.test.ts` | 两次 app 实例，共享 HARVEY_HOME |
| T1-10 allowFrom end-to-end | `tests/integration/basic-conversation.integration.test.ts` | alice 通过，bob 被 drop |
| T1-4 FIFO + faux setStreamDelay(500ms) | `tests/integration/fifo-queue.integration.test.ts` | 3 条消息 200ms 间隔，回复顺序不乱 |
| T1-7 队列 drop + faux setStreamDelay(5000ms) | `tests/integration/fifo-queue.integration.test.ts` | 第 11 条收到 drop 提示 |
| T1-5 /stop 中断 + 后续消息不 400 | `tests/integration/stop-abort.integration.test.ts` | faux delay 保持 turn 存活 |
| T1-6 dangling tool_use 合成 + jsonl 验证 | `tests/integration/stop-abort.integration.test.ts` | mid-tool abort → synth toolResult |
| T3-4 /new 中断 + session 重置 | `tests/integration/stop-abort.integration.test.ts` | 同 T1-5，用 /new 代替 /stop |

---

## 未自动化（需人工）

以下 case 依赖真实 Telegram / LLM / 人工判断，见 [manual-test-plan.md](./manual-test-plan.md)：

| Case | 原因 |
|------|------|
| T0-1 | 需真实 env var + Telegram bot + provider 连通性 |
| T1-1 | 端到端集成测试中 faux 覆盖逻辑，真实 LLM 回复内容需目测 |
| T1-2 | 流式输出 UX，需目视 Telegram 界面 |
| T1-3 | 逻辑已自动化；真实进程重启流程需人工跑一次 |
| T1-4 | 逻辑已自动化；真实 200ms 节奏 + Telegram 时序确认需人工 |
| T1-5/6 | 逻辑已自动化；真实 streaming abort 体验需人工 |
| T2-1/2/5/8 | 需真实 LLM 决定调用 remember / bash tool |
| T2-7（步骤1） | 需真实 LLM 调用 read_file 并返回文件内容 |
| T3-1/2 | 需真实双 peer + 双 agent 配置 |
| T3-3/5/7 | 逻辑已自动化；真实 Telegram session 操作需人工确认 |
| T4-1/2/3/4 | 需真实 LLM reflection + timing |
| T4-5 | EVAL 质量评分（人工判断，硬门槛） |
| T5-1/2/7/8/9 | 需真实 CLI 运行 + 人工确认输出格式 |
| T6-1 | 需真实 harvey start 进程启动确认不 crash |
