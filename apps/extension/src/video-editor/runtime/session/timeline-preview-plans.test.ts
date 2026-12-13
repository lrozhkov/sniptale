import {
  createTimelinePreviewMap,
  pruneUnusedTimelineFrames,
  type TimelinePreviewFrame,
  type TimelinePreviewPlan,
} from './timeline-preview-cache';
import { expect, it, vi } from 'vitest';
import {
  VideoProjectAssetType,
  type VideoProjectVideoClip,
} from '../../../features/video/project/types';
import {
  buildTimelinePreviewPlans,
  getNextTimelinePreviewFrameBatch,
} from './timeline-preview-plans';
import { createProjectWithVisualClip } from './timeline-previews.test-support';

function samplesFor(
  sourceStart: number,
  sourceDuration: number,
  viewport: { startTime: number; endTime: number; pixelsPerSecond: number } | null = null
) {
  const base = createProjectWithVisualClip(VideoProjectAssetType.VIDEO, { duration: 300 });
  const clip = base.clips[0] as VideoProjectVideoClip;
  const project = {
    ...base,
    clips: [
      {
        ...clip,
        sourceStart,
        sourceDuration,
        duration: sourceDuration / 2,
        playbackRate: 2,
        startTime: 10,
      },
    ],
  };
  const plans = buildTimelinePreviewPlans(project, { 'asset-video': 'blob:video' }, viewport);
  return (
    getNextTimelinePreviewFrameBatch(plans, new Map())?.samples.map(
      (sample) => sample.sourceTime
    ) ?? []
  );
}

it('starts at In and excludes Out while retaining reusable interior asset slots', () => {
  expect(samplesFor(2, 22)).toEqual([2, 12]);
  expect(samplesFor(12, 12)).toEqual([12]);
});

it('preserves fractional In without rounding a sample outside a short source range', () => {
  expect(samplesFor(2.004, 0.001)).toEqual([2.004]);
  expect(samplesFor(2.006, 0.001)).toEqual([2.006]);
});

it('loads visible source frames before buffered frames at the current playback rate', () => {
  expect(samplesFor(2, 200, { startTime: 50, endTime: 51, pixelsPerSecond: 64 })).toEqual([
    82, 80, 84,
  ]);
});

it('clips samples to the available asset and does not sample its terminal boundary', () => {
  expect(samplesFor(299.5, 2)).toEqual([299.5]);
  expect(samplesFor(300, 2)).toEqual([]);
});

it('samples a short visible clip at timeline density instead of one twelve-second frame', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO);
  const plans = buildTimelinePreviewPlans(
    project,
    { 'asset-video': 'blob:video' },
    {
      startTime: 0,
      endTime: 4,
      pixelsPerSecond: 64,
    }
  );
  expect(
    getNextTimelinePreviewFrameBatch(plans, new Map())?.samples.map((sample) => sample.sourceTime)
  ).toEqual([2, 3, 4, 5]);
});

it('retains source intervals when only a later frame has finished loading', () => {
  const plan: TimelinePreviewPlan = {
    kind: 'video',
    assetId: 'asset',
    assetUrl: 'blob:video',
    clipId: 'clip',
    slots: [
      { cacheKey: 'first', sourceStart: 20, sourceEnd: 21 },
      { cacheKey: 'second', sourceStart: 21, sourceEnd: 22 },
    ],
  };
  const cache = new Map([
    ['second', { assetId: 'asset', assetUrl: 'blob:video', sourceTime: 21, url: 'blob:second' }],
  ]);
  expect(createTimelinePreviewMap([plan], cache)).toEqual({
    clip: { kind: 'video', frames: [{ sourceStart: 21, sourceEnd: 22, url: 'blob:second' }] },
  });
});

it('bounds unused decoded frames while retaining every active viewport sample', () => {
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  try {
    const cache = new Map<string, TimelinePreviewFrame>();
    for (let index = 0; index < 200; index++)
      cache.set(String(index), {
        assetId: 'asset',
        assetUrl: 'blob:video',
        sourceTime: index,
        url: `blob:${index}`,
      });
    const plan: TimelinePreviewPlan = {
      kind: 'video',
      assetId: 'asset',
      assetUrl: 'blob:video',
      clipId: 'clip',
      slots: Array.from({ length: 50 }, (_, index) => ({
        cacheKey: String(index),
        sourceStart: index,
        sourceEnd: index + 1,
      })),
    };
    pruneUnusedTimelineFrames(cache, [plan]);
    expect(cache.size).toBe(170);
    expect(plan.slots.every((slot) => cache.has(slot.cacheKey))).toBe(true);
    expect(revoke).toHaveBeenCalledTimes(30);
    expect(revoke).toHaveBeenCalledWith('blob:50');
    expect(revoke).not.toHaveBeenCalledWith('blob:0');
  } finally {
    revoke.mockRestore();
  }
});

it('uses overview pixel density for sparse source samples', () => {
  expect(samplesFor(2, 200, { startTime: 0, endTime: 1000, pixelsPerSecond: 0.01 })).toEqual([2]);
});

it('samples distinct source positions within a high-fps detail viewport', () => {
  const samples = samplesFor(0, 100, {
    startTime: 20,
    endTime: 20 + 4 / 240,
    pixelsPerSecond: 23040,
  });
  const visible = samples.filter((time) => time >= 20 && time < 20 + 8 / 240).sort((a, b) => a - b);
  expect(visible.length).toBeGreaterThanOrEqual(4);
  expect(visible[1]! - visible[0]!).toBeLessThanOrEqual(2 / 240);
});

it('keeps source sample identities stable while the viewport moves inside the same grid cells', () => {
  const first = samplesFor(2, 200, { startTime: 50.1, endTime: 51.1, pixelsPerSecond: 64 });
  const next = samplesFor(2, 200, { startTime: 50.2, endTime: 51.2, pixelsPerSecond: 64 });
  expect(next).toEqual(first);
});

it('keys durable frames by source identity, not material names or object URLs', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO);
  const first = buildTimelinePreviewPlans(project, { 'asset-video': 'blob:first' }, null)[0]!;
  const reopened = buildTimelinePreviewPlans(
    { ...project, assets: project.assets.map((asset) => ({ ...asset, name: 'Renamed' })) },
    { 'asset-video': 'blob:reopened' },
    null
  )[0]!;
  expect(reopened.sourceKey).toBe(first.sourceKey);
  const replaced = buildTimelinePreviewPlans(
    {
      ...project,
      assets: project.assets.map((asset) => ({
        ...asset,
        source: { kind: 'project-asset' as const, projectAssetId: 'replacement' },
      })),
    },
    { 'asset-video': 'blob:first' },
    null
  )[0]!;
  expect(replaced.sourceKey).not.toBe(first.sourceKey);
  expect(replaced.slots[0]?.cacheKey).not.toBe(first.slots[0]?.cacheKey);
});

it('samples bounded camera media in its actual clock with and without a viewport', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO, { duration: 4 });
  const clip = project.clips[0] as VideoProjectVideoClip;
  project.clips = [
    {
      ...clip,
      startTime: 0,
      duration: 12,
      sourceStart: 0,
      sourceDuration: 12,
      cameraTiming: { offsetSeconds: 3, transitions: 'bounded' },
    },
  ];
  for (const viewport of [null, { startTime: 0, endTime: 12, pixelsPerSecond: 64 }]) {
    const plan = buildTimelinePreviewPlans(project, { 'asset-video': 'blob:video' }, viewport)[0]!;
    expect(plan.slots.length).toBeGreaterThan(0);
    expect(
      plan.slots.every(
        (slot) => slot.sourceStart >= 0 && slot.sourceStart < 4 && slot.sourceEnd <= 4
      )
    ).toBe(true);
    expect(plan.slots[0]!.sourceStart).toBe(0);
  }
  project.clips = [
    {
      ...(project.clips[0] as VideoProjectVideoClip),
      cameraTiming: { offsetSeconds: 20, transitions: 'bounded' },
    },
  ];
  expect(
    buildTimelinePreviewPlans(project, { 'asset-video': 'blob:video' }, null)[0]!.slots
  ).toEqual([]);
});

it('uses negative camera offsets and includes timing in storyboard cache keys', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO, { duration: 8 });
  const clip = project.clips[0] as VideoProjectVideoClip;
  project.clips = [
    {
      ...clip,
      startTime: 0,
      duration: 4,
      sourceStart: 0,
      sourceDuration: 4,
      cameraTiming: { offsetSeconds: -2, transitions: 'bounded' },
    },
  ];
  const first = buildTimelinePreviewPlans(project, { 'asset-video': 'blob:video' }, null)[0]!;
  expect(first.slots[0]).toMatchObject({ sourceStart: 2, sourceEnd: 6 });
  project.clips = [
    {
      ...(project.clips[0] as VideoProjectVideoClip),
      sourceStart: 1,
      cameraTiming: { offsetSeconds: -1, transitions: 'bounded' },
    },
  ];
  const second = buildTimelinePreviewPlans(project, { 'asset-video': 'blob:video' }, null)[0]!;
  expect(second.slots[0]!.sourceStart).toBe(2);
  expect(second.slots[0]!.cacheKey).not.toBe(first.slots[0]!.cacheKey);
});

it('requests no camera frames while its media URL is pending or its clip is outside the viewport buffer', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO, { duration: 8 });
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected camera');
  clip.cameraTiming = { offsetSeconds: 2, transitions: 'bounded' };
  expect(buildTimelinePreviewPlans(project, {}, null)).toEqual([]);
  const plans = buildTimelinePreviewPlans(
    project,
    { 'asset-video': 'blob:camera' },
    {
      startTime: 40,
      endTime: 44,
      pixelsPerSecond: 64,
    }
  );
  expect(plans).toHaveLength(1);
  expect(plans[0]!.slots).toEqual([]);
  expect(getNextTimelinePreviewFrameBatch(plans, new Map())).toBeNull();
});

it('requests only the retained sample when scrolled into a freeze', () => {
  const project = createProjectWithVisualClip(VideoProjectAssetType.VIDEO, { duration: 300 });
  const clip = project.clips[0] as VideoProjectVideoClip;
  Object.assign(clip, {
    sourceStart: 1.8,
    sourceDuration: 0.3,
    startTime: 0,
    duration: 20,
    playbackWindow: { offset: 0, holdAt: 0, extent: 20 },
  });
  const plans = buildTimelinePreviewPlans(
    project,
    { 'asset-video': 'blob:video' },
    {
      startTime: 14,
      endTime: 16,
      pixelsPerSecond: 128,
    }
  );
  expect(plans[0]!.slots).toMatchObject([{ sourceStart: 1.8, sourceEnd: 2.1 }]);
});
