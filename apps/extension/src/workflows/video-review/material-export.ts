import { createReviewMixMeter } from '../../features/video/audio/loudness';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { layerContent } from '../../features/video/review/montage/layer-content';
import { needsSequenceEventProjection } from '../../features/video/review/montage/events';
import { requiresLayerComposition } from '../../features/video/review/montage/materials';
import type { ReviewDocument } from '../../features/video/review/types';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import { buildReviewTimeMap, type ReviewTimeSegment } from '../../features/video/review/timeline';
import {
  resolveQuickEditEffectiveFeatures,
  reviewPrivacyOutput,
  resolveQuickEditEffectiveState,
} from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import {
  computeQuickEditSceneSize,
  resolveReviewCameraConflicts,
} from '../../features/video/review/advanced/scene';
import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import { hasQuickEditActionAudio } from '../../features/video/review/advanced/audio-plan';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import {
  iteratePresentationCandidates,
  planReviewPresentationSequence,
  presentationMainSampleTime,
  type PresentationCandidate,
} from '../../features/video/review/presentation-sequence';
import { createOutputFilename } from '../file-naming/index';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import type {
  VideoWorkspaceOpening,
  VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import {
  buildReviewExportClipPlan,
  loadReviewExportSource,
  projectReviewExportDocument,
  reviewExportMedia,
  reviewExportPresentations,
  type ReviewExportReceipt,
} from './export-lifecycle';
import { QuickEditExportUnavailable } from './export-unavailable';
import { resolveReviewAssetBytes } from './asset-bytes';
import { loadVideoReviewSource } from './source';
import { inspectReviewMedia, type ReviewMediaIndex } from './media-index';
import { resolveReviewOutputProfile, resolveReviewSceneOutput } from './render-settings';
import {
  createReviewPresentationMain,
  type ReviewPresentationMainInput,
} from './presentation-main';
import { createReviewPresentationRenderer } from './presentation-render';
import type { ReviewExportClipPlan } from './audio-render';
import { renderReviewMixPcm, reviewMixRenderers } from './mix-render';
import { reviewPeakDipsInRange } from './mix-peaks';
import { openReviewAudioClipSource, decodeReviewAudioClipBuffer } from './audio-clip-source';
import { createReviewActionAudioSource } from './action-audio-source';
import {
  createReviewRecordingRenderSource,
  type ReviewRecordingRenderSource,
} from './recording-render';
import {
  createReviewRecordingActionAudioSource,
  type RecordingProjectActionAudioSource,
} from './recording-action-audio';
import { createSequenceActionAudioSource } from './sequence-action-audio';
import { sequenceHistory } from './sequence-events';
import { prepareSequenceExecution, type ReviewSequenceExecution } from './sequence-frames';
import { createReviewSequenceMedia, type ReviewSequenceMediaView } from './sequence-media';
import { cleanupReviewExportFailure } from './export-diagnostics';
import { createAnimationEncoder, encodePcmWav } from './material-encoding';

export const MATERIAL_AUDIO_SAMPLE_RATE = 48_000;
export const MATERIAL_ANIMATION_MAX_DURATION_SECONDS = 10;
export const MATERIAL_ANIMATION_MAX_WIDTH = 1280;
export const MATERIAL_ANIMATION_MAX_HEIGHT = 720;
export const MATERIAL_ANIMATION_FPS_OPTIONS = [10, 15, 20] as const;
export const MATERIAL_ANIMATION_RESOLUTIONS = [
  VideoResolutionPreset.P720,
  VideoResolutionPreset.P480,
  VideoResolutionPreset.P360,
] as const;

export type MaterialAnimationFormat = 'gif' | 'webp';
export type MaterialAnimationFps = (typeof MATERIAL_ANIMATION_FPS_OPTIONS)[number];
export type MaterialAnimationResolution = (typeof MATERIAL_ANIMATION_RESOLUTIONS)[number];

export type MaterialExportRequest =
  | {
      kind: 'frame';
      /** Result timeline position in seconds. */
      time: number;
      resolution?: VideoResolutionPreset | undefined;
    }
  | {
      kind: 'audio';
      scope: 'full' | 'selection';
      selection?: ReviewFragmentSelection | undefined;
    }
  | {
      kind: 'animation';
      format: MaterialAnimationFormat;
      fps: MaterialAnimationFps;
      resolution: MaterialAnimationResolution;
      selection?: ReviewFragmentSelection | undefined;
      /** Result-clock interval used when exporting without a timeline range selection. */
      resultRange?: { start: number; end: number } | undefined;
    };

export type MaterialExportKind = MaterialExportRequest['kind'];

export type ReviewMaterialExportErrorCode =
  | 'empty-range'
  | 'duration-limit'
  | 'no-audio'
  | 'invalid-time'
  | 'canvas-unavailable'
  | 'encoding-failed';

/** Typed material-export failure so UI and connected clients surface actionable causes. */
export class ReviewMaterialExportError extends Error {
  readonly code: ReviewMaterialExportErrorCode;
  constructor(code: ReviewMaterialExportErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ReviewMaterialExportError';
    this.code = code;
  }
}

export interface ReviewMaterialExportInput {
  indexAssetId?: string | undefined;
  snapshot: VideoWorkspaceSnapshot;
  pendingOriginal?: NonNullable<VideoWorkspaceOpening['original']>;
  index: ReviewMediaIndex;
  signal: AbortSignal;
  material: MaterialExportRequest;
  onProgress?(fraction: number): void;
}

export interface ReviewMaterialExportResult {
  file: File;
  receipt: ReviewExportReceipt;
  dimensions?: { width: number; height: number };
}

type SceneSettings = Parameters<typeof resolveReviewSceneOutput>[1];

/** Cap animation backing size to 720p (1280×720) while preserving scene aspect ratio and even edges. */
export function resolveMaterialAnimationDimensions(
  source: { width: number; height: number },
  settings: SceneSettings,
  resolution: MaterialAnimationResolution
): ReturnType<typeof resolveMaterialFrameDimensions> {
  const dimensions = resolveMaterialFrameDimensions(source, settings, resolution);
  const { width, height } = dimensions.backing;
  if (width > MATERIAL_ANIMATION_MAX_WIDTH || height > MATERIAL_ANIMATION_MAX_HEIGHT) {
    const scale = Math.min(
      MATERIAL_ANIMATION_MAX_WIDTH / width,
      MATERIAL_ANIMATION_MAX_HEIGHT / height
    );
    return {
      ...dimensions,
      backing: {
        width: Math.max(2, Math.floor((width * scale) / 2) * 2),
        height: Math.max(2, Math.floor((height * scale) / 2) * 2),
      },
    };
  }
  return dimensions;
}

/** Resolve frame export backing size from the same scene layout rules as video export. */
export function resolveMaterialFrameDimensions(
  source: { width: number; height: number },
  settings: SceneSettings,
  resolution: VideoResolutionPreset = VideoResolutionPreset.SOURCE
): {
  canonical: { width: number; height: number };
  backing: { width: number; height: number };
  supported: boolean;
} {
  const scene = resolveReviewSceneOutput(source, settings, resolution);
  const canonical = computeQuickEditSceneSize({
    source,
    canvas: settings.canvas,
    background: settings.background,
    windowHeader: settings.windowHeader,
  });
  return {
    canonical: { width: canonical.width, height: canonical.height },
    backing: scene.output,
    supported: scene.supported,
  };
}

/** True when any audio source exists in the project; muted selections still render silence. */
export function hasReviewProjectAudioSources(args: {
  index: ReviewMediaIndex | null;
  document: ReviewDocument;
  advanced: Parameters<typeof resolveQuickEditEffectiveState>[0];
  includeBookends: boolean;
  actionAudioPresent: boolean;
}): boolean {
  const { index, document, advanced, includeBookends, actionAudioPresent } = args;
  const effective = resolveQuickEditEffectiveState(advanced);
  const sequence = document.sequence;
  if (sequence) {
    if (sequence.sources.some((source) => source.hasAudio)) return true;
  } else if (index?.audioCodec) {
    return true;
  }
  if (effective.voiceover.length > 0 || effective.music.length > 0) return true;
  if (effective.actionsApplied && actionAudioPresent) return true;
  if (includeBookends && effective.presentation) {
    const { intro, outro } = effective.presentation;
    if (intro.mode === 'video' || outro.mode === 'video') return true;
  }
  return false;
}

function formatFilenameTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return safe.toFixed(3).replace('.', '-');
}

function clampFrameSampleTime(
  segments: readonly ReviewTimeSegment[],
  requestedTime: number
): { sampleTime: number; clampedTime: number; totalDuration: number } {
  const visible = segments.filter(
    (segment) => segment.kind !== 'cut' && segment.resultEnd > segment.resultStart
  );
  const totalDuration = visible.at(-1)?.resultEnd ?? 0;
  if (totalDuration <= 0)
    throw new ReviewMaterialExportError('empty-range', 'The edited video is empty.');
  if (!Number.isFinite(requestedTime) || requestedTime < 0)
    throw new ReviewMaterialExportError('invalid-time', 'Frame position must be non-negative.');
  const clampedTime = Math.min(requestedTime, totalDuration);
  const epsilon = Math.min(1e-4, totalDuration / 4);
  let sampleTime =
    clampedTime >= totalDuration ? Math.max(0, totalDuration - epsilon) : clampedTime;
  const covering = visible.find(
    (segment) => sampleTime >= segment.resultStart && sampleTime < segment.resultEnd
  );
  if (!covering) {
    const fallback = visible.at(-1)!;
    sampleTime = Math.max(
      fallback.resultStart,
      fallback.resultEnd - Math.min(1e-4, (fallback.resultEnd - fallback.resultStart) / 2)
    );
  }
  return { sampleTime, clampedTime, totalDuration };
}

function selectPresentationCandidateAtTime(
  plan: ReturnType<typeof planReviewPresentationSequence> & { ok: true },
  requestedTime: number
): PresentationCandidate {
  const totalDuration = plan.plan.totalDurationUs / 1_000_000;
  if (totalDuration <= 0)
    throw new ReviewMaterialExportError('empty-range', 'The edited video is empty.');
  const targetUs = Math.round(Math.min(Math.max(0, requestedTime), totalDuration) * 1_000_000);
  let last: PresentationCandidate | null = null;
  for (const candidate of iteratePresentationCandidates(plan.plan)) {
    last = candidate;
    if (
      targetUs >= candidate.timestampUs &&
      targetUs < candidate.timestampUs + candidate.durationUs
    )
      return candidate;
  }
  if (!last) throw new ReviewMaterialExportError('empty-range', 'The edited video is empty.');
  return last;
}

async function canvasToPngBlob(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/png');
  });
  signal.throwIfAborted();
  if (!blob) throw new ReviewMaterialExportError('encoding-failed', 'Could not encode PNG frame.');
  return blob;
}

function readCanvasImageData(
  frame: { canvas: HTMLCanvasElement; context?: CanvasRenderingContext2D | undefined },
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null
): {
  imageData: ImageData;
  scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null;
} {
  const { width, height } = frame.canvas;
  if (frame.context) {
    return { imageData: frame.context.getImageData(0, 0, width, height), scratch };
  }
  let target = scratch;
  if (!target || target.canvas.width !== width || target.canvas.height !== height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context)
      throw new ReviewMaterialExportError(
        'canvas-unavailable',
        'Could not create 2D canvas context for frame readback.'
      );
    target = { canvas, context };
  }
  target.context.clearRect(0, 0, width, height);
  target.context.drawImage(frame.canvas, 0, 0, width, height);
  return { imageData: target.context.getImageData(0, 0, width, height), scratch: target };
}

function mergeChannelChunks(channelChunks: Float32Array[][]): Float32Array[] {
  if (!channelChunks.length) return [];
  const totalFrames = channelChunks[0]!.reduce((sum, chunk) => sum + chunk.length, 0);
  return channelChunks.map((chunks) => {
    const merged = new Float32Array(totalFrames);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  });
}

const defaultMaterialDeps = {
  loadVideoReviewSource,
  inspectReviewMedia,
  readProjectAsset: resolveReviewAssetBytes,
  openAudioSource: openReviewAudioClipSource,
  createActionSource: (signal: AbortSignal) =>
    createReviewActionAudioSource({
      signal,
      getURL: runtimeInfo.getURL,
      fetch: (url, init) => fetch(url, init),
      decode: decodeReviewAudioClipBuffer,
    }),
  createPresentationMain: createReviewPresentationMain,
  createPresentationRenderer: createReviewPresentationRenderer,
  ...reviewMixRenderers,
  encodePcmWav,
  createAnimationEncoder,
  canvasToPngBlob,
  createOutputFilename,
};

export type ReviewMaterialExportDeps = typeof defaultMaterialDeps;

/**
 * Exports a single composed material (PNG frame, 48 kHz WAV audio, or GIF/WebP animation)
 * directly from the current committed project snapshot without ever falling back to raw source.
 */
export async function exportReviewedMaterial(
  args: ReviewMaterialExportInput,
  deps: Partial<ReviewMaterialExportDeps> = {}
): Promise<ReviewMaterialExportResult> {
  const resolved: ReviewMaterialExportDeps = { ...defaultMaterialDeps, ...deps };
  return runWithAssetResourceRead(() => exportMaterialWithRetainedResources(args, resolved), {
    notifyOnRelease: false,
  });
}

async function exportMaterialWithRetainedResources(
  args: ReviewMaterialExportInput,
  deps: ReviewMaterialExportDeps
): Promise<ReviewMaterialExportResult> {
  const { signal, material } = args;
  signal.throwIfAborted();
  const snapshot = structuredClone(args.snapshot);
  const workspace = snapshot.workspace;
  const hasSelection =
    (material.kind === 'audio' && material.scope === 'selection' && !!material.selection) ||
    (material.kind === 'animation' && (!!material.selection || !!material.resultRange));
  const projection = projectReviewExportDocument(workspace, {
    hasSelection,
    includeAudio: material.kind === 'audio',
  });
  if (!projection) throw new ReviewMaterialExportError('empty-range', 'Empty sequence.');
  const { document, exportSource, peakDips } = projection;
  const { sequence } = document;
  const { original, physical } = await loadReviewExportSource(workspace, exportSource, args, deps);
  signal.throwIfAborted();
  const { index, effectiveEdits, fullMap, audioMap, advanced } = reviewExportMedia(
    workspace,
    document,
    original.sequenceSource,
    physical
  );
  const effective = resolveQuickEditEffectiveState(advanced, {
    facts: original.telemetry,
    source: original.source,
  });

  const owner =
    sequence && original.sequenceSource
      ? createReviewSequenceMedia({
          signal,
          initial: { source: original.sequenceSource, file: original.file, index: physical },
        })
      : null;
  let view: ReviewSequenceMediaView | undefined;
  let montage: ReviewSequenceExecution | undefined;
  let recordingHistory: ReviewRecordingRenderSource | null = null;
  try {
    if (sequence && owner) {
      view = owner.bind(sequence, signal);
      montage = prepareSequenceExecution(
        sequence,
        workspace.source,
        view,
        layerContent(document.advancedContent, advanced.ui),
        workspace.effectSnapshots,
        advanced.ui
      );
    }
    if (
      material.kind !== 'audio' &&
      !montage?.layerContext &&
      original.historyProject &&
      original.telemetry
    ) {
      recordingHistory = createReviewRecordingRenderSource({
        project: original.historyProject,
        telemetry: original.telemetry,
        source: original.source,
        advanced,
        edits: effectiveEdits,
      });
    }

    const baseTitle = original.filename.replace(/\.[^.]+$/, '');
    if (material.kind === 'frame') {
      return await exportFrameMaterial(
        {
          material,
          workspace,
          original,
          index,
          document,
          advanced,
          effective,
          effectiveEdits,
          fullMap,
          montage,
          recordingHistory,
          baseTitle,
          signal,
          onProgress: args.onProgress,
        },
        deps
      );
    }
    if (material.kind === 'audio') {
      return await exportAudioMaterial(
        {
          material,
          workspace,
          original,
          index,
          document,
          advanced,
          effective,
          effectiveEdits,
          fullMap,
          audioMap,
          peakDips,
          montage,
          baseTitle,
          signal,
          onProgress: args.onProgress,
        },
        deps
      );
    }
    return await exportAnimationMaterial(
      {
        material,
        workspace,
        original,
        index,
        document,
        advanced,
        effective,
        effectiveEdits,
        fullMap,
        montage,
        recordingHistory,
        baseTitle,
        signal,
        onProgress: args.onProgress,
      },
      deps
    );
  } finally {
    recordingHistory?.dispose();
    view?.release();
    await owner?.dispose();
  }
}

interface MaterialSharedContext {
  workspace: VideoWorkspaceSnapshot['workspace'];
  original: Awaited<ReturnType<typeof loadVideoReviewSource>>;
  index: ReviewMediaIndex;
  document: ReviewDocument;
  advanced: ReturnType<typeof reviewExportMedia>['advanced'];
  effective: ReturnType<typeof resolveQuickEditEffectiveState>;
  effectiveEdits: ReturnType<typeof reviewExportMedia>['effectiveEdits'];
  fullMap: readonly ReviewTimeSegment[];
  montage: ReviewSequenceExecution | undefined;
  recordingHistory?: ReviewRecordingRenderSource | null;
  baseTitle: string;
  signal: AbortSignal;
  onProgress?: ((fraction: number) => void) | undefined;
}

async function resolveVisualDecorations(
  ctx: MaterialSharedContext
): Promise<ReturnType<typeof reviewExportPresentations>> {
  const context = ctx.montage?.layerContext;
  const telemetry = context
    ? ctx.advanced.keyAnimations?.some((style) => style.enabled)
      ? await sequenceHistory(context, { start: 0, end: ctx.index.duration }, ctx.signal)
      : null
    : ctx.original.telemetry;
  return reviewExportPresentations(
    telemetry,
    ctx.advanced,
    ctx.index.duration,
    ctx.effectiveEdits,
    context?.sequence
  );
}

function assertVisualCameraAdmission(
  ctx: MaterialSharedContext,
  output: { width: number; height: number },
  interval: { start: number; end: number }
) {
  if (ctx.recordingHistory) return;
  const conflicts = resolveReviewCameraConflicts(
    ctx.effective.zoomRegions,
    {
      source: ctx.original.source,
      background: ctx.effective.background,
      canvas: ctx.effective.canvas,
      windowHeader: ctx.effective.windowHeader,
      output,
    },
    interval
  );
  if (conflicts.length && !(ctx.original.historyProject && ctx.original.telemetry))
    throw new QuickEditExportUnavailable(['camera-follow'], [], conflicts);
}

function assertMaterialPrivacy(
  ctx: MaterialSharedContext,
  target: number | { start: number; end: number }
) {
  if (
    reviewPrivacyOutput(
      {
        advanced: ctx.advanced,
        effective: ctx.effective,
        sequence: ctx.document.sequence,
        timeline: { edits: ctx.effectiveEdits, duration: ctx.index.duration },
      },
      target
    ) === 'disabled'
  )
    throw new QuickEditExportUnavailable(['privacy-disabled']);
}

async function exportFrameMaterial(
  ctx: MaterialSharedContext & {
    material: Extract<MaterialExportRequest, { kind: 'frame' }>;
  },
  deps: ReviewMaterialExportDeps
): Promise<ReviewMaterialExportResult> {
  const { signal, material } = ctx;
  ctx.onProgress?.(0.1);
  const sourceSize = ctx.montage?.canvas ?? {
    width: ctx.index.width ?? ctx.workspace.source.width,
    height: ctx.index.height ?? ctx.workspace.source.height,
  };
  const dims = resolveMaterialFrameDimensions(
    sourceSize,
    ctx.effective,
    material.resolution ?? VideoResolutionPreset.SOURCE
  );
  if (!dims.supported) throw new QuickEditExportUnavailable(['canvas-size']);

  const decorations = await resolveVisualDecorations(ctx);
  signal.throwIfAborted();
  ctx.onProgress?.(0.25);

  const createdAt = Date.now();
  const presentation = ctx.effective.presentation;
  const frameInput: ReviewPresentationMainInput = {
    transitionFrameRetention: 'frame',
    validateTransitionEndpoints: false,
    preparedScene: true,
    ...(ctx.montage ? { montage: ctx.montage } : {}),
    file: ctx.original.file,
    index: ctx.index,
    edits: ctx.effectiveEdits,
    captionTimeMap: ctx.fullMap,
    ...(ctx.workspace.effectSnapshots ? { effectSnapshots: ctx.workspace.effectSnapshots } : {}),
    ...(ctx.recordingHistory ? { recordingHistory: ctx.recordingHistory } : {}),
    ...decorations,
    comments: [],
    fragmentOffset: 0,
    effective: ctx.effective,
    dimensions: { canonical: dims.canonical, backing: dims.backing },
    readAsset: deps.readProjectAsset,
    signal,
  };
  let frameSource: {
    render(): Promise<{ canvas: HTMLCanvasElement; release(): void }>;
    dispose(): void;
  };
  let clampedTime: number;
  let totalDuration = ctx.fullMap.at(-1)?.resultEnd ?? 0;

  if (presentation) {
    const profile = resolveReviewOutputProfile(ctx.index, ctx.advanced);
    const planResult = planReviewPresentationSequence({
      settings: presentation,
      mainDuration: totalDuration,
      fragmentOffset: 0,
      includeBookends: true,
      rate: profile.rate,
    });
    if (!planResult.ok)
      throw new ReviewMaterialExportError('empty-range', 'Presentation sequence is empty.');
    totalDuration = planResult.plan.totalDurationUs / 1_000_000;
    clampedTime = Math.min(Math.max(0, material.time), totalDuration);
    assertVisualCameraAdmission(ctx, dims.backing, {
      start: 0,
      end: ctx.fullMap.at(-1)?.resultEnd ?? ctx.index.duration,
    });
    const candidate = selectPresentationCandidateAtTime(planResult, clampedTime);
    const mainTime = presentationMainSampleTime(planResult.plan, candidate);
    if (mainTime !== undefined) assertMaterialPrivacy(ctx, mainTime);
    const renderer = await deps.createPresentationRenderer({
      plan: planResult.plan,
      settings: presentation,
      renderer: 'gpu',
      maximumLeasedFrames: 1,
      main: {
        ...frameInput,
        requiredFonts:
          candidate.mapping.kind === 'main'
            ? { time: candidate.mapping.globalMainTime }
            : 'bookend',
        plannedCandidates: () => [candidate],
        fps: profile.fps,
      },
    });
    frameSource = {
      render: () => renderer.render(candidate, signal),
      dispose: () => renderer.dispose(),
    };
  } else {
    const sampled = clampFrameSampleTime(ctx.fullMap, material.time);
    assertMaterialPrivacy(ctx, sampled.sampleTime);
    clampedTime = sampled.clampedTime;
    totalDuration = sampled.totalDuration;
    assertVisualCameraAdmission(ctx, dims.backing, {
      start: Math.max(0, sampled.sampleTime - 0.05),
      end: Math.min(totalDuration, sampled.sampleTime + 0.05),
    });
    const main = await deps.createPresentationMain({
      ...frameInput,
      requiredFonts: { time: sampled.sampleTime },
      renderer: 'gpu',
      maximumLeasedFrames: 1,
      plannedMainTimes: () => [sampled.sampleTime],
      fps: ctx.index.frameRate ?? 30,
    });
    frameSource = {
      render: () => main.renderAtTime(sampled.sampleTime, signal, { output: 'canvas2d' }),
      dispose: () => main.dispose(),
    };
  }

  let pngBlob: Blob;
  try {
    signal.throwIfAborted();
    const frame = await frameSource.render();
    try {
      ctx.onProgress?.(0.75);
      pngBlob = await deps.canvasToPngBlob(frame.canvas, signal);
    } finally {
      frame.release();
    }
  } finally {
    frameSource.dispose();
  }

  signal.throwIfAborted();
  const filename = await deps.createOutputFilename({
    category: 'images',
    type: 'video-review',
    title: ctx.baseTitle,
    extension: 'png',
    suffix: `frame-${formatFilenameTime(clampedTime)}`,
  });
  signal.throwIfAborted();
  ctx.onProgress?.(1);

  return {
    file: new File([pngBlob], filename, { type: 'image/png', lastModified: createdAt }),
    dimensions: dims.backing,
    receipt: {
      videoPackets: 1,
      audioPackets: 0,
      resultDuration: 0,
      audioRanges: [],
      revision: ctx.workspace.revision,
      mediaId: null,
      filename,
      createdAt,
    },
  };
}

async function exportAudioMaterial(
  ctx: MaterialSharedContext & {
    material: Extract<MaterialExportRequest, { kind: 'audio' }>;
    audioMap: ReturnType<typeof reviewExportMedia>['audioMap'];
    peakDips: ReviewExportClipPlan['peakDips'];
  },
  deps: ReviewMaterialExportDeps
): Promise<ReviewMaterialExportResult> {
  const { signal, material } = ctx;
  const fragment =
    material.scope === 'selection'
      ? material.selection
        ? createReviewFragment({
            selection: material.selection,
            duration: ctx.index.duration,
            boundaries: ctx.index.boundaries,
            snapToKeyframes: false,
            edits: ctx.effectiveEdits,
          })
        : null
      : null;
  if (material.scope === 'selection' && !fragment)
    throw new ReviewMaterialExportError('empty-range', 'Selected range is empty after edits.');

  const includeBookends = material.scope === 'full';
  const edits = [...(fragment?.edits ?? ctx.effectiveEdits)];
  const fragmentOffset = fragment?.result.start ?? 0;
  const effectiveActions = reviewEffectiveActionVisibility(ctx.advanced);
  const sequence = ctx.document.sequence;
  const projectEvents =
    !!sequence && (requiresLayerComposition(sequence) || needsSequenceEventProjection(sequence));
  const sequenceActions =
    projectEvents &&
    resolveQuickEditEffectiveFeatures(ctx.advanced).actionAudioApplied &&
    !!ctx.advanced.actionAudio?.some(
      (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
    );
  const actionPlan = projectEvents
    ? { duration: ctx.index.duration, descriptors: [] }
    : buildReviewActionAudioPlan({
        markers: projectReviewTelemetry(
          ctx.original.telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
          ctx.index.duration,
          false,
          ctx.advanced.interactionTimeline,
          effectiveActions
        ).markers,
        settings: ctx.advanced.actionAudio ?? [],
        segments: ctx.fullMap,
        applied: resolveQuickEditEffectiveFeatures(ctx.advanced).actionAudioApplied,
      });
  const action = {
    plan: actionPlan,
    offset: fragmentOffset,
    bounds: {
      start: fragmentOffset,
      end: fragment?.result.end ?? actionPlan.duration,
    },
  };
  const recordingAudioRequest =
    !projectEvents &&
    ctx.original.historyProject &&
    ctx.original.historyProject.actionFeedback?.some(
      (group) => group.events && group.events.totalBlocks > 0
    ) &&
    resolveQuickEditEffectiveFeatures(ctx.advanced).actionAudioApplied &&
    ctx.advanced.actionAudio?.some(
      (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
    )
      ? {
          project: ctx.original.historyProject,
          source: ctx.original.source,
          edits: ctx.effectiveEdits,
          settings: ctx.advanced.actionAudio,
          applied: true,
          interactionTimeline: ctx.advanced.interactionTimeline,
          interactionEnabled: effectiveActions,
        }
      : null;
  const actionAudioPresent =
    sequenceActions ||
    !!recordingAudioRequest ||
    hasQuickEditActionAudio(
      { ...action, busGain: 1 },
      { start: 0, end: action.bounds.end - action.bounds.start }
    );

  if (
    !hasReviewProjectAudioSources({
      index: ctx.index,
      document: ctx.document,
      advanced: ctx.advanced,
      includeBookends,
      actionAudioPresent,
    })
  ) {
    throw new ReviewMaterialExportError('no-audio', 'This project has no audio sources to export.');
  }

  let recordingActionSource: RecordingProjectActionAudioSource | null = null;
  let exportAudio: ReviewExportClipPlan | undefined;
  const disposeAll = () => {
    try {
      exportAudio?.dispose?.();
    } finally {
      recordingActionSource?.dispose();
    }
  };

  try {
    if (sequenceActions && ctx.montage?.layerContext) {
      recordingActionSource = createSequenceActionAudioSource({
        context: ctx.montage.layerContext,
        duration: ctx.index.duration,
        settings: ctx.advanced.actionAudio ?? [],
        applied: true,
        interactionTimeline: ctx.advanced.interactionTimeline,
        interactionEnabled: effectiveActions,
      });
    } else if (recordingAudioRequest) {
      recordingActionSource = createReviewRecordingActionAudioSource(recordingAudioRequest);
    }

    const originalTimeline =
      ctx.audioMap && ctx.index.audioCodec
        ? { segments: ctx.audioMap, edits: ctx.effectiveEdits }
        : undefined;
    exportAudio = await buildReviewExportClipPlan(
      {
        advanced: ctx.advanced,
        ...(ctx.montage ? { sequenceAudio: ctx.montage } : {}),
        fragmentOffset,
        sourceMap: [...ctx.fullMap],
        peakDips: reviewPeakDipsInRange(ctx.peakDips, fragment?.result),
        ...(fragment && ctx.advanced.audio.normalization
          ? { window: { start: 0, end: fragment.result.end - fragmentOffset } }
          : {}),
        ...(originalTimeline ? { originalTimeline } : {}),
        signal,
        readProjectAsset: deps.readProjectAsset,
        ...(actionAudioPresent && !recordingAudioRequest && !sequenceActions ? { action } : {}),
        ...(recordingActionSource
          ? {
              recordingAction: {
                source: recordingActionSource,
                offset: fragmentOffset,
                bounds: action.bounds,
              },
            }
          : {}),
      },
      { openAudioSource: deps.openAudioSource, createActionSource: deps.createActionSource }
    );
    signal.throwIfAborted();

    const segments = buildReviewTimeMap(ctx.index.duration, edits).filter(
      (part) => part.kind !== 'cut' && part.resultEnd > part.resultStart
    );
    if (!segments.length)
      throw new ReviewMaterialExportError('empty-range', 'Selected range is empty after edits.');

    const channelChunks: Float32Array[][] = [];
    const meter =
      ctx.advanced.audio.normalization === 'tutorial-v1' ? createReviewMixMeter() : null;
    const settings = includeBookends ? ctx.effective.presentation : undefined;
    const mainDuration = segments.at(-1)!.resultEnd;
    const result =
      settings &&
      planReviewPresentationSequence({
        settings,
        mainDuration,
        fragmentOffset: 0,
        includeBookends: true,
        rate: resolveReviewOutputProfile(ctx.index, ctx.advanced).rate,
      });
    if (result && !result.ok)
      throw new ReviewMaterialExportError('empty-range', 'Presentation sequence is empty.');
    const presentation = settings && result ? { settings, plan: result.plan } : undefined;
    const resultDuration = presentation
      ? presentation.plan.totalDurationUs / 1_000_000
      : mainDuration;
    const output = await renderReviewMixPcm(
      {
        file: ctx.original.file,
        hasOriginal:
          ctx.document.sequence?.sources.some((source) => source.hasAudio) ??
          !!ctx.index.audioCodec,
        preserveSilence: true,
        edits,
        segments,
        presentation,
        clips: meter ? { ...exportAudio, masterGain: 1 } : exportAudio,
        signal,
        readProjectAsset: deps.readProjectAsset,
        onProgress: (fraction) => ctx.onProgress?.(Math.min(0.95, fraction)),
      },
      (planes) => {
        meter?.push(planes);
        for (const [channel, plane] of planes.entries()) {
          channelChunks[channel] ??= [];
          channelChunks[channel]!.push(plane);
        }
      },
      deps
    );
    signal.throwIfAborted();
    if (meter && output.rendered !== output.totalFrames)
      throw new ReviewMaterialExportError('encoding-failed', 'Incomplete review mix.');
    const channels = mergeChannelChunks(channelChunks);
    if (!channels.length || channels[0]!.length === 0)
      throw new ReviewMaterialExportError('empty-range', 'Selected range produced no audio.');
    // WAV already retains the PCM required by its encoder. Apply the measured gain in place.
    const gain = meter ? 10 ** (meter.finish().gainDb / 20) : 1;
    for (const plane of channels)
      for (let frame = 0; frame < plane.length; frame++) {
        const value = plane[frame]! * gain;
        plane[frame] = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
      }

    let wavBlob: Blob;
    try {
      wavBlob = deps.encodePcmWav(channels, MATERIAL_AUDIO_SAMPLE_RATE);
    } catch (error) {
      signal.throwIfAborted();
      throw new ReviewMaterialExportError('encoding-failed', 'Could not encode WAV audio.', {
        cause: error,
      });
    }
    signal.throwIfAborted();
    const createdAt = Date.now();
    const suffix = fragment
      ? `audio-${formatFilenameTime(fragment.result.start)}-${formatFilenameTime(fragment.result.end)}`
      : 'audio';
    const filename = await deps.createOutputFilename({
      category: 'recordings',
      type: 'video-review',
      title: ctx.baseTitle,
      extension: 'wav',
      suffix,
    });
    signal.throwIfAborted();
    ctx.onProgress?.(1);

    return {
      file: new File([wavBlob], filename, { type: 'audio/wav', lastModified: createdAt }),
      receipt: {
        videoPackets: 0,
        audioPackets: channels[0]!.length,
        resultDuration,
        audioRanges: segments.map((segment) => ({
          sourceStart: segment.sourceStart,
          sourceEnd: segment.sourceEnd,
          resultStart: segment.resultStart,
          resultEnd: segment.resultEnd,
        })),
        audioReencoded: true,
        outputAudioCodec: null,
        videoReencoded: false,
        revision: ctx.workspace.revision,
        mediaId: null,
        filename,
        createdAt,
      },
    };
  } catch (error) {
    return await cleanupReviewExportFailure(error, disposeAll);
  } finally {
    disposeAll();
  }
}

async function exportAnimationMaterial(
  ctx: MaterialSharedContext & {
    material: Extract<MaterialExportRequest, { kind: 'animation' }>;
  },
  deps: ReviewMaterialExportDeps
): Promise<ReviewMaterialExportResult> {
  const { signal, material } = ctx;
  const selection: ReviewFragmentSelection | null = material.selection
    ? material.selection
    : material.resultRange
      ? {
          kind: 'range',
          start: 0,
          end: ctx.index.duration,
          result: material.resultRange,
        }
      : null;
  if (!selection)
    throw new ReviewMaterialExportError('empty-range', 'Select a range for animation export.');

  const fragment = createReviewFragment({
    selection,
    duration: ctx.index.duration,
    boundaries: ctx.index.boundaries,
    snapToKeyframes: false,
    edits: ctx.effectiveEdits,
  });
  if (!fragment)
    throw new ReviewMaterialExportError('empty-range', 'Selected range is empty after edits.');

  assertMaterialPrivacy(ctx, fragment.result);
  const resultDuration = fragment.result.end - fragment.result.start;
  if (resultDuration <= 0)
    throw new ReviewMaterialExportError('empty-range', 'Selected range is empty after edits.');
  if (resultDuration > MATERIAL_ANIMATION_MAX_DURATION_SECONDS + 1e-6)
    throw new ReviewMaterialExportError(
      'duration-limit',
      `Animation duration exceeds the ${MATERIAL_ANIMATION_MAX_DURATION_SECONDS}-second limit.`
    );

  const sourceSize = ctx.montage?.canvas ?? {
    width: ctx.index.width ?? ctx.workspace.source.width,
    height: ctx.index.height ?? ctx.workspace.source.height,
  };
  const dims = resolveMaterialAnimationDimensions(sourceSize, ctx.effective, material.resolution);
  if (!dims.supported) throw new QuickEditExportUnavailable(['canvas-size']);

  assertVisualCameraAdmission(ctx, dims.backing, fragment.result);
  const decorations = await resolveVisualDecorations(ctx);
  signal.throwIfAborted();

  const fps = material.fps;
  const frameCount = Math.max(1, Math.round(resultDuration * fps));
  const epsilon = Math.min(1e-4, resultDuration / 4);
  const timestamps = Array.from({ length: frameCount }, (_, index) =>
    Math.min(index / fps, Math.max(0, resultDuration - epsilon))
  );
  const fragmentOffset = fragment.result.start;

  const main = await deps.createPresentationMain({
    requiredFonts: 'range',
    renderer: 'gpu',
    preparedScene: true,
    maximumLeasedFrames: 1,
    transitionFrameRetention: 'transition',
    validateTransitionEndpoints: true,
    plannedMainTimes: () => timestamps,
    ...(ctx.montage ? { montage: ctx.montage } : {}),
    file: ctx.original.file,
    index: ctx.index,
    edits: fragment.edits,
    ...(fragment.edits.some((edit) => edit.kind === 'transition')
      ? { transitionFragment: { edits: ctx.effectiveEdits, offset: fragmentOffset } }
      : {}),
    captionTimeMap: ctx.fullMap,
    ...(ctx.workspace.effectSnapshots ? { effectSnapshots: ctx.workspace.effectSnapshots } : {}),
    ...(ctx.recordingHistory ? { recordingHistory: ctx.recordingHistory } : {}),
    ...decorations,
    comments: [],
    fragmentOffset,
    fps,
    effective: ctx.effective,
    dimensions: { canonical: dims.canonical, backing: dims.backing },
    readAsset: deps.readProjectAsset,
    signal,
  });

  let scratch: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null = null;
  try {
    signal.throwIfAborted();
    let encoder: ReturnType<typeof createAnimationEncoder>;
    try {
      encoder = deps.createAnimationEncoder(
        material.format,
        dims.backing.width,
        dims.backing.height,
        fps,
        signal
      );
    } catch (error) {
      signal.throwIfAborted();
      throw new ReviewMaterialExportError('encoding-failed', 'Could not initialize encoder.', {
        cause: error,
      });
    }

    for (let i = 0; i < timestamps.length; i++) {
      signal.throwIfAborted();
      const frame = await main.renderAtTime(timestamps[i]!, signal, { output: 'canvas2d' });
      try {
        const read = readCanvasImageData(frame, scratch);
        scratch = read.scratch;
        try {
          await encoder.add(read.imageData);
        } catch (error) {
          signal.throwIfAborted();
          throw new ReviewMaterialExportError('encoding-failed', 'Could not encode frame.', {
            cause: error,
          });
        }
      } finally {
        frame.release();
      }
      ctx.onProgress?.((i + 1) / (timestamps.length + 1));
    }

    signal.throwIfAborted();
    let blob: Blob;
    try {
      blob = encoder.finish();
    } catch (error) {
      signal.throwIfAborted();
      throw new ReviewMaterialExportError('encoding-failed', 'Could not finish encoding.', {
        cause: error,
      });
    }
    signal.throwIfAborted();
    const createdAt = Date.now();
    const mimeType = material.format === 'gif' ? 'image/gif' : 'image/webp';
    const filename = await deps.createOutputFilename({
      category: 'recordings',
      type: 'video-review',
      title: ctx.baseTitle,
      extension: material.format,
      suffix: `animation-${formatFilenameTime(fragment.result.start)}-${formatFilenameTime(fragment.result.end)}`,
    });
    signal.throwIfAborted();
    ctx.onProgress?.(1);

    return {
      file: new File([blob], filename, { type: mimeType, lastModified: createdAt }),
      dimensions: dims.backing,
      receipt: {
        videoPackets: timestamps.length,
        audioPackets: 0,
        resultDuration,
        audioRanges: [],
        audioReencoded: false,
        outputAudioCodec: null,
        videoReencoded: true,
        revision: ctx.workspace.revision,
        mediaId: null,
        filename,
        createdAt,
      },
    };
  } finally {
    if (scratch) {
      scratch.canvas.width = 0;
      scratch.canvas.height = 0;
      scratch = null;
    }
    main.dispose();
  }
}
