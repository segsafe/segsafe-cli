// SPDX-License-Identifier: Apache-2.0
import { parseHl7 } from './msh.js';
import { getDelimiters, splitFields, splitSegments } from './tokenizer.js';
import type { ValidationResult } from '../types.js';

/**
 * Checks required MSH fields and delimiters, appending structural errors and
 * non-fatal warnings to the supplied arrays.
 */
function validateHeader(
  header: string,
  messageNumber: number,
  errors: string[],
  warnings: string[],
): void {
  const delimiters = getDelimiters(header);
  const fieldSeparator = header[3] ?? '';

  if (!fieldSeparator || /[A-Za-z0-9\s]/.test(fieldSeparator)) {
    errors.push(`Message ${messageNumber}: MSH field separator is missing or invalid`);
    return;
  }

  const parts = splitFields(header, delimiters);
  const encoding = parts[1] ?? '';
  if (encoding.length < 4) {
    errors.push(`Message ${messageNumber}: MSH-2 encoding characters are missing or incomplete`);
  }

  const messageType = parts[8] ?? '';
  if (messageType.length === 0) {
    errors.push(`Message ${messageNumber}: MSH-9 message type is required`);
  } else if (!messageType.includes(delimiters.component)) {
    warnings.push(`Message ${messageNumber}: MSH-9 message type has no trigger event`);
  }

  const controlId = parts[9] ?? '';
  if (controlId.length === 0) {
    warnings.push(`Message ${messageNumber}: MSH-10 message control ID is empty`);
  }

  const version = parts[11] ?? '';
  if (version.length === 0) {
    errors.push(`Message ${messageNumber}: MSH-12 version is required`);
  }
}

/**
 * Validates HL7 v2 structural syntax across all messages in a payload.
 *
 * Checks MSH headers, delimiters, required fields, segment identifiers, and
 * field separator consistency. Syntax-only: policy signatures and content are
 * not inspected. The result is valid when no errors are recorded.
 */
export function validateMessage(raw: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return {
      valid: false,
      messageCount: 0,
      errors: ['Input is empty'],
      warnings,
    };
  }

  const messages = parseHl7(raw);
  if (messages.length === 0) {
    return {
      valid: false,
      messageCount: 0,
      errors: ['No HL7 message found'],
      warnings,
    };
  }

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const messageNumber = messageIndex + 1;
    const message = messages[messageIndex];
    const segments = splitSegments(message);

    if (segments.length === 0) {
      errors.push(`Message ${messageNumber}: no segments found`);
      continue;
    }

    const header = segments[0];
    if (!header.startsWith('MSH')) {
      errors.push(`Message ${messageNumber}: must start with an MSH segment`);
      continue;
    }

    validateHeader(header, messageNumber, errors, warnings);

    const fieldSeparator = header[3] ?? '|';

    for (let segmentIndex = 1; segmentIndex < segments.length; segmentIndex += 1) {
      const segment = segments[segmentIndex];
      const identifier = segment.slice(0, 3);

      if (!/^[A-Z][A-Z0-9]{2}$/.test(identifier)) {
        errors.push(
          `Message ${messageNumber}: segment ${segmentIndex + 1} has an invalid identifier`,
        );
        continue;
      }

      if (identifier === 'MSH') {
        errors.push(`Message ${messageNumber}: unexpected MSH segment inside message body`);
        continue;
      }

      if (segment.length > 3 && segment[3] !== fieldSeparator) {
        errors.push(
          `Message ${messageNumber}: segment ${identifier} does not use the declared field separator`,
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    messageCount: messages.length,
    errors,
    warnings,
  };
}
