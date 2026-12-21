import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { evaluateQuickEditFocusPhase } from '../../features/video/review/advanced/focus-keyframes';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { createQuickEditZoomRegion, spatialFocus } from '../../features/video/review/advanced/zoom';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { anchorSequenceVisual } from '../../features/video/review/montage/anchors';
import { editSequence } from '../../features/video/review/montage/commands';
import { retargetVisual } from '../../features/video/review/montage/links';
import type { ReviewSequence, SequenceBinding } from '../../features/video/review/montage/model';
import { createSequenceProjection } from '../../features/video/review/montage/projection';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import * as packages from './annotation-renderer';
import {
  createSequenceAnnotations,
  sequenceCanvasMasked,
  sequenceFocus,
  sequenceGraphics,
} from './sequence-graphics';

afterEach(() => vi.restoreAllMocks());

const original = sequenceFixture();
const track = original.tracks[0]!;
const clip = track.clips[0]!;
const media = { read: vi.fn() };
const signal = new AbortController().signal;
const plane = { width: 320, height: 180 };
const resources = { bytes: () => ({ release: vi.fn() }), canvas: vi.fn() };

function link(kind: SequenceBinding['kind'], itemId: string): SequenceBinding {
  return { id: 'link-' + itemId, kind, itemId, time: 'material', position: 'layer' };
}

const effect: ReviewAnnotationEffect = {
  id: 'effect',
  enabled: true,
  order: 2,
  attachment: 'content',
  controls: {},
  snapshotId: 'package',
  start: 2,
  end: 8,
  transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 },
  phaseTempo: { hold: 1.75 },
};

it('shares the full held phase across 3D, labels, shapes and catalogue effects after a split and rate edit', () => {
  const local = {
    ...clip,
    holds: [
      {
        id: 'hold',
        at: 3,
        frameTime: 2.99,
        frameDuration: 0.03,
        duration: 2,
        shiftCamera: false,
        shiftAudio: false,
      },
    ],
  };
  const text = anchorSequenceVisual(
    local,
    createReviewAnnotationTextClip('label', 'Read me', 2, 8, 1)
  );
  const shape = anchorSequenceVisual(local, createReviewRectangle(2, 8, 0));
  const camera = anchorSequenceVisual(
    local,
    spatialFocus(createQuickEditZoomRegion({ id: '3d', at: 2, duration: 6 }))
  );
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions: [camera] },
    annotationEffects: {
      enabled: true,
      textClips: [text],
      shapeClips: [shape],
      instances: [anchorSequenceVisual(local, effect)],
    },
  };
  const bindings = [
    link('label', text.id),
    link('shape', shape.id),
    link('effect', effect.id),
    link('focus', camera.id),
  ];
  const held = { ...original, tracks: [{ ...track, clips: [{ ...local, bindings }] }] };
  let next = 0;
  const allocate = () => 'new' + ++next;
  const split = editSequence(
    held,
    { kind: 'split', trackId: track.id, clipId: clip.id, time: 3.75 },
    allocate
  );
  const sequence = editSequence(
    split,
    { kind: 'speed', trackIds: [track.id], rate: 2, range: { start: 5, end: 7 } },
    allocate
  );
  const view = createSequenceProjection(sequence, content);
  const context = { media, sequence, content };
  for (const [time, elapsed] of [
    [3.5, 1.5],
    [4.5, 2.5],
    [5.5, 4],
    [6.5, 5.5],
  ] as const) {
    const sample = view.frameAt(time).layers[0]!;
    const { lane, clips } = sequenceGraphics(sample);
    expect(clips).toHaveLength(2);
    expect(resolveReviewAnnotationTextTime(lane.textClips![0]!, 0)).toEqual({
      duration: 6,
      elapsed,
    });
    expect(lane.instances[0]).toMatchObject({
      start: -elapsed,
      end: 6 - elapsed,
      phaseTempo: effect.phaseTempo,
      attachment: 'content',
      timeDomain: 'result',
    });
    expect(lane.instances[0]).not.toHaveProperty('visualAnchor');
    const region = sequenceFocus(sample, time, context)[0]!;
    expect(region.spatialClock).toBeDefined();
    expect(evaluateQuickEditFocusPhase(region, time)).toBeCloseTo(elapsed / 6, 10);
  }
  expect(sequenceGraphics(view.frameAt(7).layers[0]!).clips).toEqual([]);
});

it('keeps focus links active in the gap between their anchors', () => {
  const first = {
    ...createQuickEditZoomRegion({ id: 'first', at: 1, duration: 2 }),
    linkTo: 'second',
  };
  const second = {
    ...createQuickEditZoomRegion({ id: 'second', at: 6, duration: 2 }),
    transform: { scale: 2.5, centerX: 0.6, centerY: 0.6 },
  };
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions: [first, second] },
  };
  const sequence = {
    ...original,
    tracks: [
      {
        ...track,
        clips: [{ ...clip, bindings: [link('focus', 'first'), link('focus', 'second')] }],
      },
    ],
  };
  const context = { media, sequence, content };
  const view = createSequenceProjection(sequence, content);
  for (const time of [2.95, 3, 4, 5.99, 6, 6.1]) {
    const sample = view.frameAt(time).layers[0]!;
    const regions = sequenceFocus(sample, time, context);
    expect(evaluateQuickEditCameraAtTime(regions, time)).toEqual(
      evaluateQuickEditCameraAtTime([first, second], time)
    );
  }
  const secondTrack = {
    ...track,
    id: 'B',
    clips: [{ ...clip, id: 'b1', occurrenceId: 'inserted' }],
  };
  let moved: ReviewSequence = { ...sequence, tracks: [...sequence.tracks, secondTrack] };
  for (const item of [first, second])
    moved = retargetVisual(
      moved,
      {
        kind: 'target',
        family: 'focus',
        itemId: item.id,
        toTrackId: 'B',
      },
      () => crypto.randomUUID()
    );
  const [unbound, target] = createSequenceProjection(moved, content).frameAt(4).layers;
  const movedContext = { ...context, sequence: moved };
  expect(sequenceFocus(unbound!, 4, movedContext)).toEqual([]);
  expect(sequenceFocus(target!, 4, movedContext)).toHaveLength(2);
});

it('refuses a missing verified catalogue snapshot before painting', async () => {
  const owner = createSequenceAnnotations(resources, vi.fn());
  await expect(owner.acquire([effect], undefined, plane, plane, plane, signal)).rejects.toThrow(
    /snapshot/
  );
  owner.dispose();
});

it('respects the independent project mask and never moves a local mask onto another source', () => {
  const local = createReviewRectangle(0, 5, 0);
  const global = createReviewRectangle(2, 4, 1);
  const sequence = {
    ...original,
    tracks: [
      { ...track, clips: [{ ...clip, bindings: [link('shape', local.id)], syncOffset: 0.1 }] },
    ],
  };
  const context = {
    media,
    sequence,
    content: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], shapeClips: [local, global] },
    },
  };
  expect([1, 2, 3, 4, 5].map((time) => sequenceCanvasMasked(context, time))).toEqual([
    false,
    true,
    true,
    false,
    false,
  ]);
});

it('does not delay a ready frame or retain stale bitmaps when an earlier request is cancelled', async () => {
  const ready = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const future = new AbortController();
  const batches: ReturnType<typeof vi.fn>[] = [];
  const disposers: ReturnType<typeof vi.fn>[] = [];
  const create = vi
    .spyOn(packages, 'createReviewAnnotationRenderer')
    .mockImplementation(async () => {
      const dispose = vi.fn();
      disposers.push(dispose);
      return {
        async render(_time: number, _density: unknown, _fps: number, request: AbortSignal) {
          if (request === future.signal) {
            ready.resolve();
            await gate.promise;
          }
          const release = vi.fn();
          batches.push(release);
          return { entries: [], release };
        },
        dispose,
      } as unknown as Awaited<ReturnType<typeof packages.createReviewAnnotationRenderer>>;
    });
  const owner = createSequenceAnnotations(resources, vi.fn());
  const request = (s: AbortSignal) => owner.acquire([effect], undefined, plane, plane, plane, s);
  const late = request(future.signal);
  await ready.promise;
  (await request(signal)).release();
  (await request(signal)).release();
  expect(create).toHaveBeenCalledTimes(2);
  future.abort();
  gate.resolve();
  await expect(late).rejects.toMatchObject({ name: 'AbortError' });
  owner.dispose();
  for (const release of [...batches, ...disposers]) expect(release).toHaveBeenCalledOnce();
});

it('uses the paused 3D draft on the owning layer without changing playback or the source clock', () => {
  const camera = spatialFocus(createQuickEditZoomRegion({ id: 'tilt', at: 2, duration: 4 }));
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions: [camera] },
  };
  const sequence = {
    ...original,
    tracks: [{ ...track, bindings: [{ ...link('focus', camera.id), time: 'project' as const }] }],
  };
  const sample = createSequenceProjection(sequence, content).frameAt(3).layers[0]!;
  const focusPreview = { ...camera, perspective: { ...camera.perspective!, rotateY: 31 } };
  const context = { media, sequence, content, focusPreview };
  const target = sequenceFocus(sample, 3, context)[0]!;
  expect(target.perspective?.rotateY).toBe(31);
  expect(target.spatialClock?.duration).toBe(4);
  expect(sequenceFocus(sample, 3, { media, sequence, content })[0]?.perspective).toEqual(
    camera.perspective
  );
});
