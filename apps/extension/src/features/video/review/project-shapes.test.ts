import { expect, it } from 'vitest';
import { resolveVideoCompositionFrame } from '../composition/timeline/frame';
import { hydrateVideoProject } from '../project/hydration';
import { isExportReadyVideoProject, parseHydratableVideoProject } from '../project/validation/root';
import { applyVideoProjectClipsPatch } from '../project/mutation';
import { fixture } from './project-conversion.test-support';
import { planReviewProjectConversion } from './project-conversion';
import { createReviewRectangle, parseReviewShape, reviewShapeAt } from './annotation-effects/shape';
import { parseReviewAnnotationEffects } from './annotation-effects/validation';
import { createReviewAnnotationTextClip } from './annotation-effects/text-animation';
import { prepareReviewAnnotationAppend } from './annotation-effects/types';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import { resolveQuickEditEffectiveState } from './advanced/effective';
import { applyReviewOperation, replayReviewHistory } from './document';
import { buildReviewTimeMap } from './timeline';
import { patchTrackContent } from './track-editing';

function scene() {
  const input = fixture();
  input.document.edits = [];
  const shape = createReviewRectangle(0, 7, 0);
  shape.keys = {
    x: [
      { at: 0, id: 'left', value: 0, transition: 'linear' },
      { at: 4, id: 'middle', value: 0.5, transition: 'ease-in-out' },
      { at: 7, id: 'right', value: 0.125, transition: 'hold' },
    ],
  };
  input.document.advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape],
  };
  return { input, shape };
}

it('restores a rectangle as an editable Native shape through speed and cut', () => {
  const { input, shape } = scene();
  const before = structuredClone(input.document);
  const edit = {
    target: 'edit',
    before: null,
    at: 1,
    id: 'speed-op',
    after: {
      kind: 'speed',
      start: 1,
      end: 3,
      requestedStart: 1,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
      id: 'speed',
    },
  } as const;
  const cut = {
    ...edit,
    id: 'cut-op',
    after: { kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4, id: 'cut' },
  } as const;
  const history = [edit, cut];
  const edited = replayReviewHistory(history, 2, input.source, input.document);
  expect(replayReviewHistory(history, 0, input.source, input.document)).toEqual(before);
  expect(replayReviewHistory(history, 1, input.source, input.document)).toEqual(
    applyReviewOperation(before, edit, input.source)
  );
  const plan = planReviewProjectConversion({ ...input, document: edited });
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan.issues));
  const saved = JSON.parse(JSON.stringify(plan.project));
  expect(saved.version).toBe(62);
  expect(parseHydratableVideoProject({ ...saved, version: 61 })).toBeNull();
  const project = hydrateVideoProject(saved);
  expect(isExportReadyVideoProject(project)).toBe(true);
  const native = project.clips.find((clip) => clip.type === 'SHAPE')!;
  expect(native.rectangle?.keys).toEqual(shape.keys);
  const recolored = applyVideoProjectClipsPatch(
    project,
    project.clips.map((clip) =>
      clip === native ? { ...native, style: { ...native.style, fillColor: '#abcdef88' } } : clip
    )
  );
  const map = buildReviewTimeMap(input.source.duration, edited.edits);
  const authored = edited.advancedContent.annotationEffects!.shapeClips![0]!;
  for (const at of [0, 1.5, 1.999, 2, 2.001, 4.99]) {
    const expected = reviewShapeAt(authored, at, map)!;
    const layer = resolveVideoCompositionFrame(recolored, at).visualLayers.find(
      (item) => item.kind === 'shape'
    )!;
    expect(layer.x).toBeCloseTo(expected.x * project.width, 7);
    expect(layer.clip.style.fillColor).toBe('#abcdef88');
  }
  expect(reviewShapeAt(authored, 2, map)?.x).toBe(0.5);
  expect(reviewShapeAt(authored, 5, map)).toBeNull();
  expect(input.document).toEqual(before);
});

it('enforces schema, lane identities and order, preserving the original on refusal', () => {
  const { input, shape } = scene();
  const content = input.document.advancedContent;
  const lane = content.annotationEffects!;
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 49 })).toBeNull();
  expect(loadQuickEditAdvancedContentState(content)).toEqual(content);
  expect(resolveQuickEditEffectiveState({ ...content, ui: input.ui }).annotationEffects).toEqual(
    lane
  );
  expect(
    resolveQuickEditEffectiveState({
      ...content,
      ui: { ...input.ui, tracks: { ...input.ui.tracks, annotationEffects: false } },
    }).annotationEffects
  ).toBeUndefined();
  for (const patch of [
    { id: '__proto__' },
    { kind: 'alien' },
    { start: -1 },
    { end: 0 },
    { fullFrame: 1 },
    { radius: -1 },
    { fill: 'blue' },
    { visualAnchor: [] },
    { x: NaN },
    { width: 0 },
    { unknown: true },
    { keys: { foreign: [] } },
  ])
    expect(parseReviewShape({ ...shape, ...patch })).toBeNull();
  for (const shapeClips of [
    null,
    42,
    [shape, shape],
    [shape, { ...shape, id: 'second' }],
    [shape, { ...shape, order: 1 }],
  ])
    expect(parseReviewAnnotationEffects({ ...lane, shapeClips })).toBeNull();
  const text = createReviewAnnotationTextClip('title', 'Caption', 0, 1, 1);
  const result = prepareReviewAnnotationAppend({
    ...lane,
    textClips: [text],
    shapeClips: [{ ...shape, order: Number.MAX_SAFE_INTEGER }],
  });
  expect(result.order).toBe(2);
  expect(result.lane.shapeClips?.[0]?.order).toBe(1);
  const removed = patchTrackContent(content, [
    { action: 'remove', path: ['annotationEffects', 'shapeClips', '@' + shape.id] },
  ]);
  expect(removed.annotationEffects?.shapeClips).toBeUndefined();
  expect(lane.shapeClips).toEqual([shape]);
});
