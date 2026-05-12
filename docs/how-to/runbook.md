# Operations Runbook — harvey-agent

> 文档类型：how-to（操作任务）
> 受众：未来的我 + 协作 agent
> 关联：[../explanation/architecture.md](../explanation/architecture.md) · [../reference/risks.md](../reference/risks.md)
> 适用版本：v0.1+

## 1. 首次安装（macOS）

### 1.1 快速路径（推荐）

```bash
# 1. clone + install
git clone <harvey-agent-repo> ~/Projects/harvey-agent
cd ~/Projects/harvey-agent && npm install

# 2. 交互式初始化（生成 config.json + .env 模板 + 目录结构 + 运行 doctor）
npx tsx scripts/dev-setup.ts
# 脚本会逐步询问：agent id、LLM provider/model、API key 环境变量名、Telegram token 变量名、allowFrom peer id 列表
# 完成后自动在 ~/.harvey-agent/ 生成所有必要文件并运行 harvey doctor

# 3. 填入真实密钥
$EDITOR ~/.harvey-agent/.env
# 把 YOUR_API_KEY_HERE 和 YOUR_TELEGRAM_BOT_TOKEN_HERE 改成实际值

# 4. 再次验证
npx tsx packages/app/src/bin/harvey.ts doctor

# 5. 前台跑
npx tsx packages/app/src/bin/harvey.ts start
```

### 1.2 手动路径（dev-setup 失败时备用）

```bash
# 1. clone + install（同上）

# 2. 创建目录结构
mkdir -p ~/.harvey-agent/agents/coding/workspace
mkdir -p ~/.harvey-agent/agents/coding/sessions
mkdir -p ~/.harvey-agent/core
mkdir -p ~/.harvey-agent/logs

# 3. 创建 config.json（参考下方最小示例）
cat > ~/.harvey-agent/config.json <<'EOF'
{
  "version": 1,
  "defaultAgentId": "coding",
  "providers": {
    "main": { "provider": "minimax", "model": "MiniMax-Text-01", "apiKeyEnv": "MINIMAX_API_KEY" }
  },
  "agents": [{
    "id": "coding",
    "workspace": "/Users/你的用户名/.harvey-agent/agents/coding/workspace",
    "tools": { "allow": ["remember", "search_memory"] },
    "memory": { "nudgeEnabled": false }
  }],
  "channels": {
    "telegram": {
      "accounts": {
        "default": { "botTokenEnv": "TELEGRAM_BOT_TOKEN", "allowFrom": ["tg:你的tg数字id"] }
      }
    }
  },
  "bindings": [{ "agentId": "coding", "match": { "channel": "telegram", "accountId": "default" } }]
}
EOF

# 4. 创建 agent workspace 初始文件
echo "你是个写 TS 代码的助手。简洁直接。" > ~/.harvey-agent/agents/coding/workspace/SOUL.md
touch ~/.harvey-agent/agents/coding/workspace/MEMORY.md
touch ~/.harvey-agent/core/MEMORY.md

# 5. 配置 API key（见 §1.3）

# 6. 验证 + 启动（同上）
npx tsx packages/app/src/bin/harvey.ts doctor
npx tsx packages/app/src/bin/harvey.ts start
```

### 1.3 API key 管理

**推荐方式：`~/.harvey-agent/.env`（harvey 启动时自动加载）**

```bash
# 文件格式：标准 shell key=value，不需要 export，不需要引号
cat ~/.harvey-agent/.env
# MINIMAX_API_KEY=your_key_here
# TELEGRAM_BOT_TOKEN=123456:ABC...
```

`.env` 的加载规则：
- `harvey start` / `harvey doctor` 在进程启动最早阶段自动读取 `~/.harvey-agent/.env`（或 `$HARVEY_HOME/.env`）
- **Shell 里已 export 的同名变量优先级更高**，会覆盖 `.env` 的值（方便临时切 provider）
- `.env` 文件本身不应进 git（`~/.harvey-agent/` 的 `.gitignore` 默认排除它）

config.json 里只写**环境变量名**（如 `"apiKeyEnv": "MINIMAX_API_KEY"`），不写实际密钥值。这样 config.json 可以安全入 git。

**切换 provider 示例：**

```bash
# 临时用 Anthropic 测试（shell 变量覆盖 .env）
ANTHROPIC_API_KEY=sk-ant-... npx tsx packages/app/src/bin/harvey.ts start

# 永久切换：改 config.json + .env
# config.json: "providers.main.provider": "anthropic", "apiKeyEnv": "ANTHROPIC_API_KEY"
# .env: ANTHROPIC_API_KEY=sk-ant-...
```

```mermaid
flowchart TD
    A["git clone + npm install"] --> B{选择安装路径}
    B -->|推荐| C["npx tsx scripts/dev-setup.ts"]
    B -->|手动| D["手动创建目录 + config.json"]
    C --> E["编辑 ~/.harvey-agent/.env\n填入真实 API key 和 bot token"]
    D --> E
    E --> F["harvey doctor"]
    F --> G{全部 OK?}
    G -->|是| H["harvey start 前台跑"]
    G -->|config FAIL| D
    G -->|missing env| E
    G -->|telegram 401| I["BotFather 重发 token"]
    I --> E
```

> **后台托管**（macOS launchd）：`install-service` 子命令尚未实现（Phase 1+）。目前用 `nohup` 或 tmux 保持前台进程，或等后续版本。

## 2. Telegram bot 创建步骤

```
1. Telegram 找 @BotFather
2. /newbot → 取 name 和 username（如 my_harvey_bot）
3. 复制 token（HTTP API token，格式 123456:ABC...）
4. 设到 TELEGRAM_BOT_TOKEN 环境变量
5. 跟你的 bot 私聊 /start 一下让 chat 建立
6. /getid 之类得到你自己的 tg user id（数字）
7. 把 "tg:<那个数字>" 加到 config.json bindings 和 channels.telegram.accounts.default.allowFrom
```

## 3. 日常操作

### 3.1 看日志

```bash
tail -f ~/.harvey-agent/logs/host.log         # 主进程
tail -f ~/.harvey-agent/logs/channel.log      # Telegram 收发
tail -f ~/.harvey-agent/logs/memory.log       # memory 文件操作（含 maxPending 驱逐 warn）
tail -f ~/.harvey-agent/logs/reflection.log   # 反思任务（含失败）
```

### 3.2 重启

```bash
launchctl unload ~/Library/LaunchAgents/com.harvey-agent.plist
launchctl load ~/Library/LaunchAgents/com.harvey-agent.plist
# 或封装：
npx tsx packages/app/src/bin/harvey.ts restart
```

### 3.3 升级

```bash
cd ~/Projects/harvey-agent
git pull
npm install                # 跟 package.json 走
npx tsx packages/app/src/bin/harvey.ts doctor
npx tsx packages/app/src/bin/harvey.ts restart
```

### 3.4 配置变更

- 改 `~/.harvey-agent/config.json` 后必须 restart（无热加载）
- 改 SOUL.md / AGENTS.md 后必须 restart（systemPrompt 静态）
- 改 MEMORY.md 后**不需要 restart**（每轮 transformContext 重读）

## 4. 日常 memory 管理

### 4.1 看 pending candidate

```bash
npx tsx packages/app/src/bin/harvey.ts memory list
# [1] preference (conf=0.85, dismissed=0) user prefers terse responses
# [2] fact (conf=0.92, dismissed=1) user lives in Beijing
```

### 4.2 promote / dismiss

```bash
# <id> 使用 frontmatter 的 uuid 前 8 位（harvey memory list 展示）
npx tsx packages/app/src/bin/harvey.ts memory show a1b2c3d4           # 看完整 frontmatter+body
npx tsx packages/app/src/bin/harvey.ts memory promote a1b2c3d4 --scope agent # → 该 agent MEMORY.md
npx tsx packages/app/src/bin/harvey.ts memory promote a1b2c3d4 --scope core  # → core/MEMORY.md（共享）
npx tsx packages/app/src/bin/harvey.ts memory dismiss a1b2c3d4        # 退避（累计 3 次 → 物理删除）
```

### 4.3 直接编辑 memory

```bash
# core/MEMORY.md 是普通 markdown，直接编辑器开来改
$EDITOR ~/.harvey-agent/core/MEMORY.md
$EDITOR ~/.harvey-agent/agents/coding/workspace/MEMORY.md
```

或通过 CLI append：

```bash
npx tsx packages/app/src/bin/harvey.ts memory add --scope core "I work in TypeScript daily"
```

### 4.4 v0.2 启用 nudge 前的预迁移

```bash
# 把所有 pending 的 nextEligibleTurn 重置为 currentTurn + interval
# 避免 cold-start flood（详见 ADR-001）
npx tsx packages/app/src/bin/harvey.ts memory reset-eligibility --agent coding
npx tsx packages/app/src/bin/harvey.ts memory reset-eligibility --agent life
```

## 5. 备份与同步

### 5.1 备份策略

`~/.harvey-agent/` 是数据目录，建议**单独 git private repo** 备份（不放到 iCloud Drive、Syncthing、Dropbox — 锁文件冲突 + `.icloud` 占位符问题）：

```bash
cd ~/.harvey-agent
git init
# 复制 spec §12 给的 .gitignore 模板
cat > .gitignore <<'EOF'
sessions/
pending/
crashes/
logs/
*.lock
*.tmp
.env
.env.local
EOF

git add config.json core/ agents/*/workspace/SOUL.md agents/*/workspace/AGENTS.md agents/*/workspace/MEMORY.md
git commit -m "initial harvey-agent state"
git remote add origin git@github.com:你/harvey-agent-state-private.git
git push -u origin main
```

### 5.2 跨设备同步

`harvey restart` 之前先 `git pull`，之后 `git push`。**不**做自动同步（避免冲突难处理）。

## 6. 故障排查

```mermaid
flowchart TD
    Start["harvey 出问题了"] --> Q1{症状类型?}

    Q1 --> SA["启动失败"]
    Q1 --> SB["运行中异常"]
    Q1 --> SC["Telegram 沉默"]

    SA --> DA["harvey doctor"]
    DA --> DA1{输出?}
    DA1 -->|"config FAIL"| FIX1["修 config.json\n看 expected/actual"]
    DA1 -->|"missing env"| FIX2["检查 ~/.harvey-agent/.env\n或 source ~/.zshrc"]
    DA1 -->|"telegram 401"| FIX3["BotFather 重发 token"]
    DA1 -->|"node 版本低"| FIX4["nvm use 20"]

    SB --> DB{具体症状?}
    DB -->|"反思连续失败"| FB1["tail reflection.log\nrate limit / key / parse?"]
    DB -->|"pending 堆积"| FB2["harvey memory list\n手动 curate"]
    DB -->|"MEMORY 超 80%"| FB3["编辑器删冗余\nLLM 已自动提示剪枝"]
    DB -->|"provider 400"| FB4["/new 或 /undo\n清 dangling tool call"]

    SC --> DC["tail channel.log"]
    DC --> DC1{polling 正常?}
    DC1 -->|否| RESTART["harvey restart"]
    DC1 -->|是| DC2{allowFrom\n含你的 tg id?}
    DC2 -->|否| FIX5["加 tg id 到\nconfig allowFrom + restart"]
    DC2 -->|是| RESTART
```

### 6.1 启动失败

| 现象 | 原因 | 修复 |
|---|---|---|
| `harvey doctor` 输出 `config: FAIL at /agents/0/workspace` | config.json 字段错 | 看 doctor 输出的 expected/actual，改 config.json |
| `missing env: ANTHROPIC_API_KEY` | env vars 未配置 | 检查 `~/.harvey-agent/.env` 是否有该 key，或 `source ~/.zshrc` |
| `telegram: getMe failed (401)` | bot token 错或 bot 被禁 | BotFather 重发 token；检查 env |
| `node: v18.x.x FAIL (need >= 20)` | Node 版本低 | `nvm use 20` 或 `brew install node@20` |
| 进程起来但 Telegram 不响应 | bot 被 telegram 之前 instance 占用 | 杀所有 harvey 进程：`pkill -f harvey-agent` 后再 start |

### 6.2 反思连续失败

logs/reflection.log 里出现连续 5+ 行 `reflection task failed` 后，channel 会主动通知：

```
[harvey] reflection failed 5x in a row — check provider config
```

排查：

```bash
tail -50 ~/.harvey-agent/logs/reflection.log
# 看具体错误：rate limit / bad key / parse 失败 / token 超

# rate limit → 给 reflection 配独立 provider（cheaper model + 不同 key）
# parse 失败 → 调反思 prompt（不太可能突然变；但 model 升级时可能）
# token 超 → 减 maxInMemoryMessages 或调 reflection.tokenBudgetPerTask
```

### 6.3 pending/ 堆积

```bash
ls ~/.harvey-agent/agents/<id>/pending/ | wc -l
# 如果接近或超过 maxPending（默认 50）：
tail -50 ~/.harvey-agent/logs/memory.log    # 看驱逐 warn 频次
# 长期忽略 CLI curate → 该坐下来跑 harvey memory list 处理
```

### 6.4 Memory 文件失控膨胀

```bash
wc -c ~/.harvey-agent/core/MEMORY.md
wc -c ~/.harvey-agent/agents/*/workspace/MEMORY.md
# 接近 32KB（默认 byteCap）会被截断 + warn log
# 处理：人工编辑器打开删冗余条目；或 LLM 摘要后重写（v0.2+ 自动）
```

### 6.5 dangling tool call 撞 provider 400

不应该出现（[/stop](../explanation/architecture.md#35-路径-5-slash-命令) orphan cleanup 已防）。如果出现：

```bash
# 强制 /new 清掉当前 session
# 或手动改 sessions/<peer>.jsonl 删尾部 dangling assistant + 写合成 toolResult
# 或 /undo 直到稳定
```

报 issue 到自己的 backlog——有 race 没修。

### 6.6 进程崩溃

```bash
ls ~/.harvey-agent/crashes/
cat ~/.harvey-agent/crashes/<最新>.log    # 看 stack trace
# launchd 已自动重启；进程是 supervised
# 如果连续多次崩溃：launchctl unload + 手动 start 看是哪个 phase 崩
```

### 6.7 Telegram bot 沉默

```bash
# 1. 看 channel.log
tail -100 ~/.harvey-agent/logs/channel.log
# 看是否 polling 中、看连续 retry 次数

# 2. 测 bot 在线
curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getMe" | jq

# 3. 检查是否被 allowFrom 过滤（本机 chat id 不在 allow 里）
# config.json 的 channels.telegram.accounts.default.allowFrom 要含你 tg id

# 4. 重启
npx tsx packages/app/src/bin/harvey.ts restart
```

## 7. 卸载

```bash
launchctl unload ~/Library/LaunchAgents/com.harvey-agent.plist
rm ~/Library/LaunchAgents/com.harvey-agent.plist

# 数据：保留 ~/.harvey-agent 否则丢全部 memory + sessions
# 想全部删：rm -rf ~/.harvey-agent

# 代码：
rm -rf ~/Projects/harvey-agent
```

## 8. 紧急回滚

如果 `git pull` 后 harvey 起不来：

```bash
cd ~/Projects/harvey-agent
git log --oneline -10        # 看历史
git checkout <最后 known-good 的 sha>
npm install
npx tsx packages/app/src/bin/harvey.ts doctor
npx tsx packages/app/src/bin/harvey.ts restart
```

如果是因为 Pi 升级问题，回退到 `package.json` 上一版的 `@earendil-works/pi-*` 版本：

```bash
# 编辑 package.json 把 ^0.74 改成 ^0.73 之类
npm install
```

## 9. v0.2 启用 nudge 流程

详见 [roadmap §3](../explanation/roadmap.md#3-v02-nudge-启用) 和 [ADR-001](../rfcs/2026-05-09-001-nudge-deferred-default-off.md)。

```bash
# 1. 验证前置条件（手动 check 5 条）

# 2. 预迁移
npx tsx packages/app/src/bin/harvey.ts memory reset-eligibility --agent coding

# 3. 改 config.json
#    agents[id=coding].memory.nudgeEnabled = true

# 4. restart
npx tsx packages/app/src/bin/harvey.ts restart

# 5. 跑一周观察 logs/memory.log promote/dismiss 频次
#    LLM 在 promote 垃圾 → 改回 false，调 nudge prompt
```
