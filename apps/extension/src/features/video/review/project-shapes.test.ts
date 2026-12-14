import { shapeParent } from '../project/motion/shape-parent';
import { reviewGraphicsAt } from '../composition/draw/annotation-graphics';
import { expect, it } from 'vitest';
import { resolveVideoCompositionFrame } from '../composition/timeline/frame';
import { hydrateVideoProject } from '../project/hydration';
import { isExportReadyVideoProject, parseHydratableVideoProject } from '../project/validation/root';
import { applyVideoProjectClipsPatch } from '../project/mutation';
import { fixture } from './project-conversion.test-support';
import { planReviewProjectConversion } from './project-conversion';
import {
  movedRectangle,
  splitReviewRectangle,
  createReviewRectangle,
  parseReviewShape,
  reviewShapeAt,
} from './annotation-effects/shape';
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

it.each(['rectangle', 'ellipse', 'line', 'arrow'] as const)(
  'restores an editable Native %s through speed and cut',
  (kind) => {
    const { input, shape } = scene();
    shape.kind = kind;
    if (kind === 'arrow')
      shape.keys!.x![0] = {
        ...shape.keys!.x![0]!,
        transition: 'ease-in-out',
        easeWeights: [0, 1, 0],
      };
    const connector = kind === 'line' || kind === 'arrow';
    if (connector) shape.strokeWidth = 6;
    if (kind !== 'rectangle')
      expect(
        loadQuickEditAdvancedContentState({ ...input.document.advancedContent, schemaVersion: 56 })
      ).toBeNull();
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
    expect(saved.version).toBe(kind === 'rectangle' ? 62 : 68);
    if (kind !== 'rectangle')
      expect(parseHydratableVideoProject({ ...saved, version: 67 })).toBeNull();
    expect(parseHydratableVideoProject({ ...saved, version: 61 })).toBeNull();
    const project = hydrateVideoProject(saved);
    expect(isExportReadyVideoProject(project)).toBe(true);
    const native = project.clips.find((clip) => clip.type === 'SHAPE')!;
    expect(native.rectangle?.keys).toEqual(shape.keys);
    expect(native.shapeType).toBe(kind.toUpperCase());
    if (connector) expect(native.style.strokeWidth).toBe(6);
    const recolored = applyVideoProjectClipsPatch(
      project,
      project.clips.map((clip) =>
        clip === native
          ? {
              ...native,
              style: { ...native.style, [connector ? 'strokeColor' : 'fillColor']: '#abcdef88' },
            }
          : clip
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
      expect(layer.clip.style[connector ? 'strokeColor' : 'fillColor']).toBe('#abcdef88');
    }
    expect(reviewShapeAt(authored, 2, map)?.x).toBe(0.5);
    expect(reviewShapeAt(authored, 5, map)).toBeNull();
    expect(input.document).toEqual(before);
  }
);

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
    { kind: 'ellipse', fullFrame: true },
    { kind: 'arrow', strokeWidth: 0 },
    { kind: 'line', strokeWidth: 33 },
    { kind: 'ellipse', strokeWidth: 4 },
    { ...createReviewRectangle(0, 7, 0, true), kind: 'ellipse' },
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

it('keeps a trimmed smooth curve editable through Native conversion and hydration', () => {
  const { input, shape } = scene();
  const next = movedRectangle(shape, { ...shape, start: 4.5, end: 6.25 });
  expect(next.keys?.x?.map((k) => k.id)).toEqual(['middle', 'right']);
  input.document.advancedContent.annotationEffects!.shapeClips = [next];
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan.issues));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  for (const time of [4.5, 4.55, 5, 5.75, 6.249]) {
    const x = reviewShapeAt(shape, time)!.x;
    expect(reviewShapeAt(next, time)!.x).toBeCloseTo(x, 9);
    const layer = resolveVideoCompositionFrame(project, time).visualLayers.find(
      (l) => l.kind === 'shape'
    )!;
    expect(layer.x / project.width).toBeCloseTo(x, 9);
  }
});

it('keeps decimal hold boundaries on the same result frame and avoids duplicate edge keys', () => {
  const shape = createReviewRectangle(0.1, 2, 0);
  shape.keys = {
    opacity: [
      { at: 0, id: 'a', value: 0, transition: 'hold' },
      { at: 0.4, id: 'b', value: 1, transition: 'hold' },
    ],
  };
  const next = movedRectangle(shape, { ...shape, start: 0.2 });
  expect(reviewShapeAt(next, 0.5)?.opacity).toBe(1);
  expect(reviewShapeAt(next, 0.499999)?.opacity).toBe(0);
  shape.keys.opacity![1]!.at = 0.7;
  shape.keys.opacity!.push({ at: 1, id: 'c', value: 0, transition: 'linear' });
  const sliced = movedRectangle(shape, { ...shape, start: 0.3, end: 0.8 });
  expect(parseReviewShape(sliced)?.keys?.opacity?.map((k) => [k.id, k.at])).toEqual([
    ['a', 0],
    ['b', 0.5],
  ]);
});

it('preserves a hold change on frame 51 at 30 fps when shifting the left edge', () => {
  const shape = createReviewRectangle(0.6, 2, 0);
  shape.keys = {
    opacity: [
      { at: 0, id: 'a', value: 0, transition: 'hold' },
      { at: 1.1, id: 'b', value: 1, transition: 'hold' },
    ],
  };
  const next = movedRectangle(shape, { ...shape, start: 0.7 });
  for (const frame of [50, 51, 52])
    expect(reviewShapeAt(next, frame / 30)?.opacity).toBe(
      reviewShapeAt(shape, frame / 30)?.opacity
    );
});

it('splits anchored motion on the result clock and preserves layer order through Native', () => {
  const { input, shape } = scene();
  const original = structuredClone(shape);
  const lane = input.document.advancedContent.annotationEffects!;
  const covering = createReviewRectangle(0, 1, 1);
  lane.shapeClips!.push(covering);
  shape.visualAnchor = [{ start: 0, end: 7, offset: 0, rate: 1 }];
  input.document.edits = [
    {
      id: 'fast',
      kind: 'speed',
      start: 1,
      end: 3,
      requestedStart: 1,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
    },
    { id: 'skip', kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
  ];
  const segments = buildReviewTimeMap(input.source.duration, input.document.edits);
  const split = splitReviewRectangle(lane, shape.id, 3, segments);
  const [left, right, other] = split.lane.shapeClips;
  expect([left?.id, right?.id, other?.id]).toEqual([shape.id, split.rightId, covering.id]);
  expect(left?.end).toBe(5);
  expect(right?.start).toBe(5);
  expect(right?.keys?.x?.at(-1)?.id).toBe('right');
  const ids = split.lane.shapeClips.flatMap((c) => c.keys?.x?.map((k) => k.id) ?? []);
  expect(new Set(ids).size).toBe(ids.length);
  expect(lane.shapeClips).toHaveLength(2);
  expect(shape.keys).toEqual(original.keys);
  input.document.advancedContent.annotationEffects = split.lane;
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan.issues));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  for (const at of [1.5, 2, 2.999, 3, 3.01, 4.99]) {
    const frames = [left!, right!].map((c) => reviewShapeAt(c, at, segments)).filter(Boolean);
    expect(frames).toHaveLength(1);
    const expected = reviewShapeAt(shape, at, segments)!.x;
    expect(frames[0]?.x).toBeCloseTo(expected, 9);
    const layers = resolveVideoCompositionFrame(project, at).visualLayers.filter(
      (l) => l.kind === 'shape'
    );
    expect(layers).toHaveLength(1);
    expect(layers[0]!.x / project.width).toBeCloseTo(expected, 9);
  }
});

it('rejects a split in a hidden gap and keeps the visible source spans on each side', () => {
  const { input, shape } = scene();
  const lane = input.document.advancedContent.annotationEffects!;
  shape.visualAnchor = [
    { start: 0, end: 1, offset: 0, rate: 1 },
    { start: 3, end: 6, offset: 2, rate: 1 },
  ];
  const segments = buildReviewTimeMap(input.source.duration, []);
  expect(() => splitReviewRectangle(lane, shape.id, 2, segments)).toThrow('invalid-split');
  const { lane: split } = splitReviewRectangle(lane, shape.id, 4, segments);
  const [left, right] = split.shapeClips;
  expect(left?.visualAnchor?.[1]).toMatchObject({ start: 3, end: 4, offset: 2 });
  expect(right?.visualAnchor?.[0]).toMatchObject({ start: 4, end: 6, offset: 0 });
  expect(parseReviewAnnotationEffects(split, segments)).toBeTruthy();
});

it('shows only the recolored right piece on frame 27 at double speed', () => {
  const { input, shape } = scene();
  const lane = input.document.advancedContent.annotationEffects!;
  shape.start = 0.6;
  shape.end = 3;
  delete shape.keys;
  shape.visualAnchor = [{ start: 0.6, end: 3, offset: 0, rate: 1 }];
  input.document.edits = [
    {
      id: 'fast',
      kind: 'speed',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
    },
  ];
  const segments = buildReviewTimeMap(input.source.duration, input.document.edits);
  const at = 27 / 30;
  const { lane: split } = splitReviewRectangle(lane, shape.id, at, segments);
  const [left, right] = split.shapeClips;
  right!.fill = '#88aaffff';
  expect(reviewShapeAt(left!, at, segments)).toBeNull();
  expect(reviewShapeAt(right!, at, segments)?.fill).toBe('#88aaffff');
  expect(reviewShapeAt(right!, 26 / 30, segments)).toBeNull();
  input.document.advancedContent.annotationEffects = split;
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan.issues));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  const layers = resolveVideoCompositionFrame(project, at).visualLayers.filter(
    (l) => l.kind === 'shape'
  );
  expect(layers.map((l) => l.clip.style.fillColor)).toEqual(['#88aaffff']);
});

it('partitions a held frame on the freeze clock without reusing its source time', () => {
  const { input, shape } = scene();
  const lane = input.document.advancedContent.annotationEffects!;
  const segments = buildReviewTimeMap(input.source.duration, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.9,
      frameDuration: 0.1,
    },
  ]);
  shape.visualAnchor = [
    { start: 0, end: 4, offset: 0, rate: 1 },
    { start: 0, end: 2, offset: 4, rate: 1, freezeId: 'hold', sourceTime: 4 },
    { start: 4, end: 5, offset: 6, rate: 1 },
  ];
  const { lane: split } = splitReviewRectangle(lane, shape.id, 4.75, segments);
  const [left, right] = split.shapeClips;
  expect(left?.visualAnchor?.at(-1)).toMatchObject({ end: 0.75, freezeId: 'hold' });
  expect(right?.visualAnchor?.[0]).toMatchObject({ start: 0.75, offset: 0, freezeId: 'hold' });
  expect(parseReviewAnnotationEffects(split, segments)).toBeTruthy();
  for (const at of [3.99, 4, 4.74, 4.75, 5.25, 6.01]) {
    const frames = [left!, right!].map((c) => reviewShapeAt(c, at, segments)).filter(Boolean);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.x).toBeCloseTo(reviewShapeAt(shape, at, segments)!.x, 9);
  }
});

it('binds a lifted rectangle to the transferred instance without new audio or a new video', () => {
  const { input, shape } = scene();
  input.ui.tracks.zoom = true;
  input.document.advancedContent.zoom.enabled = true;
  const before = planReviewProjectConversion(input);
  Object.assign(shape, {
    sourceX: 0.2,
    sourceY: 0.42,
    sourceWidth: 0.5,
    sourceHeight: 0.12,
    shadow: 0.4,
  });
  shape.keys!.sourceY = [
    { id: 'sample1', at: 0, value: 0.42, transition: 'linear' },
    { id: 'sample2', at: 4, value: 0.22, transition: 'linear' },
  ];
  expect(reviewShapeAt(shape, 2)?.sourceY).toBeCloseTo(0.32);
  input.ui.tracks.zoom = false;
  const muted = planReviewProjectConversion(input);
  if (muted.status !== 'prepared') throw Error('conversion');
  const hidden = muted.project.clips.find((c) => c.type === 'SHAPE')!;
  expect(muted.project.tracks.find((track) => track.id === hidden.trackId)?.visible).toBe(false);
  input.ui.tracks.zoom = true;
  input.ui.tracks.annotationEffects = false;
  input.document.advancedContent.annotationEffects!.enabled = false;
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared' || before.status !== 'prepared') throw Error('conversion');
  const raw = JSON.parse(JSON.stringify(plan.project));
  expect(raw.version).toBe(63);
  expect(parseHydratableVideoProject({ ...raw, version: 62 })).toBeNull();
  const project = hydrateVideoProject(raw);
  expect(isExportReadyVideoProject(project)).toBe(true);
  const clip = project.clips.find((c) => c.type === 'SHAPE')!;
  const video = project.clips.find((c) => c.type === 'VIDEO')!;
  expect(clip.rectangle?.live).toMatchObject({
    assetId: video.assetId,
    sourceInstanceId: video.sourceInstanceId,
    sourceY: 0.42,
  });
  expect(clip.rectangle?.keys).toEqual(shape.keys);
  const layers = resolveVideoCompositionFrame(project, 2).visualLayers;
  const lifted = layers.find((l) => l.kind === 'shape');
  expect(lifted?.sampleOwner).toBe(layers.find((l) => l.kind === 'video'));
  expect(lifted?.clip.rectangle?.live?.sourceY).toBeCloseTo(0.32);
  const replaced = applyVideoProjectClipsPatch(
    project,
    project.clips.map((c) => (c === video ? { ...video, sourceInstanceId: 'another-instance' } : c))
  );
  expect(
    resolveVideoCompositionFrame(replaced, 2).visualLayers.some((l) => l.kind === 'shape')
  ).toBe(false);
  expect(
    loadQuickEditAdvancedContentState({ ...input.document.advancedContent, schemaVersion: 50 })
  ).toBeNull();
  expect(project.clips.map((c) => c.type)).toEqual(before.project.clips.map((c) => c.type));
});

it('follows a later painted shape in Gallery and Native without moving an independent title', () => {
  const { input, shape } = scene();
  const lane = input.document.advancedContent.annotationEffects!;
  const label = createReviewAnnotationTextClip('linked', 'Row', 0, 9, 0);
  const title = createReviewAnnotationTextClip('fixed', 'Result', 0, 9, 2);
  shape.order = 1;
  label.parent = shapeParent(shape.id, reviewShapeAt(shape, 0)!);
  lane.textClips = [label, title];
  expect(
    loadQuickEditAdvancedContentState({ ...input.document.advancedContent, schemaVersion: 58 })
  ).toBeNull();
  expect(parseReviewAnnotationEffects({ ...lane, shapeClips: [] })).toBeNull();
  expect(
    parseReviewAnnotationEffects({ ...lane, textClips: [{ ...label, attachment: 'content' }] })
  ).toBeNull();
  expect(
    parseReviewAnnotationEffects({ ...lane, shapeClips: [{ ...shape, parent: label.parent }] })
  ).toBeNull();
  expect(parseReviewAnnotationEffects(lane)).toEqual(lane);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan.issues));
  expect(plan.project.version).toBe(70);
  expect(parseHydratableVideoProject({ ...plan.project, version: 69 })).toBeNull();
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  const parent = project.clips.find((clip) => clip.type === 'SHAPE')!;
  const native = project.clips.find((clip) => clip.type === 'TEXT' && clip.title?.id === 'linked');
  if (native?.type !== 'TEXT') throw Error('missing label');
  expect(native.title?.parent?.id).toBe(parent.id);
  for (const at of [0, 2, 4, 5, 7.5]) {
    const gallery = reviewGraphicsAt(lane, at, undefined, project);
    const layers = resolveVideoCompositionFrame(project, at).visualLayers;
    for (const text of [title, label]) {
      const frame = gallery.find((item) => item.id === text.id);
      const layer = layers.find(
        (item) => item.kind === 'text' && item.clip.titleSample?.document.id === text.id
      );
      if (text === label && at >= 7) {
        expect(frame).toBeUndefined();
        expect(layer).toBeUndefined();
        continue;
      }
      if (!frame || 'kind' in frame) throw Error('missing title');
      const dx = text === label ? reviewShapeAt(shape, at)!.x : 0;
      expect(frame.transform.x).toBeCloseTo(text.transform.x + dx, 8);
      expect(layer?.x).toBeCloseTo(frame.transform.x * project.width, 7);
    }
  }
  const clips = project.clips.filter((clip) => clip.id !== parent.id);
  expect(parseHydratableVideoProject({ ...project, clips })).toBeNull();
  const deleted = applyVideoProjectClipsPatch(project, clips);
  expect(deleted.clips.find((clip) => clip.id === native.id)).toMatchObject({
    title: { id: 'linked' },
  });
  expect(deleted.clips.find((clip) => clip.id === native.id)).not.toHaveProperty('title.parent');
});

it.each([true, false])(
  'keeps only a safely separated live label after transfer (attached %s)',
  (attached) => {
    const { input, shape } = scene();
    input.ui.tracks.zoom = true;
    input.document.advancedContent.zoom.enabled = true;
    Object.assign(shape, {
      sourceX: 0.2,
      sourceY: 0.42,
      sourceWidth: 0.5,
      sourceHeight: 0.12,
      shadow: 0.4,
    });
    const label = createReviewAnnotationTextClip('caption', 'Row', 0, 4, 1);
    if (attached) label.parent = shapeParent(shape.id, reviewShapeAt(shape, 0)!);
    else label.clipToBox = true;
    input.document.advancedContent.annotationEffects!.textClips = [label];
    for (const y of [0.06, 0.42]) {
      label.transform = { x: 0.12, y, width: 0.35, height: 0.1, rotation: 0 };
      const plan = planReviewProjectConversion(input);
      if (plan.status !== 'prepared') throw Error('missing transfer');
      const project = hydrateVideoProject(plan.project);
      const layers = resolveVideoCompositionFrame(project, 1).visualLayers;
      expect(layers.some((l) => l.kind === 'text')).toBe(true);
      expect(layers.some((l) => l.kind === 'shape' && l.sampleOwner)).toBe(y === 0.06);
      if (y === 0.06)
        expect(layers.find((l) => l.kind === 'shape')).toMatchObject({ isolateSample: true });
    }
  }
);
