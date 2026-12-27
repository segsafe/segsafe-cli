// SPDX-License-Identifier: Apache-2.0
import { parseHl7 } from '../parser/msh.js';
import {
  getDelimiters,
  logicalFieldIndex,
  segmentName,
  splitFields,
  splitSegments,
} from '../parser/tokenizer.js';
import type {
  FieldRule,
  Policy,
  ScrubMetrics,
  ScrubOptions,
  ScrubResult,
} from '../types.js';
import { shiftDateValue } from './dateShift.js';

export const DEFAULT_REFERENCE_YEAR = 2000;

/** Resolves the reference year and rejects values outside 1-9999. */
function resolveReferenceYear(options?: ScrubOptions): number {
  const year = options?.referenceYear ?? DEFAULT_REFERENCE_YEAR;
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new RangeError('referenceYear must be an integer between 1 and 9999');
  }
  return year;
}

/** Indexes field rules by uppercase segment name while preserving rule order. */
function groupRules(policy: Policy): Map<string, FieldRule[]> {
  const grouped = new Map<string, FieldRule[]>();
  for (const rule of policy.rules) {
    const segment = rule.segment.toUpperCase();
    const existing = grouped.get(segment);
    if (existing) {
      existing.push(rule);
    } else {
      grouped.set(segment, [rule]);
    }
  }
  return grouped;
}

/**
 * Applies an OBX value rule based on the observation value type: keep numeric
 * types, shift date types, and redact everything else while updating metrics.
 */
function applyObxRule(
  parts: string[],
  name: string,
  rule: FieldRule,
  policy: Policy,
  delimiters: ReturnType<typeof getDelimiters>,
  referenceYear: number,
  metrics: ScrubMetrics,
): void {
  const valueField = policy.obx?.valueField ?? rule.field;
  const valueIndex = logicalFieldIndex(name, valueField);
  const value = parts[valueIndex] ?? '';
  if (value.length === 0) {
    return;
  }

  const typeField = policy.obx?.typeField ?? 2;
  const typeIndex = logicalFieldIndex(name, typeField);
  const rawType = parts[typeIndex] ?? '';
  const valueType = (rawType.split(delimiters.component)[0] ?? '').trim().toUpperCase();

  if ((policy.obx?.keepTypes ?? []).includes(valueType)) {
    return;
  }

  if ((policy.obx?.shiftTypes ?? []).includes(valueType)) {
    const shifted = shiftDateValue(value, referenceYear);
    if (shifted !== value) {
      parts[valueIndex] = shifted;
      metrics.rulesFired += 1;
    }
    return;
  }

  const token = rule.replacement ?? policy.redactionToken;
  if (value !== token) {
    parts[valueIndex] = token;
    metrics.rulesFired += 1;
    metrics.obxRedactions += 1;
  }
}

/**
 * Deterministically scrubs one or more HL7 messages using an in-memory policy.
 *
 * Redacts matching fields, shifts date fields to the reference year, handles
 * OBX value types, and redacts/removes/keeps unmapped Z segments according to
 * policy. Returns scrubbed output with segment CR framing, messages joined by
 * LF, and aggregate metrics plus warnings.
 */
export function scrubMessage(raw: string, policy: Policy, options?: ScrubOptions): ScrubResult {
  const referenceYear = resolveReferenceYear(options);
  const metrics: ScrubMetrics = {
    rulesFired: 0,
    obxRedactions: 0,
    unmappedZSegments: 0,
    warnings: [],
  };
  const messages = parseHl7(raw);
  const rulesBySegment = groupRules(policy);
  const outputMessages: string[] = [];

  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    const segments = splitSegments(message);
    if (segments.length === 0) {
      continue;
    }

    const delimiters = getDelimiters(message);
    if (!segments[0].startsWith('MSH')) {
      metrics.warnings.push(`Message ${messageIndex + 1}: missing MSH header segment`);
    }

    const outputSegments: string[] = [];

    for (const segment of segments) {
      const parts = splitFields(segment, delimiters);
      const name = segmentName(parts, segment);
      const segmentRules = rulesBySegment.get(name) ?? [];

      if (/^Z[A-Z0-9]{2}$/.test(name) && segmentRules.length === 0) {
        metrics.unmappedZSegments += 1;
        const action = policy.zSegments?.unmappedAction ?? 'redact';
        const shouldWarn = policy.zSegments?.warn !== false;

        if (action === 'redact') {
          for (let i = 1; i < parts.length; i += 1) {
            if ((parts[i] ?? '').length > 0) {
              parts[i] = policy.redactionToken;
            }
          }
          if (shouldWarn) {
            metrics.warnings.push(
              `Message ${messageIndex + 1}: unmapped Z segment ${name} was redacted`,
            );
          }
          outputSegments.push(parts.join(delimiters.field));
          continue;
        }

        if (action === 'remove') {
          if (shouldWarn) {
            metrics.warnings.push(
              `Message ${messageIndex + 1}: unmapped Z segment ${name} was removed`,
            );
          }
          continue;
        }

        if (shouldWarn) {
          metrics.warnings.push(
            `Message ${messageIndex + 1}: unmapped Z segment ${name} was kept unchanged`,
          );
        }
        outputSegments.push(segment);
        continue;
      }

      for (const rule of segmentRules) {
        if (rule.action === 'redact-obx') {
          applyObxRule(parts, name, rule, policy, delimiters, referenceYear, metrics);
          continue;
        }

        if (name === 'MSH' && rule.field === 1) {
          continue;
        }

        const index = logicalFieldIndex(name, rule.field);
        if (index < 1 || index >= parts.length) {
          continue;
        }

        const value = parts[index] ?? '';
        if (value.length === 0) {
          continue;
        }

        if (rule.action === 'redact') {
          const token = rule.replacement ?? policy.redactionToken;
          if (value !== token) {
            parts[index] = token;
            metrics.rulesFired += 1;
          }
          continue;
        }

        if (rule.action === 'shift-date') {
          const shifted = shiftDateValue(value, referenceYear);
          if (shifted !== value) {
            parts[index] = shifted;
            metrics.rulesFired += 1;
          }
          continue;
        }

        metrics.warnings.push(
          `Unsupported action for rule ${rule.id} on segment ${name}`,
        );
      }

      outputSegments.push(parts.join(delimiters.field));
    }

    const outputMessage = outputSegments.join('\r');
    if (outputMessage.length > 0) {
      outputMessages.push(outputMessage);
    }
  }

  return {
    output: outputMessages.join('\n'),
    metrics,
  };
}
