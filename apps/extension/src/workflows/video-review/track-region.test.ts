// @vitest-environment jsdom
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import { expect, it, vi, afterEach } from 'vitest';
import { trackRegion } from './track-region';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
const { open, close, dispose } = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  dispose: vi.fn(),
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
      index = 0;
      for (const timestamp of times) {
        yield { timestamp, duration: 0.04, draw: () => {}, close };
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

it('uses Focus visibility without enabling inactive annotations during tracking', async () => {
  const { request } = setup();
  request.content.annotationEffects.enabled = false;
  const { content, report } = await trackRegion(request);
  expect(report.keys).toBe(3);
  expect(content.annotationEffects.enabled).toBe(false);
  request.content.zoom.enabled = false;
  await expect(trackRegion(request)).rejects.toThrow('invalid-live-region');
  expect(open).toHaveBeenCalledOnce();
});

it('refuses another visible lift even when the annotation switch is off', async () => {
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
    'protected-source:overlay'
  );
  expect(open).not.toHaveBeenCalled();
});
