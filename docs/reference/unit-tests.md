# 单元 / Component 测试索引

> Agent 使用指南：按模块查找对应测试文件。
> 运行单个文件：`npx vitest run <file>`
> 运行全部：`npm test`

---

## packages/lib

### config
| 文件 | `packages/lib/src/config/config.test.ts` |
|------|------------------------------------------|
| 测试内容 | TypeBox schema 校验；`_reflection` 出现在 bindings → 报错；重复 agent id → 报错 |
| 对应 case | T0-2, TODO-3 |
| 状态 | ✅ 已实现并通过 |

### memory / injection-patterns
| 文件 | `packages/lib/src/memory/injection-patterns.test.ts` |
|------|------------------------------------------------------|
| 测试内容 | 5 类注入 pattern 检测；Unicode 零宽字符检测；正常内容放行 |
| 对应 case | T2-3 |
| 状态 | ✅ 已实现并通过 |

### memory / memory
| 文件 | `packages/lib/src/memory/memory.test.ts` |
|------|------------------------------------------|
| 测试内容 | `appendMemory` 写入；core vs agent scope 文件独立；`isDuplicate` 去重；`loadMemory` 容量 pct 计算；80% 注入提示；100% 截断；`buildPersistentContext` 标签格式 |
| 对应 case | T2-1, T2-2, T2-4, T2-8 |
| 状态 | ✅ 已实现并通过 |

### memory / candidate
| 文件 | `packages/lib/src/memory/candidate.test.ts` |
|------|---------------------------------------------|
| 测试内容 | `listCandidates` 解析 frontmatter；`dismissCandidate` 计数 + nextEligibleTurn + 物理删除；`promoteCandidate` agent/core scope；`evictIfNeeded` 驱逐策略（低 confidence 优先，同 confidence 按 createdAt） |
| 对应 case | T5-1, T5-3, T5-4, T5-5, T5-6, TODO-5 |
| 状态 | 待实现（Phase 5） |

### router
| 文件 | `packages/lib/src/router/router.test.ts` |
|------|------------------------------------------|
| 测试内容 | peer 精确 > accountId 精确 > channel-only 优先级；同优先级按 config 数组顺序；无匹配返回 null；`resolveAgentId` defaultAgentId 兜底（匹配/兜底/null 三路） |
| 对应 case | T3-1 |
| 状态 | ✅ 已实现并通过 |

### session / jsonl
| 文件 | `packages/lib/src/session/jsonl.test.ts` |
|------|------------------------------------------|
| 测试内容 | `appendJsonl` + `loadSession` round-trip；maxMessages 截取；rolling 跨 archive 文件加载；tombstone 过滤（1 条 / 多条 / 空 session）；tombstone parse 失败 → 移入 `.broken/`；`findOrphanToolUses` 检测未匹配 tool_use |
| 对应 case | T1-3, T1-6, T3-5, T3-6 |
| 状态 | ✅ 已实现并通过 |

### diagnose / format-error
| 文件 | `packages/lib/src/diagnose/format-error.test.ts` |
|------|--------------------------------------------------|
| 测试内容 | schema / env / path 错误格式化输出 |
| 对应 case | T0-2 |
| 状态 | ✅ 已实现并通过 |

---

## packages/agent

### tools / bash
| 文件 | `packages/agent/src/tools/bash.test.ts` |
|------|------------------------------------------|
| 测试内容 | allowlist 命中不抛；未命中 throw（错误含 allowed list）；`git status` 等多词条目；metacharacter 拒绝（`;` `$(...)` `\|`） |
| 对应 case | T2-5, T2-6 |
| 状态 | ✅ 已实现并通过 |

### tools / read-file
| 文件 | `packages/agent/src/tools/read-file.test.ts` |
|------|----------------------------------------------|
| 测试内容 | workspace 内路径通过；`/etc/passwd` 拒绝；路径遍历 `../../` 拒绝；空路径拒绝；错误含被拒绝路径 |
| 对应 case | T2-7 |
| 状态 | ✅ 已实现并通过 |

### runtime / run-turn
| 文件 | `packages/agent/src/runtime/run-turn.test.ts` |
|------|------------------------------------------------|
| 测试内容 | `runTurn` 提取 assistant 文本（单块 / 多块拼接 / 无文本 → throw）；`restoreSession` 注入历史消息；`getLastAssistantMessage` 提取末条 |
| 对应 case | T1-1, T1-3 |
| 状态 | ✅ 已实现并通过 |

### runtime / prompt-queue
| 文件 | `packages/agent/src/runtime/prompt-queue.test.ts` |
|------|---------------------------------------------------|
| 测试内容 | 消息串行入队（FIFO）；`waitForIdle()` 等待所有队列耗尽；per-peer 队列独立 |
| 对应 case | T1-4 |
| 状态 | ✅ 已实现并通过 |

### runtime / system-prompt
| 文件 | `packages/agent/src/runtime/system-prompt.test.ts` |
|------|-----------------------------------------------------|
| 测试内容 | `buildSystemPrompt` 拼接 SOUL.md 内容；AGENTS.md 内容；占位符顺序正确 |
| 对应 case | — |
| 状态 | ✅ 已实现并通过 |

### commands
| 文件 | `packages/agent/src/commands/commands.test.ts` |
|------|------------------------------------------------|
| 测试内容 | `/help` 输出命令列表；unknown command 精确措辞；`/stop` 调 abortCurrentRun + 回复；`/new` abort 先于 rename + 归档 jsonl + 回复；`/undo` 追加 tombstone / 空 session "Nothing to undo"；`/rename` 重命名文件；abort 顺序验证 |
| 对应 case | T1-5, T1-8, T1-9, T3-3, T3-4, T3-5, T3-6, T3-7 |
| 状态 | ✅ 已实现并通过 |

### commands / registry
| 文件 | `packages/agent/src/commands/registry.test.ts` |
|------|------------------------------------------------|
| 测试内容 | `parse()` 基本解析（有/无 args，大小写）；边界 case（裸 `/`、非 slash 前缀、args 内部空格）；`find()` 大小写不敏感；`list()` 返回全部注册命令 |
| 对应 case | — |
| 状态 | ✅ 已实现并通过 |

### reflection
| 文件 | `packages/agent/src/reflection/reflection.test.ts` |
|------|-----------------------------------------------------|
| 测试内容 | queue concurrency=1；`isAborting=true` 丢弃任务；`isAborting=false` 正常执行；同 sessionId 新任务替换旧任务（dedup）；连续 5 次失败触发 `onFailure`；成功后重置失败计数 |
| 对应 case | T4-3, T4-4 |
| 状态 | 待实现（Phase 4） |

---

## packages/app

### bin / harvey
| 文件 | `packages/app/src/bin/harvey.test.ts` |
|------|---------------------------------------|
| 测试内容 | `--help` / `-h` / 无参数输出 usage；unknown subcommand exit 2；未实现子命令 exit 2；`doctor` exit 0 |
| 对应 case | — |
| 状态 | ✅ 已实现并通过 |

### diagnose / doctor
| 文件 | `packages/app/src/diagnose/doctor.test.ts` |
|------|---------------------------------------------|
| 测试内容 | node 版本输出格式；5 行检查项全部存在；node ≥ 20 不调 process.exit |
| 对应 case | T0-1 |
| 状态 | ✅ 已实现并通过 |

### channels / scrubber
| 文件 | `packages/app/src/channels/scrubber.test.ts` |
|------|----------------------------------------------|
| 测试内容 | 单 chunk 过滤；跨 chunk 边界（2 个 / 3+ 个 chunk）；开标签分割；关标签分割；前置文本保留；多 block；不过滤其他标签；实例状态独立 |
| 对应 case | testing.md §4.5 |
| 状态 | ✅ 已实现并通过 |

### channels / telegram
| 文件 | `packages/app/src/channels/telegram.test.ts` |
|------|----------------------------------------------|
| 测试内容 | allowFrom 过滤（drop + 日志）；allowFrom 命中（onMessage 调用）；队列 > 10 返回 drop 提示；FIFO 入队顺序验证 |
| 对应 case | T1-4, T1-7, T1-10 |
| 状态 | ✅ 已实现并通过 |

### channels / stubs
| 文件 | `packages/app/src/channels/stub.test.ts` |
|------|------------------------------------------|
| 测试内容 | Discord / Feishu stub 构造不抛；`start()` 抛 `"not implemented; PR welcome"` |
| 对应 case | T6-2 |
| 状态 | 待实现（Phase 6） |

### bin / memory
| 文件 | `packages/app/src/bin/memory.test.ts` |
|------|---------------------------------------|
| 测试内容 | `harvey memory list`（空 / 有内容）；`harvey memory show`（命中 / 不存在）；`harvey memory promote --scope agent`（写 MEMORY.md + 删 candidate）；`harvey memory promote --scope core`；`harvey memory add --scope agent/core`；`harvey memory reset-eligibility --agent`（重置 nextEligibleTurn） |
| 对应 case | T5-1, T5-2, T5-3, T5-4, T5-7, T5-9 |
| 运行 | `npx vitest run packages/app/src/bin/memory.test.ts` |
| 状态 | 待实现（Phase 5 接 memory CLI 后激活） |

**包含的测试场景：**
- `list`：pending/ 为空 → "No pending candidates"；有 candidate → 显示 id 前 8 位、type、conf、dismissed=N、text
- `show <prefix>`：精确显示 frontmatter + body；未知 prefix → 非零退出
- `promote <prefix> --scope agent`：body 追加到 agent MEMORY.md；candidate 文件删除
- `promote <prefix> --scope core`：body 追加到 core MEMORY.md；candidate 文件删除
- `add --scope agent/core <text>`：text 写入对应 MEMORY.md
- `reset-eligibility --agent <id>`：修改所有 candidate 的 nextEligibleTurn；无 candidate 时优雅退出
