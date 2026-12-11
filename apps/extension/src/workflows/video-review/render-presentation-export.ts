import { ownReviewOutputCancellation } from './render-output-lifetime';
import { reviewPresentationMainInput } from './render-export-input';
import { createReviewExportSampling } from './export-source-sampling';
import type { ExportEnhancer } from '../../features/video/composition/export-enhancement/enhancer';
import type { AudioSample, Output } from 'mediabunny';
import type { ReviewFrameExportInput } from './render-export-input';
import type { ReviewPacketReceipt } from './packet-export';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { computeQuickEditSceneSize } from '../../features/video/review/advanced/scene';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { planReviewCutTransitions } from '../../features/video/review/cuts';
import {
  planReviewPresentationSequence,
  iteratePresentationCandidates,
  type PresentationSequencePlan,
} from '../../features/video/review/presentation-sequence';
import {
  createPresentationReviewProvenance,
  encodeReviewProvenance,
  parseReviewProvenance,
} from '../../features/video/review/provenance';
import {
  videoExportSampleWindows,
  type VideoExportSampleWindow,
} from '../../features/video/project/export/size-estimate';
import {
  createExportTimeEstimator,
  planExportTimeWork,
} from '../../features/video/project/export/time-estimate';
import {
  resolveReviewOutputProfile,
  assertReviewCameraAdmission,
  resolveReviewVideoEncoderConfig,
  reviewOutputCodecs,
} from './render-settings';
import { supportedReviewVideoCodecs } from './media-index';
import { createReviewPresentationRenderer } from './presentation-render';
import {
  renderPresentationVideo,
  presentationPreviewFrames,
  iteratePresentationVideoFrames,
} from './presentation-video';
import {
  probePresentationAudio,
  renderPresentationAudio,
  type PresentationAudioInput,
} from './presentation-audio';
import { createPresentationAudioEncoder } from './processed-audio-encoder';
import { createReviewMediaOutput, type ReviewSampleVideoSettings } from './media-output';
import {
  openReviewExportCheckpoint,
  reviewCheckpointFrameCount,
  reviewRetainedTimeRanges,
  type ReviewExportCheckpointRange,
} from './export-checkpoints';
import { planReviewExportTime } from './time-estimate-plan';
import { QuickEditExportUnavailable } from './export-unavailable';
import { reviewExportPhase, cleanupReviewExportFailure } from './export-diagnostics';

interface PresentationExportPreview {
  renderer?: import('../../features/video/preview/preferences').VideoPreviewRenderer;
  window: import('../../features/video/review/presentation-preview').PresentationPreviewWindow;
  backing: { width: number; height: number };
}

type Args = ReviewFrameExportInput;
type Renderer = Awaited<ReturnType<typeof createReviewPresentationRenderer>>;
type Encoder = ReturnType<typeof createPresentationAudioEncoder>;
type Preparation = Awaited<ReturnType<typeof prepare>>;

async function prepare(args: Args, preview?: PresentationExportPreview) {
  args.signal.throwIfAborted();
  const effective = resolveQuickEditEffectiveState(args.advanced, args.cursorFacts);
  if (!effective.presentation) throw new Error('Presentation export is not active');
  const profile = resolveReviewOutputProfile(args.index, args.advanced, args.renderSettings);
  if (!profile.dimensionsSupported) throw new QuickEditExportUnavailable(['canvas-size']);
  const codec = profile.codec;
  if (!codec || !reviewOutputCodecs(args.index, profile.format).includes(codec))
    throw new QuickEditExportUnavailable(['video-encoder']);
  const segments = buildReviewTimeMap(args.index.duration, args.edits);
  const mainDuration = segments.at(-1)?.resultEnd ?? 0;
  const result = planReviewPresentationSequence({
    settings: effective.presentation,
    mainDuration,
    fragmentOffset: args.fragmentOffset,
    includeBookends: args.includeBookends ?? true,
    rate: profile.rate,
  });
  if (!result.ok) throw new Error('Presentation cannot be represented on the output frame lattice');
  if (preview) {
    if (args.frameProbe) throw new Error('A preview window cannot also be a sparse frame probe');
    presentationPreviewFrames(result.plan, preview.window);
  }
  if (
    preview &&
    (![preview.backing.width, preview.backing.height].every(
      (value) => Number.isSafeInteger(value) && value > 0 && value <= 640
    ) ||
      preview.window.audioStart !== Math.round((preview.window.startUs * 48_000) / 1_000_000) ||
      preview.window.audioEnd !== Math.round((preview.window.endUs * 48_000) / 1_000_000))
  )
    throw new Error('Invalid presentation preview geometry or audio window');
  const outputProfile = preview
    ? {
        ...profile,
        width: preview.backing.width,
        height: preview.backing.height,
        fps: Math.min(profile.fps, 30),
      }
    : profile;
  const supported = await supportedReviewVideoCodecs(profile.format, {
    width: outputProfile.width,
    height: outputProfile.height,
    fps: outputProfile.fps,
    bitrate: profile.bitrate,
  });
  args.signal.throwIfAborted();
  if (!supported.includes(codec)) throw new QuickEditExportUnavailable(['video-encoder']);
  const canonical = computeQuickEditSceneSize({
    source: { width: args.index.width ?? 1920, height: args.index.height ?? 1080 },
    canvas: effective.canvas,
    background: effective.background,
    windowHeader: effective.windowHeader,
  });
  return {
    effective,
    settings: effective.presentation,
    profile: outputProfile,
    codec,
    segments,
    plan: result.plan,
    dimensions: {
      canonical: { width: canonical.width, height: canonical.height },
      backing: { width: outputProfile.width, height: outputProfile.height },
    },
  };
}

function audioInput(args: Args, prepared: Preparation, renderer: Renderer): PresentationAudioInput {
  const bookends: PresentationAudioInput['bookends'] = {};
  for (const name of ['intro', 'outro'] as const) {
    const slot = prepared.settings[name];
    if (slot.mode === 'video')
      bookends[name] = {
        track: renderer.audioTracks[name],
        muted: slot.video.audio.muted,
        gain: slot.video.audio.gain,
      };
  }
  return {
    plan: prepared.plan,
    main: {
      track: renderer.audioTracks.main,
      segments: prepared.segments,
      isOriginalMuted: (segment) =>
        segment.kind === 'freeze' ||
        args.edits.some(
          (edit) =>
            edit.kind === 'speed' &&
            edit.start <= segment.sourceStart &&
            edit.end >= segment.sourceEnd &&
            edit.audio === 'mute'
        ),
      ...(args.exportAudio ? { exportAudio: args.exportAudio } : {}),
    },
    bookends,
    signal: args.signal,
  };
}

function provenance(args: Args, prepared: Preparation, audioReencoded: boolean) {
  if (!args.provenance) return undefined;
  const base = parseReviewProvenance(args.provenance);
  if (!base || base.format !== 'sniptale.video-edit.v1')
    throw new Error('Presentation export requires valid base provenance');
  const watermark = prepared.effective.watermark;
  return encodeReviewProvenance(
    createPresentationReviewProvenance({
      base: { ...base, audioReencoded },
      plan: prepared.plan,
      output: {
        format: prepared.profile.format,
        videoCodec: prepared.codec,
        width: prepared.profile.width,
        height: prepared.profile.height,
        frameRateMode: args.renderSettings?.frameRateMode ?? 'constant',
      },
      includeBookends: args.includeBookends ?? true,
      watermarkBaked:
        !!watermark &&
        (watermark.mode === 'text'
          ? !!watermark.text.value
          : watermark.mode === 'image' && !!watermark.image),
    })
  );
}

function progress(
  args: Args,
  prepared: Preparation,
  excludedRanges: readonly { start: number; end: number }[]
) {
  const duration = prepared.plan.totalDurationUs / 1_000_000;
  const main = prepared.plan.segments.find((segment) => segment.name === 'main')!;
  const mainStart = main.startUs / 1_000_000;
  const work = planReviewExportTime({
    duration: main.contentDuration,
    fragmentOffset: args.fragmentOffset,
    zoomRegions: prepared.effective.zoomRegions,
    transitions: planReviewCutTransitions(args.index.duration, args.edits, args.transitionFragment),
    webcam: !!prepared.effective.webcam,
    annotationEffects: prepared.effective.annotationEffects,
    clickCues: args.clickCues,
    detailEnhancement: args.renderSettings?.detailEnhancement,
    sampling: {
      output: prepared.dimensions.backing,
      scene: {
        sourceSize: { width: args.index.width ?? 1920, height: args.index.height ?? 1080 },
        ...(prepared.effective.canvas ? { baseCanvas: prepared.effective.canvas } : {}),
        background: prepared.effective.background,
        windowHeader: prepared.effective.windowHeader,
        zoomRegions: prepared.effective.zoomRegions,
        clickCues: args.clickCues,
      },
    },
  }).map((part) => ({
    ...part,
    start: part.start + mainStart,
    end: Math.min(main.endUs / 1_000_000, part.end + mainStart),
  }));
  const estimator = createExportTimeEstimator(
    planExportTimeWork(
      0,
      duration,
      [
        ...prepared.plan.segments.flatMap((part) => [
          part.startUs / 1_000_000,
          part.endUs / 1_000_000,
        ]),
        ...work.flatMap((part) => [part.start, part.end]),
      ],
      (time) => work.find((part) => time >= part.start && time < part.end)?.cost ?? 1
    ),
    undefined,
    undefined,
    excludedRanges
  );
  let lastReport = -Infinity;
  return (fraction: number, reused = false) => {
    args.onProgress?.(fraction);
    if (reused) {
      estimator.skipTo(fraction * duration);
      if (!args.frameProbe) args.onTimeEstimate?.(estimator.snapshot());
      return;
    }
    const estimate = estimator.observe(fraction * duration);
    const now = performance.now();
    if (!args.frameProbe && now - lastReport >= 500) {
      lastReport = now;
      args.onTimeEstimate?.(estimate);
    }
  };
}

function audioRanges(
  plan: PresentationSequencePlan,
  segments: Preparation['segments']
): ReviewPacketReceipt['audioRanges'] {
  return plan.segments.flatMap((placement) => {
    const start = placement.startUs / 1_000_000;
    if (placement.content.kind === 'video')
      return [
        {
          sourceStart: placement.content.sourceStart,
          sourceEnd: placement.content.sourceEnd,
          resultStart: start,
          resultEnd: placement.endUs / 1_000_000,
        },
      ];
    if (placement.content.kind === 'main')
      return segments
        .filter((segment) => segment.kind !== 'cut')
        .map((segment) => ({
          sourceStart: segment.sourceStart,
          sourceEnd: segment.sourceEnd,
          resultStart: start + segment.resultStart,
          resultEnd: Math.min(placement.endUs / 1_000_000, start + segment.resultEnd),
        }));
    return [];
  });
}

/** Assemble source-clock inputs once for export, preview and sparse probes. */
function createRenderer(
  args: Args,
  prepared: Preparation,
  preview: PresentationExportPreview | undefined,
  exportEnhancer: ExportEnhancer | undefined,
  probeWindows: readonly VideoExportSampleWindow[] | undefined,
  retainedRanges: ReadonlySet<number> = new Set()
) {
  const renderer = preview?.renderer ?? 'gpu';
  const adaptive =
    !preview && !args.frameProbe && args.renderSettings?.frameRateMode === 'adaptive';
  const allowDirectGpuOutput = !preview && !adaptive && !exportEnhancer && renderer === 'gpu';
  const overlap = !preview && !args.frameProbe && !adaptive && !exportEnhancer;
  const maximumInFlight: 1 | 2 = overlap && allowDirectGpuOutput ? 2 : 1;
  return createReviewPresentationRenderer({
    plan: prepared.plan,
    settings: prepared.settings,
    renderer,
    ...(allowDirectGpuOutput ? { allowDirectGpuOutput: true } : {}),
    ...(overlap ? { maximumLeasedFrames: 2 } : {}),
    ...(maximumInFlight === 2 ? { maximumInFlight: 2 } : {}),
    main: {
      transitionFrameRetention: preview ? 'frame' : 'transition',
      validateTransitionEndpoints: !preview && !args.frameProbe,
      ...(exportEnhancer ? { exportEnhancer } : !preview ? { preparedScene: true } : {}),
      *plannedCandidates() {
        for (const { candidate } of iteratePresentationVideoFrames(prepared.plan, {
          window: preview?.window,
          windows: probeWindows,
        })) {
          if (
            !retainedRanges.has(
              Math.floor(candidate.tick / reviewCheckpointFrameCount(prepared.profile.fps))
            )
          )
            yield candidate;
        }
      },
      ...reviewPresentationMainInput(args),
      fps: prepared.profile.fps,
      effective: prepared.effective,
      dimensions: prepared.dimensions,
    },
  });
}

function presentationVideoSettings(args: Args, prepared: Preparation): ReviewSampleVideoSettings {
  return {
    codec: prepared.codec,
    fullCodecString: resolveReviewVideoEncoderConfig(prepared.codec, {
      width: prepared.profile.width,
      height: prepared.profile.height,
      fps: prepared.profile.fps,
    }).codec,
    frameRate: prepared.profile.fps,
    frameRateMode: args.renderSettings?.frameRateMode,
    preserveFrameTiming: true,
    bitrate: prepared.profile.bitrate,
    quality: args.renderSettings?.quality ?? 'HIGH',
  };
}

function createMux(
  args: Args,
  prepared: Preparation,
  encoder: Encoder | null,
  metadata: string | undefined,
  checkpoint: boolean
) {
  return createReviewMediaOutput({
    index: args.index,
    container: prepared.profile.format,
    processedAudio: null,
    omitAudio: !encoder,
    ...(encoder ? { presentationAudio: { source: encoder.source, window: encoder.window } } : {}),
    writer: args.writer,
    signal: args.signal,
    ...(metadata ? { provenance: metadata } : {}),
    ...(checkpoint
      ? { packetVideo: { codec: prepared.codec } }
      : {
          sampleVideo: presentationVideoSettings(args, prepared),
        }),
    onAudioPacket() {},
  });
}

function* presentationCheckpointRanges(
  plan: PresentationSequencePlan,
  fps: number
): Iterable<ReviewExportCheckpointRange> {
  const count = reviewCheckpointFrameCount(fps);
  let index = 0;
  for (let startFrame = 0; startFrame < plan.candidateCount; startFrame += count) {
    yield {
      index: index++,
      startFrame,
      frames: Array.from(
        iteratePresentationCandidates(plan, {
          startTick: startFrame,
          endTick: Math.min(plan.candidateCount, startFrame + count),
        }),
        (frame) => ({ timestamp: frame.timestampUs / 1e6, duration: frame.durationUs / 1e6 })
      ),
    };
  }
}

/** Bounded PCM lead and preview timestamp rebasing; the writer owns closing the iterator. */
function createAudioDrain(
  state: { audio: AsyncGenerator<AudioSample> | null },
  encoder: Encoder | null,
  signal: AbortSignal,
  preview?: PresentationExportPreview
) {
  let audioEnd = 0;
  return async (until: number) => {
    while (state.audio && encoder && audioEnd < until) {
      signal.throwIfAborted();
      const next = await reviewExportPhase(signal, 'audio-prepare', () => state.audio!.next());
      if (next.done) {
        state.audio = null;
        break;
      }
      if (preview) {
        const clone = next.value.clone();
        try {
          clone.setTimestamp(next.value.timestamp - preview.window.audioStart / 48_000);
          await reviewExportPhase(signal, 'encode', () => encoder.add(clone));
        } finally {
          clone.close();
        }
      } else await reviewExportPhase(signal, 'encode', () => encoder.add(next.value));
      audioEnd =
        next.value.timestamp +
        next.value.numberOfFrames / next.value.sampleRate -
        (preview ? preview.window.audioStart / 48_000 : 0);
    }
  };
}

/** One whole-sequence render/mux lifetime; publication and the positioned writer remain caller-owned. */
export async function writeReviewPresentationFrames(
  args: Args,
  preview?: PresentationExportPreview
): Promise<ReviewPacketReceipt> {
  assertReviewCameraAdmission(args);
  const prepared = await reviewExportPhase(args.signal, 'prepare', () => prepare(args, preview));
  const receipt: ReviewPacketReceipt = {
    videoPackets: 0,
    audioPackets: 0,
    resultDuration:
      (preview ? preview.window.endUs - preview.window.startUs : prepared.plan.totalDurationUs) /
      1_000_000,
    audioRanges: [],
    audioReencoded: false,
    outputAudioCodec: null,
    videoReencoded: true,
  };
  const probe = args.frameProbe && {
    output: args.frameProbe,
    windows:
      args.frameProbe.windows ??
      videoExportSampleWindows(receipt.resultDuration, prepared.profile.fps),
  };
  let renderer: Renderer | null = null;
  let encoder: Encoder | null = null;
  let output: Output | null = null;
  let outputLifetime: ReturnType<typeof ownReviewOutputCancellation> | undefined;
  const audioState: { audio: AsyncGenerator<AudioSample> | null } = { audio: null };
  const enhancement = preview
    ? null
    : createReviewExportSampling(args.renderSettings?.detailEnhancement);
  const disposeEncoder = () => {
    const current = encoder;
    encoder = null;
    current?.dispose();
  };
  try {
    const checkpoint =
      args.checkpoint && !preview && !probe && args.renderSettings?.frameRateMode !== 'adaptive'
        ? await openReviewExportCheckpoint({
            identity: args.checkpoint,
            settings: presentationVideoSettings(args, prepared),
            container: prepared.profile.format,
            width: prepared.profile.width,
            height: prepared.profile.height,
            frameCount: prepared.plan.candidateCount,
            signal: args.signal,
          })
        : null;
    const ranges = () => presentationCheckpointRanges(prepared.plan, prepared.profile.fps);
    const retainedRanges = checkpoint
      ? await checkpoint.retainedRanges(ranges())
      : new Set<number>();
    const excludedRanges = reviewRetainedTimeRanges(ranges(), retainedRanges);
    if (retainedRanges.size) args.onCheckpointReuse?.();
    renderer = await reviewExportPhase(args.signal, 'compose', () =>
      createRenderer(
        args,
        prepared,
        preview,
        enhancement ?? undefined,
        probe?.windows,
        retainedRanges
      )
    );
    const onProgress = preview ? args.onProgress : progress(args, prepared, excludedRanges);
    if (probe) {
      receipt.videoPackets = await renderPresentationVideo({
        plan: prepared.plan,
        renderer,
        output: probe.output,
        signal: args.signal,
        windows: probe.windows,
        ...(onProgress ? { onProgress } : {}),
      });
      return receipt;
    }
    const audioArgs = audioInput(args, prepared, renderer);
    if (preview)
      audioArgs.window = { start: preview.window.audioStart, end: preview.window.audioEnd };
    const sound = await reviewExportPhase(args.signal, 'audio-prepare', () =>
      probePresentationAudio(audioArgs, prepared.profile.format)
    );
    if (sound.audible && !sound.codec) throw new QuickEditExportUnavailable(['audio-encoder']);
    const codec = sound.codec;
    if (codec) {
      encoder = await reviewExportPhase(args.signal, 'encode', () =>
        createPresentationAudioEncoder({
          codec,
          frameCount: preview
            ? preview.window.audioEnd - preview.window.audioStart
            : prepared.plan.segments.at(-1)!.audioEnd,
          signal: args.signal,
          onPacket: () => {
            receipt.audioPackets++;
          },
        })
      );
      audioState.audio = renderPresentationAudio(audioArgs);
      receipt.audioReencoded = true;
      receipt.outputAudioCodec = sound.codec;
      receipt.audioRanges = preview ? [] : audioRanges(prepared.plan, prepared.segments);
    }
    const metadata = preview ? undefined : provenance(args, prepared, !!encoder);
    const tracks = await reviewExportPhase(args.signal, 'encode', () =>
      createMux(args, prepared, encoder, metadata, !!checkpoint)
    );
    output = tracks.output;
    outputLifetime = ownReviewOutputCancellation(output, args.signal);
    args.signal.throwIfAborted();
    if (tracks.video.kind !== (checkpoint ? 'copy' : 'sample'))
      throw new Error('Presentation video output configuration changed');
    await reviewExportPhase(args.signal, 'encode', () => output!.start());
    const drainAudio = createAudioDrain(audioState, encoder, args.signal, preview);
    const composedRenderer = renderer;
    const adaptive = !preview && args.renderSettings?.frameRateMode === 'adaptive';
    const overlap = !preview && !args.frameProbe && !adaptive && !enhancement;
    const maximumInFlightCompose: 1 | 2 = overlap ? 2 : 1;
    if (checkpoint && tracks.video.kind === 'copy') {
      for (const range of ranges()) {
        args.signal.throwIfAborted();
        receipt.videoPackets += await checkpoint.write({
          range,
          source: tracks.video.source,
          allowCached: retainedRanges.has(range.index),
          beforePacket: drainAudio,
          render: (output) =>
            renderPresentationVideo({
              plan: prepared.plan,
              renderer: composedRenderer,
              signal: args.signal,
              overlap,
              ...(maximumInFlightCompose === 2 ? { maximumInFlightCompose: 2 as const } : {}),
              ticks: {
                startTick: range.startFrame,
                endTick: range.startFrame + range.frames.length,
              },
              ...(onProgress ? { onProgress } : {}),
              output,
            }),
          onReused: (end) => onProgress?.(end / receipt.resultDuration, true),
        });
      }
    } else if (tracks.video.kind === 'sample') {
      const video = tracks.video.source;
      receipt.videoPackets = await reviewExportPhase(args.signal, 'compose', () =>
        renderPresentationVideo({
          plan: prepared.plan,
          renderer: composedRenderer,
          signal: args.signal,
          adaptive,
          overlap,
          ...(maximumInFlightCompose === 2 ? { maximumInFlightCompose: 2 as const } : {}),
          ...(preview ? { window: preview.window } : {}),
          ...(onProgress ? { onProgress } : {}),
          output: {
            async add(sample) {
              // At most one <=1s PCM window leads the emitted video sample; native queues stay bounded.
              await drainAudio(sample.timestamp + sample.duration);
              args.signal.throwIfAborted();
              await reviewExportPhase(args.signal, 'encode', () => video.add(sample));
            },
          },
        })
      );
    } else throw new Error('Presentation video output configuration changed.');
    await drainAudio(receipt.resultDuration);
    await audioState.audio?.return(undefined);
    audioState.audio = null;
    await reviewExportPhase(args.signal, 'encode', () => encoder?.finish());
    tracks.video.source.close();
    args.signal.throwIfAborted();
    await reviewExportPhase(args.signal, 'mux-finalize', () => output!.finalize());
    args.signal.throwIfAborted();
    args.onProgress?.(1);
    return receipt;
  } catch (error) {
    disposeEncoder();
    return await cleanupReviewExportFailure(error, () => outputLifetime?.cancel());
  } finally {
    if (enhancement) await enhancement.dispose();
    try {
      await audioState.audio?.return(undefined);
    } finally {
      outputLifetime?.dispose();
      disposeEncoder();
      renderer?.dispose();
      args.onTimeEstimate?.(null);
    }
  }
}
