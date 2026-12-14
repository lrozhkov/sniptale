import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from './advanced/defaults';
import { reviewAdvancedContentBaseline } from './document';
import { planReviewInsertion, planReviewBatch } from './editing-commands';
import type { ReviewDocument } from './types';

const document: ReviewDocument = {
  annotations: [],
  canvasComments: [],
  advancedContent: reviewAdvancedContentBaseline(createQuickEditAdvancedState()),
  edits: [
    { id: 'c', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 's',
      kind: 'speed',
      start: 4,
      end: 8,
      requestedStart: 4,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ],
};
const text = {
  type: 'text.create' as const,
  timeDomain: 'source' as const,
  start: 4,
  end: 8,
  text: 'Test',
};
const focus = {
  type: 'focus.create' as const,
  timeDomain: 'result' as const,
  start: 2,
  end: 4,
  scale: 2,
  centerX: 0.6,
  centerY: 0.45,
};

it('places a source cue and result camera at the same edited time without changing the original', () => {
  const cue = planReviewInsertion(document, 12, text, 'cue');
  const next = planReviewInsertion({ ...document, advancedContent: cue.after }, 12, focus, 'focus');
  expect(next.after.text?.fragments[0]).toMatchObject({
    start: 2,
    end: 4,
    timeDomain: 'result',
    text: 'Test',
  });
  expect(next.after.zoom.regions[0]).toMatchObject({
    start: 2,
    end: 4,
    timeDomain: 'result',
    transform: { scale: 2, centerX: 0.6, centerY: 0.45 },
  });
  expect(document.advancedContent.zoom.regions).toHaveLength(0);
});

it('refuses removed or out-of-range cues and colliding zooms', () => {
  expect(() => planReviewInsertion(document, 12, { ...text, start: 2, end: 4 }, 'a')).toThrow(
    'removed-range'
  );
  expect(() => planReviewInsertion(document, 12, { ...text, end: 13 }, 'b')).toThrow(
    'invalid-range'
  );
  const first = planReviewInsertion(document, 12, focus, 'one');
  expect(() =>
    planReviewInsertion({ ...document, advancedContent: first.after }, 12, focus, 'two')
  ).toThrow('focus-overlap');
});

it('updates narration timing and camera keys, preserving independent text cards', () => {
  const cue = planReviewInsertion(document, 12, text, 't');
  const camera = planReviewInsertion({ ...document, advancedContent: cue.after }, 12, focus, 'f');
  const source = { ...document, advancedContent: camera.after };
  const key = { at: 0, scale: 1.75, centerX: 0.4, centerY: 0.6 };
  const change = { type: 'focus.update' as const, id: 'f', scale: 2, centerX: 0.5, centerY: 0.5 };
  const plan = planReviewBatch(source, 12, [
    {
      type: 'text.update',
      id: 't',
      text: 'Edited',
      range: { timeDomain: 'result', start: 1, end: 3 },
    },
    { ...change, keyframes: [key] },
    {
      type: 'captions.style',
      enabled: true,
      style: { position: 'bottom', fontSize: 0.04, color: '#ffffffff', background: '#000000ff' },
    },
    { ...text, type: 'title.create', fontSize: 0.09 },
  ]);
  expect(plan.after.zoom.regions[0]?.keys).toMatchObject([{ at: 0, transform: { scale: 1.75 } }]);
  expect(plan.after.text?.fragments[0]).toMatchObject({
    text: 'Edited',
    start: 1,
    end: 3,
    revision: 1,
    timingRevision: 1,
  });
  const deleted = planReviewBatch({ ...document, advancedContent: plan.after }, 12, [
    { type: 'text.delete', id: 't' },
    { ...change, keyframes: null },
  ]);
  expect(deleted.after.text?.fragments).toEqual([]);
  expect(deleted.after.zoom.regions[0]?.keys).toBeUndefined();
  expect(deleted.after.annotationEffects?.textClips).toHaveLength(1);
  expect(() => planReviewBatch(source, 12, [{ ...change, keyframes: [key, key] }])).toThrow(
    'invalid-keys'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'text.delete', id: 'missing' }])).toThrow(
    'missing-text'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'text.update', id: 't' }])).toThrow(
    'empty-patch'
  );
  expect(() => planReviewBatch(source, 12, [{ ...change, id: 'missing' }])).toThrow(
    'zoom-required'
  );
  expect(() => planReviewBatch(source, 12, [{ type: 'titles.style', color: '#abcdef' }])).toThrow(
    'empty-patch'
  );
});

it('styles canvas, watermark and title bounds together without changing source state', () => {
  const box = { x: 0.05, y: 0.7, width: 0.8, height: 0.2 };
  const { after } = planReviewBatch(document, 10, [
    {
      type: 'background.style',
      mode: 'gradient',
      color: '#101020ff',
      endColor: '#304080ff',
      padding: 60,
    },
    {
      type: 'watermark.style',
      mode: 'text',
      anchor: 'top-right',
      color: '#ffffff88',
      text: 'Тест',
    },
    {
      type: 'title.create',
      timeDomain: 'result',
      start: 0,
      end: 1,
      text: 'Титр',
      template: 'block',
      box,
    },
  ]);
  expect(after.background).toMatchObject({
    enabled: true,
    type: 'gradient',
    layout: { padding: 60 },
  });
  expect(after.watermark).toMatchObject({
    placement: { anchor: 'top-right' },
    text: { value: 'Тест' },
  });
  expect(after.annotationEffects?.textClips?.[0]?.transform).toMatchObject(box);
  expect(document.advancedContent.background.enabled).toBe(false);
  expect(() => planReviewBatch(document, 10, [{ type: 'watermark.style', mode: 'image' }])).toThrow(
    'image-required'
  );
  expect(() =>
    planReviewBatch(document, 10, [{ type: 'background.style', mode: 'gradient' }])
  ).toThrow('gradient-colors-required');
});

it('resolves local references in order and rejects missing, duplicate and deleted aliases', () => {
  const shape = {
    type: 'shape.create' as const,
    ref: 'plate',
    start: 1,
    end: 3,
    timeDomain: 'result' as const,
  };
  const copy = {
    type: 'object.edit' as const,
    id: '$plate',
    action: 'duplicate' as const,
    ref: 'copy',
  };
  const { after, results } = planReviewBatch(document, 12, [
    shape,
    copy,
    {
      type: 'object.edit',
      action: 'update',
      id: '$copy',
      changes: [{ action: 'set', path: ['x'], value: 0 }],
    },
  ]);
  expect(results).toMatchObject([{ ref: 'plate' }, { ref: 'copy' }, {}]);
  expect(after.annotationEffects?.shapeClips).toMatchObject([
    { x: 0.25, order: 0 },
    { x: 0, order: 1 },
  ]);
  expect(() => planReviewBatch(document, 12, [copy])).toThrow('missing-ref');
  expect(() => planReviewBatch(document, 12, [shape, shape])).toThrow('invalid-ref');
  expect(() => planReviewBatch(document, 12, [shape, { ...copy, action: 'delete' }])).toThrow(
    'invalid-ref'
  );
  expect(() =>
    planReviewBatch(document, 12, [{ type: 'object.edit', id: 'edits/@c', action: 'delete' }])
  ).toThrow('use-timeline-edit');
  const key = { property: 'opacity' as const, value: 0, at: 0 };
  for (const keys of [[key, key], [{ ...key, value: 2 }], [{ ...key, at: 3 }]])
    expect(() => planReviewBatch(document, 12, [{ ...shape, keys }])).toThrow('invalid-shape');
});

it('accepts a final decimal key at a nonzero offset without extending the clip', () => {
  const shape = {
    type: 'shape.create' as const,
    start: 3,
    end: 4.6,
    timeDomain: 'result' as const,
  };
  const key = { property: 'opacity' as const, value: 0, at: 1.6 };
  expect(
    planReviewBatch(document, 12, [{ ...shape, keys: [key] }]).after.annotationEffects!
      .shapeClips![0]!.keys!.opacity![0]!.at
  ).toBe(4.6 - 3);
  expect(() =>
    planReviewBatch(document, 12, [{ ...shape, keys: [{ ...key, at: 1.60001 }] }])
  ).toThrow('invalid-shape');
});
