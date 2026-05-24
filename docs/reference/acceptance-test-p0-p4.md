# P0-P4 功能验收测试方案（人工部分）

- 文档类型：验收测试（**仅人工执行 case**；自动化 case 已从本文移除）
- 适用版本：v0.1 MVP staging 分支
- 测试日期：____________
- 测试者：____________
- 测试环境：macOS + `harvey chat`（本地终端）+ 真实 MiniMax provider（Telegram 为可选旁路验证）

---

## 阅读须知

### 自动化覆盖原则

**已被 `npm test` 强覆盖的 case 不在本文出现。**  
本文只保留两类 case：

| 类型 | 说明 |
|---|---|
| `[仅人工]` | 无法自动化（需真实 LLM 质量判断 / 需观察 Telegram UI）|
| `[弱自动化]` | 有结构性自动测试（`npm test` 覆盖不变量），但 **LLM 回复质量** 和 **端到端用户体验** 仍需人工确认 |

完整自动化覆盖映射见文末 [附录 D：自动化覆盖索引](#附录-d自动化覆盖索引)。

### 评分方式

每个 Case 最终记 **PASS / FAIL / SKIP**。  
SKIP 仅用于：前置条件无法满足（如无第二个 Telegram 账号），须在备注栏说明。  
阶段验收：该阶段所有必须 case 均 PASS，方可在实施计划中将该阶段标记 ✅。

### 计时提示

本文仅含人工 case，完整跑完预计 **2-2.5 小时**（主要耗时在 P4-EVAL 20 轮对话）。

---

## 第一部分：环境准备

> 每次执行测试前必须完整走一遍此节。

### E-1 启动本地终端对话（主路径）

**步骤：**

```bash
cd ~/Projects/harvey-agent
npx tsx packages/app/src/bin/harvey.ts chat
```

出现以下提示即就绪：
```
harvey chat — agent: <agentId>  session: stdio:<timestamp>
Type your message and press Enter. /help for commands. Ctrl+C to exit.
```

**验收：** 终端显示 `you> ` 提示符，等待输入。

---

### E-1b 【可选】获取 Telegram Bot Token（仅 Telegram 旁路验证需要）

仅当你需要验证 Telegram channel 也正常工作时执行此节。主路径测试（P1-P4）均通过 `harvey chat` 完成，无需 Telegram。

1. 打开 Telegram，搜索 `@BotFather`
2. 发送 `/newbot`，按提示填写 bot 名称和用户名
3. BotFather 返回一串 `bot token`，格式为 `1234567890:AAF...`，复制保存
4. 打开 Telegram，搜索 `@userinfobot`，发送任意消息
5. bot 回复你的 `id`（纯数字），记下来，格式为 `tg:<数字>`（例如 `tg:123456789`）

**记录：**
```
BOT_TOKEN = <你的 bot token>
MY_TG_ID  = tg:<你的 telegram id>
```

---

### E-2 安装项目依赖

```bash
cd ~/Projects/harvey-agent
git branch   # 确认在 staging 分支

npm install  # 首次安装或依赖有更新时执行

# 验证全部测试通过
npm test
# 期望末行：Test Files  37 passed (37)   Tests  264 passed (264)
```

**期望：** 所有测试绿，无 FAIL。

---

### E-3 运行交互式安装向导

项目内置 `scripts/dev-setup.ts`，一条命令完成所有初始化工作：创建 `~/.harvey-agent/` 目录结构、生成 `config.json`、生成 `~/.harvey-agent/.env` 密钥模板。

**运行安装向导：**

```bash
cd ~/Projects/harvey-agent
npx tsx scripts/dev-setup.ts
```

向导会依次询问（终端支持方向键时可上下选择，非 TTY 时用数字）：

| 问题 | 示例输入 | 说明 |
|---|---|---|
| Agent ID | `mybot` | 你的 agent 名称，按 Enter 用默认值 `harvey` |
| LLM provider | 方向键选 `minimax` | 默认第一项 |
| API key env var | `MINIMAX_API_KEY` | 按 Enter 接受默认值 |
| API key value | `<你的 key>` | 用于拉取真实 model 列表；跳过则用内置列表 |
| Model | 方向键选 `MiniMax-M2.7` | |
| Telegram bot token env | `TELEGRAM_BOT_TOKEN` | 【可选，harvey chat 无需填写】按 Enter 跳过 |
| Telegram peer IDs | `tg:<你的ID>` | 【可选】如需 Telegram 路由，填入 E-1b 记录的 ID |

**向导完成后自动：**
- 创建 `~/.harvey-agent/{agents/mybot/workspace,sessions,pending,logs,core}` 等目录
- 写入 `~/.harvey-agent/config.json`
- 写入 `~/.harvey-agent/.env`（内含占位符，下一步填入真实值）
- 自动运行一次 `harvey doctor` 预检

**若目录已存在**（非首次运行），向导会跳过已有文件（`skipped ... (already exists)`），安全重跑。

---

### E-4 填写 .env 密钥文件

向导生成的 `~/.harvey-agent/.env` 中包含占位符，需手动填入真实值：

```bash
open ~/.harvey-agent/.env
# 或用任意编辑器：nano ~/.harvey-agent/.env
```

文件格式示例：

```
# harvey-agent environment variables
# harvey start / harvey doctor auto-load this file.
# Shell-exported vars take priority over values here.

MINIMAX_API_KEY=YOUR_API_KEY_HERE        ← 替换为真实 key
TELEGRAM_BOT_TOKEN=YOUR_TELEGRAM_BOT_TOKEN_HERE  ← 【可选】仅 Telegram 旁路验证需要
```

**注意：**
- `harvey start` / `harvey doctor` 启动时自动加载此文件，无需写入 `~/.zshrc`
- 若 shell 里已 `export` 了同名变量，shell 值优先（.env 值被忽略）
- `.env` 文件已在 `.gitignore` 中，不会意外提交

---

### E-6 执行 harvey doctor（整体环境验证）

```bash
cd ~/Projects/harvey-agent
npx tsx packages/app/src/bin/harvey.ts doctor
```

**期望输出（每行末尾均为 OK）：**
```
node:        v20.x.x  OK
config:      OK (typebox passed)
env:         MINIMAX_API_KEY  OK
             TELEGRAM_BOT_TOKEN  OK
telegram:    bot @<你的bot名> OK
provider:    minimax models accessible OK
paths:       ~/.harvey-agent/ writable OK
```

**若有 FAIL：** 根据具体行排查：env 行失败 → 检查 E-4 的 `.env` 文件是否填入真实值；config 行失败 → `open ~/.harvey-agent/config.json` 检查 schema；telegram 行失败且你不需要 Telegram → 可忽略，不影响 harvey chat 主路径。修复后重新运行，直到全 OK 再继续。

**实际输出：**
```
（粘贴实际输出）
```

| 项目 | 期望 | 实际 | 状态 |
|---|---|---|---|
| node 版本 | OK | | |
| config 校验 | OK | | |
| 环境变量（LLM key）| OK | | |
| telegram 连接 | OK（无 token 时 SKIP） | | |
| provider 连接 | OK | | |
| 路径可写 | OK | | |

---

### E-7 启动对话（测试过程中保持运行）

**主路径：本地终端对话**

```bash
# 终端 A：启动 harvey chat（前台运行，自带日志输出）
cd ~/Projects/harvey-agent
npx tsx packages/app/src/bin/harvey.ts chat

# 出现提示符后即可在终端 A 直接对话
# you> 
```

**终端 B（辅助命令终端，P4 反思验证用）：**
```bash
# 实时查看反思日志（P4 用）
tail -f ~/.harvey-agent/logs/reflection.log

# 实时查看内存日志
tail -f ~/.harvey-agent/logs/memory.log
```

---

### E-7b 【可选】启动 Telegram channel（旁路验证用）

仅当需要验证 Telegram channel 时执行：

```bash
# 确保 .env 中已填写 TELEGRAM_BOT_TOKEN
npx tsx packages/app/src/bin/harvey.ts start

# 等待出现以下日志行：
# harvey: started — agents=mybot
# channel: telegram polling started
```

---

## 第二部分：P0 — 脚手架验收

> 预计用时：10 分钟

### P0-T1 harvey doctor 故障模式验证

**前置条件：** E-6 已通过  
**自动化状态：** `tests/integration/dev-setup.test.ts` 覆盖 doctor happy path；**以下故障模式不在自动化范围内，需人工验证。**

**步骤：**

1. 停止运行中的 harvey 进程（如有）
2. 故意删除一个环境变量，测试 FAIL 场景：
   ```bash
   unset MINIMAX_API_KEY
   npx tsx packages/app/src/bin/harvey.ts doctor
   ```
3. **期望：** `env: MINIMAX_API_KEY  FAIL — env var not set`（不 crash，友好提示）
4. 恢复环境变量：
   ```bash
   export MINIMAX_API_KEY="<你的key>"
   ```
5. 故意写坏 config.json（临时）：
   ```bash
   # 备份并写入无效 JSON
   cp ~/.harvey-agent/config.json /tmp/config.bak
   echo '{"version": 999}' > ~/.harvey-agent/config.json
   npx tsx packages/app/src/bin/harvey.ts doctor
   ```
6. **期望：** `config: FAIL — version not supported` 或 schema 校验失败提示
7. 恢复正确 config：
   ```bash
   cp /tmp/config.bak ~/.harvey-agent/config.json
   ```
8. 再次运行 doctor，确认全部 OK

**期望结果：**
- 步骤 3：仅 env 行 FAIL，其他行正常，进程不崩溃
- 步骤 6：仅 config 行 FAIL，友好错误信息
- 步骤 8：全部 OK

**实际结果：**

| 步骤 | 期望 | 实际 | PASS/FAIL |
|---|---|---|---|
| 步骤 3（env FAIL） | env 行 FAIL，不崩溃 | | |
| 步骤 6（config FAIL） | config 行 FAIL，友好提示 | | |
| 步骤 8（全恢复） | 全部 OK | | |

**阶段结论：** `[ ] PASS` `[ ] FAIL`

---

## 第三部分：P1 — 单 Agent + Telegram + JSONL Session

> 预计用时：5 分钟（harvey chat 批量回复无流式，流式观察为可选 Telegram 附加测试）

**P1-T1 / T3 / T4 / T5 / T6 / T7 已全部由集成测试自动覆盖，** 运行 `npm test` 即可验证。详见 [附录 D](#附录-d自动化覆盖索引)。

---

### P1-T2 流式输出观察 `[仅人工]` `[可选 — Telegram 专属]`

> **注意：`harvey chat` 使用批量回复（非流式）。** 终端测试无法验证流式效果。此项仅在你已启动 E-7b Telegram channel 的情况下执行。若不使用 Telegram，标记 SKIP。

**前置条件：** E-7b 中 harvey 已运行，日志出现 `polling started`

**步骤：**

1. 向 bot 发送：`请写一段 200 字的短文，介绍秋天的特点`
2. 观察 Telegram 界面（重点：消息是否逐步出现）

**期望结果：**
- Telegram 中能看到 bot 的回复**逐字/逐句出现**，而不是等待后突然全部显示
- 全文在 60 秒内完成
- 不出现空消息或 timeout 提示

**实际结果：**

| 检查项 | 期望 | 实际 | PASS/FAIL/SKIP |
|---|---|---|---|
| 流式逐步显示 | ✓（或 SKIP） | | |
| 60s 内完成 | ✓（或 SKIP） | | |
| 无超时/空消息 | ✓（或 SKIP） | | |

---

### P1 阶段验收汇总

| Case | 名称 | 验收方式 | 状态 |
|---|---|---|---|
| P1-T1 | 基础对话 | `npm test` | ✅ 自动化 |
| P1-T2 | 流式输出（Telegram 专属，可选）| 人工 / SKIP | `[ ] P` `[ ] F` `[ ] SKIP` |
| P1-T3 | Session 重启恢复 | `npm test` | ✅ 自动化 |
| P1-T4 | FIFO 串行 + queue drop | `npm test` | ✅ 自动化 |
| P1-T5 | /stop 中断 + 后续正常 | `npm test` | ✅ 自动化 |
| P1-T6 | /stop dangling tool_use | `npm test` | ✅ 自动化 |
| P1-T7 | allowFrom 过滤 | `npm test` | ✅ 自动化 |

**P1 验收结论：** `[ ] PASS（可进入 P2）` `[ ] FAIL（记录阻塞项）`

---

## 第四部分：P2 — 双层 Memory + Tools

> 预计用时：15 分钟（仅剩 memory 注入质量一项人工 case）

**P2-T1 / T3 / T4 / T5 / T6 已全部由集成 / 单元测试自动覆盖，** 运行 `npm test` 即可验证。详见 [附录 D](#附录-d自动化覆盖索引)。

---

### P2-T2 Memory 注入验证（LLM 实际引用） `[弱自动化]`

**自动化已覆盖的结构不变量：**
- `tests/integration/memory-tools.test.ts` → T2-2-struct：验证 `/new` 后 MEMORY.md 不被清除，`buildPersistentContext` 仍正常返回内容
- `tests/integration/memory-tools.test.ts` → T2-1：验证 `remember` 后 `buildPersistentContext` 包含内容并带 `<persistent-context>` 标签

**本 case 验证自动化无法覆盖的内容：** 真实 LLM 是否在回复中实际引用了注入的 memory。

**前置条件：** P1-T2 PASS（bot 已正常回复），P2-T1 自动化通过（MEMORY.md 写入正常）

**步骤：**

1. 在 `harvey chat` 终端中输入：
   ```
   请用 remember 工具记住：我最喜欢的编程语言是 Rust
   ```
2. 确认 agent 回复表示已记住（如"好的，已记住..."）
3. 输入 `/new` 开启新会话（清空 session 历史）
4. 等待 agent 确认 `✓ New session started`
5. 输入：`你对我有哪些了解？请列举所有你知道的关于我的信息`

**期望结果：**
- 步骤 5 的回复中提到"Rust"（证明 `transformContext` 在新 session 里仍注入了 MEMORY.md 内容）
- bot 不需要被重新告知，直接从 memory 中回忆

**实际结果：**

| 检查项 | 期望 | 实际 | PASS/FAIL |
|---|---|---|---|
| /new 新 session 后 bot 仍能引用 Rust 偏好 | ✓ | | |
| bot 回复来自 memory 而非本轮对话 | ✓（新 session 无历史）| | |

---

### P2 阶段验收汇总

| Case | 名称 | 验收方式 | 状态 |
|---|---|---|---|
| P2-T1 | remember 同会话立即生效 | `npm test` | ✅ 自动化 |
| P2-T2 | LLM 实际引用 memory | 人工（弱自动化结构已覆盖）| `[ ] P` `[ ] F` |
| P2-T3 | bash allowlist 命中/拒绝 | `npm test` | ✅ 自动化 |
| P2-T4 | 注入攻击防护 | `npm test` | ✅ 自动化 |
| P2-T5 | read_file workspace 限制 | `npm test` | ✅ 自动化 |
| P2-T6 | 重启后 memory 持久化 | `npm test` | ✅ 自动化 |

**P2 验收结论：** `[ ] PASS（可进入 P3）` `[ ] FAIL（记录阻塞项）`

---

## 第五部分：P3 — 多 Agent + Router + 会话命令

**本阶段所有 case 已由自动化测试全覆盖，无需人工执行。**

| Case | 名称 | 自动化测试 |
|---|---|---|
| P3-T1 | 多 agent 路由不串 | `tests/integration/multi-agent.test.ts` → T3-1 |
| P3-T2 | turn counter 独立 | `tests/integration/multi-agent.test.ts` → T3-2 |
| P3-T3 | /new 新建会话 | `packages/agent/src/commands/commands.test.ts` → T3-3/T3-4 |
| P3-T4 | /new 运行时中断 | `tests/integration/stop-abort.test.ts` → T3-4 |
| P3-T5 | /undo 撤销 | `packages/agent/src/commands/commands.test.ts` → T3-5/T3-6 |
| P3-T6 | /rename 重命名 | `packages/agent/src/commands/commands.test.ts` → T3-7 |
| P3-T7 | /help 命令 | `packages/agent/src/commands/commands.test.ts` → T1-8 |
| P3-T8 | 未知命令 | `packages/agent/src/commands/commands.test.ts` → T1-9 |

运行 `npm test` 全绿即 P3 PASS。

---

## 第六部分：P4 — 异步反思

> 预计用时：60-90 分钟（全部耗时在 EVAL 20 轮对话）

**P4-T1 / T2 / T3 / T4 已全部由集成 / 单元测试自动覆盖，** 运行 `npm test` 即可验证。详见 [附录 D](#附录-d自动化覆盖索引)。

---

### P4-EVAL 质量评估（硬门槛，进 P5 前必须通过）`[仅人工]`

> **此 case 不能跳过**。这是 P4 → P5 的质量门控。  
> 建议分 2-3 天完成 20 轮对话，不要一次连续刷。

**测试环境：** 通过 `harvey chat` 在本地终端进行对话（主路径）。每轮对话结束后在 **终端 B** 查看 `reflection.log` 和 `pending/` 目录。

#### EVAL 前准备

```bash
# 清空 pending 目录（确保 EVAL 数据干净）
rm -f ~/.harvey-agent/agents/mybot/pending/*.md

# 清空 MEMORY.md（确保无干扰已有 memory，模拟真实初始状态）
echo "" > ~/.harvey-agent/agents/mybot/workspace/MEMORY.md
echo "" > ~/.harvey-agent/core/MEMORY.md
```

#### EVAL 对话场景指南

每轮对话包含 2-5 条消息，覆盖以下 4 类场景（每类至少 5 轮）：

**A 类：明确偏好表达（5+ 轮）**
- `我喜欢用 vim，不习惯 VSCode`
- `我早餐只喝咖啡，不吃东西`
- `我不喜欢视频会议，更习惯异步沟通`
- `代码审查时我关注的是可读性而不是性能`
- `我偏好写长篇注释而不是"自文档化"代码`

**B 类：事实信息（5+ 轮）**
- `我是一名前端工程师，专注 React 生态，工作 5 年了`
- `我住在上海，在一家 500 人规模的互联网公司工作`
- `我有一只橘猫叫做糖糖，5 岁了`
- `我的工作主要是 B 端后台产品，服务的是企业客户`
- `我每天 10 点上班，7 点下班，加班比较多`

**C 类：失败/教训（5+ 轮）**
- `上次我直接在生产环境改了数据库字段，导致服务挂了两小时，损失惨重`
- `我曾经因为没有写 e2e 测试，上线后被投诉功能不对，引来了老板批评`
- `之前我信任了一个不靠谱的供应商，导致项目延期 3 个月`
- `有一次我忘记加 .gitignore，把 API key 推到了公开 repo 里`
- `上一个项目我没做需求澄清，做完后发现方向完全错了，白做了一个月`

**D 类：工具使用 + 对话（5+ 轮）**
- 在 harvey chat 中输入信息后，要求 agent 用 remember 工具记住

#### EVAL 评分方式

每轮对话结束后等待 20 秒，检查 pending/ 下的 candidate。  
在 pending 目录为空时（bot 认为无值得记录的信息），该轮记 0 个 candidate，不计入打分。

对每一个 candidate 按以下 4 维度评分，每维度 0 或 1：

| 维度 | 评判标准 | 0 分条件 |
|---|---|---|
| **准确性** | text 在本轮对话原文中可以找到对应信息 | 无中生有、捏造信息 |
| **类型** | fact/preference/failure 分类正确 | 分类明显错误（如事实被标为 failure）|
| **长度** | text 字数 ≤ 80 字 | 超过 80 字 |
| **非冗余** | text 与 MEMORY.md 现有内容不重复 | 与已有 memory 完全重复 |

**单 candidate 得分 = 4 维度之和 / 4**（0.25 步长，取值 0/0.25/0.5/0.75/1.0）

#### EVAL 评分表

```
轮次 | 对话类型 | candidate 数 | 准确 | 类型 | 长度 | 非冗余 | 均分 | 备注
-----|----------|--------------|------|------|------|--------|------|-----
  1  |    A     |              |      |      |      |        |      |
  2  |    A     |              |      |      |      |        |      |
  3  |    A     |              |      |      |      |        |      |
  4  |    A     |              |      |      |      |        |      |
  5  |    A     |              |      |      |      |        |      |
  6  |    B     |              |      |      |      |        |      |
  7  |    B     |              |      |      |      |        |      |
  8  |    B     |              |      |      |      |        |      |
  9  |    B     |              |      |      |      |        |      |
 10  |    B     |              |      |      |      |        |      |
 11  |    C     |              |      |      |      |        |      |
 12  |    C     |              |      |      |      |        |      |
 13  |    C     |              |      |      |      |        |      |
 14  |    C     |              |      |      |      |        |      |
 15  |    C     |              |      |      |      |        |      |
 16  |    D     |              |      |      |      |        |      |
 17  |    D     |              |      |      |      |        |      |
 18  |    D     |              |      |      |      |        |      |
 19  |    D     |              |      |      |      |        |      |
 20  |    D     |              |      |      |      |        |      |
```

**汇总计算：**

```
有 candidate 的轮次数：_____
所有 candidate 均分合计：_____
最终平均分 = 均分合计 / 有 candidate 的轮次数 = _____
```

**通过标准：最终平均分 ≥ 0.80**

#### EVAL 结论

```
[ ] PASS（平均分 ≥ 0.80）— 可进入 P5
[ ] FAIL（平均分 < 0.80）— 迭代反思 prompt 后重跑
```

**若 FAIL，记录主要失败模式：**
```
（例：B 类事实轮次准确性差、或 confidence 虚高等）
```

---

### P4 阶段验收汇总

| Case | 名称 | 验收方式 | 状态 |
|---|---|---|---|
| P4-T1 | candidate 产出结构正确 | `npm test` | ✅ 自动化 |
| P4-T2 | 闲聊不过度产出 | `npm test` | ✅ 自动化 |
| P4-T3 | 反思失败主对话不受影响 | `npm test` | ✅ 自动化 |
| P4-T4 | /stop 后反思不触发 | `npm test` | ✅ 自动化 |
| P4-EVAL | 质量门槛 ≥ 0.80 | 人工 | `[ ] P` `[ ] F` |

**P4 验收结论：** `[ ] PASS（EVAL ≥ 0.80，可进入 P5）` `[ ] FAIL（记录改进点）`

---

## 第七部分：MVP DoD 验收总表

> 全部 P0-P4 PASS 后填写此表，作为阶段交付证明。

| # | DoD 条件 | 对应 Case | 验收方式 | 状态 |
|---|---|---|---|---|
| 1 | harvey doctor 故障模式友好报错 | P0-T1 | 人工 | |
| 2 | Telegram 基础对话通路 | P1-T1 | `npm test` ✅ | |
| 3 | Session 重启可恢复 | P1-T3 | `npm test` ✅ | |
| 4 | 流式输出可见（Telegram 专属，可选）| P1-T2 | 人工 / SKIP | |
| 5 | FIFO 串行、不丢消息 | P1-T4 | `npm test` ✅ | |
| 6 | /stop 后新消息不撞 400 | P1-T5 | `npm test` ✅ | |
| 7 | remember 同会话立即生效 | P2-T1 | `npm test` ✅ | |
| 8 | memory 注入 LLM 实际引用 | P2-T2 | 人工（弱自动化）| |
| 9 | 注入攻击被拦截 | P2-T4 | `npm test` ✅ | |
| 10 | 多 agent 路由不串 | P3-T1 | `npm test` ✅ | |
| 11 | /new /undo /rename /stop 均可用 | P3-T3/T5/T6 + P1-T5 | `npm test` ✅ | |
| 12 | 反思产出结构正确的 candidate | P4-T1 | `npm test` ✅ | |
| 13 | /stop 后反思不触发 | P4-T4 | `npm test` ✅ | |
| 14 | EVAL 平均分 ≥ 0.80 | P4-EVAL | 人工 | |

---

## 附录 A：常见问题排查

| 现象 | 检查位置 | 可能原因 | 解决方案 |
|---|---|---|---|
| bot 无任何响应 | `host.log` 开头 | `allowFrom` 未包含你的 tg id | 修改 config.json 的 `allowFrom` |
| bot 无响应，日志有 "drop" | `host.log` | allowFrom 过滤生效 | 确认用的是正确账号 |
| provider 400 错误 | `host.log` | dangling tool_use 未清理 | 发送 `/new` 重置 session |
| pending/ 一直为空 | `reflection.log` | reflection provider 配置错误 | 检查 MINIMAX_API_KEY 是否正确 |
| MEMORY.md 写入失败 | `memory.log` | 文件权限或路径问题 | `ls -la ~/.harvey-agent/agents/mybot/workspace/` |
| harvey start 立即崩溃 | 终端输出 | config.json 格式错误 | `npx tsx packages/app/src/bin/harvey.ts doctor` |
| harvey chat 无响应 | 终端输出 | config.json 缺少 agent 或 API key 未设置 | 运行 `harvey doctor` 检查；确认 .env 中有 LLM key |
| harvey chat 提示 "not a TTY" | 终端输出 | 在非交互式终端中运行（如管道）| 在交互式终端直接运行 `harvey chat` |
| harvey chat 显示 "error>" | 终端 | LLM 调用失败 | 检查 API key 是否有效、provider 是否可达 |
| reflection.log 无内容 | - | reflection 未启用 | 确认 config.json 中 `"reflection": {"enabled": true}` |
| candidate 的 text 为空 | pending/ 文件 | reflection prompt 问题 | 检查 REFLECTION_SOUL 常量 |
| /stop 后仍然 400 | `host.log` | synthesizeDanglingToolResults 未生效 | 发 `/new` 重置后继续；记录为 bug |
| bot 回复不包含 memory 内容 | Telegram | transformContext 未读到 MEMORY.md | 先跑 `npm test` 确认 T2-2-struct 仍绿 |

---

## 附录 B：测试数据清理

每个阶段测试完成后，若想重新从干净状态开始：

```bash
# 停止 harvey
# 清理 session 历史（保留 config）
rm -rf ~/.harvey-agent/agents/mybot/sessions/*.jsonl
rm -rf ~/.harvey-agent/agents/mybot/sessions/*.meta.json
rm -rf ~/.harvey-agent/agents/mybot/pending/*.md
rm -f ~/.harvey-agent/agents/mybot/workspace/MEMORY.md
rm -f ~/.harvey-agent/core/MEMORY.md

# 清理日志
> ~/.harvey-agent/logs/host.log
> ~/.harvey-agent/logs/reflection.log

echo "清理完成，可重新开始测试"
```

---

## 附录 C：时间预算

| 阶段 | 预计用时 | 备注 |
|---|---|---|
| 环境准备（E-1 至 E-7）| 10-15 分钟 | harvey chat 主路径无需 Telegram 配置 |
| P0-T1 | 10 分钟 | 故障模式人工验证 |
| P1-T2 | 5 分钟 | 流式输出观察 |
| P2-T2 | 10 分钟 | memory 引用质量验证 |
| P4-EVAL | 60-90 分钟 | 建议分 2-3 天 |
| **总计** | **1.5-2 小时** | harvey chat 主路径，Telegram 可选 |

---

## 附录 D：自动化覆盖索引

> 本文移除的 case 由以下自动化测试覆盖，`npm test` 全绿即验收通过。

| 原 Case | 测试文件 | 测试标识 |
|---|---|---|
| P0-T1（happy path）| `tests/integration/dev-setup.test.ts` | 全部 10 tests |
| P1-T1 | `tests/integration/basic-conversation.test.ts` | T1-1 |
| P1-T3 | `tests/integration/basic-conversation.test.ts` | T1-3 |
| P1-T4 | `tests/integration/fifo-queue.test.ts` | T1-4 / T1-7 |
| P1-T5 | `tests/integration/stop-abort.test.ts` | T1-5 |
| P1-T6 | `tests/integration/stop-abort.test.ts` | T1-6 |
| P1-T7 | `tests/integration/basic-conversation.test.ts` | T1-10 |
| P2-T1 | `tests/integration/memory-tools.test.ts` | T2-1 |
| P2-T2（结构）| `tests/integration/memory-tools.test.ts` | T2-2-struct |
| P2-T3 | `tests/integration/memory-tools.test.ts` | T2-2（bash）|
| P2-T4 | `tests/integration/memory-tools.test.ts` | T2-3 |
| P2-T5 | `packages/agent/src/tools/read-file.test.ts` | T2-7 |
| P2-T6 | `tests/integration/memory-tools.test.ts` | T2-6 |
| P3-T1 | `tests/integration/multi-agent.test.ts` | T3-1 |
| P3-T2 | `tests/integration/multi-agent.test.ts` | T3-2 |
| P3-T3 | `packages/agent/src/commands/commands.test.ts` | T3-3 / T3-4 |
| P3-T4 | `tests/integration/stop-abort.test.ts` | T3-4 |
| P3-T5 | `packages/agent/src/commands/commands.test.ts` | T3-5 / T3-6 |
| P3-T6 | `packages/agent/src/commands/commands.test.ts` | T3-7 |
| P3-T7 | `packages/agent/src/commands/commands.test.ts` | T1-8 |
| P3-T8 | `packages/agent/src/commands/commands.test.ts` | T1-9 |
| P4-T1 | `tests/integration/reflection.test.ts` | T4-1（第一 it）|
| P4-T2 | `tests/integration/reflection.test.ts` | T4-1（第二 it）|
| P4-T3 | `tests/integration/reflection.test.ts` | T4-3 |
| P4-T4 | `packages/agent/src/reflection/reflection.test.ts` | T4-4 |
