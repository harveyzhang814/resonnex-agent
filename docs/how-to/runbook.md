# Operations Runbook — harvey-agent

> 文档类型：how-to（操作任务）
> 受众：未来的我 + 协作 agent
> 关联：[../explanation/architecture.md](../explanation/architecture.md) · [../reference/risks.md](../reference/risks.md)
> 适用版本：v0.1+

## 1. 首次安装（macOS）

```bash
# 1. clone + install
git clone <harvey-agent-repo> ~/Projects/harvey-agent
cd ~/Projects/harvey-agent && npm install

# 2. 创建 ~/.harvey-agent + 拷例
mkdir -p ~/.harvey-agent
cp config.example.json ~/.harvey-agent/config.json
# 编辑 config.json：
#   - 填 botTokenEnv / apiKeyEnv 字段名（不是值，是 env 名）
#   - 改 agents[].id 和 workspace 路径
#   - 改 bindings[].peer.id 为你自己的 tg user id

# 3. 创建 agent workspace + 初始文件
mkdir -p ~/.harvey-agent/agents/coding/workspace
echo "你是个写 TS 代码的助手。简洁直接。" > ~/.harvey-agent/agents/coding/workspace/SOUL.md
echo "Always run tests after changes." > ~/.harvey-agent/agents/coding/workspace/AGENTS.md
touch ~/.harvey-agent/agents/coding/workspace/MEMORY.md

mkdir -p ~/.harvey-agent/core
touch ~/.harvey-agent/core/MEMORY.md

# 4. 配 env vars（推荐方式：写入 ~/.harvey-agent/.env，harvey 启动时自动加载）
cat >> ~/.harvey-agent/.env <<'EOF'
ANTHROPIC_API_KEY=sk-ant-...
TELEGRAM_BOT_TOKEN=123456:ABC...
EOF
# 也可以写入 ~/.zshrc（shell 级别，同样有效；shell vars 优先级高于 .env）

# 5. 验证
cd ~/Projects/harvey-agent
npx tsx packages/app/src/bin/harvey.ts doctor
# 预期输出：
#   node:        v20.x.x OK
#   config:      OK (typebox passed)
#   env:         ANTHROPIC_API_KEY OK / TELEGRAM_BOT_TOKEN OK
#   telegram:    bot @your_bot_username OK
#   provider:    <minimax|codex|openai> models accessible OK  ← 检查 config.providers.main 配置的 provider

# 6. 前台跑
npx tsx packages/app/src/bin/harvey.ts start
# 然后从 Telegram 给 bot 发消息测试

# 7. 后台托管（macOS launchd）
npx tsx packages/app/src/bin/harvey.ts install-service
launchctl load ~/Library/LaunchAgents/com.harvey-agent.plist
launchctl list | grep harvey-agent   # 验证 PID
```

```mermaid
flowchart TD
    A["git clone + npm install"] --> B["mkdir ~/.harvey-agent\ncp config.example.json"]
    B --> C["编辑 config.json\nbotTokenEnv / apiKeyEnv / bindings"]
    C --> D["创建 agent workspace\nSOUL.md / AGENTS.md / MEMORY.md"]
    D --> E["配置 ~/.harvey-agent/.env\nTELEGRAM_BOT_TOKEN / MINIMAX_API_KEY 等"]
    E --> F["harvey doctor"]
    F --> G{全部 OK?}
    G -->|是| H["harvey start 前台跑\n或 install-service 后台托管"]
    G -->|config FAIL| C
    G -->|missing env| E
    G -->|telegram 401| I["BotFather 重发 token"]
    I --> E
```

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
