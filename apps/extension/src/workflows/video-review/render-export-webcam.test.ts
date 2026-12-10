// @vitest-environment jsdom
import { drawReviewWebcam } from './render-webcam';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { VideoSample } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { drawSceneSpotlights } from '../../features/video/composition/draw/spotlight';
import { renderRenderWindowFrames } from './render-export-composition.test-support';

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
