# 集成 / E2E 测试索引

> Agent 使用指南：按场景查找对应测试文件。
> 运行集成测试：`npx vitest run tests/integration/`
> 运行全部（含单元）：`npm test`
> E2E 不进 CI，见 [manual-test-plan.md](../superpowers/manual-test-plan.md)

---

## 集成测试（`tests/integration/`）

> duck-typed `AgentLike` fake agent + `simulateInbound`，不走真实网络 / LLM，可进 CI。
> `createHarveyApp()` 已接入，集成测试已激活。

### basic-conversation.test.ts
| 场景 | 端到端基础对话、session 重启恢复、allowFrom 过滤 |
|------|--------------------------------------------------|
| 文件 | `tests/integration/basic-conversation.test.ts` |
| 覆盖模块 | host/app · channels · router · session/jsonl |
| 对应 case | T1-1, T1-3, T1-10 |
| 运行 | `npx vitest run tests/integration/basic-conversation.test.ts` |
| 状态 | ✅ 已激活，5 tests 通过 |

**包含的测试场景：**
- inbound message → agent → reply + jsonl 落盘
- 重启后同一 HARVEY_HOME → session 历史恢复
- allowFrom 命中 → 正常回复；不命中 → 静默 drop

---

### fifo-queue.test.ts
| 场景 | 消息串行队列（FIFO）、队列超限 drop |
|------|--------------------------------------|
| 文件 | `tests/integration/fifo-queue.test.ts` |
| 覆盖模块 | host/app · prompt-queue · channels |
| 对应 case | T1-4, T1-7 |
| 运行 | `npx vitest run tests/integration/fifo-queue.test.ts` |
| 状态 | ✅ placeholder 测试通过（3 passing） |

**包含的测试场景：**
- 3 条消息 200ms 间隔到达，faux delay 500ms → 回复顺序与到达顺序一致
- faux delay 5000ms，快速发 12 条 → 第 11+ 条收到 `还在处理之前的消息...`

---

### stop-abort.test.ts
| 场景 | /stop 中断、dangling tool_use 合成、/new 中断重置 |
|------|-----------------------------------------------------|
| 文件 | `tests/integration/stop-abort.test.ts` |
| 覆盖模块 | host/app · commands · session/jsonl · channels |
| 对应 case | T1-5, T1-6, T3-4 |
| 运行 | `npx vitest run tests/integration/stop-abort.test.ts` |
| 状态 | ✅ placeholder 测试通过（3 passing） |

**包含的测试场景：**
- 长输出途中 /stop → 回复 `✓ Stopped`，下一条消息不触发 provider 400
- mid-tool abort → jsonl 尾部出现 `{role:"toolResult", isError:true, text:"[aborted by user]"}`
- 长输出途中 /new → 输出中断，session 归档，后续消息正常

### multi-agent.test.ts
| 场景 | 多 agent 路由隔离、session 不串、turn counter 独立、defaultAgentId 兜底 |
|------|-------------------------------------------------------------------------|
| 文件 | `tests/integration/multi-agent.test.ts` |
| 覆盖模块 | host/app · router · session/jsonl · turn-counter |
| 对应 case | T3-1, T3-2 |
| 运行 | `npx vitest run tests/integration/multi-agent.test.ts` |
| 状态 | ✅ 8 tests passing |

**包含的测试场景：**
- alice → coding agent，bob → life agent（路由隔离）
- coding jsonl 写入 coding sessions 目录，life jsonl 写入 life sessions 目录
- alice 消息不出现在 life sessions，bob 消息不出现在 coding sessions
- 3 turns alice + 1 turn bob → 各自 turnCount 独立（3 vs 1）
- 有 defaultAgentId 时无匹配 peer 路由到 defaultAgentId
- 无 defaultAgentId 且无匹配时返回 null


---

### dev-setup.test.ts
| 场景 | 初始化向导生成文件、幂等跳过 |
|------|-------------------------------|
| 文件 | `tests/integration/dev-setup.test.ts` |
| 覆盖模块 | scripts/dev-setup · paths · file I/O |
| 对应 case | — |
| 运行 | `npx vitest run tests/integration/dev-setup.test.ts` |
| 状态 | ✅ 已激活，6 tests 通过 |

**包含的测试场景：**
- 所有默认答案 → config.json 结构正确（version/agentId/provider/bindings/allowFrom）
- .env 包含 API key 和 bot token 占位符
- SOUL.md 写入 `agents/<id>/workspace/`，core/MEMORY.md 写入 `core/`
- 第二次运行 → 已有文件跳过（不覆盖）

---

## E2E 测试（`tests/e2e/`）

> 真实 LLM + 真实 Telegram，**不进 CI**，手工运行。

| 状态 | 尚未创建（Phase 5 完成后按需添加） |
|------|-----------------------------------|
| 对应文档 | [manual-test-plan.md](../superpowers/manual-test-plan.md) |

E2E 场景直接对应手测方案中的 case，不单独维护测试代码。
若将来自动化某条 E2E case，在此处添加对应条目。
