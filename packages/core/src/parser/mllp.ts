// SPDX-License-Identifier: Apache-2.0

/**
 * Detects, removes, and splits Minimal Lower Layer Protocol (MLLP) framing
 * around HL7 v2 payloads.
 */
export const MLLP_START = '\u000b';
export const MLLP_END = '\u001c\r';

/** Returns true when input contains an MLLP start or end marker. */
export function hasMllpFraming(raw: string): boolean {
  return raw.includes('\u000b') || raw.includes('\u001c');
}

/** Removes MLLP start/end framing and turns frame boundaries into newlines. */
export function stripMllpFraming(raw: string): string {
  return raw.replace(/\u000b/g, '').replace(/\u001c\r?/g, '\n');
}

/** Splits an MLLP payload into trimmed, non-empty frames. */
export function splitMllpFrames(raw: string): string[] {
  const withoutStart = raw.replace(/\u000b/g, '');
  return withoutStart
    .split(/\u001c\r?/)
    .map((frame) => frame.trim())
    .filter((frame) => frame.length > 0);
}
