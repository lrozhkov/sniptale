// @vitest-environment jsdom
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { expect, it, vi, afterEach } from 'vitest';
import { trackRegion, trackingRestriction } from './track-region';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
const { open, close, dispose, draw, reads } = vi.hoisted(() => ({
  open: vi.fn(),
  draw: vi.fn(),
  close: vi.fn(),
  dispose: vi.fn(),
  reads: vi.fn(),
}));
let lost = Infinity;
let index = 0;
vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    constructor() {
      open();
    }
    dispose = dispose;
    async getPrimaryVideoTrack() {
      return {
        displayWidth: 80,
        displayHeight: 60,
        canDecode: () => true,
        getFirstTimestamp: () => 0,
      };
    }
  },
  VideoSampleSink: class {
    async *samplesAtTimestamps(times: number[]) {
      reads(times);
      index = 0;
      for (const timestamp of times) {
        yield { timestamp, duration: 0.04, draw, displayWidth: 80, displayHeight: 60, close };
        index++;
      }
    }
  },
}));
function setup() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    getImageData() {
      const data = new Uint8ClampedArray(80 * 60 * 4);
      if (index < lost)
        for (let y = 17; y < 41; y++)
          for (let x = 22; x < 56; x++) {
            const i = ((y + Math.min(index, 5)) * 80 + x) * 4;
            data.fill(((x * y * 11) ^ x) % 251, i, i + 3);
          }
      return { data };
    },
  } as unknown as CanvasRenderingContext2D);
  const clip = {
    ...createReviewRectangle(0, 7200, 0, true),
    sourceX: 0.25,
    sourceY: 0.25,
    sourceWidth: 0.5,
    sourceHeight: 0.5,
  };
  const content = {
    ...createQuickEditAdvancedContent(),
    zoom: { enabled: true, regions: [] },
    annotationEffects: { enabled: true, instances: [], shapeClips: [clip] },
  };
  const controller = new AbortController();
  return {
    clip,
    controller,
    request: {
      file: new Blob(),
      source: { width: 80, height: 60 },
      at: 0,
      segments: buildReviewTimeMap(7200, []),
      content,
      id: clip.id,
      signal: controller.signal,
    },
  };
}
afterEach(() => {
  lost = Infinity;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
it('bounds a long recording and publishes only moving axes as sparse keys', async () => {
  const { request } = setup();
  const result = await trackRegion(request);
  expect(result.report).toEqual({ through: 9.9, keys: 3 });
  expect(result.clip.keys?.sourceY?.map((k) => k.at)).toEqual([0, 0.5, 9.9]);
  expect(result.clip.keys?.sourceX).toBeUndefined();
  expect(close).toHaveBeenCalledTimes(100);
  expect(dispose).toHaveBeenCalledOnce();
});

it('ends at the physical B boundary and keeps the original phase of a projected rectangle', async () => {
  const { request, clip } = setup();
  const authored = {
    ...request.content,
    annotationEffects: {
      ...request.content.annotationEffects,
      shapeClips: [{ ...clip, start: 1, end: 8 }],
    },
  };
  const shown = {
    ...authored.annotationEffects.shapeClips[0]!,
    visualAnchor: [{ start: 4, end: 7, offset: 2, rate: 1 }],
  };
  const content = {
    ...authored,
    annotationEffects: { ...authored.annotationEffects, shapeClips: [shown] },
  };
  const segment = {
    kind: 'speed' as const,
    resultStart: 4,
    resultEnd: 6,
    sourceStart: 1,
    sourceEnd: 5,
    rate: 2,
  };
  const result = await trackRegion({
    ...request,
    at: 5,
    content,
    physical: { segment, uses: [segment], authored },
  });
  const samples = reads.mock.calls[0]![0] as number[];
  expect(samples).toHaveLength(20);
  expect(samples[0]).toBe(3);
  expect(samples.at(-1)).toBeCloseTo(4.9);
  expect(result.report.through).toBeCloseTo(5.95);
  expect(result.clip.keys?.sourceY?.[0]?.at).toBe(3);
  expect(result.clip.visualAnchor).toBeUndefined();
  expect(result.content.annotationEffects?.shapeClips?.[0]?.visualAnchor).toBeUndefined();
});

it('blocks a repeated physical frame when a separate placement is protected', async () => {
  const { request, clip } = setup();
  const content = {
    ...request.content,
    annotationEffects: {
      ...request.content.annotationEffects,
      shapeClips: [clip, createReviewRectangle(6, 7, 1)],
    },
  };
  const segment = {
    kind: 'keep' as const,
    resultStart: 0,
    resultEnd: 2,
    sourceStart: 1,
    sourceEnd: 3,
    rate: 1,
  };
  const repeated = { ...segment, resultStart: 6, resultEnd: 8 };
  const physical = { segment, uses: [segment, repeated], authored: content };
  await expect(trackRegion({ ...request, physical, content })).rejects.toThrow(
    'protected-source:overlay'
  );
  expect(draw).not.toHaveBeenCalled();
});
it('stops at a manual key, preserves its value and limits source steps at double speed', async () => {
  const { request, clip } = setup();
  const keyed = editRectangleKeys(clip, [
    { property: 'sourceY', at: 0, value: 0.25, transition: 'hold' },
    { property: 'sourceY', at: 0.4, value: 0.6 },
  ]);
  request.content.annotationEffects.shapeClips = [keyed as typeof clip];
  request.segments = [{ ...request.segments[0]!, kind: 'speed', rate: 2, resultEnd: 3600 }];
  const { report, clip: updated } = await trackRegion(request);
  expect(report.through).toBeLessThan(0.4);
  expect(updated.keys?.sourceY?.at(-1)).toEqual(keyed.keys?.sourceY?.at(-1));
  expect(updated.keys?.sourceY?.[0]).toMatchObject({
    id: keyed.keys?.sourceY?.[0]?.id,
    transition: 'linear',
    value: 0.25,
  });
});
it('reports the first uncertain time and never emits a guess', async () => {
  const { request } = setup();
  lost = 3;
  const { report } = await trackRegion(request);
  expect(report.manualAt).toBeCloseTo(0.3);
  expect(report.through).toBe(0.2);
  expect(close).toHaveBeenCalledTimes(4);
  lost = 0;
  expect((await trackRegion(request)).report).toEqual({ keys: 0, through: 0, manualAt: 0 });
});
it('rejects holds and protection in either state before decoding', async () => {
  const { request, clip } = setup();
  const protectedState = {
    ...request.content,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [clip, createReviewRectangle(0.5, 2, 1)],
    },
  };
  await expect(trackRegion({ ...request, original: protectedState })).rejects.toThrow(
    'protected-source:overlay'
  );
  await expect(trackRegion({ ...request, content: protectedState })).rejects.toThrow(
    'protected-source:overlay'
  );
  await expect(
    trackRegion({
      ...request,
      segments: [{ ...request.segments[0]!, kind: 'freeze', rate: 0, frameTime: 0 }],
    })
  ).rejects.toThrow('tracking-boundary');
  expect(open).not.toHaveBeenCalled();
});
it('checks the decoded tail past the last requested instant and disposes after cancellation', async () => {
  const { request, controller } = setup();
  request.content.annotationEffects.shapeClips.push(
    createReviewRectangle(
      0.12,
      1,
      1
    ) as (typeof request.content.annotationEffects.shapeClips)[number]
  );
  await expect(trackRegion({ ...request, end: 0.11 })).rejects.toThrow('protected-source:overlay');
  request.content.annotationEffects.shapeClips.pop();
  await expect(
    trackRegion({ ...request, progress: () => controller.abort() })
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(dispose).toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(4);
});
it('pins the stationary axis during vertical motion without moving the next manual point', async () => {
  const { request, clip } = setup();
  const keyed = editRectangleKeys(clip, [
    { property: 'sourceX', at: 0, value: 0.25 },
    { property: 'sourceX', at: 1, value: 0.45 },
  ]);
  request.content.annotationEffects.shapeClips = [keyed as typeof clip];
  const result = await trackRegion(request);
  expect(result.report.through).toBeCloseTo(0.9);
  expect(reviewShapeAt(result.clip, 0.9, request.segments)?.sourceX).toBe(0.25);
  expect(result.clip.keys?.sourceX?.at(-1)).toEqual(keyed.keys?.sourceX?.at(-1));
});

it('tracks a graphic with View off and refuses before decoding with Graphics off', async () => {
  const { request } = setup();
  request.content.zoom.enabled = false;
  const { content, report } = await trackRegion(request);
  expect(report.keys).toBe(3);
  expect(content.zoom.enabled).toBe(false);
  request.content.annotationEffects.enabled = false;
  await expect(trackRegion(request)).rejects.toThrow('invalid-live-region');
  expect(open).toHaveBeenCalledOnce();
});

it('protects an earlier visible lift and refuses a disabled target before decoding', async () => {
  const { request, clip } = setup();
  const original = {
    ...request.content,
    annotationEffects: {
      enabled: false,
      instances: [],
      shapeClips: [clip, { ...clip, id: 'other' }],
    },
  };
  await expect(trackRegion({ ...request, original })).rejects.toThrow('protected-source:overlay');
  await expect(trackRegion({ ...request, content: original })).rejects.toThrow(
    'invalid-live-region'
  );
  expect(open).not.toHaveBeenCalled();
});

it.each([0.5, 2])(
  'reads only the permitted intersection and follows to a speed boundary (%sx)',
  async (rate) => {
    const { request } = setup();
    const before = {
      ...request.content,
      canvas: { width: 80, height: 60, crop: { x: 0.05, y: 0.05, width: 0.8, height: 0.8 } },
    };
    const content = {
      ...request.content,
      canvas: { width: 80, height: 60, crop: { x: 0.15, y: 0.15, width: 0.8, height: 0.8 } },
    };
    const segments = [
      { ...request.segments[0]!, kind: 'speed' as const, rate, sourceEnd: rate, resultEnd: 1 },
      { ...request.segments[0]!, sourceStart: rate, resultStart: 1, resultEnd: 7201 - rate },
    ];
    const { clip, report } = await trackRegion({ ...request, segments, content, original: before });
    expect(report.keys).toBeGreaterThan(0);
    expect(report.through).toBeLessThan(1);
    expect(clip.keys?.sourceY?.at(-1)?.value).toBeCloseTo(0.25 + 5 / 60, 8);
    expect(draw.mock.calls.length).toBeGreaterThan(1);
    for (const args of draw.mock.calls) {
      expect(args).toHaveLength(9);
      const [ctx, x, y, w, h] = args;
      expect(ctx.imageSmoothingEnabled).toBe(false);
      expect(x).toBeGreaterThanOrEqual(13);
      expect(y).toBeGreaterThanOrEqual(10);
      expect(x + w).toBeLessThanOrEqual(67);
      expect(y + h).toBeLessThanOrEqual(50);
    }
  }
);

it('stops at the first step outside the permitted crop and keeps earlier positions', async () => {
  const { request } = setup();
  const canvas = { width: 80, height: 60, crop: { x: 0, y: 0, width: 0.82, height: 0.82 } };
  const result = await trackRegion({ ...request, content: { ...request.content, canvas } });
  expect(result.report.manualAt).toBeCloseTo(0.4);
  expect(result.clip.keys?.sourceY?.at(-1)?.value).toBeCloseTo(0.3);
  expect(close).toHaveBeenCalledTimes(5);
});

it('refuses an unsafe start in either crop and rejects mismatched sample geometry before drawing', async () => {
  const { request } = setup();
  const canvas = { width: 80, height: 60, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } };
  const protectedState = { ...request.content, canvas };
  await expect(trackRegion({ ...request, original: protectedState })).rejects.toThrow(
    'protected-source:crop'
  );
  await expect(trackRegion({ ...request, content: protectedState })).rejects.toThrow(
    'protected-source:crop'
  );
  expect(open).not.toHaveBeenCalled();
  const safe = {
    ...request.content,
    canvas: { ...canvas, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
  };
  await expect(
    trackRegion({ ...request, content: safe, source: { width: 160, height: 120 } })
  ).rejects.toThrow('protected-source:crop');
  expect(draw).not.toHaveBeenCalled();
});

it('preserves filters and masks in both states even with a valid crop', async () => {
  const { request } = setup();
  const content = {
    ...request.content,
    canvas: { width: 80, height: 60, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
  };
  const filtered = {
    ...content,
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('blur', 'hide')] },
  };
  const masked = {
    ...content,
    zoom: {
      enabled: true,
      regions: [
        {
          ...createQuickEditZoomRegion({ id: 'mask', at: 1, duration: 1 }),
          spotlight: createQuickEditSpotlight(),
        },
      ],
    },
  };
  for (const [state, cause] of [
    [filtered, 'filter'],
    [masked, 'mask'],
  ] as const) {
    await expect(trackRegion({ ...request, content, original: state })).rejects.toThrow(
      'protected-source:' + cause
    );
    await expect(trackRegion({ ...request, content: state })).rejects.toThrow(
      'protected-source:' + cause
    );
  }
  expect(open).not.toHaveBeenCalled();
});

it('explains a hold, an imminent key and the end of a layer before decoding', () => {
  const { request, clip } = setup();
  const frozen = [{ ...request.segments[0]!, kind: 'freeze' as const, rate: 0, frameTime: 0 }];
  expect(trackingRestriction({ ...request, segments: frozen })).toBe('tracking-freeze');
  expect(trackingRestriction({ ...request, at: 7199.99 })).toBe('tracking-end');
  const keyed = editRectangleKeys(clip, [{ property: 'sourceY', value: 0.2, at: 0.04 }]);
  const content = {
    ...request.content,
    annotationEffects: { ...request.content.annotationEffects, shapeClips: [keyed] },
  };
  expect(trackingRestriction({ ...request, content })).toBe('tracking-key');
  expect(open).not.toHaveBeenCalled();
});

it('stops before the animated selection grows beyond the crop and retains the size keys', async () => {
  const { request, clip } = setup();
  const keyed = editRectangleKeys(clip, [
    { property: 'sourceHeight', value: 0.5, at: 0, transition: 'linear' },
    { property: 'sourceHeight', value: 0.54, at: 0.5 },
  ]);
  const content = {
    ...request.content,
    canvas: { width: 80, height: 60, crop: { x: 0, y: 0, width: 0.82, height: 0.82 } },
    annotationEffects: { ...request.content.annotationEffects, shapeClips: [keyed] },
  };
  const result = await trackRegion({ ...request, content });
  expect(result.report.manualAt).toBeCloseTo(0.3);
  expect(result.report.through).toBe(0.2);
  expect(result.clip.keys?.sourceHeight).toEqual(keyed.keys?.sourceHeight);
  expect(result.clip.keys?.sourceY?.at(-1)?.at).toBe(0.2);
});
