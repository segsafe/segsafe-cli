// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { hipaaBaseline, scrubMessage, type FieldRule, type Policy } from '../src/index.js';

const REFERENCE_YEAR = 2030;
const DATE_VALUE = '20240115093000';
const SHIFTED_DATE = '20300115093000';
const REDACTION_TOKEN = '[REDACTED]';

// MSH-2 through MSH-12. MSH-4, MSH-6, and MSH-7 are empty so they do not
// trigger unrelated baseline rules when testing other segments/fields.
const MSH_FIELDS = ['^~\\&', 'APP', '', 'FAC', '', '', '', 'ADT^A01', '1', 'P', '2.5.1'];

function header(): string {
  return ['MSH', ...MSH_FIELDS].join('|');
}

/** Builds a message whose only populated rule target is the given rule's field. */
function messageForRule(rule: FieldRule): string {
  const value = rule.action === 'shift-date' ? DATE_VALUE : 'SENSITIVE-VALUE';

  if (rule.segment === 'MSH') {
    const fields = [...MSH_FIELDS];
    fields[rule.field - 2] = value;
    return ['MSH', ...fields].join('|');
  }

  const fields = new Array<string>(rule.field + 1).fill('');
  fields[0] = rule.segment;
  fields[rule.field] = value;
  if (rule.action === 'redact-obx') {
    fields[2] = 'TX';
  }
  return [header(), fields.join('|')].join('\r');
}

/** Reads the logical HL7 field of the target segment from scrubbed output. */
function outputField(output: string, rule: FieldRule): string {
  const wantedPrefix = rule.segment === 'MSH' ? 'MSH' : `${rule.segment}|`;
  const segment = output.split('\r').find((line) => line.startsWith(wantedPrefix));
  expect(segment, `missing ${rule.segment} segment in scrubbed output`).toBeDefined();
  const parts = (segment ?? '').split('|');
  const index = rule.segment === 'MSH' ? rule.field - 1 : rule.field;
  return parts[index] ?? '';
}

/** Builds a single OBX segment message with a configurable value type/value. */
function obxMessage(type: string, value: string, typeField = 2, valueField = 5): string {
  const fields = new Array<string>(Math.max(typeField, valueField, 5) + 1).fill('');
  fields[0] = 'OBX';
  fields[typeField] = type;
  fields[valueField] = value;
  return [header(), fields.join('|')].join('\r');
}

function minimalPolicy(overrides: Partial<Policy> = {}): Policy {
  return {
    id: 'test-policy',
    framework: 'test',
    jurisdiction: 'TEST',
    version: '0.0.1',
    redactionToken: '***',
    rules: [],
    ...overrides,
  };
}

describe('hipaa-baseline policy metadata', () => {
  it('loads the expected baseline policy metadata and configuration', () => {
    expect(hipaaBaseline.id).toBe('hipaa-baseline');
    expect(hipaaBaseline.framework).toContain('HIPAA');
    expect(hipaaBaseline.jurisdiction).toBe('US');
    expect(hipaaBaseline.version).toBe('1.0.0');
    expect(hipaaBaseline.description).toBeTruthy();
    expect(hipaaBaseline.redactionToken).toBe(REDACTION_TOKEN);
    expect(hipaaBaseline.obx).toEqual({
      typeField: 2,
      valueField: 5,
      keepTypes: ['NM', 'SI', 'SN'],
      shiftTypes: ['TS', 'DT', 'TM'],
      redactTypes: [
        'TX',
        'FT',
        'ST',
        'CE',
        'CWE',
        'CNE',
        'CF',
        'CX',
        'XPN',
        'XAD',
        'XTN',
        'ED',
        'RP',
        'DR',
        'ID',
        'EI',
        'HD',
        'IS',
      ],
    });
    expect(hipaaBaseline.zSegments).toEqual({ unmappedAction: 'redact', warn: true });
  });

  it('defines structurally valid and unique rules', () => {
    const ids = hipaaBaseline.rules.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const rule of hipaaBaseline.rules) {
      expect(rule.segment).toMatch(/^[A-Z][A-Z0-9]{2}$/);
      expect(Number.isInteger(rule.field)).toBe(true);
      expect(rule.field).toBeGreaterThanOrEqual(1);
      expect(['redact', 'shift-date', 'redact-obx']).toContain(rule.action);
    }

    const obxRules = hipaaBaseline.rules.filter((rule) => rule.action === 'redact-obx');
    expect(obxRules).toHaveLength(1);
    expect(obxRules[0]?.segment).toBe('OBX');
    expect(obxRules[0]?.field).toBe(hipaaBaseline.obx?.valueField);
  });
});

describe('hipaa-baseline rule coverage', () => {
  for (const rule of hipaaBaseline.rules) {
    it(`${rule.id} performs ${rule.action} on ${rule.segment}-${rule.field}`, () => {
      const result = scrubMessage(messageForRule(rule), hipaaBaseline, {
        referenceYear: REFERENCE_YEAR,
      });
      const actual = outputField(result.output, rule);

      if (rule.action === 'shift-date') {
        expect(actual).toBe(SHIFTED_DATE);
      } else {
        expect(actual).toBe(rule.replacement ?? REDACTION_TOKEN);
      }

      expect(result.metrics.rulesFired).toBe(1);
      expect(result.metrics.obxRedactions).toBe(rule.action === 'redact-obx' ? 1 : 0);
      expect(result.metrics.unmappedZSegments).toBe(0);
      expect(result.metrics.warnings).toEqual([]);
    });
  }
});

describe('OBX policy handling', () => {
  it('keeps every configured keep type unchanged', () => {
    for (const type of hipaaBaseline.obx?.keepTypes ?? []) {
      const result = scrubMessage(obxMessage(type, '13.5'), hipaaBaseline, {
        referenceYear: REFERENCE_YEAR,
      });
      expect(outputField(result.output, { id: 'obx', segment: 'OBX', field: 5, action: 'redact' })).toBe(
        '13.5',
      );
      expect(result.metrics.rulesFired).toBe(0);
      expect(result.metrics.obxRedactions).toBe(0);
    }
  });

  it('shifts every configured shift type date', () => {
    for (const type of hipaaBaseline.obx?.shiftTypes ?? []) {
      const result = scrubMessage(obxMessage(type, DATE_VALUE), hipaaBaseline, {
        referenceYear: REFERENCE_YEAR,
      });
      expect(outputField(result.output, { id: 'obx', segment: 'OBX', field: 5, action: 'redact' })).toBe(
        SHIFTED_DATE,
      );
      expect(result.metrics.rulesFired).toBe(1);
      expect(result.metrics.obxRedactions).toBe(0);
    }
  });

  it('redacts every configured redact type and unknown value types', () => {
    const types = [...(hipaaBaseline.obx?.redactTypes ?? []), 'UNKNOWN'];
    for (const type of types) {
      const result = scrubMessage(obxMessage(type, 'Sensitive free text'), hipaaBaseline, {
        referenceYear: REFERENCE_YEAR,
      });
      expect(outputField(result.output, { id: 'obx', segment: 'OBX', field: 5, action: 'redact' })).toBe(
        REDACTION_TOKEN,
      );
      expect(result.metrics.rulesFired).toBe(1);
      expect(result.metrics.obxRedactions).toBe(1);
    }
  });

  it('honors custom OBX typeField and valueField configuration', () => {
    const policy = minimalPolicy({
      obx: {
        typeField: 4,
        valueField: 6,
        keepTypes: ['NM'],
        shiftTypes: [],
        redactTypes: ['TX'],
      },
      rules: [{ id: 'custom-obx', segment: 'OBX', field: 6, action: 'redact-obx' }],
    });

    const kept = scrubMessage(obxMessage('NM', '42', 4, 6), policy);
    expect(kept.output).toContain('42');
    expect(kept.metrics.obxRedactions).toBe(0);

    const redacted = scrubMessage(obxMessage('TX', 'secret', 4, 6), policy);
    expect(outputField(redacted.output, { id: 'x', segment: 'OBX', field: 6, action: 'redact' })).toBe(
      '***',
    );
    expect(redacted.metrics.obxRedactions).toBe(1);
  });
});

describe('Z segment policy handling', () => {
  const zMessage = [header(), 'ZXX|SECRET|MORE'].join('\r');

  it('redacts unmapped Z segments by default', () => {
    const result = scrubMessage(zMessage, hipaaBaseline);
    expect(result.output).toContain(`ZXX|${REDACTION_TOKEN}|${REDACTION_TOKEN}`);
    expect(result.metrics.unmappedZSegments).toBe(1);
    expect(result.metrics.warnings.some((warning) => warning.includes('ZXX'))).toBe(true);
  });

  it('removes unmapped Z segments when configured', () => {
    const policy = minimalPolicy({ zSegments: { unmappedAction: 'remove', warn: true } });
    const result = scrubMessage(zMessage, policy);
    expect(result.output).toBe(header());
    expect(result.metrics.unmappedZSegments).toBe(1);
    expect(result.metrics.warnings.some((warning) => warning.includes('removed'))).toBe(true);
  });

  it('keeps unmapped Z segments when configured', () => {
    const policy = minimalPolicy({ zSegments: { unmappedAction: 'keep', warn: true } });
    const result = scrubMessage(zMessage, policy);
    expect(result.output).toBe(zMessage);
    expect(result.metrics.unmappedZSegments).toBe(1);
    expect(result.metrics.warnings.some((warning) => warning.includes('kept unchanged'))).toBe(true);
  });

  it('suppresses warnings when warn is false', () => {
    for (const action of ['redact', 'remove', 'keep'] as const) {
      const policy = minimalPolicy({ zSegments: { unmappedAction: action, warn: false } });
      const result = scrubMessage(zMessage, policy);
      expect(result.metrics.unmappedZSegments).toBe(1);
      expect(result.metrics.warnings).toEqual([]);
    }
  });

  it('applies explicit rules to mapped Z segments without unmapped handling', () => {
    const policy = minimalPolicy({
      zSegments: { unmappedAction: 'remove', warn: true },
      rules: [
        { id: 'zxx-2-redact', segment: 'ZXX', field: 2, action: 'redact' },
        { id: 'zxx-3-shift', segment: 'ZXX', field: 3, action: 'shift-date' },
      ],
    });
    const message = [header(), `ZXX|KEEP|SECRET|${DATE_VALUE}`].join('\r');
    const result = scrubMessage(message, policy, { referenceYear: REFERENCE_YEAR });

    expect(result.output).toContain(`ZXX|KEEP|***|${SHIFTED_DATE}`);
    expect(result.metrics.rulesFired).toBe(2);
    expect(result.metrics.unmappedZSegments).toBe(0);
    expect(result.metrics.warnings).toEqual([]);
  });
});

describe('custom policy replacements', () => {
  it('uses rule-specific replacement tokens over the policy default', () => {
    const policy = minimalPolicy({
      redactionToken: '***',
      rules: [
        { id: 'custom-redact', segment: 'NTE', field: 3, action: 'redact', replacement: 'MASKED' },
        { id: 'default-redact', segment: 'PID', field: 5, action: 'redact' },
      ],
    });
    const message = [header(), 'PID|1||123||SECRET', 'NTE|1|L|note'].join('\r');
    const result = scrubMessage(message, policy);

    expect(result.output).toContain('PID|1||123||***');
    expect(result.output).toContain('NTE|1|L|MASKED');
    expect(result.metrics.rulesFired).toBe(2);
  });
});
