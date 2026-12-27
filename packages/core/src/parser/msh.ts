// SPDX-License-Identifier: Apache-2.0
import { stripMllpFraming } from './mllp.js';
import { splitSegments } from './tokenizer.js';

/** Joins non-empty segments with canonical HL7 CR separators. */
function normalizeMessage(message: string): string {
  return splitSegments(message).join('\r');
}

/** Finds indices of MSH headers that start the input or a segment line. */
function messageStarts(raw: string): number[] {
  const starts: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (!raw.startsWith('MSH', i)) {
      continue;
    }
    if (i === 0) {
      starts.push(i);
      continue;
    }
    const previous = raw[i - 1];
    if (previous === '\r' || previous === '\n') {
      starts.push(i);
    }
  }
  return starts;
}

/**
 * Splits a raw payload into one or more HL7 messages on MSH boundaries.
 *
 * Strips MLLP framing when present and normalizes segment separators to CR.
 * Returns an empty array for blank input, or a single normalized chunk when
 * no MSH header can be found.
 */
export function parseHl7(raw: string): string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }

  const cleaned = stripMllpFraming(raw);
  const starts = messageStarts(cleaned);

  if (starts.length === 0) {
    const fallback = normalizeMessage(cleaned.trim());
    return fallback.length > 0 ? [fallback] : [];
  }

  const messages: string[] = [];
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1] : cleaned.length;
    const chunk = cleaned.slice(start, end).trim();
    const normalized = normalizeMessage(chunk);
    if (normalized.length > 0) {
      messages.push(normalized);
    }
  }
  return messages;
}
