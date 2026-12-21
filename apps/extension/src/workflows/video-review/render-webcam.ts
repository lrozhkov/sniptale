import { resolveCameraShadowVector } from '../../features/video/project/camera/shadow-direction';
import { bindReviewMediaInput } from './media-input-lifetime';
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny';
import { cameraContentFrame } from '../../features/video/project/camera/appearance';
import {
  drawMediaFrameShadow,
  traceCameraShape,
} from '../../features/video/composition/draw/media-shadow';
import {
  quickEditWebcamFrameAt,
  quickEditWebcamBounds,
  type QuickEditWebcam,
  type QuickEditWebcamPlacement,
} from '../../features/video/review/advanced/webcam';
import { createReviewDecodedSampleSink } from './decoded-video-sample';
import { createPresentationDecoder } from './presentation-decoder';
import { QuickEditExportUnavailable } from './export-unavailable';
import { readPreviewSourceLeadingSampleTime } from '../video/preview-source';

type Size = { width: number; height: number };
// Sparse tracks can resolve many requested times to one packet. Each request may
// queue a separate SDK frame reference before its packet is yielded.
const CAMERA_STREAM_REQUEST_LIMIT = 64;
type WebcamDrawable = {
  draw(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number
  ): void;
};

/** Inspect track duration and a bounded cadence prefix without decoding frames. */
export async function inspectReviewWebcamMetadata(
  blob: Blob,
  signal: AbortSignal
): Promise<{ duration: number; frameDuration: number }> {
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const releaseInput = bindReviewMediaInput(input, signal);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('Camera video track is missing.');
    const stats = await track.computePacketStats(60, { metadataOnly: true });
    signal.throwIfAborted();
    if (!Number.isFinite(stats.averagePacketRate) || stats.averagePacketRate <= 0)
      throw new Error('Camera frame cadence is invalid.');
    // MediaRecorder WebM can omit duration; native metadata then reports Infinity.
    const duration = await track.computeDuration();
    signal.throwIfAborted();
    if (!Number.isFinite(duration) || duration <= 0)
      throw new Error('Camera track duration is invalid.');
    return { duration, frameDuration: Math.max(1 / 120, 1 / stats.averagePacketRate) };
  } finally {
    releaseInput();
  }
}

/** One crop, silhouette and mirror adapter for native live video and decoded export frames. */
export function drawReviewWebcam(
  context: CanvasRenderingContext2D,
  output: Size,
  webcam: Pick<QuickEditWebcam, 'appearance' | 'mirrored' | 'shadow' | 'shadowDirection'>,
  placement: QuickEditWebcamPlacement,
  source: Size,
  drawable: WebcamDrawable,
  cropSettings?: Pick<QuickEditWebcam['appearance'], 'zoom' | 'panX' | 'panY'>
): void {
  placement = quickEditWebcamBounds(placement, output, webcam.appearance.shape);
  const appearance = {
    ...webcam.appearance,
    ...cropSettings,
  };
  const width = placement.width * output.width;
  const height = placement.height * output.height;
  const crop = cameraContentFrame(width, height, source.width, source.height, appearance);
  context.save();
  try {
    context.translate(placement.x * output.width, placement.y * output.height);
    if (webcam.shadow?.intensity) {
      drawMediaFrameShadow(
        context,
        webcam.shadow.intensity,
        undefined,
        { x: 0, y: 0, width, height },
        Math.min(output.width, output.height) / 720,
        appearance,
        true,
        webcam.shadow.color,
        0,
        resolveCameraShadowVector(
          webcam.shadowDirection,
          {
            x: placement.x * output.width,
            y: placement.y * output.height,
            width: placement.width * output.width,
            height: placement.height * output.height,
          },
          output
        )
      );
    }
    traceCameraShape(context, { x: 0, y: 0, width, height }, appearance);
    context.clip();
    if (webcam.mirrored) {
      context.translate(width, 0);
      context.scale(-1, 1);
    }
    drawable.draw(context, crop.x, crop.y, crop.width, crop.height);
  } finally {
    context.restore();
  }
}

/** Immutable decoded camera pixels; the consumer releases before requesting another frame. */
interface ReviewWebcamSourceFrame {
  allocationBytes(): number;
  representedMediaTime: number;
  source: Size;
  placement: QuickEditWebcamPlacement;
  crop?: Pick<QuickEditWebcam['appearance'], 'zoom' | 'panX' | 'panY'>;
  drawable: WebcamDrawable;
  toVideoFrame?(): VideoFrame;
  orientation?: { rotation: VideoSample['rotation']; flip: VideoSample['flip'] };
  release(): void;
}

interface ReviewWebcamRenderFrame {
  draw(context: CanvasRenderingContext2D, output: Size): void;
}

/**
 * One export-only decoder, with at most one yielded sample retained. Each window
 * streams camera timestamps in source order; skipped/hidden times are never decoded.
 */
export async function createReviewWebcamRenderer(
  webcam: QuickEditWebcam,
  readAsset: (assetId: string) => Promise<Blob | null>,
  signal: AbortSignal,
  plannedFrames?: () => Iterable<{ tick: number; sourceTime: number; resultTime: number }>
) {
  signal.throwIfAborted();
  const blob = await readAsset(webcam.assetId);
  signal.throwIfAborted();
  if (!blob) throw new QuickEditExportUnavailable(['asset-missing']);
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const leases = new Set<ReviewWebcamSourceFrame>();
  let decoder: ReturnType<typeof createPresentationDecoder> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const lease of leases) lease.release();
    input.dispose();
    void decoder?.dispose().catch(() => undefined);
  };
  signal.addEventListener('abort', dispose, { once: true });
  const release = () => {
    signal.removeEventListener('abort', dispose);
    dispose();
  };
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new QuickEditExportUnavailable(['asset-missing']);
    // Container duration can describe only an initial fragment, or outlive the video track.
    const duration = await track.computeDuration();
    const source = { width: await track.getDisplayWidth(), height: await track.getDisplayHeight() };
    const resolution = await track.getTimeResolution();
    if (
      ![duration, source.width, source.height, resolution].every(
        (value) => Number.isFinite(value) && value > 0
      )
    )
      throw new QuickEditExportUnavailable(['asset-missing']);
    signal.throwIfAborted();
    const leadingSampleTime = await readPreviewSourceLeadingSampleTime(
      track,
      duration,
      signal,
      resolution
    );
    const sink = createReviewDecodedSampleSink(
      new VideoSampleSink(track),
      signal,
      await track.getDecoderConfig()
    );
    const lastTick = (Math.ceil(duration * resolution) - 1) / resolution;
    const sampleTime = (time: number) =>
      Math.max(
        leadingSampleTime ?? 0,
        Math.min(lastTick, Math.round(time * resolution) / resolution)
      );
    const missingFrame = () => new QuickEditExportUnavailable(['asset-missing']);
    const retainSample = (
      sample: VideoSample | null,
      frame: NonNullable<ReturnType<typeof quickEditWebcamFrameAt>>
    ): ReviewWebcamSourceFrame => {
      if (!sample) throw missingFrame();
      if (disposed || signal.aborted) {
        sample.close();
        signal.throwIfAborted();
        throw missingFrame();
      }
      const lease: ReviewWebcamSourceFrame = {
        allocationBytes: () => sample.allocationSize(),
        representedMediaTime: sample.timestamp,
        source,
        placement: frame.placement,
        ...(frame.crop ? { crop: frame.crop } : {}),
        drawable: sample,
        toVideoFrame: () => sample.toVideoFrame(),
        orientation: { rotation: sample.rotation, flip: sample.flip },
        release() {
          if (leases.delete(lease)) sample.close();
        },
      };
      leases.add(lease);
      return lease;
    };
    function* visibleSchedule() {
      for (const { tick, sourceTime, resultTime } of plannedFrames?.() ?? []) {
        const frame = quickEditWebcamFrameAt(webcam, sourceTime, duration, resultTime);
        if (frame) yield { tick, time: sampleTime(frame.time) };
      }
    }

    async function* sourceFrames(
      sourceTimes: readonly number[],
      resultTimes?: readonly number[]
    ): AsyncGenerator<ReviewWebcamSourceFrame | null> {
      const frames = sourceTimes.map((time, index) =>
        quickEditWebcamFrameAt(webcam, time, duration, resultTimes?.[index])
      );
      const timestamps = frames.flatMap((frame) => (frame ? [sampleTime(frame.time)] : []));
      const decoded = sink.samplesAtTimestamps(timestamps);
      try {
        for (const frame of frames) {
          signal.throwIfAborted();
          if (!frame) {
            yield null;
            continue;
          }
          const next = await decoded.next();
          if (next.done) throw missingFrame();
          const lease = retainSample(next.value, frame);
          try {
            signal.throwIfAborted();
            yield lease;
          } finally {
            lease.release();
          }
        }
      } finally {
        await decoded.return(undefined);
      }
    }
    return {
      duration,
      dispose: release,
      async readFrame(
        sourceTime: number,
        resultTime: number,
        tick?: number,
        planned?: NonNullable<ReturnType<typeof quickEditWebcamFrameAt>>
      ) {
        signal.throwIfAborted();
        if (disposed) throw missingFrame();
        const frame = planned ?? quickEditWebcamFrameAt(webcam, sourceTime, duration, resultTime);
        if (!frame) return null;
        if (plannedFrames && tick !== undefined)
          decoder ??= createPresentationDecoder(sink, visibleSchedule, signal, {
            unavailable: missingFrame,
            maxSamplesPerStream: CAMERA_STREAM_REQUEST_LIMIT,
          });
        const time = sampleTime(frame.time);
        const sample =
          tick !== undefined && decoder
            ? await decoder.read(tick, time)
            : await sink.getSample(time);
        return retainSample(sample, frame);
      },
      sourceFrames,
      async *frames(
        sourceTimes: readonly number[]
      ): AsyncGenerator<ReviewWebcamRenderFrame | null> {
        for await (const frame of sourceFrames(sourceTimes)) {
          yield frame
            ? {
                draw: (context, output) =>
                  drawReviewWebcam(
                    context,
                    output,
                    webcam,
                    frame.placement,
                    frame.source,
                    frame.drawable,
                    frame.crop
                  ),
              }
            : null;
        }
      },
    };
  } catch (error) {
    release();
    signal.throwIfAborted();
    throw error instanceof QuickEditExportUnavailable
      ? error
      : new QuickEditExportUnavailable(['asset-missing']);
  }
}
