import { ownReviewOutputCancellation } from './render-output-lifetime';
import type { ReviewFrameExportInput } from './render-export-input';
import { writeReviewPresentationFrames } from './render-presentation-export';
import type { createReviewPresentationMain } from './presentation-main';
import {
  createAdaptiveFrameWriter,
  createAdaptiveComparisonBudget,
} from '../../features/video/project/export/adaptive-frames';
import { createReviewRenderTimeTracking } from './time-estimate-plan';
import type { ReviewFrameWindow } from './render-schedule';
import { planReviewCutTransitions } from '../../features/video/review/cuts';
import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  VideoSample,
  type InputAudioTrack,
  type Output,
} from 'mediabunny';
import {
  resolveReviewRenderBitrate,
  prepareReviewRender,
  type ReviewRenderPreparation,
  resolveReviewSceneOutput,
  assertReviewCameraAdmission,
} from './render-settings';
import type { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewEdit } from '../../features/video/review/types';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { supportedReviewVideoCodecs, type ReviewMediaIndex } from './media-index';
import type { createReviewMediaOutput } from './media-output';
import { chooseReviewAudioCodec, renderReviewAudio } from './audio-render';
import { retainedAudio, type ReviewPacketReceipt } from './packet-export';
import { QuickEditExportUnavailable } from './export-unavailable';
import type { ReviewExportClipPlan } from './audio-render';
import { createReviewAudioClipRenderer, type ReviewAudioClipRenderer } from './audio-clip-render';
import { createReviewExportSampling } from './export-source-sampling';
import { reviewExportPhase, cleanupReviewExportFailure } from './export-diagnostics';
import {
  prepareReviewFrameDecorations,
  createReviewFrameOutput,
  reviewFrameVideoSettings,
} from './render-export-setup';
import { drainOrderedExportFrames } from './ordered-export-frames';
import {
  openReviewExportCheckpoint,
  reviewCheckpointFrameCount,
  reviewRetainedTimeRanges,
  type ReviewExportCheckpointRange,
} from './export-checkpoints';

type Segment = ReturnType<typeof buildReviewTimeMap>[number];
type ReviewAudioOut = ReturnType<typeof createReviewMediaOutput>['audio'];

function* ordinaryCheckpointRanges(windows: readonly ReviewFrameWindow[], fps: number) {
  const count = reviewCheckpointFrameCount(fps);
  let index = 0;
  let startFrame = 0;
  for (const [windowIndex, window] of windows.entries()) {
    for (let start = 0; start < window.timestamps.length; start += count) {
      const timestamps = window.timestamps.slice(start, start + count);
      const range: ReviewExportCheckpointRange = {
        index: index++,
        startFrame,
        frames: timestamps.map((timestamp) => ({
          timestamp,
          duration: Math.min(1 / fps, window.segment.resultEnd - timestamp),
        })),
      };
      yield {
        range,
        windowIndex,
        window: {
          ...window,
          timestamps,
          sourceTimes: window.sourceTimes.slice(start, start + count),
        },
      };
      startFrame += timestamps.length;
    }
  }
}

/**
 * Full frame render for pixel-changing effects: decodes source frames, draws the
 * shared scene layout (background, camera zoom), and encodes the output at the
 * probed frame rate. Audio follows the same plan as the packet path; fragment
 * ranges keep camera and audio on global output time while timestamps start at zero.
 */
export async function writeReviewFrames(
  args: ReviewFrameExportInput
): Promise<ReviewPacketReceipt> {
  assertReviewCameraAdmission(args);
  if (resolveQuickEditEffectiveState(args.advanced).presentation)
    return writeReviewPresentationFrames(args);
  const preparation = await reviewExportPhase(args.signal, 'prepare', () =>
    prepareReviewRender(args)
  );
  const input = new Input({ source: new BlobSource(args.file), formats: ALL_FORMATS });
  let output: Output | null = null;
  let outputLifetime: ReturnType<typeof ownReviewOutputCancellation> | undefined;
  const dispose = () => input.dispose();
  args.signal.addEventListener('abort', dispose, { once: true });
  const adaptiveBudget = createAdaptiveComparisonBudget();
  let source: ReviewRenderSource | null = null;
  let main: Awaited<ReturnType<typeof createReviewPresentationMain>> | null = null;
  const clipRenderer = createReviewAudioClipRenderer();
  const enhancement = createReviewExportSampling(args.renderSettings?.detailEnhancement);
  try {
    source = await reviewExportPhase(args.signal, 'decode', () =>
      openReviewRenderSource(args, input, preparation)
    );
    const checkpoint =
      args.checkpoint && !args.frameProbe && args.renderSettings?.frameRateMode !== 'adaptive'
        ? await openReviewExportCheckpoint({
            identity: args.checkpoint,
            settings: reviewFrameVideoSettings(args, preparation, source.dimensions),
            container: preparation.container,
            width: source.dimensions.backing.width,
            height: source.dimensions.backing.height,
            frameCount: preparation.windows.reduce(
              (sum, window) => sum + window.timestamps.length,
              0
            ),
            signal: args.signal,
          })
        : null;
    const ranges = () => ordinaryCheckpointRanges(preparation.windows, preparation.fps);
    const checkpointRanges = function* () {
      for (const entry of ranges()) yield entry.range;
    };
    const retainedRanges = checkpoint
      ? await checkpoint.retainedRanges(checkpointRanges())
      : new Set<number>();
    const excludedRanges = reviewRetainedTimeRanges(checkpointRanges(), retainedRanges);
    if (retainedRanges.size) args.onCheckpointReuse?.();
    const decorations = await reviewExportPhase(args.signal, 'compose', () =>
      prepareReviewFrameDecorations(
        args,
        preparation,
        source!,
        enhancement ?? undefined,
        retainedRanges.size
          ? function* () {
              for (const entry of ranges()) {
                if (!retainedRanges.has(entry.range.index)) yield* entry.window.timestamps;
              }
            }
          : undefined
      )
    );
    main = decorations.main;
    const receipt: ReviewPacketReceipt = {
      videoPackets: 0,
      audioPackets: 0,
      resultDuration: preparation.windows.at(-1)!.segment.resultEnd,
      audioRanges: [],
      audioReencoded: !!source.processedAudio,
      outputAudioCodec: source.processedAudio ?? args.index.audioCodec,
      videoReencoded: true,
    };
    const clock = { time: 0 };
    const outputSource = source;
    const tracks = await reviewExportPhase(args.signal, 'encode', () =>
      createReviewFrameOutput(
        args,
        preparation,
        outputSource,
        (packet) => {
          receipt.audioPackets++;
          clock.time = Math.max(clock.time, packet.timestamp + packet.duration);
        },
        !!checkpoint
      )
    );
    output = tracks?.output ?? null;
    if (output) outputLifetime = ownReviewOutputCancellation(output, args.signal);
    args.signal.throwIfAborted();
    if (tracks && tracks.video.kind !== (checkpoint ? 'copy' : 'sample'))
      throw new Error('Video output configuration changed.');
    const videoOut = args.frameProbe
      ? { add: args.frameProbe.add, close() {} }
      : tracks?.video.kind === 'sample'
        ? tracks.video.source
        : null;
    if (!videoOut && !(checkpoint && tracks?.video.kind === 'copy'))
      throw new Error('Video output configuration changed.');
    const audioOut = tracks?.audio ?? null;
    await reviewExportPhase(args.signal, 'encode', () => output?.start());
    const transitions = planReviewCutTransitions(
      args.index.duration,
      args.edits,
      args.transitionFragment
    );
    const timeTracking = createReviewRenderTimeTracking(
      {
        duration: receipt.resultDuration,
        fragmentOffset: args.fragmentOffset,
        zoomRegions: preparation.effective.zoomRegions,
        transitions,
        webcam: !!preparation.effective.webcam,
        annotationEffects: preparation.effective.annotationEffects,
        clickCues: args.clickCues,
        detailEnhancement: args.renderSettings?.detailEnhancement,
        sampling: {
          output: source.dimensions.backing,
          scene: {
            sourceSize: source.sourceSize,
            ...(preparation.effective.canvas ? { baseCanvas: preparation.effective.canvas } : {}),
            background: preparation.effective.background,
            windowHeader: preparation.effective.windowHeader,
            zoomRegions: preparation.effective.zoomRegions,
            clickCues: args.clickCues,
          },
        },
      },
      args.frameProbe ? undefined : args.onTimeEstimate,
      args.onProgress,
      undefined,
      excludedRanges
    );
    const rangeIterator = ranges();
    let nextRange = rangeIterator.next();
    for (const [windowIndex, window] of preparation.windows.entries()) {
      const segment = window.segment;
      args.signal.throwIfAborted();
      timeTracking?.startAudio();
      if (!args.frameProbe)
        await drainSegmentAudio({
          segment,
          track: source.audio,
          sink: source.audioSink,
          audioOut,
          processedAudio: source.processedAudio,
          audioConfig: source.audioConfig,
          muted: segmentAudioMuted(args.edits, segment, args.exportAudio),
          exportAudio: args.exportAudio,
          clipRenderer,
          sampleRate: source.sampleRate,
          audioCodec: args.index.audioCodec,
          clock,
          receipt,
          signal: args.signal,
        });
      timeTracking?.finishAudio(segment);
      const composedMain = main;
      const adaptive = !args.frameProbe && args.renderSettings?.frameRateMode === 'adaptive';
      const overlap = !adaptive && !args.frameProbe && !enhancement;
      const allowDirectGpuOutput = !adaptive && !enhancement;
      const render = (
        chunk: ReviewFrameWindow,
        output: { add(sample: VideoSample): Promise<void> }
      ) =>
        reviewExportPhase(args.signal, 'compose', () =>
          renderSharedCompositionWindow({
            window: chunk,
            main: composedMain,
            videoOut: output,
            fps: preparation.fps,
            adaptive,
            overlap,
            allowDirectGpuOutput,
            ...(overlap && allowDirectGpuOutput ? { maximumInFlightCompose: 2 as const } : {}),
            adaptiveBudget,
            resultDuration: receipt.resultDuration,
            onProgress: timeTracking?.renderProgress ?? args.onProgress,
            signal: args.signal,
          })
        );
      if (checkpoint && tracks?.video.kind === 'copy') {
        while (!nextRange.done && nextRange.value.windowIndex === windowIndex) {
          const { range, window: chunkWindow } = nextRange.value;
          receipt.videoPackets += await checkpoint.write({
            range,
            source: tracks.video.source,
            allowCached: retainedRanges.has(range.index),
            render: (output) => render(chunkWindow, output),
            onReused: (end) =>
              (timeTracking?.reuseProgress ?? args.onProgress)?.(
                Math.min(1, end / receipt.resultDuration)
              ),
          });
          nextRange = rangeIterator.next();
        }
      } else if (videoOut) receipt.videoPackets += await render(window, videoOut);
      else throw new Error('Video output configuration changed.');
    }
    if (checkpoint && tracks?.video.kind === 'copy') tracks.video.source.close();
    else videoOut?.close();
    audioOut?.source.close();
    args.signal.throwIfAborted();
    args.onTimeEstimate?.(null);
    await reviewExportPhase(args.signal, 'mux-finalize', () => output?.finalize());
    args.signal.throwIfAborted();
    receipt.resultDuration = Math.max(receipt.resultDuration, clock.time);
    args.onProgress?.(1);
    return receipt;
  } catch (error) {
    return await cleanupReviewExportFailure(error, () => outputLifetime?.cancel());
  } finally {
    clipRenderer.dispose?.();
    if (enhancement) await enhancement.dispose();
    args.onTimeEstimate?.(null);
    main?.dispose();
    outputLifetime?.dispose();
    args.signal.removeEventListener('abort', dispose);
    input.dispose();
  }
}

/** Segment playback stays silent only for an explicit mute, never lane visibility. */
function segmentAudioMuted(
  edits: readonly ReviewEdit[],
  segment: Segment,
  exportAudio: ReviewExportClipPlan | undefined
): boolean {
  return (
    segment.kind === 'freeze' ||
    !!exportAudio?.originalMuted ||
    edits.some(
      (edit) =>
        edit.kind === 'speed' &&
        edit.start <= segment.sourceStart &&
        edit.end >= segment.sourceEnd &&
        edit.audio === 'mute'
    )
  );
}

interface ReviewRenderSource {
  video: NonNullable<Awaited<ReturnType<Input['getPrimaryVideoTrack']>>>;
  audio: InputAudioTrack | null;
  audioSink: EncodedPacketSink | null;
  audioConfig: AudioDecoderConfig | null;
  processedAudio: 'aac' | 'opus' | null;
  sampleRate: number;
  sourceSize: { width: number; height: number };
  dimensions: Parameters<typeof createReviewPresentationMain>[0]['dimensions'];
}

/** Opens the render media: verified source tracks, audio codec probe, canvas, background. */
async function openReviewRenderSource(
  args: {
    montage?: ReviewFrameExportInput['montage'];
    file: Blob;
    index: ReviewMediaIndex;
    signal: AbortSignal;
    exportAudio?: ReviewExportClipPlan;
    readProjectAsset(assetId: string): Promise<Blob | null>;
  },
  input: Input,
  preparation: ReviewRenderPreparation
): Promise<ReviewRenderSource> {
  const { index, signal } = args;
  const [video, audio] = await Promise.all([
    input.getPrimaryVideoTrack(),
    input.getPrimaryAudioTrack(),
  ]);
  if (!video || video.codec !== index.videoCodec || (audio?.codec ?? null) !== index.audioCodec)
    throw new Error('Source tracks changed.');
  if (!(await video.canDecode())) throw new QuickEditExportUnavailable(['video-encoder']);
  const audioConfig = (await audio?.getDecoderConfig()) ?? null;
  if (audio && !audioConfig) throw new Error('Codec configuration is unavailable.');
  const speedExists = preparation.windows.some(
    (window) => window.segment.kind === 'speed' && window.segment.rate !== 1
  );
  const processing =
    (speedExists && !!audio) ||
    !!args.exportAudio ||
    (preparation.container === 'webm' && audio?.codec === 'aac');
  const processedAudio = processing
    ? await chooseReviewAudioCodec(
        args.exportAudio?.sequenceMix ? null : (audio ?? null),
        preparation.container
      )
    : null;
  if (processing && !processedAudio) throw new Error('Audio processing is unavailable.');
  const sourceSize = args.montage?.canvas ?? {
    width: Math.round(await video.getDisplayWidth()),
    height: Math.round(await video.getDisplayHeight()),
  };
  const scene = resolveReviewSceneOutput(sourceSize, preparation.effective, preparation.resolution);
  if (!scene.supported) throw new QuickEditExportUnavailable(['canvas-size']);
  const canonical = computeQuickEditSceneSize({
    source: sourceSize,
    canvas: preparation.effective.canvas,
    background: preparation.effective.background,
    windowHeader: preparation.effective.windowHeader,
  });
  const dimensions = {
    canonical: { width: canonical.width, height: canonical.height },
    backing: scene.output,
  };

  const supported = await supportedReviewVideoCodecs(preparation.container, {
    ...dimensions.backing,
    fps: preparation.fps,
    bitrate: resolveReviewRenderBitrate(
      { ...dimensions.backing, fps: preparation.fps },
      preparation.quality
    ),
  });
  if (!supported.includes(preparation.codec))
    throw new QuickEditExportUnavailable(['video-encoder']);
  signal.throwIfAborted();
  const metadata = {
    video,
    audio: audio ?? null,
    audioSink: audio ? new EncodedPacketSink(audio) : null,
    audioConfig,
    processedAudio,
    sourceSize,
    dimensions,
  };
  signal.throwIfAborted();
  return { ...metadata, sampleRate: audio ? await audio.getSampleRate() : 0 };
}

/** One window's audio: processed samples or retained packets, advancing the shared clock. */
export async function drainSegmentAudio(args: {
  segment: Segment;
  track: InputAudioTrack | null;
  sink: EncodedPacketSink | null;
  audioOut: ReviewAudioOut;
  processedAudio: 'aac' | 'opus' | null;
  audioConfig: AudioDecoderConfig | null;
  muted: boolean;
  exportAudio: ReviewExportClipPlan | undefined;
  clipRenderer?: ReviewAudioClipRenderer;
  sampleRate: number;
  audioCodec: 'aac' | 'opus' | null;
  clock: { time: number };
  receipt: ReviewPacketReceipt;
  signal: AbortSignal;
}) {
  const { segment, audioOut, processedAudio, clock, receipt, signal } = args;
  signal.throwIfAborted();
  if (processedAudio) {
    if (audioOut?.kind !== 'processed') throw new Error('Audio output configuration changed.');
    await reviewExportPhase(signal, 'audio-prepare', async () => {
      for await (const sample of renderReviewAudio(
        args.track,
        segment,
        args.muted,
        signal,
        args.exportAudio,
        args.clipRenderer
      )) {
        signal.throwIfAborted();
        await reviewExportPhase(signal, 'encode', () => audioOut.source.add(sample));
        clock.time = Math.max(clock.time, sample.timestamp + sample.duration);
      }
    });
    receipt.audioRanges.push({
      sourceStart: segment.sourceStart,
      sourceEnd: segment.sourceEnd,
      resultStart: segment.resultStart,
      resultEnd: segment.resultEnd,
    });
    return;
  }
  const { sink, audioCodec } = args;
  if (sink && audioCodec && audioOut?.kind === 'copy') {
    await reviewExportPhase(signal, 'audio-prepare', async () => {
      for await (const packet of retainedAudio(
        sink,
        segment,
        clock,
        audioCodec,
        args.sampleRate,
        receipt,
        signal
      )) {
        signal.throwIfAborted();
        await reviewExportPhase(signal, 'encode', () =>
          audioOut.source.add(packet, {
            ...(args.audioConfig ? { decoderConfig: args.audioConfig } : {}),
          })
        );
        receipt.audioPackets++;
      }
    });
  }
}

type ReviewComposedFrame = {
  canvas: HTMLCanvasElement;
  context?: CanvasRenderingContext2D | undefined;
};

/** One window's frames: draws the scene and encodes at the fps lattice; returns the count. */
/** Shared scene output preserves ordinary window timestamps and audio draining. */
export async function renderSharedCompositionWindow(args: {
  window: ReviewFrameWindow;
  main: Pick<Awaited<ReturnType<typeof createReviewPresentationMain>>, 'renderAtTime'>;
  videoOut: { add(sample: VideoSample): Promise<void> };
  fps: number;
  adaptive: boolean;
  overlap?: boolean;
  allowDirectGpuOutput?: boolean;
  maximumInFlightCompose?: 1 | 2;
  adaptiveBudget: ReturnType<typeof createAdaptiveComparisonBudget>;
  resultDuration: number;
  onProgress: ((fraction: number) => void) | undefined;
  signal: AbortSignal;
}) {
  const directGpu = !!args.allowDirectGpuOutput && !args.adaptive;
  const overlap = (args.overlap ?? true) && !args.adaptive;
  const maximumInFlightCompose: 1 | 2 =
    overlap && directGpu && args.maximumInFlightCompose === 2 ? 2 : 1;
  let writer: ReturnType<typeof createReviewFrameWriter> | undefined;
  try {
    await drainOrderedExportFrames({
      items: args.window.timestamps.entries(),
      signal: args.signal,
      overlap,
      maximumInFlightCompose,
      render: ([, timestamp], renderSignal) =>
        reviewExportPhase(renderSignal, 'compose', () =>
          directGpu
            ? args.main.renderAtTime(timestamp, overlap ? renderSignal : undefined, {
                output: 'gpu-surface',
              })
            : overlap
              ? args.main.renderAtTime(timestamp, renderSignal)
              : args.main.renderAtTime(timestamp)
        ),
      consume: async ([index, timestamp], frame) => {
        const frameContext = 'context' in frame ? frame.context : undefined;
        writer ??= createReviewFrameWriter({
          canvas: frame.canvas,
          context: frameContext,
          videoOut: args.videoOut,
          signal: args.signal,
          adaptive: args.adaptive,
          adaptiveBudget: args.adaptiveBudget,
        });
        await writer.add(
          timestamp,
          Math.min(
            args.window.segment.resultEnd,
            args.window.timestamps[index + 1] ?? timestamp + 1 / args.fps
          ),
          Math.min(1 / args.fps, args.window.segment.resultEnd - timestamp),
          { canvas: frame.canvas, context: frameContext }
        );
      },
      onConsumed: ([, timestamp]) => {
        args.onProgress?.(Math.min(1, (timestamp + 1 / args.fps) / args.resultDuration));
      },
    });
    await writer?.flush();
    return writer?.count() ?? 0;
  } finally {
    writer?.dispose();
  }
}

/** Owns sample lifetime and optional VFR retention after scene composition is complete. */
function createReviewFrameWriter(args: {
  canvas: HTMLCanvasElement;
  context?: CanvasRenderingContext2D | undefined;
  videoOut: { add(sample: VideoSample): Promise<void> };
  signal: AbortSignal;
  adaptive: boolean | undefined;
  adaptiveBudget: ReturnType<typeof createAdaptiveComparisonBudget> | undefined;
}) {
  let emitted = 0;
  const emit = async (
    canvas: HTMLCanvasElement | VideoFrame,
    timestamp: number,
    duration: number
  ) => {
    const sample = new VideoSample(canvas, { timestamp, duration });
    try {
      await reviewExportPhase(args.signal, 'encode', () => args.videoOut.add(sample));
      emitted++;
    } finally {
      sample.close();
    }
  };
  const createAdaptive = (context: CanvasRenderingContext2D | undefined) => {
    if (!args.adaptive) return null;
    if (!context) throw new Error('Adaptive frame export requires a 2D canvas context.');
    return createAdaptiveFrameWriter(
      context,
      (frame, timestampUs, durationUs) => emit(frame.clone(), timestampUs / 1e6, durationUs / 1e6),
      args.signal,
      args.adaptiveBudget
    );
  };
  let context = args.context;
  let adaptive = createAdaptive(context);
  return {
    async add(
      timestamp: number,
      end: number,
      constantDuration: number,
      frame: ReviewComposedFrame = args
    ) {
      if (args.adaptive && frame.context !== context) {
        await adaptive?.flush();
        adaptive?.dispose();
        context = frame.context;
        adaptive = createAdaptive(context);
      }
      if (!adaptive) {
        await emit(frame.canvas, timestamp, constantDuration);
        return;
      }
      const startUs = Math.round(timestamp * 1e6);
      const endUs = Math.round(end * 1e6);
      if (endUs > startUs) await adaptive.add(startUs, endUs - startUs);
    },
    flush: () => adaptive?.flush(),
    dispose: () => adaptive?.dispose(),
    count: () => emitted,
  };
}
