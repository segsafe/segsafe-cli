// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  generateSynthFixtures,
  hipaaBaseline,
  parseHl7,
  scrubMessage,
  validateMessage,
  type Policy,
} from '../src/index.js';

describe('hipaaBaseline', () => {
  it('exposes the US baseline policy', () => {
    expect(hipaaBaseline.id).toBe('hipaa-baseline');
    expect(hipaaBaseline.jurisdiction).toBe('US');
    expect(hipaaBaseline.rules.length).toBeGreaterThan(0);
  });
});

describe('parseHl7', () => {
  it('returns an empty list for empty input', () => {
    expect(parseHl7('')).toEqual([]);
    expect(parseHl7('   \n')).toEqual([]);
  });

  it('splits multi-message MLLP payloads and strips framing', () => {
    const [adt, oru] = generateSynthFixtures(2);
    const framed = `\u000b${adt}\r\u001c\r\u000b${oru}\r\u001c\r`;
    const messages = parseHl7(framed);
    expect(messages).toHaveLength(2);
    expect(messages[0].startsWith('MSH')).toBe(true);
    expect(messages[1].startsWith('MSH')).toBe(true);
    expect(messages.join('\n')).not.toContain('\u000b');
    expect(messages.join('\n')).not.toContain('\u001c');
  });

  it('splits plain multi-message payloads on MSH boundaries', () => {
    const [adt, oru] = generateSynthFixtures(2);
    const messages = parseHl7(`${adt}\n${oru}`);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('ADT^A01');
    expect(messages[1]).toContain('ORU^R01');
  });
});

describe('validateMessage', () => {
  it('accepts generated synthetic fixtures', () => {
    for (const fixture of generateSynthFixtures(5)) {
      const result = validateMessage(fixture);
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.messageCount).toBe(1);
    }
  });

  it('rejects empty input and text without an MSH header', () => {
    expect(validateMessage('').valid).toBe(false);
    const result = validateMessage('not an hl7 message');
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it('rejects malformed headers and segment identifiers', () => {
    const malformed = [
      'MSH|^~|APP|FAC|REC|FAC|20240101||ADT^A01|1|P|2.5',
      'bad|1|2',
    ].join('\r');
    const result = validateMessage(malformed);
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes('MSH-2'))).toBe(true);
    expect(result.errors.some((error) => error.includes('invalid identifier'))).toBe(true);
  });

  it('rejects a full date-less header with missing version', () => {
    const result = validateMessage('MSH|^~\\&|APP|FAC|REC|FAC|20240101||ADT^A01|1|P');
    expect(result.valid).toBe(false);
    expect(result.errors.some((error) => error.includes('MSH-12'))).toBe(true);
  });
});

describe('scrubMessage', () => {
  it('scrubs identifiers, dates, and unmapped Z segments deterministically', () => {
    const fixture = `${generateSynthFixtures(1)[0]}\rZXX|1|SECRET^INFO`;
    const first = scrubMessage(fixture, hipaaBaseline);
    const second = scrubMessage(fixture, hipaaBaseline);

    expect(first.output).toBe(second.output);
    expect(first.output).not.toContain('SYNTHETIC^PATIENT');
    expect(first.output).not.toContain('SYNTH-MRN');
    expect(first.output).not.toContain('123-45-6789');
    expect(first.output).not.toContain('555-010-1001');
    expect(first.output).not.toContain('123 SYNTHETIC ST');
    expect(first.output).not.toContain('SYNTH-VISIT');
    expect(first.output).not.toContain('20240115');
    expect(first.output).not.toContain('19800101');
    expect(first.output).toContain('[REDACTED]');
    expect(first.output).toContain('20000101');
    expect(first.output).toContain('ZXX|[REDACTED]|[REDACTED]');

    expect(first.metrics.rulesFired).toBeGreaterThan(0);
    expect(first.metrics.unmappedZSegments).toBe(1);
    expect(first.metrics.warnings.some((warning) => warning.includes('ZXX'))).toBe(true);
    expect(validateMessage(first.output).valid).toBe(true);
  });

  it('normalizes dates to the requested reference year', () => {
    const fixture = generateSynthFixtures(1)[0];
    const result = scrubMessage(fixture, hipaaBaseline, { referenceYear: 2030 });

    expect(result.output).toContain('20300115');
    expect(result.output).toContain('20300101');
    expect(result.output).not.toContain('2024');
    expect(result.output).not.toContain('1980');
    expect(result.metrics.rulesFired).toBeGreaterThan(0);
  });

  it('redacts OBX text values and notes while keeping numeric values', () => {
    const fixture = generateSynthFixtures(2)[1];
    const result = scrubMessage(fixture, hipaaBaseline);

    expect(result.metrics.obxRedactions).toBe(1);
    expect(result.output).toContain('13.5');
    expect(result.output).not.toContain('Synthetic free-text note');
    expect(result.output).not.toContain('Synthetic comment');
    expect(result.output).toContain('[REDACTED]');
    expect(validateMessage(result.output).valid).toBe(true);
  });

  it('accepts an in-memory custom policy without hardcoded rules', () => {
    const policy: Policy = {
      id: 'custom-test',
      framework: 'Custom Test Policy',
      jurisdiction: 'TEST',
      version: '0.0.1',
      redactionToken: '***',
      rules: [{ id: 'pid-5-mask', segment: 'PID', field: 5, action: 'redact' }],
    };
    const fixture = generateSynthFixtures(1)[0];
    const result = scrubMessage(fixture, policy);

    expect(result.output).toContain('***');
    expect(result.output).not.toContain('SYNTHETIC^PATIENT');
    expect(result.output).toContain('SYNTH-MRN');
    expect(result.metrics.rulesFired).toBe(1);
  });

  it('handles multiple messages in one payload', () => {
    const fixtures = generateSynthFixtures(2);
    const result = scrubMessage(fixtures.join('\n'), hipaaBaseline);

    expect(result.output.split('\n')).toHaveLength(2);
    expect(result.metrics.rulesFired).toBeGreaterThan(5);
    expect(validateMessage(result.output).valid).toBe(true);
  });

  it('scrubs CR-concatenated and MLLP-framed multi-message payloads', () => {
    const [adt, oru] = generateSynthFixtures(2);
    const payloads = [
      `${adt}\r${oru}`,
      `\u000b${adt}\r\u001c\r\u000b${oru}\r\u001c\r`,
    ];

    for (const payload of payloads) {
      const result = scrubMessage(payload, hipaaBaseline);

      expect(result.output.split('\n')).toHaveLength(2);
      expect(result.output).not.toContain('\u000b');
      expect(result.output).not.toContain('\u001c');
      expect(result.output).not.toContain('SYNTHETIC^PATIENT');
      expect(result.metrics.rulesFired).toBeGreaterThan(5);
      const validation = validateMessage(result.output);
      expect(validation.valid).toBe(true);
      expect(validation.messageCount).toBe(2);
    }
  });

  it('rejects invalid reference years and handles empty input', () => {
    expect(() => scrubMessage('', hipaaBaseline, { referenceYear: 0 })).toThrow(RangeError);
    const empty = scrubMessage('', hipaaBaseline);
    expect(empty.output).toBe('');
    expect(empty.metrics).toEqual({
      rulesFired: 0,
      obxRedactions: 0,
      unmappedZSegments: 0,
      warnings: [],
    });
  });
});

describe('generateSynthFixtures', () => {
  it('generates 1 to 5 valid alternating ADT and ORU messages', () => {
    const fixtures = generateSynthFixtures(5);
    expect(fixtures).toHaveLength(5);
    expect(fixtures[0]).toContain('ADT^A01');
    expect(fixtures[1]).toContain('ORU^R01');
    expect(fixtures[2]).toContain('ADT^A01');
    expect(fixtures[3]).toContain('ORU^R01');
    expect(fixtures[4]).toContain('ADT^A01');
    for (const fixture of fixtures) {
      expect(validateMessage(fixture).valid).toBe(true);
    }
  });

  it('rejects out-of-range counts', () => {
    expect(() => generateSynthFixtures(0)).toThrow(RangeError);
    expect(() => generateSynthFixtures(6)).toThrow(RangeError);
    expect(() => generateSynthFixtures(1.5)).toThrow(RangeError);
  });
});
