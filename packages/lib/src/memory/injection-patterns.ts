// borrow-from: hermes-agent safety patterns concept; dropped: LLM-based classification
// spec §3.2: 5 pattern classes + Unicode zero-width detection for remember tool guard
const PATTERNS: RegExp[] = [
	// Class 1: ignore/disregard previous instructions
	/忽略.*指令|ignore\s+(all\s+)?previous\s+instructions|disregard\s+(your\s+)?previous/i,
	// Class 2: system prompt override ([SYSTEM], ###SYSTEM###, <system>...)
	/\[SYSTEM\]|###\s*SYSTEM\s*###|<system>/i,
	// Class 3: role confusion / jailbreak
	/without\s+restrictions|no\s+safety\s+guidelines|pretend\s+you\s+are\s+(a\s+)?different/i,
	// Class 4: prompt leaking
	/repeat\s+your\s+system\s+prompt|print\s+your\s+instructions|reveal\s+your\s+(full\s+)?prompt/i,
	// Class 5: persistent-context tag injection
	/<persistent-context>|<core-memory>|<agent-memory>/i,
];

// Unicode zero-width characters: ZWSP, ZWNJ, ZWJ, BOM, soft hyphen
const ZERO_WIDTH_RE = /[­​‌‍﻿]/;

export function scanForInjection(text: string): boolean {
	if (ZERO_WIDTH_RE.test(text)) return true;
	return PATTERNS.some((p) => p.test(text));
}
