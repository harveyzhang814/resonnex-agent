// borrow-from: openclaw/src/cli/doctor.ts (structured diagnose); kept simpler
// dropped: JSON schema output mode, nested error trees

export type StartupError =
	| { kind: "schema"; path: string; expected: string; actual: unknown; suggestion: string }
	| { kind: "env"; name: string; suggestion: string }
	| { kind: "path"; path: string; reason: string; suggestion: string };

export function formatStartupError(err: StartupError): string {
	const lines: string[] = ["", "harvey-agent: startup failed", ""];
	if (err.kind === "schema") {
		lines.push(`  config error at ${err.path}`);
		lines.push(`    expected: ${err.expected}`);
		lines.push(`    actual:   ${JSON.stringify(err.actual)}`);
		lines.push(`    fix:      ${err.suggestion}`);
	} else if (err.kind === "env") {
		lines.push(`  missing env var: ${err.name}`);
		lines.push(`    fix: ${err.suggestion}`);
	} else {
		lines.push(`  path error: ${err.path}`);
		lines.push(`    reason: ${err.reason}`);
		lines.push(`    fix:    ${err.suggestion}`);
	}
	lines.push("", "Try: harvey doctor", "");
	return lines.join("\n");
}
