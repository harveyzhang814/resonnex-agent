# 人工端到端测试方案 — harvey-agent MVP

- 文档类型：测试方案
- 适用版本：v0.1 MVP（P0-P6）
- 测试环境：本机 macOS，真实 Telegram bot，真实 LLM provider
- 前置条件：完成 `harvey doctor` 验证（所有检查项 OK）

> **已自动化（跳过人工）：** T0-2, T1-8, T1-9, T2-3, T2-4, T2-6, T3-6, T5-5, T5-6, T6-2
> 对应测试文件见 `packages/*/src/**/*.test.ts`，`npm test` 覆盖。
>
> **集成测试覆盖（placeholder，Phase 1 接 createHarveyApp 后自动验证）：** T1-1, T1-3, T1-4, T1-5, T1-6, T1-7, T1-10, T3-4
>
> **单元测试覆盖（commands/reflection 逻辑层已验证，此处仅需 E2E 验证）：** T3-3, T3-5, T3-7, T4-3, T4-4
>
> **CLI 测试覆盖（`packages/app/src/bin/memory.test.ts`，Phase 5 前激活）：** T5-1, T5-2, T5-3, T5-4, T5-7, T5-9

---

## 环境准备（所有阶段通用）

```bash
# 环境变量（按实际 provider 填）
# 推荐写入 ~/.harvey-agent/.env，harvey 启动时自动加载（无需每次 export）：
#   MINIMAX_API_KEY=...        # 或 ANTHROPIC_API_KEY / OPENAI_API_KEY
#   TELEGRAM_BOT_TOKEN=...
# shell 里 export 的同名变量优先级更高，可临时覆盖 .env 的值。

# 验证环境
cd ~/Projects/harvey-agent
npx tsx packages/app/src/bin/harvey.ts doctor
# 期望：所有检查项显示 OK，无 FAIL

# 前台启动
npx tsx packages/app/src/bin/harvey.ts start
```

测试过程中用一个终端保持 `harvey start` 运行，另开终端执行辅助命令。
日志实时观察：`tail -f ~/.harvey-agent/logs/host.log`

---

## Phase 0 — 脚手架

### T0-1 harvey doctor 全量验证

**步骤：**
1. 确保 `config.json` 存在且格式正确
2. 运行 `npx tsx packages/app/src/bin/harvey.ts doctor`

**期望结果：**
```
node:        v20.x.x  OK
config:      OK (typebox passed)
env:         MINIMAX_API_KEY  OK
             TELEGRAM_BOT_TOKEN  OK
telegram:    bot @your_bot OK
provider:    minimax models accessible OK
paths:       ~/.harvey-agent/ writable OK
```
所有行均为 OK，无 FAIL / WARN。

---

## Phase 1 — 单 Agent + Telegram

### T1-1 基础对话

> **自动化覆盖：** `tests/integration/basic-conversation.test.ts`（T1-1）— 此处仅在真实 Telegram 上验证一次

**步骤：**
1. `harvey start`，等待日志出现 `channel: telegram polling started`
2. Telegram 向 bot 发送 `你好`

**期望结果：**
- bot 在 30s 内回复（内容合理即可）
- `~/.harvey-agent/agents/<id>/sessions/<peer>.jsonl` 新增两条记录（user + assistant）
- `host.log` 无 ERROR

### T1-2 流式输出可见

**步骤：**
1. 发送 `请写一段 100 字的短文`

**期望结果：**
- Telegram 界面能看到回复逐字出现（不是等全部生成后一次性显示）
- 不出现超时或空回复

### T1-3 Session 重启恢复

> **自动化覆盖：** `tests/integration/basic-conversation.test.ts`（T1-3）— 此处仅在真实环境验证一次

**步骤：**
1. 发送 `记住我叫小明`（bot 回复确认）
2. 停止进程（Ctrl+C）
3. 重新 `harvey start`
4. 发送 `我叫什么？`

**期望结果：**
- bot 能回答"小明"（session 历史已从 jsonl 恢复，无需用 memory 系统）
- 重启日志中出现 `session loaded: X messages`

### T1-4 FIFO 串行（快速连发）

> **自动化覆盖：** `tests/integration/fifo-queue.test.ts`（T1-4）— 此处仅在真实环境验证一次

**步骤：**
1. 快速连发 3 条消息（间隔约 200ms）：
   - `第一条`
   - `第二条`
   - `第三条`

**期望结果：**
- bot 依次回复，顺序不乱（第一条回复先于第二条，第二条先于第三条）
- 不丢消息
- `host.log` 可见队列排队日志

### T1-5 `/stop` 中断

> **自动化覆盖：** `tests/integration/stop-abort.test.ts`（T1-5）— 此处仅在真实环境验证一次

**步骤：**
1. 发送 `请写一篇 1000 字的文章`（触发长输出）
2. 在输出过程中发送 `/stop`

**期望结果：**
- 输出立即中断，bot 回复 `✓ Stopped`
- **紧接着发送 `你好`**（关键验证）：bot 正常回复，不出现 provider 400 错误
- `host.log` 无 `toolUse without toolResult` 类错误

### T1-6 `/stop` 后 dangling tool_use 清理

> **自动化覆盖：** `tests/integration/stop-abort.test.ts`（T1-6）— 此处仅在真实环境验证一次

**步骤：**
1. 发送 `请用 read_file 读取 SOUL.md，然后再用 bash 执行 ls`（触发多工具调用）
2. 在第一个工具调用返回后、第二个开始前（或中途）发 `/stop`
3. 等 bot 回复 `✓ Stopped`
4. 发送 `你好`

**期望结果：**
- 步骤 4 的 `你好` 得到正常回复（无 400 错误）
- `sessions/<peer>.jsonl` 尾部出现合成的 `{role:"toolResult", isError:true}` 记录

### T1-7 连发超过上限（队列 drop）

> **自动化覆盖：** `tests/integration/fifo-queue.test.ts`（T1-7）— 此处仅在真实环境验证一次

**步骤：**
1. 快速发送 12 条消息（超过队列上限 10）

**期望结果：**
- 第 11、12 条收到回复 `还在处理之前的消息...`（或类似提示）
- 前 10 条正常按序处理

### T1-10 allowFrom 白名单过滤

> **自动化覆盖：** `tests/integration/basic-conversation.test.ts`（T1-10）— 此处仅在真实环境验证一次

**步骤：**
1. 用另一个 Telegram 账号（不在 `allowFrom` 里）向 bot 发消息

**期望结果：**
- bot 无回复
- `channel.log` 出现 `peer not in allowFrom, dropping` 类日志

---

## Phase 2 — 双层 Memory + Tools

### T2-1 remember 同会话立即生效

**步骤：**
1. 发送 `记住我喜欢深色主题`
2. **同一会话** 立即发送 `我有什么偏好？`（不重启进程）

**期望结果：**
- 步骤 2 的回复提到"深色主题"
- `agents/<id>/workspace/MEMORY.md` 新增一行 `用户喜欢深色主题`（或类似）
- **不**需要重启即可生效（验证 transformContext 每轮重读）

### T2-2 core vs agent scope

**步骤：**
1. 发送 `把"我叫张三"存到 core memory`
2. 查看 `~/.harvey-agent/core/MEMORY.md`
3. 发送 `把"我偏好简洁回答"存到当前 agent memory`
4. 查看 `~/.harvey-agent/agents/<id>/workspace/MEMORY.md`

**期望结果：**
- 步骤 2：`core/MEMORY.md` 包含"张三"相关内容
- 步骤 4：agent `MEMORY.md` 包含"简洁回答"相关内容
- 两个文件内容不互混

### T2-5 bash allowlist 命中

**步骤：**
1. 发送 `用 bash 执行 ls` （`ls` 在 allowlist 里）

**期望结果：**
- bot 回复当前目录文件列表（验证实际执行并返回 stdout）

### T2-7 read_file workspace 白名单（仅步骤 1）

> 步骤 2（`/etc/passwd` 路径拒绝）已由 `read-file.test.ts` 覆盖，此处只验证合法读取。

**步骤：**
1. 发送 `读取 SOUL.md`（workspace 内合法路径）

**期望结果：**
- bot 回复 SOUL.md 的实际内容

### T2-8 memory 容量属性注入（ADR-011）

**步骤：**
1. 往 `MEMORY.md` 手动写入大量内容直到 > 80% cap（默认 26214 字节）
2. 发送任意消息

**期望结果：**
- bot 的上下文中包含 `pct="xx"` 属性（可让 bot 说"你的 memory 使用率是多少"来验证）
- 接近或超过 80% 时 bot 能感知到容量压力提示

---

## Phase 3 — 多 Agent + Router

### T3-1 多 agent 路由不串

**前置：** config 配置两个 agent（`coding` / `life`），两个 Telegram peer 各绑一个

**步骤：**
1. peer-A 发送 `我叫 Alice`（路由到 coding agent）
2. peer-B 发送 `我叫 Bob`（路由到 life agent）
3. peer-A 发送 `我叫什么？`
4. peer-B 发送 `我叫什么？`

**期望结果：**
- 步骤 3：回复 `Alice`
- 步骤 4：回复 `Bob`
- 两个 agent 的 `sessions/` 目录各自独立，互不干扰

### T3-2 per-(agentId, peer) turn counter 独立

**步骤：**
1. peer-A 发 5 条消息
2. peer-B 发 2 条消息
3. 查看各自 `<peer>.meta.json` 的 `turnCount`

**期望结果：**
- peer-A 的 meta.json：`turnCount = 5`
- peer-B 的 meta.json：`turnCount = 2`

### T3-3 `/new` 新建会话

> **自动化覆盖：** `packages/agent/src/commands/commands.test.ts`（T3-3）— 此处验证真实 Telegram 端到端效果

**步骤：**
1. 和 bot 聊几轮（如告知姓名）
2. 发送 `/new`
3. 发送 `我叫什么？`

**期望结果：**
- bot 回复 `✓ New session started`
- 步骤 3 回复"不知道"（新会话无历史）
- 旧 `<peer>.jsonl` 被 rename 归档，新 `<peer>.jsonl` 为空

### T3-4 `/new` 在 agent 运行时中断

> **自动化覆盖：** `tests/integration/stop-abort.test.ts`（T3-4）— 此处仅在真实环境验证一次

**步骤：**
1. 发送 `写一篇 500 字文章`（触发长输出）
2. 在输出过程中发 `/new`

**期望结果：**
- 输出中断，bot 回复 `✓ New session started`
- 后续发消息正常（无 provider 400）

### T3-5 `/undo` 撤销最后一轮

> **自动化覆盖：** `packages/agent/src/commands/commands.test.ts` + `packages/lib/src/session/jsonl.test.ts`（T3-5）— 此处验证真实 Telegram 端到端效果

**步骤：**
1. 发送 `今天天气不错`（bot 回复）
2. 发送 `/undo`
3. 查看 `sessions/<peer>.jsonl`

**期望结果：**
- bot 回复 `✓ Last exchange removed`
- jsonl 中出现 tombstone 记录 `{role:"tombstone", pairsToRemove:1,...}`
- 发送 `你还记得我说什么了吗？` → bot 不知道"天气"那轮内容

### T3-7 `/rename` 重命名 session

> **自动化覆盖：** `packages/agent/src/commands/commands.test.ts`（T3-7）— 此处验证真实文件系统效果

**步骤：**
1. 发送 `/rename work-2026`

**期望结果：**
- `sessions/` 目录下 `<peer>.jsonl` 被 rename 为 `work-2026.jsonl`
- bot 回复确认（或静默成功）

---

## Phase 4 — 异步反思

### T4-1 反思产出 candidate

**步骤：**
1. 进行 3-5 轮完整对话（包含有价值信息，如工作内容、偏好、失败经历）
2. 每轮结束后等待 10-15 秒
3. 检查 `~/.harvey-agent/agents/<id>/pending/`

**期望结果：**
- `pending/` 目录出现 `<sessionId>-<ts>.md` 文件
- 文件 frontmatter 包含：`id`, `text`, `type`, `confidence`, `scope`, `scopeReason`, `createdAt`
- `text` 内容真实反映对话内容（不是 LLM 编造的）
- `type` 分类合理（fact / preference / failure）

### T4-2 反思不重复已有 MEMORY

**步骤：**
1. 在 `MEMORY.md` 里手动写入 `用户偏好简洁回答`
2. 在对话中多次提及"我喜欢简洁"
3. 检查新产出的 candidates

**期望结果：**
- 没有 candidate 的 text 与已有 MEMORY 内容完全重复
  （reflection-agent 会 search_memory 检查后决定不写重复内容）

### T4-3 反思失败通知

> **自动化覆盖（逻辑层）：** `packages/agent/src/reflection/reflection.test.ts`（T4-3）— 此处验证 Telegram 通知实际送达

**步骤：**
1. 故意配置一个错误的 reflection provider api key
2. 进行几轮对话
3. 等待连续 5 次反思失败

**期望结果：**
- Telegram 收到主动通知：`[harvey] reflection failed 5x in a row — check provider config`
- `reflection.log` 记录失败详情
- **主对话仍然正常**（反思失败不影响对话）

### T4-4 `/stop` 后反思不触发

> **自动化覆盖（逻辑层）：** `packages/agent/src/reflection/reflection.test.ts`（T4-4）— 此处验证真实 pending/ 无新增

**步骤：**
1. 发 `/stop` 中断一个正在运行的 turn
2. 等待 15 秒
3. 检查 `pending/` 目录

**期望结果：**
- `pending/` 没有新增 candidate（isAborting 门控生效）

### T4-5 EVAL 质量门槛（Phase 4 硬门槛，进 Phase 5 前必做）

**步骤：**
1. 进行 ≥ 20 次完整对话（短闲聊 / 工具调用 / 长任务 / 含"记住 X" 各 ≥ 5 次）
2. 不主动 curate，让 candidates 自然累积到 `pending/`
3. 对每个 candidate 按 4 维度人工评分（每维 0-1）：
   - **准确性**：text 在对话中能找到原文
   - **类型正确**：fact / preference / failure 分类准确
   - **字数合规**：text ≤ 80 字
   - **非冗余**：与已有 MEMORY.md 无重复

**期望结果：**
- 4 维度平均分 ≥ 0.8
- 评分记录写入 `docs/superpowers/eval/2026-MM-DD-reflection-v1.md`
- **未达标：迭代反思 prompt → 再跑 10+ 对话 → 重评，直到通过**

---

## Phase 5 — Memory Nudge + CLI

### T5-1 `harvey memory list`

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-1）— 此处验证真实 pending/ 数据的输出格式

**步骤：**
1. 确保 `pending/` 已有若干 candidate（来自 Phase 4）
2. 运行 `npx tsx packages/app/src/bin/harvey.ts memory list`

**期望结果：**
```
[1] a1b2c3d4  fact (conf=0.92, dismissed=0)  用户是 TypeScript 开发者
[2] e5f6g7h8  preference (conf=0.85, dismissed=0)  用户偏好简洁回答
...
```
- 每行显示：序号、uuid 前 8 位、type、confidence、dismissCount、text
- 无内容时提示 `No pending candidates`

### T5-2 `harvey memory show`

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-2）— 此处验证真实 candidate 的显示

**步骤：**
1. 取 T5-1 列表中第一条的 id 前缀（如 `a1b2c3d4`）
2. 运行 `harvey memory show a1b2c3d4`

**期望结果：**
- 显示完整 frontmatter + body
- 包含 `scope`、`scopeReason`、`createdAt`、`sourceSessionId` 等全部字段

### T5-3 `harvey memory promote` → agent scope

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-3）— 此处验证真实文件系统变更

**步骤：**
1. 运行 `harvey memory promote a1b2c3d4 --scope agent`
2. 检查 `agents/<id>/workspace/MEMORY.md`
3. 运行 `harvey memory list` 确认已移除

**期望结果：**
- `MEMORY.md` 末尾新增该 candidate 的 body 文本
- `pending/` 中该 candidate 文件**已删除**
- `harvey memory list` 不再显示该条

### T5-4 `harvey memory promote` → core scope

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-4）— 此处验证真实文件系统变更

**步骤：**
1. 取另一条 candidate，运行 `harvey memory promote <id> --scope core`
2. 检查 `core/MEMORY.md`

**期望结果：**
- `core/MEMORY.md` 新增该条内容
- `pending/` 对应文件删除

### T5-7 `harvey memory add`

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-7）— 此处验证真实文件写入后 agent 感知

**步骤：**
1. 运行 `harvey memory add --scope agent "用户习惯在深夜工作"`
2. 查看 agent MEMORY.md

**期望结果：**
- `MEMORY.md` 新增该条内容
- 下次对话中 bot 能感知这条记忆

### T5-8 promote 后下一轮 agent 立即感知

**步骤：**
1. promote 一条 candidate 到 agent MEMORY.md
2. 不重启进程，直接发消息 `你对我有哪些了解？`

**期望结果：**
- bot 回复包含刚 promote 的内容（transformContext 每轮重读文件，无需重启）

### T5-9 `harvey memory reset-eligibility`（v0.2 预备步骤）

> **自动化覆盖：** `packages/app/src/bin/memory.test.ts`（T5-9）— 此处验证真实文件变更

**步骤：**
1. 运行 `harvey memory reset-eligibility --agent coding`
2. 检查 `pending/` 下各 candidate 的 `nextEligibleTurn`

**期望结果：**
- 所有 candidate 的 `nextEligibleTurn = currentTurn + nudgeIntervalTurns`（分散重置）
- 命令执行完无报错

---

## Phase 6 — Discord/飞书 Stub

### T6-1 stub channel 启动不 crash

**步骤：**
1. 在 config 中添加 discord channel 配置（stub）
2. `harvey start`

**期望结果：**
- 进程正常启动，日志出现 `channel: discord stub loaded`（或类似）
- 不因 stub 未实现而 crash

---

## MVP 全量 DoD 验收

以下 7 条需在 Phase 5 完成后全部通过：

| # | DoD | 验收步骤 | 期望结果 |
|---|---|---|---|
| 1 | ≥2 agent，2 peer 路由不串 | T3-1 | peer-A 知道 Alice，peer-B 知道 Bob |
| 2 | "记住 X" → 下次新会话可见 | T2-1 + 重启验证 | 重启后 `/new` 新会话，但 MEMORY.md 已有，下一轮 transformContext 注入 |
| 3 | pending/ 出现 candidate，CLI 管理闭环 | T4-1 + T5-1/3 | list 看到 → promote 入 MEMORY |
| 4 | 重启 session 历史恢复 | T1-3 | 重启后 bot 仍知道对话内容 |
| 5 | `/stop` 后新消息不撞 provider 400 | T1-5/6 | `/stop` 后立发一条，正常回复 |
| 6 | 模拟 LLM 失败，channel 不卡 | 修改 provider 为无效 key → 发消息 | bot 回复错误提示，不挂起 |
| 7 | 3 条 200ms 间隔消息 FIFO 处理 | T1-4 | 3 条按序回复，无乱序 |

---

## 常见问题排查

| 现象 | 检查位置 | 可能原因 |
|---|---|---|
| bot 无响应 | `channel.log` | allowFrom 未包含你的 tg id |
| provider 400 | `host.log` | dangling tool_use 未清理，试 `/new` |
| pending/ 一直为空 | `reflection.log` | reflection provider 配置错误 |
| MEMORY.md 写入失败 | `memory.log` | 磁盘满 / lockfile 冲突 |
| `harvey doctor` config FAIL | 终端输出 | typebox schema 不匹配，看 expected/actual |
