import { parseColor } from '@sniptale/foundation/color';
import type { EffectControlSet } from '@sniptale/runtime-contracts/effect-controls';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import type { ReviewOperation } from '../../features/video/review/types';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';

/** The last matching appearance must belong to the currently applied history branch. */
export function reviewAnnotationHistoryPresetId(
  document: EffectControlSet,
  instance: Pick<ReviewAnnotationEffect, 'id' | 'snapshotId'>,
  locale: string,
  workspace: { history: readonly ReviewOperation[]; cursor: number } | undefined
): string {
  if (!workspace || !document.controlPresets?.length) return '';
  const sameInstance = (effect: ReviewAnnotationEffect) =>
    effect.id === instance.id && effect.snapshotId === instance.snapshotId;
  for (let index = workspace.cursor - 1; index >= 0; index--) {
    const operation = workspace.history[index];
    if (operation?.target !== 'advancedContent') continue;
    const previous = operation.before.annotationEffects?.instances.find(sameInstance);
    if (!previous) break;
    const before = matchingPresets(document, previous.controls, locale);
    const next = operation.after.annotationEffects?.instances.find(sameInstance);
    if (next) {
      const added = matchingPresets(document, next.controls, locale).filter(
        (id) => !before.includes(id)
      );
      if (added.length === 1) return added[0]!;
    }
    if (before.length === 1) return before[0]!;
  }
  return '';
}

/** Controls carry appearance; partial presets can identify it only when exactly one matches. */
export function reviewAnnotationPresetId(
  document: EffectControlSet,
  overrides: Readonly<Record<string, string | number>>,
  locale: string
): string {
  const matches = matchingPresets(document, overrides, locale);
  return matches.length === 1 ? matches[0]! : '';
}

function matchingPresets(
  document: EffectControlSet,
  overrides: Readonly<Record<string, string | number>>,
  locale: string
) {
  return (document.controlPresets ?? [])
    .filter((preset) =>
      Object.entries(preset.values).every(([id, expected]) => {
        const control = document.controls.find((item) => item.id === id);
        if (!control) return false;
        const actual = overrides[id] ?? resolveEffectControlDefault(control, locale);
        if (control.kind !== 'color' || typeof actual !== 'string' || typeof expected !== 'string')
          return actual === expected;
        const a = parseColor(actual),
          b = parseColor(expected);
        return a && b
          ? a.red === b.red && a.green === b.green && a.blue === b.blue && a.alpha === b.alpha
          : actual === expected;
      })
    )
    .map((preset) => preset.id);
}
