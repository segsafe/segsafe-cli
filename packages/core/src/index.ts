// SPDX-License-Identifier: Apache-2.0
import policyData from '../policies/hipaa-baseline.json' with { type: 'json' };
import type { Policy } from './types.js';

export const hipaaBaseline: Policy = policyData as Policy;

export { parseHl7 } from './parser/msh.js';
export { scrubMessage } from './policy/evaluator.js';
export { validateMessage } from './parser/validate.js';
export { generateSynthFixtures } from './synth/fixtures.js';

export type {
  FieldRule,
  ObxRuleConfig,
  Policy,
  RuleAction,
  ScrubMetrics,
  ScrubOptions,
  ScrubResult,
  ValidationResult,
  ZSegmentPolicy,
} from './types.js';
