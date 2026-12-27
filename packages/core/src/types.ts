// SPDX-License-Identifier: Apache-2.0
export type RuleAction = 'redact' | 'shift-date' | 'redact-obx';

export interface FieldRule {
  id: string;
  segment: string;
  field: number;
  action: RuleAction;
  replacement?: string;
}

export interface ObxRuleConfig {
  typeField: number;
  valueField: number;
  keepTypes: string[];
  shiftTypes: string[];
  redactTypes: string[];
}

export interface ZSegmentPolicy {
  unmappedAction: 'redact' | 'remove' | 'keep';
  warn: boolean;
}

export interface Policy {
  id: string;
  framework: string;
  jurisdiction: string;
  version: string;
  description?: string;
  redactionToken: string;
  rules: FieldRule[];
  obx?: ObxRuleConfig;
  zSegments?: ZSegmentPolicy;
}

export interface ScrubOptions {
  referenceYear?: number;
}

export interface ScrubMetrics {
  rulesFired: number;
  obxRedactions: number;
  unmappedZSegments: number;
  warnings: string[];
}

export interface ScrubResult {
  output: string;
  metrics: ScrubMetrics;
}

export interface ValidationResult {
  valid: boolean;
  messageCount: number;
  errors: string[];
  warnings: string[];
}
