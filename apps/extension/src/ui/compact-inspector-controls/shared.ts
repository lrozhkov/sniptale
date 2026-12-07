import { translate } from '../../platform/i18n';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

/** Blank space beside a native text input focuses it without inheriting a stale caret. */
export function focusTextInputAtEnd(input: HTMLInputElement | null): void {
  if (!input || input.disabled) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
}

export type CompactInspectorUnit =
  | 'px'
  | '%'
  | 'deg'
  | 's'
  | 'ms'
  | 'hz'
  | 'ratio'
  | 'count'
  | 'db'
  | 'semitones'
  | 'x'
  | '';

export type CompactInspectorNumericScrub = {
  min: number;
  max: number;
  step?: number | undefined;
  toValue?: ((scrubValue: number) => number) | undefined;
  value?: number | undefined;
};

type CompactInspectorNumericFormat = {
  precision?: number | undefined;
  unit?: CompactInspectorUnit | undefined;
};

export function clampNumber(value: number, min?: number, max?: number): number {
  if (!Number.isFinite(value)) {
    return min ?? 0;
  }

  return Math.min(max ?? value, Math.max(min ?? value, value));
}

export function resolveCompactUnitLabel(unit: CompactInspectorUnit = ''): string {
  if (unit === 's') return translate('common.units.seconds');
  if (unit === 'db') return translate('common.units.db');
  if (unit === 'semitones') return translate('common.units.semitones');
  if (unit === 'hz') return translate('common.units.hz');
  if (unit === 'count') return translate('common.units.count');
  if (unit === 'ratio') return '×';
  return unit === 'deg' ? '°' : unit;
}

export function formatCompactEditNumber(
  value: number | null,
  { precision }: Pick<CompactInspectorNumericFormat, 'precision'> = {}
): string {
  if (value === null) {
    return '';
  }
  if (!Number.isFinite(value)) {
    return '0';
  }

  const normalizedPrecision = precision ?? (Number.isInteger(value) ? 0 : 2);
  const fixed = value.toFixed(normalizedPrecision);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

export function parseCompactNumber(value: string, unit: CompactInspectorUnit = ''): number | null {
  const trimmed = value.trim();
  const unitLabel = resolveCompactUnitLabel(unit);
  const withoutApiUnit = unit && trimmed.endsWith(unit) ? trimmed.slice(0, -unit.length) : trimmed;
  const withoutUnit =
    unitLabel && withoutApiUnit.endsWith(unitLabel)
      ? withoutApiUnit.slice(0, -unitLabel.length)
      : withoutApiUnit;
  if (!withoutUnit.trim()) return null;
  const parsed = Number(withoutUnit.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/** Shared disclosure input; workspace owners retain preference storage and DOM styling. */
export interface InspectorDisclosureProps {
  label: string;
  preferenceId: string;
  children: ReactNode;
  icon?: LucideIcon;
  level?: 'section' | 'group';
  initiallyOpen?: boolean;
}
