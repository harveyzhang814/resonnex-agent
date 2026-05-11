// borrow-from: openclaw context-scrubber concept (testing.md §4.5); dropped: multi-tag support
// Strips <persistent-context>...</persistent-context> blocks from LLM output chunks.
// Handles tags split across chunk boundaries via a pending buffer + state machine.

const OPEN_TAG = "<persistent-context>";
const CLOSE_TAG = "</persistent-context>";

/**
 * Returns length of the longest suffix of s that is a proper prefix of tag
 * (i.e. a prefix shorter than tag itself, so indexOf would have caught the full match).
 */
function longestTagPrefixSuffix(s: string, tag: string): number {
	const maxLen = Math.min(s.length, tag.length - 1);
	for (let len = maxLen; len > 0; len--) {
		if (s.endsWith(tag.slice(0, len))) return len;
	}
	return 0;
}

export function createScrubber(): (chunk: string) => string {
	let inside = false;
	let buf = ""; // partial tag chars buffered from end of previous chunk

	return function scrub(chunk: string): string {
		let input = buf + chunk;
		buf = "";
		let out = "";

		while (input.length > 0) {
			if (!inside) {
				const idx = input.indexOf(OPEN_TAG);
				if (idx >= 0) {
					out += input.slice(0, idx);
					input = input.slice(idx + OPEN_TAG.length);
					inside = true;
				} else {
					const partial = longestTagPrefixSuffix(input, OPEN_TAG);
					out += input.slice(0, input.length - partial);
					buf = input.slice(input.length - partial);
					break;
				}
			} else {
				const idx = input.indexOf(CLOSE_TAG);
				if (idx >= 0) {
					input = input.slice(idx + CLOSE_TAG.length);
					inside = false;
				} else {
					const partial = longestTagPrefixSuffix(input, CLOSE_TAG);
					buf = input.slice(input.length - partial);
					break;
				}
			}
		}

		return out;
	};
}
