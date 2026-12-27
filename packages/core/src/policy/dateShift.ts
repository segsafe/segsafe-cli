// SPDX-License-Identifier: Apache-2.0
/**
 * Replaces the year of a single compact HL7 or extended ISO date token.
 * Returns the token unchanged when it is not date-like or has an invalid
 * month/day.
 */
function shiftDateToken(token: string, referenceYear: number): string {
  if (token.length < 4) {
    return token;
  }

  const yearString = String(referenceYear).padStart(4, '0');
  const compact = /^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\.\d+)?([+-]\d{4})?$/.exec(token);
  if (compact) {
    const month = compact[2];
    const day = compact[3];
    if (month !== undefined) {
      const monthNumber = Number(month);
      if (monthNumber < 1 || monthNumber > 12) {
        return token;
      }
    }
    if (day !== undefined) {
      const dayNumber = Number(day);
      if (dayNumber < 1 || dayNumber > 31) {
        return token;
      }
    }
    return yearString + token.slice(4);
  }

  const extended = /^(\d{4})(-\d{2}(-\d{2})?)?([T ].*)?$/.exec(token);
  if (extended) {
    return yearString + token.slice(4);
  }

  return token;
}

/**
 * Shifts the year of the first component in every repetition of an HL7 field
 * value to the reference year, preserving month, day, time, and delimiters.
 */
export function shiftDateValue(value: string, referenceYear: number): string {
  if (value.length === 0) {
    return value;
  }

  return value
    .split('~')
    .map((repetition) => {
      const components = repetition.split('^');
      const first = components[0] ?? '';
      components[0] = shiftDateToken(first, referenceYear);
      return components.join('^');
    })
    .join('~');
}
