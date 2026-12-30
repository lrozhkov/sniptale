import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { applyReviewOperation, replayReviewHistory } from '../document';
import type { ReviewDocument, ReviewOperation } from '../types';
import { parseReviewDocumentBaseline, parseReviewOperation } from '../validation';
import { editSequence } from './commands';
import { planSequenceEdit, applySequenceChange } from './history';
import {
  pendingVisualSequence,
  projectSequenceVisuals,
  editSequenceVisuals,
  requiresLayerComposition,
} from './materials';
import { parseReviewSequence } from './parser';
import { createSequenceProjection } from './projection';
import { sequenceFixture } from './test-support';

const sequence = sequenceFixture();
it('retains authored neutral and disabled controls without routing ordinary footage through composition', () => {
  const track = sequence.tracks[0]!;
  const color = createSourceImageFilter('color', 'neutral');
  const sepia = createSourceImageFilter('sepia', 'sepia');
  const sourceFilters = { version: 1 as const, filters: [color, { ...sepia, enabled: false }] };
  const local = {
    ...track,
    appearance: { ...track.appearance, sourceFilters },
    clips: [{ ...track.clips[0]!, appearance: { sourceFilters } }],
    styles: [{ id: 'local', start: 1, end: 3, appearance: { sourceFilters } }],
  };
  expect(requiresLayerComposition({ ...sequence, tracks: [local] })).toBe(false);
  const active = {
    ...local,
    styles: [
      {
        ...local.styles[0]!,
        appearance: { sourceFilters: { ...sourceFilters, filters: [sepia] } },
      },
    ],
  };
  expect(requiresLayerComposition({ ...sequence, tracks: [active] })).toBe(true);
  expect(
    requiresLayerComposition({ ...sequence, tracks: [{ ...active, styleHidden: true }] })
  ).toBe(false);
});
const source = sequence.sources[0]!;
const trackId = 'screen';
const baseline: ReviewDocument = {
  annotations: [],
  edits: [],
  canvasComments: [],
  advancedContent: createQuickEditAdvancedContent(),
  sequence,
};
const label = createReviewAnnotationTextClip('linked', 'Scene', 4, 8, 1);
const title = { ...label, id: 'free', order: 2, binding: 'timeline' as const };
// The Review toolbar authors in result seconds. Its default binding follows the recording.
const zoom = {
  ...createQuickEditZoomRegion({ id: 'camera', at: 4, duration: 4 }),
  timeDomain: 'result' as const,
};

it('keeps graphics on their own camera plane when color correction is neutral or hidden', () => {
  const track = sequence.tracks[0]!;
  const camera = {
    id: 'camera-link',
    kind: 'focus',
    itemId: zoom.id,
    time: 'project',
    position: 'layer',
  } as const;
  const text = { id: 'text-link', kind: 'label', itemId: label.id, time: 'material' } as const;
  const sourceFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('color', 'neutral')],
  };
  for (const hidden of [false, true]) {
    const scene = (position: 'canvas' | 'layer') => ({
      ...sequence,
      tracks: [
        {
          ...track,
          appearance: { ...track.appearance, sourceFilters },
          ...(hidden && { styleHidden: true as const }),
          bindings: [camera],
          clips: [{ ...track.clips[0]!, bindings: [{ ...text, position }] }],
        },
      ],
    });
    expect(requiresLayerComposition(scene('canvas'))).toBe(false);
    expect(requiresLayerComposition(scene('layer'))).toBe(true);
  }
});

const before = baseline.advancedContent;
const after = {
  ...before,
  annotationEffects: { enabled: true, instances: [], textClips: [label, title] },
  zoom: { ...before.zoom, regions: [zoom] },
};
const add: ReviewOperation = { target: 'advancedContent', id: 'add', at: 2, before, after };
const added = applyReviewOperation(baseline, add, source);
const other = { ...source, id: 'B', assetId: 'ab', mediaId: 'b', duration: 4 };
let serial = 0;
const ids = () => 'id-' + ++serial;
const insertion = planSequenceEdit(
  added.sequence!,
  { kind: 'insert', source: other, time: 6, ripple: true, newTrack: false, trackId },
  ids
)!;
const inserted = insertion.after;

it('records material clocks in the same Review action and restores the animation beyond B after replay', () => {
  const op = parseReviewOperation(
    JSON.parse(
      JSON.stringify({
        id: 'insert',
        at: 3,
        target: 'sequence',
        action: 'insert',
        change: insertion.change,
      })
    ),
    12
  )!;
  expect(op).toBeTruthy();
  const history = [add, op];
  const replayed = replayReviewHistory(history, 2, source, baseline);
  expect(replayed.sequence).toEqual(inserted);
  expect(parseReviewDocumentBaseline(JSON.parse(JSON.stringify(replayed)), 12)).toEqual(replayed);
  expect(replayReviewHistory(history, 1, source, baseline)).toEqual(added);
  expect(replayReviewHistory(history, 0, source, baseline)).toEqual(baseline);
  const view = projectSequenceVisuals(inserted, after);
  const expected = [
    { start: 4, end: 6, rate: 1, offset: 0 },
    { start: 10, end: 12, rate: 1, offset: 2 },
  ];
  expect(view.annotationEffects!.textClips![0]!.visualAnchor).toEqual(expected);
  expect(view.zoom.regions[0]!.visualAnchor).toEqual(expected);
  expect(view.annotationEffects!.textClips![1]).toEqual(title);
  const projection = createSequenceProjection(inserted, after);
  expect(projection.frameAt(7).layers[0]?.bindings).toEqual([]);
  expect(projection.frameAt(11).layers[0]?.bindings.map((item) => item.elapsed)).toEqual([3, 3]);
});

it('does not replace authored clocks with filtered or trimmed inspector data', () => {
  const trimmed = editSequence(
    inserted,
    { kind: 'trim', trackId, clipId: 'a1', edge: 'start', sourceTime: 5 },
    ids
  );
  const edited = editSequenceVisuals(trimmed, after, (content) => {
    const annotations = content.annotationEffects!;
    const [scene, free] = annotations.textClips!;
    expect(scene!.visualAnchor![0]?.offset).toBe(1);
    return {
      ...content,
      annotationEffects: { ...annotations, textClips: [{ ...scene!, text: 'Edited' }, free!] },
    };
  });
  expect(edited.annotationEffects!.textClips![0]).toEqual({ ...label, text: 'Edited' });
  const next = applyReviewOperation(
    { ...added, sequence: trimmed },
    { id: 'edit', at: 4, target: 'advancedContent', before: after, after: edited },
    source
  );
  expect(next.sequence).toEqual(trimmed);
  const remove = applyReviewOperation(
    next,
    { id: 'remove', at: 5, target: 'advancedContent', before: edited, after: before },
    source
  );
  expect(remove.sequence!.tracks[0]!.clips.every((clip) => !clip.bindings)).toBe(true);
});

it('retains the absent owner without leaking the content onto another clip after delete, redo or save', () => {
  const left = editSequence(inserted, { kind: 'remove', trackId, clipId: 'a1', ripple: true }, ids);
  const cut = planSequenceEdit(
    left,
    { kind: 'remove', trackId, clipId: left.tracks[0]!.clips.at(-1)!.id, ripple: true },
    ids
  )!;
  const onlyB = applySequenceChange(left, cut.change, 'redo');
  expect(parseReviewSequence(onlyB)).toEqual(onlyB);
  expect(onlyB.unplaced).toHaveLength(2);
  expect(projectSequenceVisuals(onlyB, after).annotationEffects?.textClips).toEqual([title]);
  expect(applySequenceChange(onlyB, cut.change, 'undo')).toEqual(left);
  expect(
    parseReviewSequence({ ...onlyB, unplaced: [...onlyB.unplaced!, ...onlyB.unplaced!] })
  ).toBeNull();
});

it('captures a later clip on its own clock and preserves animation speed through two different rates', () => {
  const bare = editSequence(
    sequence,
    { kind: 'insert', source: other, time: 6, ripple: true, newTrack: false, trackId },
    ids
  );
  const active = applyReviewOperation({ ...baseline, sequence: bare }, add, source);
  expect(active.sequence!.tracks[0]!.clips[1]!.bindings![0]!.anchor).toEqual([
    { start: 0, end: 2, offset: 2, rate: 1 },
  ]);
  const fast = editSequence(
    active.sequence!,
    { kind: 'speed', trackIds: [trackId], range: { start: 6, end: 10 }, rate: 2 },
    ids
  );
  const view = projectSequenceVisuals(fast, after);
  expect(view.zoom.regions[0]!.visualAnchor![1]).toEqual({
    start: 6,
    end: 7,
    rate: 0.5,
    offset: 2,
  });
  expect(
    createSequenceProjection(fast, after).frameAt(6.75).layers[0]!.bindings[0]!.elapsed
  ).toEqual(3.5);
});

it('switches the position without changing the owner clock, even across a join', () => {
  const stacked = editSequence(
    inserted,
    {
      kind: 'insert',
      source: other,
      time: 3,
      newTrack: true,
      ripple: false,
      trackId: 'other-track',
    },
    ids
  );
  const target = {
    kind: 'target',
    family: 'label',
    itemId: label.id,
    toTrackId: stacked.tracks[1]!.id,
  } as const;
  const moved = editSequence(stacked, target, ids);
  const frame = createSequenceProjection(moved, after).frameAt(5);
  expect(frame.layers.map((layer) => layer.bindings.map((item) => item.binding.itemId))).toEqual([
    [zoom.id],
    [label.id],
  ]);
  expect(frame.layers[1]!.bindings[0]!.elapsed).toBe(1);
  expect(createSequenceProjection(moved, after).frameAt(6.75).layers[1]!.bindings).toEqual([]);
  const fixed = editSequence(moved, { ...target, toTrackId: null }, ids);
  expect(createSequenceProjection(fixed, after).frameAt(11).canvasBindings[0]!.elapsed).toBe(3);
  expect(projectSequenceVisuals(fixed, after)).toEqual(projectSequenceVisuals(inserted, after));
  expect(parseReviewSequence(fixed)).toEqual(fixed);
  const locked = editSequence(
    fixed,
    { kind: 'lock', trackId: target.toTrackId, locked: true },
    ids
  );
  expect(() => editSequence(locked, target, ids)).toThrow('track-locked');
  const timed = editSequence(fixed, { ...target, itemId: title.id }, ids);
  expect(createSequenceProjection(timed, after).frameAt(6.5).layers[1]!.bindings[0]!.elapsed).toBe(
    2.5
  );
  expect(editSequence(timed, { ...target, itemId: title.id, toTrackId: null }, ids)).toEqual(fixed);
});

it('shows a moved camera before autosave replaces its old material anchor', () => {
  const moved = { ...after, zoom: { ...after.zoom, regions: [{ ...zoom, start: 6, end: 10 }] } };
  const shown = projectSequenceVisuals(pendingVisualSequence(added.sequence, after, moved), moved);
  expect(shown.zoom.regions[0]?.visualAnchor?.[0]?.start).toBe(6);
  expect(
    projectSequenceVisuals(added.sequence, after).zoom.regions[0]?.visualAnchor?.[0]?.start
  ).toBe(4);
});

it('uses pending graphic positions before material bindings are saved', () => {
  const moved = {
    ...after,
    annotationEffects: {
      ...after.annotationEffects,
      textClips: [{ ...label, start: 6, end: 10 }, title],
    },
  };
  const shown = projectSequenceVisuals(pendingVisualSequence(added.sequence, after, moved), moved);
  expect(shown.annotationEffects?.textClips?.[0]?.visualAnchor?.[0]?.start).toBe(6);
  expect(
    projectSequenceVisuals(added.sequence, after).annotationEffects?.textClips?.[0]
      ?.visualAnchor?.[0]?.start
  ).toBe(4);
});

it('detaches a canvas graphic from material and restores ownership on transfer to video', () => {
  const global = {
    ...after,
    annotationEffects: {
      ...after.annotationEffects,
      canvasGraphics: { enabled: true, locked: false, visible: true },
      textClips: [{ ...label, graphicTrack: null, binding: 'timeline' as const }, title],
    },
  };
  const detached = applyReviewOperation(
    added,
    { target: 'advancedContent', id: 'detach', at: 3, before: after, after: global },
    source
  );
  expect(
    detached.sequence!.tracks[0]!.clips[0]!.bindings?.some((link) => link.itemId === label.id) ??
      false
  ).toBe(false);
  const local = {
    ...global,
    annotationEffects: {
      ...global.annotationEffects,
      textClips: [{ ...label, graphicTrack: trackId, binding: 'recording' as const }, title],
    },
  };
  const restored = applyReviewOperation(
    detached,
    { target: 'advancedContent', id: 'attach', at: 4, before: global, after: local },
    source
  );
  expect(restored.sequence!.tracks[0]!.clips[0]!.bindings).toContainEqual(
    expect.objectContaining({ itemId: label.id, position: 'layer' })
  );
});

it('closes a previous gap under a camera without moving timeline graphics or restarting motion', () => {
  const gap = planSequenceEdit(
    added.sequence!,
    {
      kind: 'cut',
      mode: 'background',
      discard: true,
      trackId,
      range: { start: 5, end: 6 },
    },
    ids,
    undefined,
    after
  )!.after;
  const cut = planSequenceEdit(
    gap,
    {
      kind: 'cut',
      mode: 'ripple',
      discard: true,
      trackId,
      range: { start: 5, end: 6 },
    },
    ids,
    undefined,
    after
  )!;
  const projected = projectSequenceVisuals(cut.after, after);
  expect(projected.zoom.regions[0]?.visualAnchor).toEqual([
    { start: 4, end: 5, offset: 0, rate: 1 },
    { start: 5, end: 7, offset: 2, rate: 1 },
  ]);
  expect(projected.annotationEffects?.textClips?.[1]).toEqual(title);
  expect(parseReviewSequence(cut.after)).toEqual(cut.after);
  expect(applySequenceChange(cut.after, cut.change, 'undo')).toEqual(gap);
});
