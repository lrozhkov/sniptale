import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { QuickEditAdvancedContent } from '../advanced/types';
import type { ReviewAnnotationEffectSnapshot } from '../annotation-effects/types';
import type { ReviewSelection } from '../types';

export type TemplateTool =
  | 'text'
  | 'shape'
  | 'graphic'
  | 'audio'
  | 'source-style'
  | 'zoom'
  | 'spatial'
  | 'cursor'
  | 'webcam'
  | 'captions'
  | 'background'
  | 'watermark';

export interface TemplateSnapshot {
  version: 1;
  tool: TemplateTool;
  /** Closed, validated groups. Presence distinguishes transfer from preservation. */
  groups: Readonly<Record<string, unknown>>;
}

/** Never persisted. The caller rebuilds targets from the admitted content before commit. */
export interface TemplateTarget {
  selection: ReviewSelection;
  tool: TemplateTool;
  lane: string;
  name?: string;
  locked?: boolean;
  snapshot: TemplateSnapshot;
  /** Explicit opt-ins such as position do not participate in the default selection. */
  optional?: readonly string[];
  /** Return null for incompatible values and the original content for an exact match. */
  apply(
    content: QuickEditAdvancedContent,
    snapshot: TemplateSnapshot
  ): QuickEditAdvancedContent | null;
}

export interface TemplateAdapter {
  tools: readonly TemplateTool[];
  targets(
    content: QuickEditAdvancedContent,
    effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[]
  ): TemplateTarget[];
  /** Validate and normalize all supplied groups. Reject unknown keys and malformed payloads. */
  parse(value: TemplateSnapshot): TemplateSnapshot | null;
}

/** Mixed models require an explicit disposition even for optional and inherited fields. */
export type TemplateFields<T, Rule extends string> = { [K in keyof T]-?: Rule };

/** Read the declared keys only, never unrelated content on the source. */
export function templateSettings(source: object, rules: Record<string, string>, group: string) {
  const values: Record<string, unknown> = {};
  if (isRecord(source)) {
    for (const [field, rule] of Object.entries(rules)) {
      if (rule === group && Object.hasOwn(source, field)) values[field] = source[field];
    }
  }
  return values;
}
