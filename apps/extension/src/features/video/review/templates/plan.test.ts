import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from '../advanced/defaults';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { reviewBuiltinTextTemplates } from '../annotation-effects/text-templates';
import type { TemplateTarget } from './contract';
import { matchingTemplate, planTemplate, quickTemplates, templateTargetKey } from './plan';
import { parseTemplateSnapshot, templateGroups } from './registry';
import { textAdapter, textSnapshot } from './text';

const marker = textSnapshot(reviewBuiltinTextTemplates.marker);
const motion = templateGroups(marker, ['motion'])!;
const ui = createQuickEditAdvancedState().ui;

function fixture() {
  const before = createQuickEditAdvancedContent();
  const textClips = ['a', 'b', 'c', 'd'].map((id, i) =>
    createReviewAnnotationTextClip(id, id + ' contents', i, i + 1, i)
  );
  before.annotationEffects = { enabled: true, instances: [], textClips };
  const targets = textAdapter.targets(before);
  const rows = targets.map((target) => ({ key: templateTargetKey(target), target }));
  return { before, targets, rows };
}

it('admits only named owners and present validated groups after storage round trips', () => {
  expect(parseTemplateSnapshot(JSON.parse(JSON.stringify(motion)))).toEqual(motion);
  expect(templateGroups(marker, [])).toBeNull();
  for (const bad of [
    null,
    { ...marker, tool: '__proto__' },
    { ...marker, id: 'foreign' },
    { ...marker, version: 2 },
    { ...marker, groups: {} },
    { ...marker, groups: { ...marker.groups, text: 'secret' } },
    { ...marker, groups: { motion: { loop: { amount: NaN } } } },
  ])
    expect(parseTemplateSnapshot(bad)).toBeNull();
});

it('counts distinct recipients, preserves their placement and makes repeat application a no-op', () => {
  const { before, rows } = fixture();
  const exclude = new Set([rows[2]!.key]);
  const selected = [
    ...rows.slice(0, 3),
    rows[0]!,
    { key: 'other' },
    { ...rows[3]!, target: { ...rows[3]!.target, locked: true } },
  ];
  const first = planTemplate(before, ui, selected, motion, exclude);
  expect(first.changes).toBe(2);
  expect(first.rows.map((r) => r.outcome)).toEqual([
    'changed',
    'changed',
    'excluded',
    'other',
    'locked',
  ]);
  const next = first.after.annotationEffects!.textClips!;
  const old = before.annotationEffects!.textClips!;
  for (const index of [0, 1]) {
    expect(next[index]).toEqual({
      ...old[index],
      entrance: reviewBuiltinTextTemplates.marker.entrance,
      loop: reviewBuiltinTextTemplates.marker.loop,
      exit: reviewBuiltinTextTemplates.marker.exit,
    });
  }
  expect(next[2]).toBe(old[2]);
  expect(next[3]).toBe(old[3]);
  const repeat = planTemplate(first.after, ui, selected, motion, exclude);
  expect(repeat.changes).toBe(0);
  expect(repeat.after).toBe(first.after);
  expect(repeat.rows[0]?.outcome).toBe('same');
});

it('skips a whole target when one group is unavailable or the lane is locked', () => {
  const { before, rows } = fixture();
  const locked = planTemplate(
    before,
    { ...ui, lockedTracks: { annotationEffects: true } },
    rows,
    marker,
    new Set()
  );
  expect(locked.changes).toBe(0);
  expect(locked.rows.every((row) => row.outcome === 'locked')).toBe(true);
  const incompatible: TemplateTarget = { ...rows[0]!.target, apply: () => null };
  const plan = planTemplate(before, ui, [{ key: 'a', target: incompatible }], marker, new Set());
  expect(plan.after).toBe(before);
  expect(plan.rows[0]?.outcome).toBe('incompatible');
});

it('checks only included groups for all recipients, resolves ambiguity and prioritizes the last choice', () => {
  const { before, targets, rows } = fixture();
  const { after } = planTemplate(before, ui, rows, marker, new Set());
  const first = { id: 'full', snapshot: marker };
  const second = { id: 'partial', snapshot: motion };
  const clean = { id: 'clean', snapshot: textSnapshot(reviewBuiltinTextTemplates.clean) };
  const entries = [first, second, clean];
  expect(matchingTemplate(after, targets, entries)).toBeUndefined();
  expect(matchingTemplate(after, targets, entries, 'partial')).toBe('partial');
  expect(quickTemplates(entries, 'partial', new Set(['clean', 'partial']))).toEqual([
    second,
    clean,
  ]);
  const edited = structuredClone(after);
  edited.annotationEffects!.textClips![0]!.text = 'New text';
  expect(matchingTemplate(edited, targets, [first])).toBe('full');
  edited.annotationEffects!.textClips![0]!.color = '#112233';
  expect(matchingTemplate(edited, targets, entries)).toBe('partial');
  expect(matchingTemplate(before, targets, [first])).toBeUndefined();
});
