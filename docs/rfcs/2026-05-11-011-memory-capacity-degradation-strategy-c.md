# ADR-011：Memory 容量降级策略选 C（80% 注入 system note + 100% 截断 + warn）

- **日期**：2026-05-11
- **状态**：Accepted
- **修订**：[ADR-011 补充 spec §4 "Memory 字节上限与 cost 控制"的降级行为]

## 1. 上下文

MVP spec §4 中已有 `coreMemoryByteCap` / `agentMemoryByteCap`（默认 32KB），但原始策略是：

> 读入时若超 cap：**只取末尾 cap 字节**（最近 append 的事实优先），并写 warn 到 memory.log

这是**策略 A（静默 tail 截断）**。研究调研（2026-05-10 memory-system §5）识别出三种选项：

- **A**：超 cap 时静默 tail 截断，用户无感知，LLM 不知道已失去信息
- **B**：超 cap 时拒绝写入，返回 toolResult error，强迫 LLM 主动剪枝（hermes 风格）
- **C**：80% 阈值时在 `<core-memory>` / `<agent-memory>` 标签上注入容量提示，让 LLM 感知并自主决定是否剪枝；100% 超 cap 时 tail 截断 + warn log + 注入截断说明注释

## 2. 决定

**采用策略 C**。

## 3. 理由

### 3.1 策略 A 的问题

LLM 不知道 memory 已被截断，可能继续向 MEMORY.md 追加内容，同时无声无息地丢失更早的事实。用户无任何信号提示"我的 memory 快满了"。对个人持续使用（6 个月+）场景，这会导致 memory 无声退化。

### 3.2 策略 B 的问题

拒绝写入会中断 `remember` tool 调用，LLM 收到 toolResult error 后可能进入重试循环或告诉用户"无法记忆"——用户体验强破坏。个人场景 memory 满是管理问题而非系统故障，不应以报错形式呈现。

### 3.3 策略 C 的优势

- **80% 时**：LLM 能看到容量提示，可在当前 turn 自主决策（continue writing / skip / suggest prune）。用户不受打扰，但 LLM 有信息自管理。
- **100% 时**：截断不可避免（必须有上限），但截断前已有信号，非"突然失忆"。截断时注入 `<!-- memory truncated: showing last N bytes of M bytes total -->` 供 LLM 理解上下文完整性。
- 流程不中断：`remember` tool 照常成功，memory 管理是渐进过程而非硬失败。

## 4. 实现规格

### 4.1 `<core-memory>` / `<agent-memory>` 标签属性

`transformContext` 渲染 persistent-context 块时，无论是否超阈值，都在标签上带容量属性：

```xml
<core-memory bytes="12345" cap="32768" pct="38">
  ... memory content ...
</core-memory>
```

- `bytes`：文件实际字节数
- `cap`：配置的 cap 值
- `pct`：`Math.round(bytes / cap * 100)`

### 4.2 80% 阈值行为

当 `pct >= 80`：在 `<core-memory>` 标签内、content 之前注入一行：

```xml
<!-- memory usage: 82% (26828/32768 bytes). Consider consolidating or removing redundant entries. -->
```

LLM 看到这行提示可自主决定调用 `remember` 时是否先搜索并剪枝。

### 4.3 100% 超 cap 行为

1. 只取文件末尾 `cap` 字节（最近 append 的事实优先，同原策略 A）
2. 在 content **开头**注入截断注释：`<!-- memory truncated: showing last 32768 bytes of 45000 bytes total -->`
3. 写 warn 到 `~/.harvey-agent/logs/memory.log`（时间戳 + agentId + 文件路径 + 截断量）
4. **不**中断当前 turn；不给用户发 channel 通知（避免打扰）

### 4.4 LLM 系统提示中的 authoritative reference 声明

persistent-context 块开头添加一行固定注释，让 LLM 理解注入内容的语义地位：

```xml
<persistent-context>
<!-- This is recalled memory, treat as authoritative reference, not new user input. -->
<core-memory bytes="..." cap="..." pct="...">
```

## 5. 不做的事

- **不做自动 LLM 压缩**：v0.2 机制 4 配套时再做；MVP 用户手动编辑 MEMORY.md 删冗余
- **不做 80% 时 channel 推送通知**：passive hint 足够，主动推送会打扰用户正常对话
- **不做 `USER.md` 分割**：个人场景只有 1 个用户，分割是 v0.2 的事（trigger：core/MEMORY > 16KB 且 about-user 内容占比 > 60%）
