# 测试目录结构最佳实践

> 通用指南，适用于任何 Node.js / TypeScript monorepo。
> 核心原则：**文件夹决定测试层级，后缀只用于区分测试与源文件。**

---

## 目录结构

```
<repo-root>/
├── packages/
│   └── <pkg>/src/
│       ├── router/
│       │   ├── router.ts
│       │   └── router.test.ts        ← 单元 / Component 测试（co-located）
│       └── memory/
│           ├── memory.ts
│           └── memory.test.ts
└── tests/
    ├── integration/                  ← Whole 集成测试（faux provider + stub）
    │   ├── basic-conversation.test.ts
    │   └── queue-ordering.test.ts
    └── e2e/                          ← 端到端测试（真实网络，不进 CI）
        └── smoke.test.ts
```

---

## 命名规则

| 层级 | 文件命名 | 位置 |
|------|----------|------|
| 单元测试 | `<name>.test.ts` | 与源文件同目录（co-located） |
| Component / 跨模块集成 | `<name>.test.ts` | 与源文件同目录（co-located） |
| Whole 集成（faux/stub） | `<name>.test.ts` | `tests/integration/` |
| 端到端（真实网络） | `<name>.test.ts` | `tests/e2e/` |

**不用**在文件名里再加 `.unit.` `.integration.` `.e2e.` 后缀——文件夹本身已经是层级信号。后缀冗余且会导致文件名越来越长。

---

## vitest.config.ts

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",   // 单元 + component
      "tests/**/*.test.ts",             // 集成 + e2e（按子目录隔离）
    ],
    environment: "node",
  },
});
```

如果需要 e2e 测试**永不在 CI 跑**，单独起一个 `vitest.config.e2e.ts`，CI 只跑默认 config。

---

## 各层放什么

### `packages/*/src/**/*.test.ts` — 单元 / Component

- **不依赖真实网络**（LLM、DB、第三方 API）
- 依赖外部 I/O 的地方用 `vi.fn()` / `vi.spyOn()` 或临时文件（`os.tmpdir()`）
- 文件 I/O 测试用环境变量隔离（如 `process.env.APP_HOME = tmpDir`），`afterEach` 清理

```typescript
// 隔离模板
const TEST_HOME = join(tmpdir(), `app-${suiteName}-${Date.now()}`);
beforeEach(() => { mkdirSync(TEST_HOME, { recursive: true }); });
afterEach(() => { rmSync(TEST_HOME, { recursive: true, force: true }); });
```

### `tests/integration/` — Whole 集成

- stub channel + faux LLM provider，**不走真实网络**
- 测试多个模块协作的端到端路径（消息进来 → 路由 → agent → 回复）
- 可以进 CI
- timing-sensitive 测试用 faux provider 的 `setStreamDelay(ms)` 构造延迟场景

### `tests/e2e/` — 端到端

- 真实网络（真实 LLM、真实 Telegram/Discord 等）
- **不进 CI**，手工跑或定期跑
- 对应手测方案文档（`docs/superpowers/manual-test-plan.md` 或等价文件）

---

## 常见反模式

| 反模式 | 问题 | 替代 |
|--------|------|------|
| `router.unit.test.ts` | 后缀冗余，文件名膨胀 | `router.test.ts`（co-located 已表明是单元测试） |
| `tests/unit/router.test.ts` | 与源文件分离，修改时容易漏改 | co-located |
| `tests/integration/fifo.integration.test.ts` | 双重标记 | `tests/integration/fifo.test.ts` |
| 在单元测试里 `fetch` 真实 API | CI 不稳定，速度慢 | `vi.fn()` mock 或 faux provider |
| 在 CI 跑真实 LLM call | 成本不可控 + 速度慢 | 永远不要；用 faux provider |

---

## 一句话记忆

> **文件夹 = 层级，后缀 = `.test.ts`（统一），不重复标注。**
