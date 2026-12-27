// SPDX-License-Identifier: Apache-2.0

// Parses HL7 v2 delimiters and provides helpers for splitting segments and
// mapping logical field positions to tokenized array indexes.

/** Delimiter characters used to tokenize an HL7 v2 message. */
export interface Hl7Delimiters {
  field: string;
  component: string;
  repetition: string;
  escape: string;
  subcomponent: string;
}

/** Standard HL7 v2 delimiters used when an MSH header is missing or invalid. */
export const DEFAULT_DELIMITERS: Hl7Delimiters = {
  field: '|',
  component: '^',
  repetition: '~',
  escape: '\\',
  subcomponent: '&',
};

/** Reads field, component, repetition, escape, and subcomponent delimiters from MSH. */
export function getDelimiters(message: string): Hl7Delimiters {
  const firstBreak = message.search(/[\r\n]/);
  const header = firstBreak === -1 ? message : message.slice(0, firstBreak);
  if (!header.startsWith('MSH') || header.length < 5) {
    return DEFAULT_DELIMITERS;
  }

  const field = header[3];
  const encoding = header.slice(4).split(field)[0] ?? '';
  return {
    field,
    component: encoding[0] ?? DEFAULT_DELIMITERS.component,
    repetition: encoding[1] ?? DEFAULT_DELIMITERS.repetition,
    escape: encoding[2] ?? DEFAULT_DELIMITERS.escape,
    subcomponent: encoding[3] ?? DEFAULT_DELIMITERS.subcomponent,
  };
}

/** Splits a message into non-empty segment lines on CR, LF, or CRLF. */
export function splitSegments(message: string): string[] {
  return message
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim().length > 0);
}

/** Splits a segment into raw fields using the declared field delimiter. */
export function splitFields(segment: string, delimiters: Hl7Delimiters): string[] {
  return segment.split(delimiters.field);
}

/** Extracts the three-character segment name, with special handling for MSH. */
export function segmentName(parts: string[], raw: string): string {
  if (raw.startsWith('MSH')) {
    return 'MSH';
  }
  return (parts[0] ?? '').slice(0, 3);
}

/**
 * Converts a 1-based HL7 field number to its array index after splitting a
 * segment on the field delimiter. MSH-1 is the delimiter itself, so MSH-2 is at
 * index 1; other segments have their first field at index 1.
 */
export function logicalFieldIndex(name: string, field: number): number {
  if (name === 'MSH') {
    return field - 1;
  }
  return field;
}
