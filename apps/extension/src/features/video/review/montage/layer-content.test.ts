import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../advanced/defaults';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { captureTrackRange } from './composition-media';
import { createSequenceProjection } from './projection';
import { projectSequenceVisuals } from './materials';
import { videoItemOwner, linkSequenceContent, replaySequenceContent } from './links';
import { excludeLayerVisuals, layerContent } from './layer-content';
import { sequenceFixture } from './test-support';

const before = createQuickEditAdvancedState();
const region = createQuickEditZoomRegion({ id: 'eye', at: 1, duration: 4 });
const fixed = { ...region, id: 'fixed', binding: 'timeline' as const };
const label = createReviewAnnotationTextClip('step', 'Step', 1, 5, 0);
const free = { ...label, id: 'free', order: 2, binding: 'timeline' as const };
const lane = { enabled: true, instances: [], textClips: [label, free] };
const after = {
  ...before,
  ui: {
    ...before.ui,
    mode: 'advanced' as const,
    tracks: { ...before.ui.tracks, zoom: true, annotationEffects: true },
  },
  zoom: { ...before.zoom, enabled: true, regions: [region, fixed] },
  annotationEffects: lane,
};
const attached = linkSequenceContent(sequenceFixture(), before, after);

it('preserves the full focus interval across a gap without filling it with video', () => {
  const track = sequenceFixture().tracks[0]!;
  const clip = track.clips[0]!;
  const short = {
    ...track,
    clips: [
      { ...clip, sourceEnd: 2 },
      { ...clip, id: 'later', occurrenceId: 'later', start: 4, sourceStart: 4 },
    ],
  };
  const initial = { ...sequenceFixture(), tracks: [short] };
  const placed = (start: number, end: number) => ({
    ...before,
    zoom: { enabled: true, regions: [{ ...region, start, end }] },
  });
  const first = linkSequenceContent(initial, before, placed(0, 1), track.id);
  // Old content-only history must still recreate the material anchor.
  const legacy = replaySequenceContent(first, placed(0, 1), placed(1, 3));
  expect(legacy.tracks[0]?.bindings).toBeUndefined();
  expect(legacy.tracks[0]?.clips[0]?.bindings?.[0]).toMatchObject({
    itemId: region.id,
    time: 'material',
  });
  for (const [start, end] of [
    [1, 3],
    [3, 5],
    [1, 5],
    [2, 4],
  ] as const) {
    const content = placed(start, end);
    const moved = linkSequenceContent(first, placed(0, 1), content);
    const shown = projectSequenceVisuals(moved, content, true);
    expect(shown.zoom.regions).toEqual(content.zoom.regions);
    expect(moved.tracks[0]?.bindings?.[0]).toMatchObject({ time: 'project', position: 'layer' });
    const view = createSequenceProjection(moved, content);
    expect(view.frameAt(3).layers).toEqual([]);
    if (start < 2) expect(view.frameAt(1.5).layers[0]?.bindings).toHaveLength(1);
    if (end > 4) expect(view.frameAt(4.5).layers[0]?.bindings).toHaveLength(1);
  }
});

it('keeps graphics and focus on the owning timeline while the composition holds or loops a fragment', () => {
  const track = attached.tracks[0]!;
  const fragment = captureTrackRange(track, { start: 7, end: 8 })!;
  for (const item of [
    fragment,
    { ...fragment, mode: 'repeat' as const },
    {
      sourceId: fragment.sourceId,
      start: 7,
      end: 8,
      mode: 'hold' as const,
    },
  ]) {
    const view = createSequenceProjection(
      {
        ...attached,
        composition: { initial: { items: [{ id: track.id, fragment: item }] }, points: [] },
      },
      layerContent(after, after.ui)
    );
    const layer = view.frameAt(2).layers[0]!;
    expect(layer.address.sourceTime).toBeGreaterThanOrEqual(7);
    expect(layer.bindings.map((entry) => entry.binding.itemId)).toEqual(['eye', 'step']);
    expect(view.frameAt(6).layers[0]!.bindings).toEqual([]);
  }
});

it('retains the chosen video when a graphic moves into a gap and back', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const second = {
    ...track,
    id: 'short',
    clips: [{ ...track.clips[0]!, id: 'short-clip', occurrenceId: 'second', sourceEnd: 5 }],
  };
  const initial = { ...sequence, tracks: [...sequence.tracks, second] };
  const content = (start: number) => ({
    ...before,
    annotationEffects: { ...lane, textClips: [{ ...label, start, end: start + 2 }] },
  });
  const first = linkSequenceContent(initial, before, content(1), second.id);
  const gap = linkSequenceContent(first, content(1), content(8), track.id);
  expect(videoItemOwner(gap, 'label', label.id)).toBe(second.id);
  expect(createSequenceProjection(gap, content(8)).frameAt(9).layers[0]?.bindings).toEqual([]);
  const restored = linkSequenceContent(gap, content(8), content(1), track.id);
  expect(videoItemOwner(restored, 'label', label.id)).toBe(second.id);
  expect(restored.tracks[1]?.clips[0]?.bindings?.[0]?.itemId).toBe(label.id);
});

it('filters only the linked visuals and their derived phases on transformed layers', () => {
  const scene = {
    zoomRegions: [region, fixed, { ...region, id: 'eye:slice:1' }],
    annotationEffects: { lane, snapshots: [] },
  };
  expect(excludeLayerVisuals(scene, attached)).toBe(scene);
  const windowed = {
    ...attached,
    tracks: attached.tracks.map((track) => ({
      ...track,
      position: { ...track.position, layout: { kind: 'window' as const } },
    })),
  };
  const canvas = excludeLayerVisuals(scene, windowed);
  expect(canvas.zoomRegions).toEqual([fixed]);
  expect(canvas.annotationEffects.lane.textClips).toEqual([free]);
  expect(excludeLayerVisuals(canvas, windowed)).toBe(canvas);
});

it('keeps dormant owners resolvable in basic mode and applies lane switches before painting', () => {
  function read(ui: typeof before.ui) {
    return createSequenceProjection(attached, layerContent(after, ui))
      .frameAt(2)
      .layers[0]!.bindings.map((item) => item.binding.itemId);
  }
  expect(read({ ...after.ui, mode: 'basic' })).toEqual([]);
  expect(read({ ...after.ui, tracks: { ...after.ui.tracks, zoom: false } })).toEqual(['step']);
  expect(read(after.ui)).toEqual(['eye', 'step']);
});
