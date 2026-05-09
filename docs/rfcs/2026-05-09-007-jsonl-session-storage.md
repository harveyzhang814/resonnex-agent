# ADR-007：jsonl 而非 SQLite 做 session 持久化

- **日期**：2026-05-09
- **状态**：Accepted

## 1. 上下文

每轮 agent_end 后要持久化整个 message 数组。重启时按 sessionId 加载最近 K 条还原 `agent.state.messages`。选什么存储格式？

## 2. 选项

### A. jsonl 文件（**采纳**）

- 每行一条 message JSON
- append-only 写入
- 路径 `agents/<id>/sessions/<peer>.jsonl`

### B. SQLite（含 FTS5）

- 单表 `messages(sessionId, role, content, timestamp, ...)`
- FTS5 索引支持跨会话搜索
- 单 db 文件 `agents/<id>/sessions.db`

### C. JSON 文件（每 session 一个 .json，整体覆写）

- 重启加载 = 读整个文件 parse
- 每轮都覆写整个文件

## 3. 决定：选 A

理由：

1. **个人量级简单可读**：`tail`、`grep`、`jq` 都能直接用
2. **append-only 写入对 crash 友好**：进程突然挂了，最坏丢一条没写完的行
3. **不需要 ORM / schema 迁移**：jsonl 自身就是结构
4. **重启加载逻辑简单**：tail K 行 → JSON.parse 每行 → restore
5. **rolling 容易**：文件 ≥ 1000 行 → rename 到 `<peer>.<n>.jsonl`，不需要 DB 分表
6. **SQLite 的真正优势是查询**（FTS5、JOIN、index）；MVP 不查，留 v0.3+ 机制 4 时再加 SQLite **加在 jsonl 之上**作为索引

## 4. 拒绝 B 的具体理由

| 维度 | jsonl | SQLite |
|---|---|---|
| MVP 价值 | 满足 100% 需求 | 多余功能（查询） |
| 学习曲线 | 0 | 需要 better-sqlite3 + schema |
| 调试 | `cat / tail / jq` | 要起 sqlite shell |
| 跨平台原生模块 | 无 | better-sqlite3 是原生模块，arm64/macOS 偶有装机问题 |
| 备份 | git diff 看得懂 | 要 `.dump` 才能 diff |
| 损坏恢复 | 行级隔离，1 行坏不影响其他 | 整个 db 损坏要 backup 恢复 |
| 体积 | 略大（JSON 文本 vs 二进制） | 小 |

体积差对个人量级（几 MB）忽略不计。

## 5. 拒绝 C 的具体理由

JSON 整文件覆写 = 每轮都要把全部 message 序列化写一遍。1000 条 message 的 session 每轮写 ~100KB+，无收益。jsonl append 只写本轮新增 ~1-5KB。

## 6. 后果

### 6.1 实现细节

| 维度 | 决定 |
|---|---|
| 写入 | `proper-lockfile` 保护 + `appendFileSync` |
| Rolling | 单文件 > `maxLinesPerFile`（默认 1000）→ rename `<peer>.<n>.jsonl` |
| 加载 | 反向遍历 archive：先读 `<peer>.jsonl` 到尾，不够 K 条再读 `.1.jsonl`、`.2.jsonl`... |
| /undo | rewrite 当前 jsonl 文件，砍尾部 N 行（同样在锁里） |
| 损坏 | 单行 parse 失败 = skip 这条，warn log；不阻断 |

### 6.2 限制

- **跨会话搜索**没有索引：`harvey memory search` 用 grep 仅搜 MEMORY.md（已 promoted 的）。完整 sessions 搜索留 v0.3+ 机制 4
- **超长 message** 单行：1 个 message 含 toolResult 多 chunk 时可能上 KB。append 不是原子（POSIX 仅 < PIPE_BUF ≈ 4KB 原子）→ 必须显式锁

### 6.3 不变量

- jsonl 写入永远只来自 `state.messages`（pre-transformContext，[ADR-009](2026-05-09-009-static-system-prompt-dynamic-memory.md)）
- 重启 reload 后 `agent.state.messages` 是 jsonl 内容的子集（最近 K 条）
- 锁失败 throw 让上层处理，不静默忽略

## 7. 何时重审

任一信号触发：

- 实施机制 4（跨会话 FTS）→ 加 SQLite 作为**索引层**（jsonl 仍是源）
- 单文件 size > 数十 MB 或加载时间 > 1s → 评估二级索引或更激进 rolling
- 多 session 总数 > 100 个 → 评估目录组织（按月分目录之类）

## 8. 关联决策

- [架构 §5](../explanation/architecture.md#5-session-持久化)
- [架构 §3.6](../explanation/architecture.md#36-session-持久化)
