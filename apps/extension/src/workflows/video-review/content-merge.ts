import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { isSequenceWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { equalAdvancedContentValue as same } from '../../features/video/review/document';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';
import type { ReviewSessionState } from './session-types';

function conflict(): never {
  throw Error('conflict');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Inputs are parsed by the existing content owner. Anonymous arrays and variant switches are atomic.
function combine(base: unknown, proposed: unknown, current: unknown): unknown {
  if (same(proposed, base) || same(proposed, current)) return current;
  if (same(current, base)) return proposed;
  if (Array.isArray(base) && Array.isArray(proposed) && Array.isArray(current)) {
    if (base.length !== current.length || base.length !== proposed.length) conflict();
    return base.map((item: unknown, index) => {
      const next: unknown = proposed[index];
      const saved: unknown = current[index];
      if (
        !record(item) ||
        typeof item['id'] !== 'string' ||
        !record(next) ||
        !record(saved) ||
        item['id'] !== next['id'] ||
        item['id'] !== saved['id']
      )
        conflict();
      return combine(item, next, saved);
    });
  }
  if (!record(base) || !record(proposed) || !record(current)) conflict();
  const result = { ...current };
  for (const key of new Set([...Object.keys(base), ...Object.keys(proposed)])) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') conflict();
    if (
      ['kind', 'type', 'id', 'mode'].includes(key) &&
      (base[key] !== proposed[key] || base[key] !== current[key])
    )
      conflict();
    if (same(base[key], proposed[key])) continue;
    const value = combine(base[key], proposed[key], current[key]);
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return result;
}

export function mergeReviewContent(
  base: QuickEditAdvancedContent,
  proposed: QuickEditAdvancedContent,
  current: QuickEditAdvancedContent,
  inheritedFontCues?: ReadonlySet<string>
) {
  const merged = combine(base, proposed, current);
  const parsed = loadQuickEditAdvancedContentState(merged, readSpeedRamps);
  if (!parsed || !same(parsed, merged)) conflict();
  // A first override can copy the old track font, including on a duplicate with a new ID.
  const inherited = base.captions?.style.font;
  if (inherited !== current.captions?.style.font && parsed.text) {
    // A temporary font choice must not mask inheritance in the saved document.
    const affected = new Set(inheritedFontCues);
    for (const cue of current.text?.fragments ?? []) {
      if (!cue.style) affected.add(cue.id);
    }
    for (const cue of parsed.text.fragments) {
      if (cue.style && cue.style.font === inherited && affected.has(cue.id)) conflict();
    }
  }
  return parsed;
}

// Only advance over append-only content edits. Retiming, undo, replacement and compaction need a fresh basis.
export function rebaseReviewContent(
  base: ReviewSessionState,
  proposed: QuickEditAdvancedContent,
  current: ReviewSessionState,
  inheritedFontCues?: ReadonlySet<string>
) {
  if (base.snapshot === current.snapshot) return proposed;
  const before = base.snapshot.workspace;
  const after = current.snapshot.workspace;
  if (
    before.aggregateId !== after.aggregateId ||
    isSequenceWorkspace(before) !== isSequenceWorkspace(after) ||
    before.generation !== after.generation ||
    before.sourceAssetId !== after.sourceAssetId ||
    before.sourceMediaId !== after.sourceMediaId ||
    !same(base.document.sequence, current.document.sequence) ||
    !same(before.source, after.source) ||
    !same(before.baseline, after.baseline) ||
    !same(before.advanced.ui.tracks, after.advanced.ui.tracks) ||
    before.cursor !== before.history.length ||
    after.cursor !== after.history.length ||
    before.cursor > after.cursor ||
    before.history.some((entry, i) => !same(entry, after.history[i])) ||
    after.history
      .slice(before.cursor)
      .some((entry) => entry.target !== 'advancedContent' && entry.target !== 'sourceAudio')
  )
    conflict();
  return mergeReviewContent(
    base.document.advancedContent,
    proposed,
    current.document.advancedContent,
    inheritedFontCues
  );
}
