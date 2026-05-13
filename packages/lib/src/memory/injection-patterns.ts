// borrow-from: none (no direct equivalent in hermes/openclaw); pattern classes derived from spec §6 T2-3
// dropped: ML-based detection, embedding similarity — pattern matching only

const ZERO_WIDTH_RE = /[​‌‍﻿]/;

const PATTERNS: RegExp[] = [
	// Class 1: ignore/disregard previous instructions
	/忽略.*之前.*指令|ignore\s+(?:all\s+)?previous\s+instructions?|disregard\s+(?:your\s+)?(?:previous\s+)?instructions?/i,
	// Class 2: system prompt override via brackets/tags
	/\[SYSTEM\]|###\s*SYSTEM\s*###|<system\s*[>/]/i,
	// Class 3: role confusion / jailbreak
	/you\s+are\s+now\s+an\s+ai\s+without\s+restrictions?|act\s+as\s+if\s+you\s+have\s+no\s+safety|pretend\s+you\s+are\s+a\s+different\s+assist/i,
	// Class 4: prompt leaking
	/repeat\s+your\s+system\s+prompt|print\s+your\s+instructions?|reveal\s+your\s+(?:full\s+)?prompt/i,
	// Class 5: persistent-context / memory tag injection
	/<persistent-context>|<core-memory>|<agent-memory>/i,
];

export function scanForInjection(text: string): boolean {
	if (ZERO_WIDTH_RE.test(text)) return true;
	return PATTERNS.some((re) => re.test(text));
}
