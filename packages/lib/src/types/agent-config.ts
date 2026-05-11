// borrow-from: openclaw/src/config/agent-config.ts; dropped: multi-account auth profiles, sandbox config
import { type Static, Type } from "@sinclair/typebox";

export const AgentConfigSchema = Type.Object({
	id: Type.String(),
	workspace: Type.String(),
	tools: Type.Object({
		allow: Type.Array(Type.String()),
		bash: Type.Optional(Type.Object({ allow: Type.Array(Type.String()) })),
	}),
	memory: Type.Optional(
		Type.Object({
			nudgeEnabled: Type.Optional(Type.Boolean()),
			nudgeIntervalTurns: Type.Optional(Type.Number()),
			maxPendingShown: Type.Optional(Type.Number()),
			maxPending: Type.Optional(Type.Number()),
			coreMemoryByteCap: Type.Optional(Type.Number()),
			agentMemoryByteCap: Type.Optional(Type.Number()),
		}),
	),
	session: Type.Optional(
		Type.Object({
			maxInMemoryMessages: Type.Optional(Type.Number()),
			maxLinesPerFile: Type.Optional(Type.Number()),
		}),
	),
	steering: Type.Optional(
		Type.Object({
			mode: Type.Union([Type.Literal("one-at-a-time"), Type.Literal("all")]),
			followUpMode: Type.Union([Type.Literal("one-at-a-time"), Type.Literal("all")]),
		}),
	),
});

export type AgentConfig = Static<typeof AgentConfigSchema>;

export const TelegramAccountSchema = Type.Object({
	botTokenEnv: Type.String(),
	allowFrom: Type.Optional(Type.Array(Type.String())),
});

export const RootConfigSchema = Type.Object({
	version: Type.Literal(1),
	defaultAgentId: Type.Optional(Type.String()),
	providers: Type.Object({
		main: Type.Object({
			provider: Type.String(),
			model: Type.String(),
			apiKeyEnv: Type.String(),
		}),
		reflection: Type.Optional(
			Type.Object({
				provider: Type.String(),
				model: Type.String(),
				apiKeyEnv: Type.String(),
			}),
		),
	}),
	agents: Type.Array(AgentConfigSchema),
	channels: Type.Object({
		telegram: Type.Optional(
			Type.Object({
				accounts: Type.Record(Type.String(), TelegramAccountSchema),
			}),
		),
		discord: Type.Optional(Type.Any()),
		feishu: Type.Optional(Type.Any()),
	}),
	bindings: Type.Array(Type.Any()),
	reflection: Type.Optional(
		Type.Object({
			enabled: Type.Boolean(),
			queueConcurrency: Type.Number(),
		}),
	),
});

export type RootConfig = Static<typeof RootConfigSchema>;
export type TelegramAccountConfig = Static<typeof TelegramAccountSchema>;
