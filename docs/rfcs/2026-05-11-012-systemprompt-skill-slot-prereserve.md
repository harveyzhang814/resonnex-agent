# ADR-012：v0.1 在 systemPrompt 预留 SKILLS_INDEX_SLOT

- **日期**：2026-05-11
- **状态**：Accepted
- **涉及**：spec §4 "静态 systemPrompt vs 动态注入"

## 1. 上下文

skill framework 计划在 v0.2 阶段实装（研究报告 2026-05-10-skill-framework-investigation §4.1）。届时需要在 `Pi.Agent` 的 `systemPrompt` 中注入 skill 索引块（只读静态内容，不随对话变化）。

如果 v0.1 不预留插槽，v0.2 实装时必须修改 `createAgent()` 中的 `systemPrompt` 拼接逻辑。问题在于：

- **systemPrompt 修改 = Pi.Agent 重新初始化**（引用不变，但行为语义变了）
- 若 v0.1 的 reflection EVAL（阶段 4 验收门）已经通过，修改 systemPrompt 后需要重新 EVAL（reflection prompt 对 systemPrompt 内容敏感）
- **代价不对称**：v0.1 预留 1 行，节省 v0.2 的数天重测成本

## 2. 决定

**v0.1 在 `systemPrompt` 拼接处预留 `SKILLS_INDEX_SLOT` 注释占位，值为空字符串**。v0.2 填充此槽位时 systemPrompt 结构不变，仅内容增加。

## 3. 实现规格

### 3.1 createAgent() 中的 systemPrompt 拼接

```typescript
function buildSystemPrompt(workspace: WorkspaceConfig): string {
  const parts = [
    readFileSync(workspace.soulPath, 'utf-8'),       // SOUL.md
    readFileSync(workspace.agentsPath, 'utf-8'),     // AGENTS.md
    SKILLS_INDEX_SLOT,                               // v0.2 填充；v0.1 = ""
  ];
  return parts.filter(Boolean).join('\n\n---\n\n');
}

// v0.1: 空字符串占位
const SKILLS_INDEX_SLOT = '';
// v0.2 实装时改为:
// const SKILLS_INDEX_SLOT = buildSkillsIndex(agentConfig.skills);
```

### 3.2 约束

- `SKILLS_INDEX_SLOT` 为空时，`filter(Boolean)` 自动过滤，不影响现有 systemPrompt 内容
- 占位常量名 `SKILLS_INDEX_SLOT` 在源码中必须可 grep，方便 v0.2 直接定位
- 不在 `transformContext`（动态注入）中放 skill 索引——skill 定义是静态内容，适合 systemPrompt

### 3.3 skill index 格式（v0.2 参考）

```
## Available Skills

| Name | Trigger | Description |
|------|---------|-------------|
| summarize | /summarize | Summarize current session |
| ...      | ...      | ... |

To invoke: /skill-name [args]
```

## 4. 触发条件（v0.2 启用前提）

v0.2 实装 `SKILLS_INDEX_SLOT` 有内容的前提：
1. 至少有 1 个 skill 定义文件（SKILL.md 格式，见 skill-framework-investigation）
2. 阶段 4 reflection EVAL 已通过（平均分 ≥ 0.8）
3. skill index 超过 0 行

如果 v0.2 没有 skill，`SKILLS_INDEX_SLOT` 保持空字符串，不需要任何代码改动。
