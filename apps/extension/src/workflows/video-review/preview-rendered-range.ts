import {
  BufferTarget,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny';
import { getVideoExportQuantizer } from '../../features/video/project/export/encoding-quality';
import { createPreviewSourceProvider, type PreviewSourceLease } from '../video/preview-source';
import {
  createReviewPresentationMain,
  type ReviewPresentationMainInput,
} from './presentation-main';
import { resolveReviewRenderBitrate, resolveReviewVideoEncoderConfig } from './render-codec';
import type { PreviewSceneDimensions } from './preview-scene';

const MAX_RANGE_FRAMES = 72;
const MAX_RANGE_BYTES = 32 * 1024 * 1024;
const WEBM_TIMESTAMP_TOLERANCE = 0.00051;
export const MAX_PREVIEW_RANGE_HANDOFF_FRAMES = 3;

/** Frames form a result-time lattice. The first frame supplies the local clock origin. */
export interface ReviewPreviewRangeRequest {
  start: number;
  frames: number;
  /** Additional encoded frames for the native-to-live handoff. Canvas reads stop at `frames`. */
  handoffFrames?: number;
  fps: number;
  dimensions: PreviewSceneDimensions;
}

export interface ReviewPreparedRangeVideo {
  readonly url: string;
  readonly start: number;
  readonly end: number;
  readonly handoffEnd: number;
  readonly fps: number;
  readonly size: PreviewSceneDimensions['backing'];
}

/** Cached pixels are immutable. Each reader owns and closes its own image. */
export interface ReviewRenderedPreviewRange {
  /** The range owns the URL. The presentation layer must release it before the range closes. */
  readonly video?: ReviewPreparedRangeVideo;
  hasFrame(resultTime: number): boolean;
  read(resultTime: number, signal: AbortSignal): Promise<ImageBitmap | undefined>;
  dispose(): void;
}

/** Supplies a frozen document revision to the same compositor used by final export. */
export interface ReviewPreviewRangeSource {
  revision: number;
  playback?: {
    isBusy(): boolean;
    subscribe(listener: () => void): () => void;
  };
  prepare(
    request: ReviewPreviewRangeRequest,
    signal: AbortSignal,
    waitForRenderTurn: () => void | Promise<void>
  ): Promise<ReviewRenderedPreviewRange | undefined>;
}

type Source = Omit<
  ReviewPresentationMainInput,
  'dimensions' | 'fps' | 'plannedMainTimes' | 'prepareTransitions'
>;

/** An in-memory rendition of one exact span. Asset storage and audio are outside this operation. */
export async function prepareReviewRenderedRange(
  request: ReviewPreviewRangeRequest,
  source: Source,
  waitForRenderTurn?: () => void | Promise<void>
): Promise<ReviewRenderedPreviewRange> {
  const { start, frames, fps, dimensions, handoffFrames = 0 } = request;
  if (
    !Number.isFinite(start) ||
    start < 0 ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > MAX_RANGE_FRAMES ||
    !Number.isInteger(handoffFrames) ||
    handoffFrames < 0 ||
    handoffFrames > MAX_PREVIEW_RANGE_HANDOFF_FRAMES ||
    !Number.isFinite(fps) ||
    fps < 1 ||
    fps > 60
  )
    throw new Error('Invalid prepared preview range');
  const encodedFrames = Math.min(MAX_RANGE_FRAMES, frames + handoffFrames);
  const { signal } = source;
  await waitForRenderTurn?.();
  signal.throwIfAborted();
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const profile = { ...dimensions.backing, fps };
  const quantizer = getVideoExportQuantizer('vp9', 'HIGH');
  const video = new VideoSampleSource({
    codec: 'vp9',
    fullCodecString: resolveReviewVideoEncoderConfig('vp9', profile).codec,
    quality: new Quality({
      bitrate: resolveReviewRenderBitrate(profile),
      ...(quantizer === null ? {} : { quantizer }),
    }),
    bitrateMode: 'variable',
    latencyMode: 'quality',
    keyFrameInterval: 1,
  });
  output.addVideoTrack(video, { frameRate: fps });
  const main = await createReviewPresentationMain({
    ...source,
    dimensions,
    fps,
    prepareTransitions: true,
    transitionFrameRetention: 'transition',
    *plannedMainTimes() {
      for (let frame = 0; frame < encodedFrames; frame++) yield start + frame / fps;
    },
  });
  try {
    await output.start();
    for (let frame = 0; frame < encodedFrames; frame++) {
      await waitForRenderTurn?.();
      signal.throwIfAborted();
      const timestamp = frame / fps;
      const composition = await main.renderAtTime(start + timestamp);
      try {
        signal.throwIfAborted();
        const sample = new VideoSample(composition.canvas, { timestamp, duration: 1 / fps });
        try {
          await video.add(sample, { keyFrame: frame === 0 });
        } finally {
          sample.close();
        }
      } finally {
        composition.release();
      }
    }
    signal.throwIfAborted();
    video.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    main.dispose();
  }
  signal.throwIfAborted();
  if (!target.buffer || target.buffer.byteLength > MAX_RANGE_BYTES)
    throw new Error('Prepared preview range exceeded its storage budget');
  return openRenderedRange(
    new Blob([target.buffer], { type: 'video/webm' }),
    request,
    encodedFrames,
    signal,
    source.preparedScene
  );
}

async function openRenderedRange(
  blob: Blob,
  request: ReviewPreviewRangeRequest,
  encodedFrames: number,
  signal: AbortSignal,
  preparedPlayback: boolean | undefined
) {
  const url = URL.createObjectURL(blob);
  const provider = createPreviewSourceProvider({ preparedPlayback });
  const controller = new AbortController();
  let tail: Promise<PreviewSourceLease | null> = Promise.resolve(null);
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    try {
      provider.dispose();
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const acquire = (time: number, interest: AbortSignal) => {
    const lease = tail
      .catch(() => null)
      .then(() => {
        interest.throwIfAborted();
        return provider.acquire(
          [
            {
              id: 'preview-range',
              url,
              time: time + WEBM_TIMESTAMP_TOLERANCE,
              rangeStart: 0,
              rangeEnd: request.frames / request.fps,
            },
          ],
          interest
        );
      });
    tail = lease;
    return lease;
  };
  try {
    const initial = await acquire(0, AbortSignal.any([signal, controller.signal]));
    try {
      signal.throwIfAborted();
      if (initial?.bindings.get('preview-range')?.timestamp !== 0)
        throw new Error('Prepared preview range has no initial frame');
    } finally {
      initial?.release();
    }
    const { start, fps, frames } = request;
    const sampleTime = (resultTime: number) => {
      const elapsed = resultTime - start;
      const index = Math.round(elapsed * fps);
      const time = index / fps;
      if (index >= 0 && index < frames && Math.abs(elapsed - time) <= 0.000002) return time;
    };
    const video =
      encodedFrames > frames
        ? {
            url,
            start,
            end: start + frames / fps,
            handoffEnd: start + encodedFrames / fps,
            fps,
            size: { ...request.dimensions.backing },
          }
        : undefined;
    return {
      ...(video ? { video } : {}),
      hasFrame: (resultTime) => sampleTime(resultTime) !== undefined,
      async read(resultTime: number, consumer: AbortSignal) {
        const time = sampleTime(resultTime);
        if (time === undefined) return;
        const interest = AbortSignal.any([consumer, controller.signal]);
        const lease = await acquire(time, interest);
        try {
          interest.throwIfAborted();
          const binding = lease?.bindings.get('preview-range');
          if (!binding || Math.abs(binding.timestamp - time) > WEBM_TIMESTAMP_TOLERANCE) return;
          const frame = binding.source.toVideoFrame?.();
          if (!frame) return;
          try {
            const image = await createImageBitmap(frame);
            if (interest.aborted) {
              image.close();
              interest.throwIfAborted();
            }
            return image;
          } finally {
            frame.close();
          }
        } finally {
          lease?.release();
        }
      },
      dispose,
    } satisfies ReviewRenderedPreviewRange;
  } catch (error) {
    dispose();
    throw error;
  }
}
