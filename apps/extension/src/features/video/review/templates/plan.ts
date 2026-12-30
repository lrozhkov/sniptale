import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import { lockedReviewChange } from '../advanced/track-controls';
import type { ReviewSelection } from '../types';
import type { TemplateSnapshot, TemplateTarget } from './contract';

export function templateSelectionKey(selection: ReviewSelection) {
  if (selection.kind === 'audio')
    return JSON.stringify([selection.kind, selection.lane, selection.id]);
  if ('id' in selection) return JSON.stringify([selection.kind, selection.id]);
  return JSON.stringify(selection);
}

export function templateTargetKey(target: TemplateTarget) {
  return target.selection.kind === 'none'
    ? JSON.stringify(['track', target.tool, target.lane])
    : templateSelectionKey(target.selection);
}

export interface TemplateRecipient {
  key: string;
  target?: TemplateTarget;
}

export type TemplateOutcome = 'changed' | 'other' | 'excluded' | 'locked' | 'incompatible' | 'same';

export interface TemplatePlan {
  after: QuickEditAdvancedContent;
  changes: number;
  rows: (TemplateRecipient & { outcome: TemplateOutcome })[];
}

/** One calculation for preview, counts and commit. A target accepts every group or none. */
export function planTemplate(
  before: QuickEditAdvancedContent,
  ui: QuickEditUiState,
  recipients: readonly TemplateRecipient[],
  snapshot: TemplateSnapshot | null,
  excluded: ReadonlySet<string>
): TemplatePlan {
  const plan: TemplatePlan = { after: before, changes: 0, rows: [] };
  const seen = new Set<string>();
  for (const recipient of recipients) {
    const { key, target } = recipient;
    if (seen.has(key)) continue;
    seen.add(key);
    let outcome: TemplateOutcome;
    if (!target || (snapshot && target.tool !== snapshot.tool)) outcome = 'other';
    else if (excluded.has(key)) outcome = 'excluded';
    else if (target.locked || (target.tool === 'source-style' && ui.lockedTracks?.style))
      outcome = 'locked';
    else {
      const after = snapshot ? target.apply(plan.after, snapshot) : null;
      if (!after) outcome = 'incompatible';
      else if (after === plan.after) outcome = 'same';
      else if (lockedReviewChange(ui, plan.after, after)) outcome = 'locked';
      else {
        outcome = 'changed';
        plan.after = after;
        plan.changes++;
      }
    }
    plan.rows.push({ ...recipient, outcome });
  }
  return plan;
}

interface TemplateEntry {
  id: string;
  snapshot: TemplateSnapshot;
}

export function matchingTemplate(
  before: QuickEditAdvancedContent,
  targets: readonly TemplateTarget[],
  entries: readonly TemplateEntry[],
  lastChoice?: string
): string | undefined {
  if (!targets.length) return;
  let match: string | undefined;
  let ambiguous = false;
  for (const { id, snapshot } of entries) {
    if (
      !targets.every(
        (target) => target.tool === snapshot.tool && target.apply(before, snapshot) === before
      )
    )
      continue;
    if (id === lastChoice) return id;
    if (match) ambiguous = true;
    match = id;
  }
  return ambiguous ? undefined : match;
}

export function quickTemplates<T extends TemplateEntry>(
  entries: readonly T[],
  current: string | undefined,
  favorites: ReadonlySet<string>
): T[] {
  const priority = (entry: T) => (entry.id === current ? 0 : favorites.has(entry.id) ? 1 : 2);
  return [...entries].sort((a, b) => priority(a) - priority(b)).slice(0, 2);
}
