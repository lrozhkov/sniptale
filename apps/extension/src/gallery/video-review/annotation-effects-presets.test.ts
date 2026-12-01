import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import {
  reviewAnnotationHistoryPresetId,
  reviewAnnotationPresetId,
} from './annotation-effects-presets';

const document = readReviewAnnotationEffectDocument(
  readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  )
);
if (!document) throw new Error('Invalid builtin annotation fixture');
const preset = document.controlPresets![0]!;

it('matches effective defaults and ignores content and geometry overrides', () => {
  expect(reviewAnnotationPresetId(document, {}, 'en')).toBe(preset.id);
  expect(
    reviewAnnotationPresetId(document, { ...preset.values, title: 'Changed', anchorX: 120 }, 'ru')
  ).toBe(preset.id);
  expect(reviewAnnotationPresetId(document, { ...preset.values, accent: '#f00' }, 'en')).toBe('');
});

it('compares parsed RGBA including alpha, with exact fallback for unsupported color syntax', () => {
  const custom = { ...document, controlPresets: [{ ...preset, values: { accent: '#ff000080' } }] };
  expect(
    reviewAnnotationPresetId(custom, { accent: 'rgba(255, 0, 0, 0.5019607843137255)' }, 'en')
  ).toBe(preset.id);
  expect(reviewAnnotationPresetId(custom, { accent: 'rgba(255, 0, 0, 1)' }, 'en')).toBe('');
  const unsupported = {
    ...document,
    controlPresets: [{ ...preset, values: { accent: 'color(display-p3 1 0 0)' } }],
  };
  expect(reviewAnnotationPresetId(unsupported, { accent: 'color(display-p3 1 0 0)' }, 'en')).toBe(
    preset.id
  );
  expect(reviewAnnotationPresetId(unsupported, { accent: 'color(display-p3 0 0 0)' }, 'en')).toBe(
    ''
  );
});

it('uses exact numeric values and refuses ambiguous partial presets without choosing an identity', () => {
  const numeric = { ...document, controlPresets: [{ ...preset, values: { fontSize: 24 } }] };
  expect(reviewAnnotationPresetId(numeric, { fontSize: 24 }, 'en')).toBe(preset.id);
  expect(reviewAnnotationPresetId(numeric, { fontSize: 24.000001 }, 'en')).toBe('');
  const duplicate = {
    ...document,
    controlPresets: [
      preset,
      { ...preset, id: 'other', values: { accent: preset.values['accent']! } },
    ],
  };
  expect(reviewAnnotationPresetId(duplicate, preset.values, 'en')).toBe('');
  expect(reviewAnnotationPresetId({ ...document, controlPresets: [] }, {}, 'en')).toBe('');
});

it('keeps the newly applied preset when independent preset controls still match', () => {
  const width = { ...preset, id: 'font-size', values: { fontSize: 44 } };
  const template = { ...document, controlPresets: [preset, width] };
  const annotation: ReviewAnnotationEffect = {
    id: 'callout',
    snapshotId: 'source',
    enabled: true,
    start: 0,
    end: 2,
    attachment: 'viewport',
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    controls: { ...preset.values, fontSize: 24 },
    order: 0,
  };
  const before = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [annotation] },
  };
  const applied = { ...annotation, controls: { ...annotation.controls, ...width.values } };
  const after = { ...before, annotationEffects: { enabled: true, instances: [applied] } };
  expect(reviewAnnotationPresetId(template, applied.controls, 'en')).toBe('');
  expect(
    reviewAnnotationHistoryPresetId(template, annotation, 'en', {
      cursor: 1,
      history: [{ id: 'apply-size', at: 0, target: 'advancedContent', before, after }],
    })
  ).toBe(width.id);
});
