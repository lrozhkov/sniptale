import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { sequenceTrackingRestriction, trackSequenceRegion } from './sequence-tracking';
import * as tracking from './track-region';
import type { ReviewSequenceMedia, ReviewSequenceMaterial } from './sequence-media';

afterEach(() => vi.restoreAllMocks());

function setup() {
  const basis = sequenceFixture(12);
  const a = basis.tracks[0]!.clips[0]!;
  const source = {
    ...basis.sources[0]!,
    id: 'B',
    assetId: 'other',
    mediaId: 'other-media',
    duration: 6,
    width: 540,
    height: 960,
  };
  const b = {
    ...a,
    id: 'b',
    occurrenceId: 'second',
    sourceId: 'B',
    start: 4,
    sourceStart: 1,
    sourceEnd: 5,
    rate: 2 as const,
    syncOffset: 0.25,
  };
  const track = {
    ...basis.tracks[0]!,
    clips: [{ ...a, sourceEnd: 4 }, b, { ...a, id: 'a2', start: 6, sourceStart: 4 }],
  };
  const sequence: ReviewSequence = {
    ...basis,
    sources: [...basis.sources, source],
    tracks: [track],
  };
  const shape = createReviewRectangle(4, 8, 0, true);
  const content = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
  };
  const controller = new AbortController();
  const file = new File([], 'B.webm');
  const read = vi.fn(async (): Promise<ReviewSequenceMaterial> => ({
    source,
    file,
    url: 'blob:B',
    history: vi.fn(),
    index: vi.fn(),
  }));
  const release = vi.fn();
  const media: ReviewSequenceMedia = {
    bind: vi.fn(() => ({ generation: 1, read, release })),
    dispose: vi.fn(),
    prepareInsert: vi.fn(),
  };
  const request = { sequence, media, id: shape.id, at: 5, signal: controller.signal, content };
  return { request, track, shape, b, source, controller, read, release, file };
}

it('opens B for a bounded forward pass over A-B-A and preserves the physical clock across a delay', async () => {
  const { request, shape, read, release, file, source } = setup();
  const tracker = vi.spyOn(tracking, 'trackRegion').mockImplementation(async (plan) => {
    expect(plan.file).toBe(file);
    expect(plan.source).toBe(source);
    expect(plan.physical?.segment).toMatchObject({
      resultStart: 4,
      resultEnd: 6,
      sourceStart: 0.75,
      sourceEnd: 4.75,
      rate: 2,
    });
    expect(plan.physical?.uses).toHaveLength(1);
    expect(plan.segments).toMatchObject([{ resultStart: 0, resultEnd: 14 }]);
    expect(release).not.toHaveBeenCalled();
    return { content: request.content, clip: shape, report: { keys: 0, through: 5, manualAt: 5 } };
  });
  await expect(trackSequenceRegion(request)).resolves.toMatchObject({ report: { manualAt: 5 } });
  expect(read).toHaveBeenCalledWith('B', request.signal);
  expect(tracker).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it('resolves a target even with multiple videos and refuses ambiguous or hidden layers', async () => {
  const { request, track, shape, b } = setup();
  const camera = { ...track, id: 'camera', clips: [b] };
  const screen = { ...track, clips: [{ ...track.clips[0]!, sourceEnd: 12 }] };
  const sequence = { ...request.sequence, tracks: [screen, camera] };
  expect(sequenceTrackingRestriction({ ...request, sequence })).toBe('choose-source');
  const bound = {
    ...camera,
    bindings: [
      {
        id: 'link',
        itemId: shape.id,
        kind: 'shape' as const,
        time: 'project' as const,
        position: 'layer' as const,
      },
    ],
  };
  expect(
    sequenceTrackingRestriction({ ...request, sequence: { ...sequence, tracks: [screen, bound] } })
  ).toBeNull();
  expect(
    sequenceTrackingRestriction({
      ...request,
      sequence: { ...sequence, tracks: [screen, { ...bound, visible: false }] },
    })
  ).toBe('tracking-boundary');
  expect(request.media.bind).not.toHaveBeenCalled();
});

it('refuses protected material, a held frame or the last sample before a seam before opening a file', async () => {
  const { request, track, b } = setup();
  const deadline = { ...request, at: 5.99 };
  await expect(trackSequenceRegion(deadline)).rejects.toThrow('tracking-boundary');
  const filtered = {
    ...track,
    styles: [
      {
        id: 'cover',
        start: 4,
        end: 6,
        appearance: {
          sourceFilters: {
            version: 1 as const,
            filters: [createSourceImageFilter('blur', 'hide')],
          },
        },
      },
    ],
  };
  const hold = {
    id: 'hold',
    at: 2,
    frameTime: 2,
    frameDuration: 0.04,
    duration: 1,
    shiftCamera: false,
    shiftAudio: false,
  };
  for (const [layer, reason] of [
    [filtered, 'protected-source:filter'],
    [
      { ...track, clips: [{ ...b, framing: { crop: { x: 0, y: 0, width: 1, height: 0.2 } } }] },
      'protected-source:crop',
    ],
    [
      { ...track, position: { ...track.position, crop: { zoom: 2, panX: 0, panY: 0 } } },
      'protected-source:crop',
    ],
    [{ ...track, clips: [{ ...b, holds: [hold] }] }, 'tracking-freeze'],
  ] as const) {
    const sequence = { ...request.sequence, tracks: [layer] };
    await expect(trackSequenceRegion({ ...request, sequence })).rejects.toThrow(reason);
  }
  expect(request.media.bind).not.toHaveBeenCalled();
});

it('releases the read on cancellation and refuses to publish a result for another source', async () => {
  const { request, read, controller, release } = setup();
  const tracker = vi.spyOn(tracking, 'trackRegion');
  const pending = Promise.withResolvers<ReviewSequenceMaterial>();
  read.mockImplementationOnce(() => pending.promise);
  const running = trackSequenceRegion(request);
  expect(read).toHaveBeenCalledOnce();
  controller.abort();
  pending.resolve(await read());
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
  expect(release).toHaveBeenCalledOnce();
  expect(tracker).not.toHaveBeenCalled();
  read.mockRejectedValueOnce(Error('changed-source'));
  await expect(
    trackSequenceRegion({ ...request, signal: new AbortController().signal })
  ).rejects.toThrow('changed-source');
  expect(release).toHaveBeenCalledTimes(2);
  expect(tracker).not.toHaveBeenCalled();
});
