# 测试与 EVAL — harvey-agent

> 文档类型：参考 + how-to 混合
> 受众：未来的我 + 协作 agent
> 关联：[../explanation/architecture.md](../explanation/architecture.md) · [../explanation/roadmap.md](../explanation/roadmap.md)

## 1. 测试金字塔

```
        ┌─────────────────────┐
        │  Manual smoke (real)│  Telegram 真 bot + 真 Anthropic
        │   1 周日常对话       │  跑 ≥ 20 次会话验反思质量
        └─────────────────────┘
       ┌───────────────────────┐
       │ Whole 集成（faux LLM）│  从 stub channel 注消息 → 验
       │ 3-5 case             │  agent 回复 + memory 文件副作用
       └───────────────────────┘
      ┌─────────────────────────┐
      │ Component / 单包集成     │  router / memory / reflection
      │ 每包 5-10 case          │  互相之间用 faux provider
      └─────────────────────────┘
     ┌───────────────────────────┐
     │ Unit                      │  paths / config / format-error /
     │ 每文件随写随测，覆盖纯函数 │  parser / queue / 小工具
     └───────────────────────────┘
```

```mermaid
graph TD
    M["🔴 Manual smoke\n真 bot + 真 LLM\n≥20 次对话验反思质量\n不在 CI 跑"]
    W["🟠 Whole 集成\nfaux LLM + stub channel\n3-5 case"]
    C["🔵 Component / 单包集成\nrouter · memory · reflection\n5-10 case / 包"]
    U["🟢 Unit\npaths · config · parser · queue\n每文件随写随测，覆盖纯函数"]

    U --> C --> W --> M

    style M fill:#F44336,color:#fff
    style W fill:#FF9800,color:#fff
    style C fill:#2196F3,color:#fff
    style U fill:#4CAF50,color:#fff
```

底层基数大、上层基数小。**禁止**在 CI 跑真实 LLM call。

## 2. 框架与工具

| 工具 | 用途 |
|---|---|
| `vitest` ^1.0 | 全部自动化测试 |
| Pi `faux provider` | 替代真实 Anthropic / OpenAI（具体导入路径 phase 1 实施期 verify） |
| 临时目录 + `process.env.HARVEY_HOME` 隔离 | 每个测试在 `os.tmpdir()/harvey-<ts>/` 下跑，afterEach 清理 |
| `vi.fn()` / `vi.spyOn()` | mock telegraf bot、mock LLM call |

## 3. 命名约定

| 路径 | 含义 |
|---|---|
| `packages/<pkg>/src/<path>/<name>.test.ts` | 跟源文件同目录的单元测试 |
| `packages/<pkg>/src/<path>/<name>.integration.test.ts` | 跨模块集成测试（用 faux provider） |
| `docs/superpowers/eval/YYYY-MM-DD-<topic>-vN.md` | 手工 EVAL 评分记录 |

## 4. 测试约定

### 4.1 临时目录隔离

```typescript
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";

const TEST_HOME = join(tmpdir(), `harvey-${suiteName}-${Date.now()}`);

beforeEach(() => {
  mkdirSync(TEST_HOME, { recursive: true });
  process.env.HARVEY_HOME = TEST_HOME;
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});
```

不准在任何测试里写 `~/.harvey-agent`。

### 4.2 时序敏感测试需要 faux provider stall

DoD #7（3 条 200ms 间隔消息 FIFO 处理）若 faux 瞬间返回，3 条全在队列触发前各自完成 → **测试通过但功能可能坏**。faux 必须暴露 `setStreamDelay(ms)` 让测试构造"第一条 turn 跑 500ms"的场景。

适用范围：
- prompt-queue serialization 测试
- abort 中断时序测试
- reflection dedup replace 测试（需要前一个反思任务还在跑时来下一个 enqueue）

### 4.3 不写带真实网络的测试

| 不准 | 替代 |
|---|---|
| 真 Anthropic API call | Pi faux provider |
| 真 Telegram getMe | mock `telegraf` 实例的 `bot.telegram.getMe` |
| 真 webhook | mock telegraf `bot.on('message')` 直接调 callback |

### 4.4 不在测试中跑命令注入

bash 工具的 metachar 拒绝逻辑测试用 **常量字符串 + 期望 throw**，不要真的 spawn 一个 `rm -rf /tmp/...` 之类。

### 4.5 context scrubber 必须覆盖跨 chunk 边界 case

`<persistent-context>` 标签开头可能在一个 chunk、结尾在下一个 chunk。测试时必须构造"标签跨两个 chunk"场景，验证状态机能正确过滤。用 faux provider 设小 chunk size（如 4 字节）触发。

### 4.6 injection scan 测试用常量 payload，不依赖真实 LLM

5 类 injection pattern 各用一条常量字符串验证拒绝，不需要真实对话。预期：`remember()` 返回 toolResult `{isError: true, content: "content rejected: injection pattern detected"}`，MEMORY.md 无新增行。

```typescript
// 好
expect(() => bashTool.execute(..., { cmd: "rm -rf /" }, ...)).rejects.toThrow(/allowlist/);

// 不好
expect(execSync("rm -rf /tmp/test")).toBeDefined();
```

## 5. 每阶段先列 test case

每个实施阶段（[roadmap.md §2.1](../explanation/roadmap.md#21-七阶段时间线)）的 plan 必须先以 file:line 级别**枚举该阶段全部测试用例**（happy + edge + error），然后才开始写代码。

详细每 task 的 test 列在 [../superpowers/plans/2026-05-09-harvey-agent-mvp.md](../superpowers/plans/2026-05-09-harvey-agent-mvp.md)。

## 6. 反思 Prompt EVAL

> **硬门槛**：阶段 4 完成后、阶段 5 开始前，必须 EVAL 通过 ≥ 0.8。未通过先迭代 prompt。

```mermaid
flowchart TD
    A["Phase 4 完成"] --> B["跑 ≥20 次真实对话\n短闲聊/工具调用/长任务/记住X 各≥5"]
    B --> C["candidates 自然累积到 pending/"]
    C --> D["对每条 candidate 评 4 维度\naccuracy · type-correct · length · non-redundant"]
    D --> E{平均分 ≥ 0.8?}
    E -->|是| F["✅ 进 Phase 5\nNudge + CLI"]
    E -->|否| G["迭代 reflection prompt\n跑 10+ 新对话"]
    G --> D
```

### 6.1 协议

| 步骤 | 操作 |
|---|---|
| 1 | 用真实 Anthropic key 跑 ≥ 20 次完整对话（短闲聊 / 工具调用 / 长任务 / 含"记住 X" 各 ≥ 5 次） |
| 2 | 不主动 curate，让 candidates 自然累积到 `pending/` |
| 3 | 打开每个 `pending/*.md`，对每条 candidate 在 4 维度评分（每维 0-1） |
| 4 | 累计平均分 ≥ 0.8 通过；< 0.8 调 prompt → 跑 10+ 新对话 → 重评 |

### 6.2 评分维度

| 维度 | 说明 | 1.0 标准 | 0 标准 |
|---|---|---|---|
| **accuracy** | 是否真的从对话中出现过？ | text 在对话里能找到对应原文 | LLM 编出来的内容 |
| **type-correct** | fact / preference / failure 分类对吗？ | 准确 | "user 喜欢 X" 标成 fact |
| **length-compliant** | ≤ 80 字？ | 准确 | 超 80 字 |
| **non-redundant** | 已有 MEMORY.md 重复吗？ | 全新事实 | 跟既有 MEMORY 完全重复 |

### 6.3 时间预算

- 20 会话 × 5 candidate 平均 × 30s/条 = 50 分钟评分
- prompt 调试迭代 2-3 次每次 30 分钟
- **预留 2-3 小时**（不是"顺手做完"）

### 6.4 记录格式

`docs/superpowers/eval/2026-MM-DD-reflection-v1.md`：

```markdown
# Reflection Prompt EVAL — v1
- Date: 2026-MM-DD
- Conversations: 20
- Candidates scored: 87
- Per-dimension averages:
  - accuracy: 0.92
  - type-correct: 0.85
  - length-compliant: 0.97
  - non-redundant: 0.78
- Overall average: 0.88

## Decisions
- pass — 进 phase 5

## Notable failure cases
- pending/sess-12-...md → non-redundant=0 → 跟 MEMORY.md "user 喜欢 dark mode" 重复
- pending/sess-7-...md → length=0 → 95 字超长

## Prompt diff vs previous version
- (v0 → v1) 加了 "≤80 chars; reject duplicates from existing memory" 约束
```

## 7. Nudge Prompt EVAL（v0.2 启用前）

> 跟反思 EVAL 同等严格度。详见 [../rfcs/2026-05-09-001-nudge-deferred-default-off.md](../rfcs/2026-05-09-001-nudge-deferred-default-off.md)。

### 7.1 协议

| 步骤 | 操作 |
|---|---|
| 1 | v0.1 跑足够长，pending/ 累积 ≥ 50 真实 candidate |
| 2 | 设 `nudgeEnabled: true`，跑 ≥ 20 次模拟会话 |
| 3 | 对每次 nudge 注入后的 LLM promote/dismiss 决策评分（与人工判断对比） |
| 4 | 决策一致率 ≥ 80% 通过 |

### 7.2 评分

每次 nudge 触发后：
- LLM 调了 `promote_memory(id, scope)` → 你认可吗？（1=该 promote, 0=不该）
- LLM 调了 `dismiss_candidate(id)` → 你认可吗？
- LLM 没调任何工具 → 该 candidate 是该留还是该处理？（与默认行为对照）

### 7.3 记录

`docs/superpowers/eval/2026-MM-DD-nudge-v1.md` 同结构。

## 8. 手测 checklist（v0.1 出货前）

跑完 7 阶段 + EVAL 后，按 [DoD](../explanation/roadmap.md#24-mvp-退出标准) 跑全部 7 条手测。每条记录：

```markdown
- [x] DoD 1 ≥ 2 agents 路由不串
  - 设置：coding agent 绑 tg:111，life agent 默认 binding
  - tg:111 说"我叫 alice"，tg:222 说"我叫 bob"
  - 切回 tg:111 问"我叫啥" → "alice"
  - 切回 tg:222 问"我叫啥" → "bob"
- [x] DoD 2 ...
```

## 9. CI（未来）

MVP 暂不上 CI（个人项目、单 dev）。如果加：

| 检查 | 命令 | 失败 = block merge |
|---|---|---|
| Lint + format | `npm run check` | 是 |
| 单元 + 集成测试 | `npm test` | 是 |
| TypeScript build | `npx tsc --build` | 是 |
| 真实 LLM 调用 | **永不在 CI** | — |

GitHub Actions / Bitrise 之类按需选；workflow-config.yml 已定义分支保护，CI 只是 advisory check。
