import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { describe, expect, it } from 'vitest';
import {
  resolveVideoTargetBitrate,
  VideoQuality,
  VideoResolutionPreset,
} from '@sniptale/runtime-contracts/video/types/types';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  prepareReviewRender,
  resolveReviewSceneOutput,
  resolveReviewRenderBitrate,
  resolveReviewOutputProfile,
} from './render-settings';
import type { ReviewMediaIndex } from './media-index';
import { reviewRenderFrameSchedule } from './render-schedule';

const index: ReviewMediaIndex = {
  duration: 76,
  boundaries: [0, 76],
  videoCodec: 'avc',
  audioCodec: 'aac',
  container: 'mp4',
  rotation: 0,
  width: 1904,
  height: 984,
  frameRate: 40,
  outputCodecs: { mp4: ['avc', 'hevc', 'vp9'], webm: ['vp9', 'vp8'] },
};

it('reports the copied source codec rather than an encoder fallback', () => {
  expect(
    resolveReviewOutputProfile(
      { ...index, videoCodec: 'hevc', outputCodecs: { mp4: [], webm: [] } },
      createQuickEditAdvancedState(),
      { frameRate: 0 },
      'copy'
    )
  ).toMatchObject({ codec: 'hevc', format: 'mp4', width: 1904, height: 984 });
});

describe('calibrated quick-edit export profile', () => {
  it.each(Object.values(VideoQuality))(
    'uses the editor %s quality ladder without a sparse-source cap',
    (quality) => {
      const output = { width: 1920, height: 1080, fps: 40 };
      expect(resolveReviewRenderBitrate(output, quality)).toBe(
        resolveVideoTargetBitrate({ ...output, quality })
      );
    }
  );
  it('defaults to high quality and preserves scene aspect ratio when resizing export', () => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.canvas = { width: 1080, height: 1920 };
    const profile = resolveReviewOutputProfile(index, advanced, {
      format: 'webm',
      codec: 'vp9',
      resolution: '720P',
      quality: 'HIGH',
      frameRate: 30,
    });
    expect(profile).toMatchObject({
      format: 'webm',
      codec: 'vp9',
      width: 404,
      height: 720,
      fps: 30,
    });
    expect(resolveReviewRenderBitrate({ width: 1920, height: 1080, fps: 30 })).toBe(8_000_000);
  });
  it('rejects nonfinite dimensions instead of forwarding an invalid encoder budget', () => {
    expect(() => resolveReviewRenderBitrate({ width: NaN, height: 1080, fps: 30 })).toThrow();
  });
});

it('fits the complete decorated scene and reports source encoder budget overflow', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.windowHeader = { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: 'Browser' };
  const source = { ...index, width: 1920, height: 1080 };
  expect(
    resolveReviewOutputProfile(source, state, {
      quality: 'HIGH',
      frameRate: 30,
      resolution: '1080P',
    })
  ).toMatchObject({ width: 1750, height: 1080, dimensionsSupported: true });
  expect(
    resolveReviewOutputProfile(source, state, {
      quality: 'HIGH',
      frameRate: 30,
      resolution: '720P',
    })
  ).toMatchObject({ width: 1166, height: 720 });
  state.canvas = { width: 7680, height: 4320 };
  expect(resolveReviewOutputProfile(source, state)).toMatchObject({ dimensionsSupported: false });
  expect(
    resolveReviewOutputProfile(source, state, {
      quality: 'HIGH',
      frameRate: 30,
      resolution: '1080P',
    })
  ).toMatchObject({ dimensionsSupported: true });
});

it('keeps a 1904x1064 source inside 1080p without upscaling and honors explicit 30fps', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const source = { ...index, width: 1904, height: 1064, frameRate: 40 };
  expect(
    resolveReviewOutputProfile(source, advanced, {
      format: 'mp4',
      codec: 'hevc',
      resolution: '1080P',
      quality: 'HIGH',
      frameRate: 30,
    })
  ).toMatchObject({ width: 1904, height: 1064, fps: 30, codec: 'hevc' });
});

it('admits legacy constant settings and refuses the retired mode even at 60 fps', () => {
  const advanced = createQuickEditAdvancedState();
  const settings = { quality: 'HIGH', frameRate: 60 } as const;
  expect(
    resolveReviewOutputProfile(index, advanced, { ...settings, frameRateMode: 'constant' }).fps
  ).toBe(60);
  expect(() =>
    Reflect.apply(resolveReviewOutputProfile, undefined, [
      index,
      advanced,
      { ...settings, frameRateMode: 'adaptive' },
    ])
  ).toThrow('Invalid');
});

it.each([24, 30, 60] as const)(
  'keeps explicit %sfps exact for a fractional source',
  (frameRate) => {
    expect(
      resolveReviewOutputProfile(
        { ...index, frameRate: 30000 / 1001 },
        createQuickEditAdvancedState(),
        { quality: 'HIGH', frameRate }
      ).fps
    ).toBe(frameRate);
  }
);

describe('rational selected output rate', () => {
  const advanced = createQuickEditAdvancedState();
  it.each([
    [24, 24, 1],
    [30, 30, 1],
    [60, 60, 1],
    [1, 1, 1],
    [120, 120, 1],
    [30000 / 1001, 30000, 1001],
    [60000 / 1001, 60000, 1001],
    [29.83, 2983, 100],
    [30000 / 1001 + 1e-10, 30000, 1001],
    [30000 / 1001 - 1e-10, 30000, 1001],
    [60000 / 1001 + 1e-10, 60000, 1001],
    [60000 / 1001 - 1e-10, 60000, 1001],
    [29.97, 2997, 100],
    [59.94, 2997, 50],
  ])('represents selected %sfps as %s/%s', (frameRate, numerator, denominator) => {
    const result = resolveReviewOutputProfile({ ...index, frameRate }, advanced);
    expect(result.rate).toEqual({ numerator, denominator });
    expect(result.fps).toBe(numerator / denominator);
    expect(Math.abs(result.fps - frameRate)).toBeLessThanOrEqual(1e-9);
  });
  it.each([24, 30, 60] as const)(
    'keeps explicit %s distinct from fractional Current',
    (frameRate) => {
      const result = resolveReviewOutputProfile({ ...index, frameRate: 30000 / 1001 }, advanced, {
        quality: 'HIGH',
        frameRate,
      });
      expect(result.rate).toEqual({ numerator: frameRate, denominator: 1 });
    }
  );
  it('uses the existing fallback only when source metadata is absent', () => {
    const { frameRate: _frameRate, ...withoutRate } = index;
    expect(resolveReviewOutputProfile(withoutRate, advanced).rate).toEqual({
      numerator: 30,
      denominator: 1,
    });
    expect(
      resolveReviewOutputProfile({ ...index, frameRate: 29.83 }, advanced, {
        quality: 'HIGH',
        frameRate: 0,
      }).rate
    ).toEqual({ numerator: 2983, denominator: 100 });
  });
  it.each([NaN, Infinity, -Infinity, 0, -1, 0.999, 120.001])(
    'rejects invalid selected %sfps',
    (frameRate) => {
      expect(() => resolveReviewOutputProfile({ ...index, frameRate }, advanced)).toThrow(
        'Invalid output frame rate'
      );
    }
  );
  it('bounds approximation throughout the supported domain with safe reduced fractions', () => {
    const samples = [Math.PI * 10, Math.SQRT2, 1.00000000101, 119.99999999899, 29.9700299711];
    for (let step = 0; step <= 1190; step++)
      samples.push(1 + step / 10, Math.min(120, 1 + step / 10 + 0.0000123456789));
    for (const frameRate of samples) {
      const result = resolveReviewOutputProfile({ ...index, frameRate }, advanced);
      expect(Number.isSafeInteger(result.rate.numerator)).toBe(true);
      expect(Number.isSafeInteger(result.rate.denominator)).toBe(true);
      expect(result.rate.denominator).toBeGreaterThan(0);
      expect(result.rate.denominator).toBeLessThanOrEqual(1e9);
      expect(result.fps).toBe(result.rate.numerator / result.rate.denominator);
      expect(Math.abs(result.fps - frameRate)).toBeLessThanOrEqual(1e-9);
      let a = result.rate.numerator,
        b = result.rate.denominator;
      while (b) {
        const next = a % b;
        a = b;
        b = next;
      }
      expect(a).toBe(1);
    }
  });
  it('does not snap a measurement outside tolerance to a catalog rate', () => {
    const measured = 30000 / 1001 + 1e-7;
    const result = resolveReviewOutputProfile({ ...index, frameRate: measured }, advanced);
    expect(result.rate).not.toEqual({ numerator: 30000, denominator: 1001 });
    expect(Math.abs(result.fps - measured)).toBeLessThanOrEqual(1e-9);
  });
});

it('retains the source crop when an export resolution scales the canvas', () => {
  const canvas = {
    width: 1080,
    height: 1920,
    crop: { x: 0.3, y: 0, width: 0.31640625, height: 1 },
  };
  const scene = resolveReviewSceneOutput(
    { width: 1920, height: 1080 },
    { canvas, background: { enabled: false } },
    VideoResolutionPreset.P720
  );
  expect(scene.canvas.crop).toEqual(canvas.crop);
});

it.each([undefined, 'off', 'bicubic-sharpen', 'clark-x2'] as const)(
  'preserves the encoding profile for detail mode %s',
  (detailEnhancement) => {
    const advanced = createQuickEditAdvancedState();
    expect(
      resolveReviewOutputProfile(index, advanced, {
        frameRate: 0,
        ...(detailEnhancement === undefined ? {} : { detailEnhancement }),
      })
    ).toEqual(resolveReviewOutputProfile(index, advanced, { frameRate: 0 }));
  }
);
it.each([null, 0, {}, 'unknown'])('rejects invalid Gallery detail mode %s', (detailEnhancement) => {
  expect(() =>
    Reflect.apply(resolveReviewOutputProfile, undefined, [
      index,
      createQuickEditAdvancedState(),
      { frameRate: 0, detailEnhancement },
    ])
  ).toThrow('Invalid enhancement mode');
});

it('uses the supplied frame probe windows in the ordinary renderer', () => {
  const windows = [
    { start: 2, end: 2.2 },
    { start: 70, end: 70.2 },
  ];
  const frameProbe = { windows, add: async () => undefined };
  const result = prepareReviewRender({
    index,
    edits: [],
    advanced: createQuickEditAdvancedState(),
    frameProbe,
  });
  expect(result.windows).toEqual(
    reviewRenderFrameSchedule(index.duration, [], result.fps, windows)
  );
});

it('retains the explicit WebM AV1 choice but refuses unverified or MP4 encoding', () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const renderSettings = {
    frameRate: 30 as const,
    format: 'webm' as const,
    codec: 'av1' as const,
    quality: 'HIGH' as const,
  };
  const source: ReviewMediaIndex = {
    ...index,
    outputCodecs: { mp4: ['avc'], webm: ['vp9', 'av1'] },
  };
  expect(prepareReviewRender({ index: source, advanced, edits: [], renderSettings })).toMatchObject(
    { codec: 'av1', container: 'webm', fps: 30 }
  );
  expect(() => prepareReviewRender({ index, advanced, edits: [], renderSettings })).toThrow();
  expect(() =>
    prepareReviewRender({
      index: source,
      advanced,
      edits: [],
      renderSettings: { ...renderSettings, format: 'mp4' },
    })
  ).toThrow();
});

it('keeps target bitrate separate from quantizer quality and validates both', () => {
  const advanced = createQuickEditAdvancedState();
  const base = { frameRate: 30 as const, videoBitrate: 240000 };
  expect(resolveReviewOutputProfile(index, advanced, base)).toMatchObject({
    bitrate: 240000,
    variableOnly: true,
  });
  expect(() => resolveReviewOutputProfile(index, advanced, { ...base, quality: 'LOW' })).toThrow();
  for (const videoBitrate of [Infinity, 0, 1.2, -1, 2 ** 32])
    expect(() => resolveReviewOutputProfile(index, advanced, { ...base, videoBitrate })).toThrow();
});
