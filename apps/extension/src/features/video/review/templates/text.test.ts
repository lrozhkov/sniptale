import { expect, expectTypeOf, it, vi } from 'vitest';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { shapeParent } from '../../project/motion/shape-parent';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import type { QuickEditAdvancedContent } from '../advanced/types';
import { createReviewRectangle } from '../annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../annotation-effects/text-appearance';
import {
  applyReviewTextTemplate,
  captureReviewTextTemplate,
  parseReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from '../annotation-effects/text-templates';
import {
  textLoopFields,
  textTransitionFields,
  type ReviewAnnotationTextClip,
  type TextMotionFields,
} from '../annotation-effects/types';
import { parseTextClip } from '../annotation-effects/validation';
import type { TemplateFields, TemplateSnapshot } from './contract';
import { asTextTemplate, textAdapter, textSnapshot } from './text';

// Exercise a future parameter through the production defaults, validators and adapter.
vi.mock(import('../annotation-effects/types'), async (load) => {
  const owner = await load();
  const textLoopFields = {
    ...owner.textLoopFields,
    phase: { ...owner.textLoopFields.amount, initial: 0.35 },
  };
  return { ...owner, textLoopFields };
});

function title(id: string, order: number) {
  return createReviewAnnotationTextClip(id, 'Private title ' + id, order, order + 0.25, order);
}

function content(...textClips: ReviewAnnotationTextClip[]) {
  return {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], textClips },
  };
}

function snapshot(groups: TemplateSnapshot['groups']): TemplateSnapshot {
  return { version: 1, tool: 'text', groups };
}

function otherValues(fields: TextMotionFields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [
      name,
      'values' in field
        ? field.values.find((choice) => choice !== field.initial)
        : field.initial === field.min
          ? field.max
          : field.min,
    ])
  );
}

it('requires a decision for a new optional clip field and infers motion keys from their owner', () => {
  type Extended = ReviewAnnotationTextClip & { privateReference?: string };
  expectTypeOf<TemplateFields<ReviewAnnotationTextClip, string>>().not.toMatchTypeOf<
    TemplateFields<Extended, string>
  >();
  expectTypeOf<keyof ReviewAnnotationTextClip['loop']>().toEqualTypeOf<
    keyof typeof textLoopFields
  >();
  expect(title('sample', 0).loop).toMatchObject({ phase: 0.35 });
});

it('round trips every declared motion value through JSON, applies to two titles and matches again', () => {
  const source = title('source', 3);
  const transition = otherValues(textTransitionFields);
  const expected = { entrance: transition, loop: otherValues(textLoopFields), exit: transition };
  Object.assign(source.entrance, expected.entrance);
  Object.assign(source.loop, expected.loop);
  Object.assign(source.exit, expected.exit);
  expect(parseTextClip(source)).toMatchObject(expected);
  const saved = textAdapter.targets(content(source))[0]!.snapshot;
  const serialized = JSON.stringify(saved.groups);
  expect(serialized).not.toContain('source');
  source.loop.amount = 0.91;
  const stored: unknown = JSON.parse(serialized);
  expect(saved.groups).toMatchObject({ motion: expected });
  if (!isPlainRecord(stored)) throw new Error('Invalid template');
  const read = textAdapter.parse(snapshot({ motion: stored['motion'] }))!;
  expect(read.groups).toEqual({ motion: expected });
  expect(asTextTemplate(read)).toBeNull();

  const first = title('first', 0);
  const second = title('second', 1);
  first.phaseIn = 0.08;
  first.motionRotation = Math.PI / 3;
  second.color = '#abcdee';
  second.graphicTrack = 'track-b';
  second.binding = 'recording';
  second.visualAnchor = [{ start: 5, end: 5.25, rate: 1, offset: 0 }];
  const before = content(first, second);
  const [a, b] = textAdapter.targets(before);
  const one = a!.apply(before, read)!;
  expect(one.annotationEffects!.textClips).toEqual([{ ...first, ...expected }, second]);
  const two = b!.apply(one, read)!;
  expect(two.annotationEffects!.textClips).toEqual([
    { ...first, ...expected },
    { ...second, ...expected },
  ]);
  expect(two.annotationEffects!.textClips![0]!.loop).not.toBe(
    two.annotationEffects!.textClips![1]!.loop
  );
  expect(a!.apply(two, read)).toBe(two);
  expect(b!.apply(two, read)).toBe(two);
  expect(before.annotationEffects.textClips[0]!.loop).toMatchObject({ phase: 0.35 });
});

it('preserves each missing legacy phase and counts two real changes for explicit zero', () => {
  for (const template of Object.values(reviewBuiltinTextTemplates))
    expect(asTextTemplate(textSnapshot(template))).toEqual(template);
  const marker = reviewBuiltinTextTemplates.marker;
  const old = textSnapshot(parseReviewTextTemplate(marker)!);
  const first = applyReviewTextTemplate(title('first', 0), marker);
  const second = applyReviewTextTemplate(title('second', 1), marker);
  Object.assign(second.loop, { phase: 0.65 });
  expect(captureReviewTextTemplate(second)).toEqual(marker);
  const modified = content({ ...second, color: '#432188' });
  const corrected = textAdapter.targets(modified)[0]!.apply(modified, old)!;
  expect(corrected.annotationEffects!.textClips).toEqual([second]);
  const before = content(first, second);
  const targets = textAdapter.targets(before);
  const zero = textAdapter.parse(snapshot({ motion: { loop: { phase: 0 } } }))!;
  expect(asTextTemplate(textSnapshot(second))).toBeNull();
  expect(zero.groups).toEqual({ motion: { loop: { phase: 0 } } });
  let after: QuickEditAdvancedContent = before;
  for (const target of targets) {
    expect(target.apply(before, old)).toBe(before);
    const changed = target.apply(after, zero)!;
    expect(changed).not.toBe(after);
    expect(target.apply(changed, zero)).toBe(changed);
    after = changed;
  }
  expect(after.annotationEffects!.textClips!.map((item) => item.loop)).toEqual([
    { ...first.loop, phase: 0 },
    { ...second.loop, phase: 0 },
  ]);
  expect(first.loop).toMatchObject({ phase: 0.35 });
  expect(second.loop).toMatchObject({ phase: 0.65 });
});

it('applies explicit false and inactive settings while retaining the receiver’s links and geometry', () => {
  const clip = title('receiver', 1);
  const parent = createReviewRectangle(0, 3, 0);
  clip.parent = shapeParent(parent.id, parent);
  clip.motionRotation = 0.7;
  clip.layerStyle = {
    mask: { sourceId: parent.id, feather: 8, inverted: true },
    blend: 'overlay',
  };
  clip.appearance = structuredClone(legacyReviewTextAppearance);
  clip.appearance.family = `face-file-${'e'.repeat(64)}`;
  clip.appearance.weight = 375;
  const before: QuickEditAdvancedContent = content(clip);
  before.annotationEffects!.shapeClips = [parent];
  const target = textAdapter.targets(before)[0]!;
  expect(target.snapshot.groups).not.toHaveProperty('position');
  expect(target.snapshot.groups['font']).toMatchObject({
    family: clip.appearance.family,
    weight: 375,
  });
  expect(JSON.stringify(target.snapshot)).not.toContain(parent.id);
  const font = snapshot({ font: target.snapshot.groups['font'] });
  const other = content(title('unrelated', 0));
  const formatted = textAdapter.targets(other)[0]!.apply(other, font)!;
  expect(formatted.annotationEffects!.textClips![0]!.appearance).toEqual(clip.appearance);
  const settings = snapshot({
    paint: { outline: { enabled: false }, shadow: { opacity: 0 } },
    motion: { loop: { preset: 'none', amount: 0 } },
    blend: { blend: null },
  });
  const changed = target.apply(before, settings)!.annotationEffects!.textClips![0]!;
  expect(changed).toEqual({
    ...clip,
    layerStyle: { mask: clip.layerStyle.mask },
    loop: { ...clip.loop, amount: 0 },
    appearance: {
      ...clip.appearance,
      outline: { ...clip.appearance.outline, enabled: false },
      shadow: { ...clip.appearance.shadow, opacity: 0 },
    },
  });
  expect(target.apply(before, snapshot({ ...settings.groups, position: { x: 0 } }))).toBeNull();
});

it('uses an opt-in viewport position, refuses invalid or unavailable groups and validates the merged face', () => {
  const receiver = title('receiver', 0);
  receiver.appearance = { ...legacyReviewTextAppearance, weight: 900 };
  const before = content(receiver);
  const target = textAdapter.targets(before)[0]!;
  expect(target.optional).toContain('position');
  expect(
    target.apply(before, snapshot({ position: { x: 0 } }))!.annotationEffects!.textClips![0]
  ).toEqual({
    ...receiver,
    transform: { ...receiver.transform, x: 0 },
  });
  const inconsistent = snapshot({ font: { family: 'oswald' }, paint: { color: '#000000' } });
  expect(textAdapter.parse(inconsistent)).toEqual(inconsistent);
  expect(target.apply(before, inconsistent)).toBeNull();
  expect(receiver.color).toBe('#ffffff');
  for (const bad of [
    {},
    { font: { family: 'face-file-invalid' } },
    { font: { family: 'oswald', weight: 900 } },
    { motion: { loop: { phase: 1.1 } } },
    { motion: { loop: { amount: Number.NaN } } },
    { motion: { entrance: { preset: 'unknown' } } },
    { motion: { exit: { unclassified: 1 } } },
    { motion: { loop: {} } },
    { position: { rotation: 12 } },
    { paint: { shadow: { enabled: false, assetId: 'private' } } },
    { blend: { mask: { sourceId: 'forged' } } },
    { text: 'do not copy' },
  ]) {
    expect(textAdapter.parse(snapshot(bad))).toBeNull();
    expect(target.apply(before, snapshot(bad))).toBeNull();
  }
});
