import { expect, it } from 'vitest';
import { createQuickEditAdvancedState } from '../advanced/defaults';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { createSequenceProjection } from './projection';
import { linkSequenceContent } from './links';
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
