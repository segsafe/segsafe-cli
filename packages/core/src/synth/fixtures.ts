// SPDX-License-Identifier: Apache-2.0
/** Joins a segment name and field values with the standard HL7 field separator. */
function segment(name: string, fields: string[]): string {
  return [name, ...fields].join('|');
}

/** Builds a synthetic HL7 2.5.1 MSH header segment. */
function msh(
  timestamp: string,
  messageType: string,
  controlId: string,
): string {
  return segment('MSH', [
    '^~\\&',
    'SYNTH-APP',
    'SYNTH-FACILITY',
    'SYNTH-RECV',
    'SYNTH-RECV-FACILITY',
    timestamp,
    '',
    messageType,
    controlId,
    'P',
    '2.5.1',
  ]);
}

/** Builds a synthetic PID segment with fake patient identifiers and demographics. */
function pid(number: number, timestamp: string): string {
  const fields = new Array<string>(33).fill('');
  fields[0] = '1';
  fields[2] = `SYNTH-MRN-${String(number).padStart(4, '0')}^^^SYNTH`;
  fields[4] = `SYNTHETIC^PATIENT${number}`;
  fields[6] = '19800101';
  fields[7] = 'F';
  fields[10] = '123 SYNTHETIC ST^^SYNTH CITY^CA^99999^USA';
  fields[12] = '555-010-1001';
  fields[15] = 'S';
  fields[17] = `SYNTH-ACCT-${String(number).padStart(4, '0')}`;
  fields[18] = '123-45-6789';
  fields[20] = 'SYNTH-LICENSE-0001';
  fields[22] = 'SYNTH PLACE';
  fields[28] = '';
  fields[32] = timestamp;
  return segment('PID', fields);
}

/** Builds a synthetic inpatient PV1 encounter segment. */
function pv1(timestamp: string, discharge: string): string {
  const fields = new Array<string>(45).fill('');
  fields[0] = '1';
  fields[1] = 'I';
  fields[2] = 'SYNTH WARD^101^A';
  fields[3] = 'E';
  fields[4] = 'SYNTH-PREADMIT-0001';
  fields[6] = 'PROVIDER^SYNTH^A';
  fields[18] = 'SYNTH-VISIT-0001';
  fields[43] = timestamp;
  fields[44] = discharge;
  return segment('PV1', fields);
}

/** Builds a complete synthetic ADT^A01 admission message. */
function buildAdt(number: number): string {
  const timestamp = '20240115093000';
  const discharge = '20240116093000';
  const controlId = `SYNTH-${String(number).padStart(2, '0')}-ADT`;
  return [
    msh(timestamp, 'ADT^A01', controlId),
    segment('EVN', ['A01', timestamp, '', '']),
    pid(number, timestamp),
    pv1(timestamp, discharge),
    segment('NK1', [
      '1',
      'RELATIVE^SYNTHETIC',
      'SPO',
      '456 SYNTHETIC AVE^^SYNTH CITY^CA^99999^USA',
      '555-010-2002',
      '',
      '',
      timestamp,
      '',
      '',
      '',
      '',
      'SYNTH ORGANIZATION',
      '',
      '',
      '19750101',
    ]),
  ].join('\r');
}

/** Builds a complete synthetic ORU^R01 observation result message. */
function buildOru(number: number): string {
  const timestamp = '20240115100000';
  const controlId = `SYNTH-${String(number).padStart(2, '0')}-ORU`;
  const orcFields = new Array<string>(9).fill('');
  orcFields[0] = 'RE';
  orcFields[1] = `SYNTH-ORDER-${number}`;
  orcFields[2] = `SYNTH-FILLER-${number}`;
  orcFields[8] = timestamp;

  const obrFields = new Array<string>(8).fill('');
  obrFields[0] = '1';
  obrFields[1] = `SYNTH-ORDER-${number}`;
  obrFields[2] = `SYNTH-FILLER-${number}`;
  obrFields[3] = 'SYNTH-PANEL^SYNTH PANEL^LN';
  obrFields[6] = timestamp;
  obrFields[7] = timestamp;

  const numericObx = new Array<string>(14).fill('');
  numericObx[0] = '1';
  numericObx[1] = 'NM';
  numericObx[2] = 'SYNTH-HGB^HEMOGLOBIN^LN';
  numericObx[4] = '13.5';
  numericObx[5] = 'g/dL';
  numericObx[6] = '12.0-16.0';
  numericObx[7] = 'N';
  numericObx[10] = 'F';
  numericObx[13] = timestamp;

  const textObx = new Array<string>(14).fill('');
  textObx[0] = '2';
  textObx[1] = 'TX';
  textObx[2] = 'SYNTH-NOTE^SYNTHETIC NOTE^LN';
  textObx[4] = 'Synthetic free-text note with no real patient information.';
  textObx[10] = 'F';
  textObx[13] = timestamp;

  return [
    msh(timestamp, 'ORU^R01', controlId),
    pid(number, timestamp),
    segment('ORC', orcFields),
    segment('OBR', obrFields),
    segment('OBX', numericObx),
    segment('OBX', textObx),
    segment('NTE', ['1', 'L', 'Synthetic comment for de-identification testing.']),
  ].join('\r');
}

/**
 * Generates 1-5 synthetic smoke-test fixtures alternating ADT^A01 and ORU^R01.
 *
 * @throws {RangeError} When count is not an integer between 1 and 5.
 */
export function generateSynthFixtures(count: number): string[] {
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    throw new RangeError('count must be an integer between 1 and 5');
  }

  const fixtures: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const number = i + 1;
    fixtures.push(i % 2 === 0 ? buildAdt(number) : buildOru(number));
  }
  return fixtures;
}
