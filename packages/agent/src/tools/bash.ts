// borrow-from: openclaw/src/tools/bash-allowlist.ts (prefix-check pattern); dropped: shell-quote parse, env injection guards
// spec §5: argv[] not string; allowlist checks argv[0] (or multi-token prefix); throw on miss so Pi marks isError=true

const METACHAR_RE = /[;|`$&<>]/;

export interface BashAllowConfig {
	allow: string[];
}

export function checkBashAllowlist(argv: string[], config: BashAllowConfig): void {
	for (const arg of argv) {
		if (METACHAR_RE.test(arg)) {
			throw new Error(
				`Bash metacharacter detected in argv: '${arg}'. Command rejected for safety.`,
			);
		}
	}

	const { allow } = config;
	const matched = allow.some((entry) => {
		const tokens = entry.split(" ");
		if (argv.length < tokens.length) return false;
		return tokens.every((t, i) => argv[i] === t);
	});

	if (!matched) {
		const allowed = allow.join(", ");
		throw new Error(
			`argv[0] '${argv[0]}' (or prefix) is not in allowlist. Allowed: ${allowed}`,
		);
	}
}
