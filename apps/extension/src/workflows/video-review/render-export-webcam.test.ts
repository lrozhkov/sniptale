// @vitest-environment jsdom
import { drawReviewWebcam } from './render-webcam';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { VideoSample } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { drawSceneSpotlights } from '../../features/video/composition/draw/spotlight';
import { renderRenderWindowFrames } from './render-export-composition.test-support';
import { createReviewPreviewRenderer } from './render-preview';
import { createPreviewRenderResources } from './preview-render-resources';
import { renderSharedCompositionWindow } from './render-export';
import { createAdaptiveComparisonBudget } from '../../features/video/project/export/adaptive-frames';
import {
  createReviewRectangle,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import * as annotationGraphics from '../../features/video/composition/draw/annotation-graphics';

vi.mock('../../features/video/composition/draw/spotlight', () => ({
  drawSceneSpotlights: vi.fn(),
}));
vi.mock('./render-webcam', async (original) => ({
  ...(await original<typeof import('./render-webcam')>()),
  drawReviewWebcam: vi.fn(),
}));
vi.mock('mediabunny', async (original) => ({
  ...(await original<typeof import('mediabunny')>()),
  VideoSample: class {
    timestamp: number;
    draw = vi.fn();
    close = vi.fn();
    constructor(_canvas: HTMLCanvasElement, options: { timestamp: number }) {
      this.timestamp = options.timestamp;
    }
  },
}));
afterEach(() => vi.restoreAllMocks());

it.each([false, true])(
  'composes camera above Focus with global source time and releases its iterator (encoder failure=%s)',
  async (fail) => {
    const order: string[] = [];
    vi.mocked(drawReviewWebcam).mockImplementation(() => {
      order.push('webcam');
    });
    const webcamSettings = createQuickEditWebcam(
      'camera',
      { width: 320, height: 180 },
      { width: 320, height: 180 }
    );
    vi.mocked(drawSceneSpotlights).mockImplementation(() => {
      order.push('focus');
    });
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      roundRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const videoOut = {
      add: vi.fn(async (_sample: VideoSample) => {
        order.push('encode');
        if (fail) throw new Error('encoder failed');
      }),
      close: vi.fn(),
    };
    const released = vi.fn();
    const cameraTimes: number[] = [];
    const webcam = {
      duration: 1,
      dispose: vi.fn(),
      async *frames() {
        yield null;
      },
      async *sourceFrames(times: readonly number[]) {
        cameraTimes.push(...times);
        try {
          for (const _time of times)
            yield {
              allocationBytes: () => 320 * 180 * 4,
              release: vi.fn(),
              representedMediaTime: _time,
              source: { width: 320, height: 180 },
              placement: webcamSettings.placement,
              drawable: { draw: vi.fn() },
            };
        } finally {
          released();
        }
      },
    };
    const frameSink = {
      async *samplesAtTimestamps(times: Iterable<number>) {
        for (const timestamp of times) yield new VideoSample(canvas, { timestamp });
      },
    };
    const operation = renderRenderWindowFrames({
      window: {
        segment: {
          sourceStart: 0,
          sourceEnd: 1,
          resultStart: 0,
          resultEnd: 1,
          kind: 'keep',
          rate: 1,
        },
        timestamps: [0, 0.5],
        sourceTimes: [0, 0.5],
      },
      fps: 2,
      fragmentOffset: 1,
      webcam,
      webcamSettings,
      zoomRegions: [
        {
          id: 'z',
          start: 1,
          end: 2,
          transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
          enter: { type: 'none', duration: 0 },
          exit: { type: 'none', duration: 0 },
        },
      ],
      background: { enabled: false },
      comments: [],
      canvas,
      sourceSize: { width: 320, height: 180 },
      context,
      image: null,
      frameSink,
      videoOut,
      resultDuration: 1,
      onProgress: undefined,
      signal: new AbortController().signal,
    });
    if (fail) {
      await expect(operation).rejects.toThrow('encoder failed');
      expect(videoOut.add).toHaveBeenCalledOnce();
    } else {
      await expect(operation).resolves.toBe(2);
      expect(videoOut.add.mock.calls.map(([sample]) => sample.timestamp)).toEqual([0, 0.5]);
    }
    expect(cameraTimes).toEqual([0, 0.5]);
    expect(order).toEqual(
      fail
        ? ['focus', 'webcam', 'encode', 'focus', 'webcam']
        : ['focus', 'webcam', 'encode', 'focus', 'webcam', 'encode']
    );
    expect(released).toHaveBeenCalledOnce();
  }
);

it('keeps configured background stationary and defers projected spotlights in split shrink export', async () => {
  const order: string[] = [];
  const fills: { style: string; rect: [number, number, number, number] }[] = [];
  vi.mocked(drawReviewWebcam).mockImplementation(() => {
    order.push('webcam');
  });
  const spotlightCalls: unknown[][] = [];
  vi.mocked(drawSceneSpotlights).mockImplementation((_ctx, _canvas, _scratch, frames) => {
    spotlightCalls.push([...frames]);
    if (frames.length) order.push('spotlight');
  });
  const webcamSettings = createQuickEditWebcam(
    'camera',
    { width: 320, height: 180 },
    { width: 320, height: 180 }
  );
  webcamSettings.split = 'right';
  webcamSettings.screenBehavior = 'shrink';
  let currentFill = '';
  const context = {
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(value: string) {
      currentFill = value;
    },
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    roundRect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fills.push({ style: currentFill, rect: [x, y, w, h] });
      if (currentFill === '#224466') order.push('background');
    }),
    drawImage: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const videoOut = {
    add: vi.fn(async () => {
      order.push('encode');
    }),
    close: vi.fn(),
  };
  const webcam = {
    duration: 1,
    dispose: vi.fn(),
    async *frames() {
      yield null;
    },
    async *sourceFrames(times: readonly number[]) {
      for (const time of times)
        yield {
          allocationBytes: () => 320 * 180 * 4,
          release: vi.fn(),
          representedMediaTime: time,
          source: { width: 320, height: 180 },
          placement: webcamSettings.placement,
          drawable: { draw: vi.fn() },
        };
    },
  };
  const frameSink = {
    async *samplesAtTimestamps(times: Iterable<number>) {
      for (const timestamp of times) yield new VideoSample(canvas, { timestamp });
    },
  };
  await expect(
    renderRenderWindowFrames({
      window: {
        segment: {
          sourceStart: 0,
          sourceEnd: 0.5,
          resultStart: 0,
          resultEnd: 0.5,
          kind: 'keep',
          rate: 1,
        },
        timestamps: [0],
        sourceTimes: [0],
      },
      fps: 2,
      fragmentOffset: 0,
      webcam,
      webcamSettings,
      zoomRegions: [
        {
          id: 'spot',
          start: 0,
          end: 1,
          transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
          enter: { type: 'none', duration: 0 },
          exit: { type: 'none', duration: 0 },
          spotlight: {
            area: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 },
            effect: 'dim',
            strength: 0.5,
            blur: 0,
            roundness: 0,
            reveal: 'fade',
            exitReveal: 'fade',
          },
        },
      ],
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466',
        layout: { padding: 20, cornerRadius: 8 },
      },
      comments: [],
      canvas,
      sourceSize: { width: 320, height: 180 },
      context,
      image: null,
      frameSink,
      videoOut,
      resultDuration: 0.5,
      onProgress: undefined,
      signal: new AbortController().signal,
    })
  ).resolves.toBe(1);
  expect(fills.some((entry) => entry.style === '#101014')).toBe(false);
  expect(fills).toContainEqual({ style: '#224466', rect: [0, 0, 320, 180] });
  expect(order).toEqual(['background', 'spotlight', 'webcam', 'encode']);
  const deferred = spotlightCalls.find((frames) => frames.length > 0) as
    | [{ opening: { width: number; height: number } }]
    | undefined;
  expect(deferred).toBeDefined();
  expect(deferred![0].opening.width).toBeLessThan(320 * 0.4);
});

it('draws shape clips in pre-split foreground before stationary background in shrink export', async () => {
  const order: string[] = [];
  const fills: Array<{ style: unknown; rect: [number, number, number, number] }> = [];
  vi.mocked(drawReviewWebcam).mockImplementation(() => {
    order.push('webcam');
  });
  vi.spyOn(annotationGraphics, 'drawReviewGraphic').mockImplementation((_ctx, clip) => {
    order.push(`graphic:${clip.id}`);
  });
  const webcamSettings = createQuickEditWebcam(
    'camera',
    { width: 320, height: 180 },
    { width: 320, height: 180 }
  );
  webcamSettings.split = 'right';
  webcamSettings.screenBehavior = 'shrink';
  let fillStyle: unknown = '#000000';
  const context = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: unknown) {
      fillStyle = value;
    },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    roundRect: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fills.push({ style: fillStyle, rect: [x, y, w, h] });
      if (fillStyle === '#224466' && x === 0 && y === 0 && w === 320 && h === 180) {
        order.push('background');
      }
    }),
    drawImage: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const resources = createPreviewRenderResources({
    maximumManagedBytes: 64 * 1024 * 1024,
    maximumCanvases: 32,
    createCanvas: () => {
      const c = document.createElement('canvas');
      Object.defineProperty(c, 'getContext', { value: () => context });
      return c;
    },
  });
  const renderer = createReviewPreviewRenderer({ resources, renderer: 'legacy' });
  const rectShape = { ...createReviewRectangle(0, 1, 0), id: 'export-rect' };
  const ellipseShape = {
    ...switchReviewShape(createReviewRectangle(0, 1, 1), 'ellipse'),
    id: 'export-ellipse',
  };
  const lineShape = {
    ...switchReviewShape(createReviewRectangle(0, 1, 2), 'line'),
    id: 'export-line',
  };
  const arrowShape = {
    ...switchReviewShape(createReviewRectangle(0, 1, 3), 'arrow'),
    id: 'export-arrow',
  };
  const signal = new AbortController().signal;
  const prepared = await renderer.prepare(
    {
      source: { width: 320, height: 180 },
      background: {
        enabled: true,
        type: 'solid',
        color: '#224466',
        layout: { padding: 20, cornerRadius: 8 },
      },
      zoomRegions: [],
      comments: [],
      keys: [],
      clicks: [],
      webcam: webcamSettings,
      annotationEffects: {
        lane: {
          enabled: true,
          instances: [],
          shapeClips: [rectShape, ellipseShape, lineShape, arrowShape],
        },
        segments: [],
        snapshots: [],
      },
    },
    { canonical: { width: 320, height: 180 }, backing: { width: 320, height: 180 } },
    signal
  );
  const videoOut = {
    add: vi.fn(async () => {
      order.push('encode');
    }),
    close: vi.fn(),
  };
  try {
    await expect(
      renderSharedCompositionWindow({
        window: {
          segment: {
            sourceStart: 0,
            sourceEnd: 0.5,
            resultStart: 0,
            resultEnd: 0.5,
            kind: 'keep',
            rate: 1,
          },
          timestamps: [0],
          sourceTimes: [0],
        },
        fps: 2,
        adaptive: false,
        adaptiveBudget: createAdaptiveComparisonBudget(),
        videoOut,
        resultDuration: 0.5,
        onProgress: undefined,
        signal,
        main: {
          renderAtTime: () =>
            renderer.render(
              prepared,
              {
                generation: 1,
                fps: 2,
                sourceTime: 0,
                resultTime: 0,
                source: { timestamp: 0, backing: { width: 320, height: 180 }, draw: vi.fn() },
                camera: {
                  representedMediaTime: 0,
                  generation: 1,
                  source: { width: 320, height: 180 },
                  placement: webcamSettings.placement,
                  drawable: { draw: vi.fn() },
                },
              },
              signal
            ),
        },
      })
    ).resolves.toBe(1);
    expect(fills.some((entry) => entry.style === '#101014')).toBe(false);
    expect(fills).toContainEqual({ style: '#224466', rect: [0, 0, 320, 180] });
    expect(order).toEqual([
      'graphic:export-rect',
      'graphic:export-ellipse',
      'graphic:export-line',
      'graphic:export-arrow',
      'background',
      'webcam',
      'encode',
    ]);
  } finally {
    prepared.release();
    renderer.dispose();
    resources.dispose();
  }
});
