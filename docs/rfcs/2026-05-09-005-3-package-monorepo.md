# ADR-005：3 包 monorepo（lib / agent / app）而非 8 包或单包

- **日期**：2026-05-09
- **状态**：Accepted

## 1. 上下文

最初设计提议 8 个包（core / agent-runtime / memory / reflection / channels / router / commands / host）。Outside voice review 指出：MVP 阶段每包平均 1-2 个 class，monorepo 配置开销占比偏高。

## 2. 选项

### A. 8 包（按职责高度分解）

- core / agent-runtime / memory / reflection / channels / router / commands / host
- **优点**：职责边界 100% 通过依赖图保证；未来想替换某模块只动一个包
- **缺点**：8 套 package.json + 8 套 tsconfig.json + 8 套 vitest 配置；import 跨包路径长；MVP 阶段过度分解

### B. 单包

- 一个 npm 包包含全部代码
- **优点**：最简，无 monorepo 心智负担
- **缺点**：边界靠目录约定（容易破）；`agent` 子模块和 `lib` 子模块如果不小心相互 import，未来想拆很难

### C. 3 包（**采纳**）

- `lib` — 纯逻辑，无 Pi 依赖
- `agent` — Pi 集成层
- `app` — IO + 进程入口
- 每包内部按子目录承接原 8 包的职责

## 3. 决定：选 C

理由：

1. **MVP greenfield 阶段每包平均 1-2 class，8 包配置开销不划算**
2. **3 包恰好分出"是否能依赖 Pi"和"是否能做 IO"两个关键边界**——这是真正的依赖区别
3. **包内子目录承接原 8 个职责单元**，命名空间清晰
4. **未来按信号拆 8 包成本可控**（见下文）

## 4. 包内职责映射

```
packages/
├── lib/
│   ├── types/          # 原 core 的部分
│   ├── paths/          # 原 core 的部分
│   ├── config/         # 原 core 的部分
│   ├── router/         # 原独立 router 包
│   └── memory/         # 原独立 memory 包
├── agent/
│   ├── runtime/        # 原 agent-runtime 包
│   ├── tools/          # （新分子目录）
│   ├── commands/       # 原独立 commands 包
│   └── reflection/     # 原独立 reflection 包
└── app/
    ├── channels/       # 原独立 channels 包
    ├── host/           # 原 host 包
    ├── cli/            # 原 host 的 CLI 部分
    └── bin/            # 可执行入口
```

## 5. 包边界 hard rules

| 规则 | 缘由 |
|---|---|
| `agent` 是唯一 import `@earendil-works/pi-agent-core` 的地方 | Pi 升级影响面锁在一个包 |
| `lib` 不知道 Pi 存在 | lib 可被 CLI 直接调，不能拖 Pi 依赖 |
| `app` 不直接 import Pi 类型 | 通过 `agent` 暴露的接口访问 |
| 用户态 MEMORY.md 只能由 `agent/tools/remember.ts` → `lib.appendMemory()` 写 | 单 writer，不撞反思路径 |
| 反思产物只能由 `agent/reflection` → `lib.recordCandidate()` 写到 `pending/` | 不撞用户路径 |
| `agent/reflection` 不持有 Pi.Agent 引用 | 只接收 JSON snapshot |

## 6. 何时拆 8 包

仅在以下信号出现时考虑：

| 信号 | 拆出来的包 |
|---|---|
| memory 后端要换（jsonl → SQLite/FTS） | `lib/memory` 单独 |
| channel 适配团队化分人维护 | `app/channels` 单独 |
| reflection 要发独立 npm（被其他项目复用） | `agent/reflection` 单独 |
| router / commands 被外部消费 | 同上 |

未触发任何信号前，3 包是默认结构。

## 7. 后果

- 3 套 package.json / tsconfig / vitest 配置
- workspace 符号链接：`@harvey-agent/lib` `@harvey-agent/agent` `@harvey-agent/app`
- 顶层 `tsconfig.json` 用 project references 打通
- biome 单仓配置覆盖三包
- 跨包 import 写包名（`@harvey-agent/lib`）不写相对路径

## 8. 何时重审

任一信号触发：

- 拆 8 包的某个信号出现 → 拆该模块（不一定全拆）
- 发现 3 包之间出现循环依赖（编译报错）→ 检查是否需要中间层
- 开发体验明显变差（如某模块大到一个包内部目录数 > 8）→ 评估再拆

## 9. 关联决策

- [ADR-002](2026-05-09-002-build-on-pi.md)：选 Pi 后才有"`agent` 是唯一 Pi 入口"的边界
- [ADR-008](2026-05-09-008-channel-abstraction-telegram-first.md)：channel 抽象 day-1，未来加 channel 不需要拆包
