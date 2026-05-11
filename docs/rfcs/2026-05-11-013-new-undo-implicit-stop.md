# ADR-013：/new 和 /undo 先隐式调用 /stop，再执行 session 操作

- **日期**：2026-05-11
- **状态**：Accepted
- **涉及**：spec §6.1 Slash 命令集

## 1. 上下文

spec §6.1 对 `/new` 和 `/undo` 的描述：
- `/new`：归档当前 sessions/<peer>.jsonl → 重置 `agent.state.messages`
- `/undo`：pop 最后一对 user+assistant 消息 + 从 jsonl 删除

两个命令均**未规定 agent 正在运行中时的行为**。研究调研（2026-05-10-slash-commands §3.8）识别出：若 agent 正在流式输出期间触发 `/new` 或 `/undo`，会出现竞态：

1. **`/new` 竞态**：`agent.state.messages` 在 LLM 输出过程中被 reset，Pi 的 tool-loop 仍然操作旧 state 引用 → 可能 crash 或 turn_end 后再次写入已归档的 session
2. **`/undo` 竞态**：pop 操作与正在进行的 tool-loop 写入 `state.messages` 并发 → undo 目标消息数可能已变化；结果不可预期
3. **两个 agent_end 同时触发**：`/stop` 里已有 `isAborting` 保护，但 `/new`、`/undo` 没有等价保护 → reflection 可能被 abort 中的 turn 和新 turn 双触发

## 2. 决定

**`/new` 和 `/undo` 在执行 session 操作前，若 agent 正在运行（`isAborting === false && agent.isRunning === true`），先执行与 `/stop` 完全相同的中断逻辑（含 3s 硬杀兜底），等待 agent idle 后再继续**。

实质是：`/stop` 的逻辑提取为可复用函数 `abortCurrentRun(agent)`，`/new`、`/undo`、`/stop` 都调用它。

## 3. 实现规格

### 3.1 提取 abortCurrentRun()

```typescript
// packages/agent/src/commands/abort.ts
export async function abortCurrentRun(agent: Pi.Agent): Promise<void> {
  if (!agent.isRunning) return;           // idempotent

  agent.abort();                          // cooperative interrupt
  const killed = await Promise.race([
    agent.waitForIdle().then(() => false),
    sleep(3000).then(() => true),         // 3s hard-kill timeout
  ]);

  if (killed) {
    // hard-kill: force-destroy agent instance or reset state
    await agent.forceReset();             // Pi API TBD; escalate if not available
    log.warn('abortCurrentRun: hard-kill triggered after 3s timeout');
  }
}
```

### 3.2 /stop 命令

`/stop` 直接调用 `abortCurrentRun(agent)`，回复 `"✓ Stopped"`。行为不变，仅是实现收敛到公共函数。

### 3.3 /new 命令

```
1. abortCurrentRun(agent)    ← 新增，等待 idle
2. 归档 sessions/<peer>.jsonl → sessions/<peer>-<ts>.jsonl.bak
3. 重置 agent.state.messages = []
4. 重置 turn counter
5. 回复 "✓ New session started"
```

### 3.4 /undo 命令

```
1. abortCurrentRun(agent)    ← 新增，等待 idle
2. pop 最后一对 user+assistant 消息（若不足 1 对，回复 "Nothing to undo"）
3. 同步更新 sessions/<peer>.jsonl（重写末尾）
4. 回复 "✓ Last exchange removed"
```

### 3.5 并发保护

- `abortCurrentRun` 加 `isAborting` 检查：若 `/stop` 已在进行中，`/new`/`/undo` 等待同一个 promise，不重复发 `agent.abort()`
- PromptQueue 在 abort 进行中不出队新任务，直到 idle 恢复

## 4. 测试用例（阶段 3 验收补充）

| 场景 | 预期 |
|------|------|
| agent 空闲时触发 `/new` | 直接归档，无等待 |
| agent 流式输出时触发 `/new` | abort → 等待 idle → 归档，输出被截断 |
| agent 执行长 bash 时触发 `/new`，3s 超时 | hard-kill → 归档，log warn |
| agent 流式输出时触发 `/undo` | abort → 等待 idle → pop，无竞态 |
| `/stop` 进行中，用户再触发 `/new` | 共享同一 abort promise，不重复 abort |

## 5. 影响范围

- 新增：`packages/agent/src/commands/abort.ts`（`abortCurrentRun` 公共函数）
- 修改：`/stop`、`/new`、`/undo` handler 均改用公共函数
- 修改：spec §6.1 命令集表格（行为描述补充"先调 abort"）
