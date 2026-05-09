# ADR-008：Channel 抽象 day-1，Telegram 先实装，Discord/飞书 stub

- **日期**：2026-05-09
- **状态**：Accepted

## 1. 上下文

需求列了 telegram / discord / 飞书三个 channel。三个一次性做完意味着：3 套 SDK + 3 套 webhook/long-polling + 3 套媒体格式 + 鉴权 / allowlist 各自一套。MVP 负担不小。

## 2. 选项

### A. 只做一个 channel，先打通端到端

- MVP 就一个 channel（Telegram），其余两个等核心闭环跑顺再加
- **优点**：最快出活
- **缺点**：第一个 channel 的接口可能不通用，后加第二个 channel 时核心代码要被来回改

### B. 抽 Channel 抽象，先实装一个（**采纳**）

- 定义统一 `Channel` 接口（inbound/outbound）
- MVP 实装 1 个（Telegram），剩两个留 stub + 文档说明怎么加
- **优点**：抽象 day-1 就有，后加 channel 不动核心代码
- **缺点**：第一版抽象可能不完美，stub 校验有限

### C. 三个全做

- MVP 全部实装
- **缺点**：1 周变 3 周；飞书鉴权特别复杂

## 3. 决定：选 B

理由：

1. **核心需求是"多 channel 接入"**，所以抽象必须从 day 1 就有——否则后加第二个 channel 时核心代码会被来回改
2. **实装一个就够验证闭环**；Telegram 最快出活（BotFather 5 分钟拿 token，long-polling 单文件就跑）；feishu 鉴权最复杂留到最后
3. **Openclaw 的 channel adapter 模式**可以直接借鉴接口形状（inbound message → normalized event → bindings router → agent.prompt）
4. **stub 比"完全不写"好**——强迫 channel 抽象 day 1 就经过两个实装的检验（telegram 真 + 其他 stub 模拟）

## 4. Channel 接口

```typescript
// packages/app/src/channels/channel.ts
import type { ChannelMessage } from "@harvey-agent/lib";

export interface Channel {
  id: string;                                       // "telegram" | "discord" | "feishu"
  start(onMessage: (msg: ChannelMessage) => Promise<void>): Promise<void>;
  send(peer: { kind: "direct" | "group"; id: string }, text: string): Promise<void>;
  stop(): Promise<void>;
}
```

刻意设计得**窄**——MVP 只要 inbound message 流和 outbound text send。媒体 / voice / group 这些等加 channel 时再扩展接口。

## 5. v0.1 实装 vs stub

| Channel | v0.1 状态 | 实装 |
|---|---|---|
| Telegram | 真实装 | `telegraf` SDK，long-poll 模式（不需公网回调）；allowFrom 严格白名单 |
| Discord | stub | `start()` 抛 `Error("not implemented; PR welcome")`；接口齐全，类型对得上 |
| 飞书 | stub | 同上 |

stub 启动时 host 跳过 stub channel，不让整体 crash（[risks R-CH-4](../reference/risks.md#24-channel--router)）。

## 6. 借鉴 Telegram 实装

- 不自卷 Telegram Bot API；直接用成熟的 `telegraf` ^4.16
- Inbound 走 `bot.on("message", ctx => ...)` callback
- Outbound 走 `bot.telegram.sendMessage(chatId, text)`
- allowlist 在 channel 层强制（消息进 router 前过滤）
- 启动时 `bot.telegram.setMyCommands(...)` 注册 slash 命令（用户客户端有 `/` 自动补全）

## 7. 后果

- 加新 channel 只动 `app/channels/<name>.ts` 一个文件
- channel 抽象第一版可能不通用——v1.0+ 加 Discord 实装时可能要扩接口（如媒体类型）
- stub 测试覆盖：跑 router/binding 测试时用 stub 模拟其他 channel 存在

## 8. 何时重审

任一信号触发：

- 加 Discord 实装时发现 Channel 接口缺少必要 hook（如 reaction / typing indicator）→ 扩接口（向后兼容）
- 某 channel 需要 webhook 模式而非 long-poll → 加 `start()` 的 mode 参数或新接口方法
- 加第 4-5 个 channel 时维护成本明显上升 → 拆 `app/channels` 成独立包（[ADR-005 §6](2026-05-09-005-3-package-monorepo.md#6-何时拆-8-包)）

## 9. 关联决策

- [ADR-005](2026-05-09-005-3-package-monorepo.md) 3 包结构 — channel 全在 `app` 包内
- [架构 §3.5](../explanation/architecture.md#35-路径-5-slash-命令) — channel adapter 在 inbound 路径检测 `/` 前缀
