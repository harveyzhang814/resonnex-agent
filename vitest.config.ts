import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: [
			"packages/*/src/**/*.test.ts",
			"tests/integration/**/*.integration.test.ts",
		],
		environment: "node",
	},
});
