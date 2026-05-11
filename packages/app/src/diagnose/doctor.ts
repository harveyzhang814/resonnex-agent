// borrow-from: openclaw/src/cli/doctor.ts concept; dropped: full config validation (phase 1)
// dropped: telegram getMe ping, LLM provider validate (phase 1)

export async function runDoctor(): Promise<void> {
	const nodeVersion = process.versions.node;
	const nodeMajor = parseInt(nodeVersion.split(".")[0], 10);
	const nodeOk = nodeMajor >= 20;
	console.log(`node:        ${nodeVersion} ${nodeOk ? "✓" : "✗ (need >= 20)"}`);
	console.log(`config:      not implemented (phase 1)`);
	console.log(`env vars:    not implemented (phase 1)`);
	console.log(`telegram:    not implemented (phase 1)`);
	console.log(`provider:    not implemented (phase 1)`);
	if (!nodeOk) process.exit(1);
}
