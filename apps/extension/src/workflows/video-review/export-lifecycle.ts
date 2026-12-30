import {
  createReviewMixMeter,
  type ReviewMixMeasurement,
} from '../../features/video/audio/loudness';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import type { RenderIntent } from '@sniptale/runtime-contracts/video/render-jobs';
import { isRampWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { planReviewRender, requireBrowserRender } from './render-planner';
import { reviewMixKey, type ReviewMixCache } from './mix-cache';
import { renderReviewMixPcm } from './mix-render';
import { reviewOutputPeakDips, reviewPeakDipsInRange, shiftReviewPeakDips } from './mix-peaks';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import type { ReviewOriginal } from './original-source';
import type { ReviewDocument } from '../../features/video/review/types';
import { includedDocument } from '../../features/video/review/montage/scene-edit';
import { layerContent } from '../../features/video/review/montage/layer-content';
import {
  canvasEvents,
  needsSequenceEventProjection,
} from '../../features/video/review/montage/events';
import { requiresLayerComposition } from '../../features/video/review/montage/materials';
import { createSequenceActionAudioSource } from './sequence-action-audio';
import { sequenceHistory } from './sequence-events';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { sequenceOutput, sequenceBoundaries } from '../../features/video/review/montage/output';
import { prepareSequenceExecution, type ReviewSequenceExecution } from './sequence-frames';
import { effectiveSequence } from '../../features/video/review/montage/output';
import {
  createReviewSequenceMedia,
  isUnavailableSequenceMedia,
  type ReviewSequenceMediaView,
  type ReviewSequenceMedia,
} from './sequence-media';
import { inspectReviewMedia } from './media-index';
import { hasReviewAudioProcessing } from './audio-clip-processing';
import {
  createReviewRecordingRenderSource,
  type ReviewRecordingRenderSource,
} from './recording-render';
import {
  createReviewRecordingActionAudioSource,
  type RecordingProjectActionAudioSource,
} from './recording-action-audio';
import {
  openReviewAudioClipSource,
  decodeReviewAudioClipBuffer,
  type ReviewAudioClipInput,
} from './audio-clip-source';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  createReviewActionAudioSource,
  admitReviewActionAudioPlan,
  type ReviewActionAudioSource,
} from './action-audio-source';
import {
  buildReviewActionAudioPlan,
  ReviewActionAudioUnavailable,
} from '../../features/video/review/action-audio';
import { scheduleReviewKeys } from '../../features/video/review/key-animation';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { scheduleReviewClicks } from '../../features/video/review/click-animation';
import { createExportTimeHistory } from '../../composition/persistence/export-time-history';
import {
  createExportTimeCalibration,
  createExportTimeProfile,
} from '../../features/video/project/export/time-calibration';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import { summarizeRecordingMetadata } from '../../features/media-hub/recording-metadata';
import { createOutputFilename } from '../file-naming/index';
import { configuredReviewExportPlan } from './export-configuration';
import { resolveReviewOutputProfile } from './render-settings';
import { resolveReviewCameraConflicts } from '../../features/video/review/advanced/scene';
import type { ReviewRenderSettings } from './media-index';
import {
  assertAssetWriteAdmission,
  createSeekableAssetObjectWriter,
  readAssetFile,
  releaseAssetReadyProtection,
} from '../../composition/persistence/assets';
import { initDB } from '../../composition/persistence/infrastructure/indexed-db/core';
import {
  runWithPersistenceMutationTransition,
  type PersistenceMutationTransitionPermit,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import type {
  VideoWorkspaceOpening,
  VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import {
  buildReviewAudioTimeMap,
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
} from '../../features/video/review/timeline';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  buildQuickEditAudioPlan,
  quickEditAudioSourceKey,
  hasQuickEditActionAudio,
  type QuickEditActionAudioSchedule,
} from '../../features/video/review/advanced/audio-plan';
import type { ReviewExportClipPlan, ReviewSequenceAudio } from './audio-render';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveState,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import { hasUsableRecordedCursorTrack } from '../../features/video/review/advanced/cursor-appearance';
import { saveRecordingsBatchSafely } from '../media-hub/store';
import { resolveReviewAssetBytes } from './asset-bytes';
import { loadVideoReviewSource, sequenceVideoSource } from './source';
import { sameReviewValue } from '../../features/video/review/history-value';
import { writeReviewPackets, type ReviewPacketReceipt } from './packet-export';
import { writeReviewFrames } from './render-export';
import { planReviewExportTime } from './time-estimate-plan';
import { collectReviewAssetReferences } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  beginReviewExportCheckpoint,
  reviewExportCheckpointKey,
  withReviewExportCheckpoint,
  withReviewCheckpointFallback,
  type ReviewExportCheckpointIdentity,
} from './export-checkpoints';
import type { ReviewMediaIndex } from './media-index';
import { encodeReviewProvenance } from '../../features/video/review/provenance';
import { QuickEditExportUnavailable } from './export-unavailable';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import {
  createReviewExportDiagnostics,
  cleanupReviewExportFailure,
  type ReviewExportDiagnostics,
} from './export-diagnostics';

export { QuickEditExportUnavailable };

export type { ReviewExportClipPlan } from './audio-render';

export interface ReviewExportReceipt extends ReviewPacketReceipt {
  revision: number;
  mediaId: string | null;
  filename: string;
  createdAt: number;
}

const persistence = {
  assertAssetWriteAdmission,
  createSeekableAssetObjectWriter,
  initDB,
  readAssetFile,
  releaseAssetReadyProtection,
  saveRecordingsBatchSafely,
  loadVideoReviewSource,
  writeReviewPackets,
  writeReviewFrames,
  readProjectAsset: resolveReviewAssetBytes,
  openAudioSource: openReviewAudioClipSource,
  createActionSource: (signal: AbortSignal) =>
    createReviewActionAudioSource({
      signal,
      getURL: runtimeInfo.getURL,
      fetch: (url, init) => fetch(url, init),
      decode: decodeReviewAudioClipBuffer,
    }),
};

type ReviewExportDependencies = typeof persistence & {
  runWithPersistenceMutationTransition?: typeof runWithPersistenceMutationTransition;
};

async function readSequenceAudioBlob(
  sequenceAudio: ReviewSequenceAudio | undefined,
  sourceId: string,
  signal: AbortSignal
) {
  try {
    return (await sequenceAudio?.media.read(sourceId, signal))?.file;
  } catch (error) {
    signal.throwIfAborted();
    if (isUnavailableSequenceMedia(error)) throw new QuickEditExportUnavailable(['asset-missing']);
    throw error;
  }
}

/**
 * Builds the applied external-audio mix plan and opens bounded native PCM readers
 * once per asset; a missing asset blocks the export with a user-visible reason instead of
 * silently dropping the lane.
 */
export async function buildReviewExportClipPlan(
  args: {
    advanced: QuickEditAdvancedState;
    sequenceAudio?: ReviewSequenceAudio;
    fragmentOffset: number;
    /** Validated on the full main clock, before the fragment offset. */
    peakDips?: ReviewExportClipPlan['peakDips'];
    sourceMap?: ReturnType<typeof buildReviewTimeMap>;
    originalTimeline?: Omit<NonNullable<ReviewExportClipPlan['originalTimeline']>, 'offset'>;
    signal: AbortSignal;
    readProjectAsset: (assetId: string) => Promise<Blob | null>;
    /** Main-output interval required by an unpublished preview; null excludes all main clips. */
    window?: { start: number; end: number } | null;
    action?: Omit<QuickEditActionAudioSchedule, 'busGain'>;
    recordingAction?: Omit<NonNullable<ReviewExportClipPlan['recordingAction']>, 'busGain'>;
  },
  deps: {
    openAudioSource: typeof openReviewAudioClipSource;
    createActionSource?: (signal: AbortSignal) => ReviewActionAudioSource<AudioBuffer>;
  } = {
    openAudioSource: openReviewAudioClipSource,
    createActionSource: persistence.createActionSource,
  }
): Promise<ReviewExportClipPlan> {
  const sequence = args.sequenceAudio?.sequence;
  const effective = resolveQuickEditEffectiveState(args.advanced, undefined, sequence);
  const originalSegments = sequence
    ? undefined
    : (args.originalTimeline?.segments ?? args.sourceMap);
  if (
    !sequence &&
    hasReviewAudioProcessing(effective.originalAudio.audioProcessing) &&
    !originalSegments
  )
    throw new Error('Processed original audio requires its full source map.');
  const entries = [
    ...(sequence ? createSequenceAudioPlan(sequence, effective.sequenceMix).entries() : []),
    ...buildQuickEditAudioPlan(effective),
  ]
    .map((entry) => ({
      ...entry,
      timelineStart: entry.timelineStart - args.fragmentOffset,
    }))
    .filter(
      (entry) =>
        args.window === undefined ||
        (args.window !== null &&
          entry.volume > 0 &&
          entry.timelineStart < args.window.end &&
          entry.timelineStart + entry.duration > args.window.start)
    );
  const buffers = new Map<string, ReviewAudioClipInput>();
  let action: QuickEditActionAudioSchedule | undefined;
  let recordingAction: ReviewExportClipPlan['recordingAction'];
  let actionSource: ReviewActionAudioSource<AudioBuffer> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    actionSource?.dispose();
    for (const source of buffers.values()) if ('dispose' in source) source.dispose();
  };
  try {
    args.signal.throwIfAborted();
    if ((args.action || args.recordingAction) && args.window !== null) {
      const admission = args.recordingAction
        ? await args.recordingAction.source.admit(args.signal)
        : await admitReviewActionAudioPlan(args.action!.plan, args.signal);
      args.signal.throwIfAborted();
      if (args.recordingAction)
        recordingAction = { ...args.recordingAction, busGain: admission.busGain };
      else action = { ...args.action!, busGain: admission.busGain };
      actionSource = (deps.createActionSource ?? persistence.createActionSource)(args.signal);
      for (const sampleId of admission.sampleIds) {
        args.signal.throwIfAborted();
        const buffer = await actionSource.read(sampleId);
        args.signal.throwIfAborted();
        buffers.set(quickEditAudioSourceKey({ kind: 'bundled', sampleId }), buffer);
      }
    }
    for (const source of new Map(
      entries.map((entry) => [quickEditAudioSourceKey(entry.source), entry.source])
    ).values()) {
      args.signal.throwIfAborted();
      if (source.kind === 'bundled')
        throw new Error('Bundled source requires action audio admission.');
      const blob =
        source.kind === 'sequence'
          ? await readSequenceAudioBlob(args.sequenceAudio, source.sourceId, args.signal)
          : await (async () => {
              try {
                return await args.readProjectAsset(source.assetId);
              } catch (error) {
                args.signal.throwIfAborted();
                throw error;
              }
            })();
      args.signal.throwIfAborted();
      if (!blob) throw new QuickEditExportUnavailable(['asset-missing']);
      let opened: ReviewAudioClipInput;
      try {
        opened = await deps.openAudioSource(blob, args.signal);
      } catch {
        args.signal.throwIfAborted();
        throw new QuickEditExportUnavailable(['asset-missing']);
      }
      buffers.set(quickEditAudioSourceKey(source), opened);
      args.signal.throwIfAborted();
    }
    args.signal.throwIfAborted();
    return {
      dispose,
      entries,
      buffers,
      ...(args.peakDips
        ? { peakDips: shiftReviewPeakDips(args.peakDips, args.fragmentOffset) }
        : {}),
      ...(action ? { action } : {}),
      ...(recordingAction ? { recordingAction } : {}),
      ...(hasReviewAudioProcessing(effective.originalAudio.audioProcessing) &&
      effective.originalAudio.audioProcessing &&
      originalSegments
        ? {
            originalProcessing: {
              configuration: structuredClone(effective.originalAudio.audioProcessing),
              segments: structuredClone(originalSegments),
            },
          }
        : {}),
      ...(!sequence && args.originalTimeline
        ? { originalTimeline: { ...args.originalTimeline, offset: args.fragmentOffset } }
        : {}),
      ...(sequence ? { sequenceMix: true } : {}),
      originalVolume: sequence ? 0 : effective.originalAudio.volume,
      ...(!sequence && effective.originalAudio.ranges
        ? { originalRanges: effective.originalAudio.ranges }
        : {}),
      originalMuted: !!sequence || effective.originalAudio.muted,
    };
  } catch (error) {
    const primary =
      error instanceof ReviewActionAudioUnavailable
        ? new QuickEditExportUnavailable([
            error.reason === 'voice-limit' ? 'action-audio-limit' : 'action-audio-resource',
          ])
        : error;
    return await cleanupReviewExportFailure(primary, dispose);
  }
}

/** Timing history observes renderer success, independently of the publication transaction. */
function createReviewExportTiming(
  outputProfile: ReturnType<typeof resolveReviewOutputProfile>,
  index: ReviewMediaIndex,
  advanced: QuickEditAdvancedState,
  renderSettings: ReviewRenderSettings | undefined,
  rendering: boolean,
  signal: AbortSignal,
  report: ((estimate: VideoProjectExportTimeEstimate | null) => void) | undefined
) {
  const calibration = createExportTimeCalibration();
  let reusedCheckpoint = false;
  const history = createExportTimeHistory();
  const effective = resolveQuickEditEffectiveState(advanced);
  const work = rendering
    ? planReviewExportTime({
        duration: advanced.focusTimeline?.at(-1)?.resultEnd ?? index.duration,
        fragmentOffset: 0,
        zoomRegions: effective.zoomRegions,
        transitions: [],
        webcam: !!effective.webcam,
        annotationEffects: effective.annotationEffects,
      })
    : [];
  const profile = createExportTimeProfile({
    editor: 'review',
    route: rendering ? 'render' : 'copy',
    container: outputProfile.format,
    codec: rendering ? (outputProfile.codec ?? index.videoCodec) : index.videoCodec,
    width: outputProfile.width,
    height: outputProfile.height,
    fps: outputProfile.fps,
    quality: renderSettings?.quality ?? 'HIGH',
    detailEnhancement: renderSettings?.detailEnhancement,
    complexity: Math.max(1, ...work.map((interval) => interval.cost)),
    ...(rendering ? { estimatorRevision: 2 as const } : {}),
  });
  void history
    .read(profile, signal)
    .then((ratios) => {
      if (!signal.aborted) calibration.setHistory(ratios);
    })
    .catch(() => undefined);
  return {
    onTimeEstimate: (raw: VideoProjectExportTimeEstimate | null) =>
      report?.(calibration.estimate(raw)),
    onCheckpointReuse: () => {
      reusedCheckpoint = true;
    },
    finish: () => {
      if (!reusedCheckpoint)
        void history.record(profile, calibration.finish(), signal).catch(() => undefined);
    },
  };
}

type Command = Extract<EditingRequest, { type: 'export.start' }>;
type ReviewExportInput = {
  render?: RenderIntent;
  command?: Pick<Command, 'version' | 'requestId' | 'container' | 'settings' | 'verify'> & {
    key: string;
  };
  mixCache?: ReviewMixCache | undefined;
  /** The physical file inspected by the caller can differ from the workspace's first source. */
  indexAssetId?: string | undefined;
  snapshot: VideoWorkspaceSnapshot;
  pendingOriginal?: NonNullable<VideoWorkspaceOpening['original']>;
  renderSettings?: ReviewRenderSettings;
  index: ReviewMediaIndex;
  signal: AbortSignal;
  destination?: 'gallery' | 'download' | 'preview';
  diagnostics?: ReviewExportDiagnostics;
  selection?: ReviewFragmentSelection;
  onProgress?(fraction: number): void;
  onTimeEstimate?(estimate: VideoProjectExportTimeEstimate | null): void;
  onPublishing?(): void;
};

/** Full export and advisory pixel probes consume the same projected authored clocks. */
export function reviewExportTimeline(
  document: ReturnType<typeof replayReviewHistory>,
  ui: QuickEditAdvancedState['ui'],
  duration: number
) {
  if (document.sequence)
    duration = sequenceDuration(
      effectiveSequence(document.sequence, ui.mode),
      document.advancedContent.audio
    );
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, ui.mode);
  const fullMap = buildReviewTimeMap(duration, effectiveEdits);
  const audioMap = buildReviewAudioTimeMap(duration, effectiveEdits, fullMap);
  const advanced = {
    ui,
    ...projectSequenceVisuals(document.sequence, document.advancedContent),
    focusTimeline: fullMap,
    ...(document.advancedContent.webcam
      ? { cameraTimeline: buildReviewCameraTimeMap(duration, document.edits) }
      : {}),
    ...(audioMap ? { audioTimeline: audioMap } : {}),
  };
  return { effectiveEdits, fullMap, audioMap, advanced };
}

type MixSource = Pick<
  Awaited<ReturnType<typeof loadVideoReviewSource>>,
  'telemetry' | 'source' | 'historyProject' | 'sequenceSource'
> & {
  file: ReviewOriginal;
  sequenceMedia?: Pick<ReviewSequenceMedia, 'bind'>;
};

type MixInput = Pick<
  ReviewExportInput,
  | 'mixCache'
  | 'snapshot'
  | 'index'
  | 'indexAssetId'
  | 'renderSettings'
  | 'selection'
  | 'signal'
  | 'onProgress'
> & {
  resource: MixSource;
  document?: ReviewDocument;
  /** WAV excerpts keep the requested sample boundaries and the main mix's channel layout. */
  audioOnly?: boolean | undefined;
};

/** Project full exports onto included scenes. Explicit ranges stay on the editor timeline. */
export function projectReviewExportDocument(
  workspace: VideoWorkspaceSnapshot['workspace'],
  options: { document?: ReviewDocument | undefined; hasSelection: boolean; includeAudio: boolean }
) {
  const originalDocument =
    options.document ??
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
  const peakDips = options.includeAudio
    ? reviewOutputPeakDips(originalDocument, workspace.advanced.ui, options.hasSelection)
    : undefined;
  const authored =
    options.hasSelection || workspace.advanced.ui.mode !== 'advanced'
      ? originalDocument
      : includedDocument(originalDocument);
  // Content flows through history ops; ui chrome stays with the whole-state record.
  const sequence =
    authored.sequence && effectiveSequence(authored.sequence, workspace.advanced.ui.mode);
  const document =
    sequence && sequence !== authored.sequence ? { ...authored, sequence } : authored;
  const exportSource = sequence && sequenceVideoSource(sequence);
  if (sequence && (!exportSource || !sequenceDuration(sequence, document.advancedContent.audio)))
    return null;

  return { document, exportSource, peakDips };
}

function exportDocument(args: Pick<MixInput, 'snapshot' | 'document' | 'selection'>) {
  const projection = projectReviewExportDocument(args.snapshot.workspace, {
    document: args.document,
    hasSelection: !!args.selection,
    includeAudio: true,
  });
  if (!projection) throw new Error('Empty sequence.');
  return projection;
}

/** Match the physical source index to the composed canvas and output clock. */
export function reviewExportMedia(
  workspace: VideoWorkspaceSnapshot['workspace'],
  document: ReviewDocument,
  sequenceSource: MixSource['sequenceSource'],
  physical: ReviewMediaIndex
) {
  const { sequence } = document;
  const output =
    sequence && sequenceOutput(sequence, physical.boundaries, document.advancedContent.audio);
  const index: ReviewMediaIndex =
    sequence && output && sequenceSource
      ? {
          ...physical,
          duration: output.duration,
          width: workspace.source.width,
          height: workspace.source.height,
          boundaries: sequenceBoundaries(sequence, sequenceSource.id, physical.boundaries),
        }
      : physical;
  return {
    index,
    output,
    ...reviewExportTimeline(document, workspace.advanced.ui, index.duration),
  };
}

/** Both measurement and publication project the authored audio against the same result clock. */
function projectReviewMix(
  args: Pick<ReviewExportInput, 'selection' | 'renderSettings'>,
  workspace: VideoWorkspaceSnapshot['workspace'],
  projection: ReturnType<typeof exportDocument>,
  original: MixSource,
  physical: ReviewMediaIndex,
  audioOnly = false
) {
  const { document } = projection;
  const { sequence } = document;
  const { index, output, effectiveEdits, fullMap, audioMap, advanced } = reviewExportMedia(
    workspace,
    document,
    original.sequenceSource,
    physical
  );
  const canvasChanged =
    !!sequence &&
    (original.source.width !== workspace.source.width ||
      original.source.height !== workspace.source.height);
  const fragment = args.selection
    ? createReviewFragment({
        selection: args.selection,
        duration: index.duration,
        boundaries: index.boundaries,
        snapToKeyframes:
          !audioOnly && advanced.ui.mode !== 'advanced' && (!sequence || !!output?.native),
        edits: effectiveEdits,
      })
    : null;
  if (args.selection && !fragment) throw new Error('Expected a nonempty fragment.');
  const peakDips = reviewPeakDipsInRange(projection.peakDips, fragment?.result);
  const includeBookends = !fragment;
  const edits = [...(fragment?.edits ?? effectiveEdits)];
  const renderSettings = advanced.ui.mode === 'advanced' ? args.renderSettings : undefined;
  const originalTimeline =
    audioMap && index.audioCodec ? { segments: audioMap, edits: effectiveEdits } : undefined;
  const effectiveActions = reviewEffectiveActionVisibility(advanced);
  const projectEvents =
    !!sequence && (requiresLayerComposition(sequence) || needsSequenceEventProjection(sequence));
  const sequenceActions =
    projectEvents &&
    resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied &&
    !!advanced.actionAudio?.some(
      (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
    );
  const actionPlan = projectEvents
    ? { duration: index.duration, descriptors: [] }
    : buildReviewActionAudioPlan({
        markers: projectReviewTelemetry(
          original.telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
          index.duration,
          false,
          advanced.interactionTimeline,
          effectiveActions
        ).markers,
        settings: advanced.actionAudio ?? [],
        segments: fullMap,
        applied: resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied,
      });
  const fragmentOffset = fragment?.result.start ?? 0;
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
    original.historyProject &&
    original.historyProject.actionFeedback?.some(
      (group) => group.events && group.events.totalBlocks > 0
    ) &&
    resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied &&
    advanced.actionAudio?.some(
      (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
    )
      ? {
          project: original.historyProject,
          source: original.source,
          edits: effectiveEdits,
          settings: advanced.actionAudio,
          applied: true,
          interactionTimeline: advanced.interactionTimeline,
          interactionEnabled: effectiveActions,
        }
      : null;
  const actionAudioPresent =
    sequenceActions ||
    !!recordingAudioRequest ||
    hasQuickEditActionAudio(
      { ...action, busGain: 1 },
      {
        start: 0,
        end: action.bounds.end - action.bounds.start,
      }
    );
  const planning = {
    includeBookends,
    outputRange: fragment?.result,
    privacyTimeline: fragment ? { duration: index.duration, edits: effectiveEdits } : undefined,
    recordingHistory: !!original.historyProject,
    recordedCursorAvailable: projectEvents || hasUsableRecordedCursorTrack(original.telemetry),
    index,
    renderSettings,
    document: { ...document, edits },
    advanced,
    originalAudioTimelineIndependent: originalTimeline !== undefined,
    videoCopyBoundaries: physical.boundaries,
    sequenceCanvasChanged: canvasChanged,
    sequenceFragment: !!fragment && !audioOnly && !effectiveEdits.length,
    peakReductionApplied: !!peakDips?.length,
    actionAudioPresent,
  };
  const plan = configuredReviewExportPlan(planning);
  return {
    planning,
    workspace,
    index,
    physical,
    montage: undefined as ReviewSequenceExecution | undefined,
    document,
    advanced,
    fragment,
    includeBookends,
    audioOnly,
    peakDips,
    effectiveEdits,
    edits,
    renderSettings,
    plan,
    fragmentOffset,
    fullMap,
    originalTimeline,
    action: actionAudioPresent && !recordingAudioRequest && !sequenceActions ? action : undefined,
    sequenceActions,
    recordingAudioRequest,
    actionBounds: action.bounds,
  };
}

function commandSettings({
  container,
  settings,
}: NonNullable<ReviewExportInput['command']>): ReviewRenderSettings {
  const result: ReviewRenderSettings = { frameRate: settings?.frameRate ?? 0 };
  if (container) result.format = container;
  if (settings?.quality) result.quality = settings.quality;
  if (settings?.resolution) result.resolution = settings.resolution;
  if (settings?.detailEnhancement) result.detailEnhancement = settings.detailEnhancement;
  if (settings?.frameRateMode) result.frameRateMode = settings.frameRateMode;
  return result;
}

/** Reopen the projected source and verify its lifetime before inspecting another asset. */
export async function loadReviewExportSource(
  workspace: VideoWorkspaceSnapshot['workspace'],
  exportSource: ReturnType<typeof sequenceVideoSource>,
  args: Pick<ReviewExportInput, 'signal' | 'pendingOriginal' | 'index' | 'indexAssetId'>,
  deps: {
    loadVideoReviewSource: typeof loadVideoReviewSource;
    inspectReviewMedia: typeof inspectReviewMedia;
  }
) {
  const { signal } = args;
  const original = exportSource
    ? await deps.loadVideoReviewSource(
        workspace.aggregateId,
        signal,
        args.pendingOriginal?.mediaId,
        !args.pendingOriginal,
        { exportSource }
      )
    : args.pendingOriginal
      ? await deps.loadVideoReviewSource(
          workspace.aggregateId,
          signal,
          args.pendingOriginal.mediaId
        )
      : await deps.loadVideoReviewSource(workspace.aggregateId, signal);
  signal.throwIfAborted();
  if (
    (exportSource && !sameReviewValue(original.sequenceSource, exportSource)) ||
    original.snapshot.workspace.sourceAssetId !== workspace.sourceAssetId ||
    original.snapshot.workspace.revision !== workspace.revision ||
    original.original?.mediaId !== args.pendingOriginal?.mediaId ||
    original.original?.createdAt !== args.pendingOriginal?.createdAt ||
    original.original?.generation !== args.pendingOriginal?.generation ||
    (!args.pendingOriginal && original.snapshot.workspace.generation !== workspace.generation) ||
    (!original.sequenceSource && original.source.duration !== args.index.duration)
  )
    throw new Error('Review source or committed revision changed.');
  const physical =
    original.sequenceSource && original.sequenceSource.assetId !== args.indexAssetId
      ? await deps.inspectReviewMedia(original.file, signal)
      : args.index;
  return { original, physical };
}

async function prepareReviewExport(args: ReviewExportInput, deps: typeof persistence) {
  const { signal } = args;
  const snapshot = structuredClone(args.snapshot);
  const workspace = snapshot.workspace;
  signal.throwIfAborted();
  const projection = exportDocument({
    snapshot,
    ...(args.selection ? { selection: args.selection } : {}),
  });
  const sourceRamp = projection.document.edits.some((edit) => edit.kind === 'speed' && edit.ramp);
  if (sourceRamp && !isRampWorkspace(workspace)) throw new Error('unsupported');
  const { original, physical } = await loadReviewExportSource(
    workspace,
    projection.exportSource,
    args,
    {
      loadVideoReviewSource: deps.loadVideoReviewSource,
      inspectReviewMedia,
    }
  );
  signal.throwIfAborted();
  const prepared = projectReviewMix(args, workspace, projection, original, physical);
  if (args.render) {
    const command = args.command;
    const requested = command ? commandSettings(command) : prepared.renderSettings;
    const selected = await planReviewRender({
      ...prepared.planning,
      renderSettings: requested,
      fragmentOffset: prepared.fragmentOffset,
      render: args.render,
      signal,
    });
    prepared.index = selected.index;
    prepared.renderSettings = selected.renderSettings;
    prepared.plan = selected.plan;
  }
  const { plan, index, advanced, fragment, fragmentOffset, fullMap, renderSettings } = prepared;
  if (
    (args.selection || args.destination === 'preview') &&
    (!fragment || (args.destination !== 'download' && args.destination !== 'preview'))
  )
    throw new Error('A nonempty fragment requires a temporary download or preview.');
  if (plan.kind === 'unavailable') throw new QuickEditExportUnavailable(plan.reasons);
  const outputProfile = resolveReviewOutputProfile(
    {
      ...index,
      width: index.width ?? workspace.source.width,
      height: index.height ?? workspace.source.height,
    },
    advanced,
    renderSettings,
    plan.video
  );
  const effective = resolveQuickEditEffectiveState(advanced, {
    facts: original.telemetry,
    source: original.source,
  });
  const cameraConflicts = resolveReviewCameraConflicts(
    effective.zoomRegions,
    {
      source: original.source,
      background: effective.background,
      canvas: effective.canvas,
      windowHeader: effective.windowHeader,
      output: { width: outputProfile.width, height: outputProfile.height },
    },
    {
      start: fragmentOffset,
      end: fragment?.result.end ?? fullMap.at(-1)?.resultEnd ?? index.duration,
    }
  );
  if (cameraConflicts.length && !(original.historyProject && original.telemetry))
    throw new QuickEditExportUnavailable(['camera-follow'], [], cameraConflicts);
  return { ...prepared, original, outputProfile, plan, sourceRamp };
}

type PreparedMix = ReturnType<typeof projectReviewMix>;
type PreparedReviewExport = Awaited<ReturnType<typeof prepareReviewExport>>;

async function openMixClips(
  prepared: PreparedMix,
  signal: AbortSignal,
  deps: typeof persistence,
  analysis = false
) {
  const { advanced, fragmentOffset, montage, fragment } = prepared;
  let source: RecordingProjectActionAudioSource | null = null;
  if (prepared.sequenceActions && montage?.layerContext)
    source = createSequenceActionAudioSource({
      context: montage.layerContext,
      duration: prepared.index.duration,
      settings: advanced.actionAudio ?? [],
      applied: true,
      interactionTimeline: advanced.interactionTimeline,
      interactionEnabled: reviewEffectiveActionVisibility(advanced),
    });
  else if (prepared.recordingAudioRequest)
    source = createReviewRecordingActionAudioSource(prepared.recordingAudioRequest);
  try {
    const clips = await buildReviewExportClipPlan(
      {
        advanced,
        ...(montage ? { sequenceAudio: montage } : {}),
        fragmentOffset,
        sourceMap: prepared.fullMap,
        peakDips: prepared.peakDips,
        ...(prepared.originalTimeline ? { originalTimeline: prepared.originalTimeline } : {}),
        signal,
        readProjectAsset: deps.readProjectAsset,
        ...(fragment && (analysis || advanced.audio.normalization)
          ? { window: { start: 0, end: fragment.result.end - fragmentOffset } }
          : {}),
        ...(prepared.action ? { action: prepared.action } : {}),
        ...(source
          ? {
              recordingAction: {
                source,
                offset: fragmentOffset,
                bounds: prepared.actionBounds,
              },
            }
          : {}),
      },
      { openAudioSource: deps.openAudioSource, createActionSource: deps.createActionSource }
    );
    if (!source) return clips;
    return {
      ...clips,
      dispose() {
        try {
          clips.dispose?.();
        } finally {
          source?.dispose();
        }
      },
    };
  } catch (error) {
    return await cleanupReviewExportFailure(error, () => source?.dispose());
  }
}

function mixSegments(prepared: PreparedMix) {
  // Packet export cuts a native sequence on the physical file's clock.
  const { audioOnly, plan, index, physical, edits } = prepared;
  const map =
    !audioOnly && plan.kind === 'ready' && plan.packetEdits
      ? buildReviewTimeMap(physical.duration, plan.packetEdits)
      : buildReviewTimeMap(index.duration, edits);
  return map.filter((part) => part.kind !== 'cut' && part.resultEnd > part.resultStart);
}

function presentationMix({ includeBookends, audioOnly, plan, advanced }: PreparedMix) {
  return includeBookends || (!audioOnly && plan.kind === 'ready' && plan.video === 'render')
    ? resolveQuickEditEffectiveState(advanced).presentation
    : undefined;
}

function mixSources({ document, index, advanced }: PreparedMix) {
  const { voiceover, music } = resolveQuickEditEffectiveState(
    advanced,
    undefined,
    document.sequence
  );
  return {
    hasOriginal: document.sequence?.sources.some((source) => source.hasAudio) ?? !!index.audioCodec,
    preserveSilence: !!(voiceover.length || music.length),
  };
}

async function measurePreparedMix(
  prepared: PreparedMix,
  file: ReviewOriginal,
  clips: ReviewExportClipPlan,
  signal: AbortSignal,
  readProjectAsset: typeof resolveReviewAssetBytes,
  onProgress?: (fraction: number) => void
): Promise<ReviewMixMeasurement> {
  const { advanced, includeBookends, index, fragmentOffset, edits } = prepared;
  const segments = mixSegments(prepared);
  const settings = presentationMix(prepared);
  const timing =
    settings &&
    planReviewPresentationSequence({
      settings,
      mainDuration: segments.at(-1)?.resultEnd ?? 0,
      fragmentOffset,
      includeBookends,
      rate: resolveReviewOutputProfile(index, advanced, prepared.renderSettings).rate,
    });
  if (timing && !timing.ok) throw new Error('Invalid review presentation timing.');
  const meter = createReviewMixMeter({ collectPeaks: includeBookends });
  const output = await renderReviewMixPcm(
    {
      file,
      clips: { ...clips, masterGain: 1 },
      ...mixSources(prepared),
      segments,
      edits,
      presentation: settings && timing ? { settings, plan: timing.plan } : undefined,
      signal,
      readProjectAsset,
      onProgress,
    },
    meter.push
  );
  if (output.hasSource && output.rendered !== output.totalFrames)
    throw new Error('Incomplete review mix.');
  return {
    ...meter.finish(),
    mainStart: output.mainStart,
    mainDuration: output.mainDuration,
    ...(!includeBookends ? { fragmentOffset } : {}),
    ...(settings ? { presentationStereo: true as const } : {}),
  };
}

/** Borrow current media (including connected grants) without opening or publishing a workspace. */
async function withEditorMix<T>(
  args: MixInput,
  render: (prepared: PreparedMix, clips: ReviewExportClipPlan) => Promise<T>
) {
  const { resource, signal } = args;
  signal.throwIfAborted();
  const projection = exportDocument(args);
  const { document, exportSource } = projection;
  const sequence = document.sequence;
  const view = sequence && resource.sequenceMedia?.bind(sequence, signal);
  let clips: ReviewExportClipPlan | undefined;
  try {
    if (sequence && !view) throw new Error('Missing editor sequence media.');
    const physical =
      exportSource &&
      view &&
      exportSource.assetId !== (args.indexAssetId ?? resource.sequenceSource?.assetId)
        ? await (await view.read(exportSource.id, signal)).index(signal)
        : args.index;
    signal.throwIfAborted();
    const workspace = args.snapshot.workspace;
    const prepared = projectReviewMix(
      args,
      workspace,
      projection,
      exportSource ? { ...resource, sequenceSource: exportSource } : resource,
      physical,
      !!args.audioOnly
    );
    if (view && sequence)
      prepared.montage = prepareSequenceExecution(
        sequence,
        workspace.source,
        view,
        layerContent(document.advancedContent, prepared.advanced.ui),
        workspace.effectSnapshots,
        prepared.advanced.ui
      );
    clips = await openMixClips(prepared, signal, persistence, true);
    return await render(prepared, clips);
  } finally {
    try {
      clips?.dispose?.();
    } finally {
      view?.release();
    }
  }
}

/** Analyze the complete output or the exact export selection, without requiring a video encoder. */
export async function measureReviewMix(args: MixInput): Promise<ReviewMixMeasurement> {
  args.signal.throwIfAborted();
  const key = args.mixCache && reviewMixKey(args);
  const cached = key ? args.mixCache?.get(key) : undefined;
  if (cached) return cached;
  const result = await withEditorMix(args, (prepared, clips) =>
    measurePreparedMix(
      prepared,
      args.resource.file,
      clips,
      args.signal,
      persistence.readProjectAsset,
      args.onProgress
    )
  );
  args.signal.throwIfAborted();
  if (key) args.mixCache?.set(key, result);
  return result;
}

/** A bounded draft audition uses main time, with no bookends or automatic master correction. */
export async function renderReviewMixWindow(
  args: Omit<MixInput, 'selection' | 'mixCache' | 'audioOnly'> & {
    window: { start: number; end: number };
  }
): Promise<AudioBuffer> {
  const { start, end } = args.window;
  if (!(start >= 0 && end > start && end - start <= 30))
    throw new RangeError('Invalid review audition window.');
  const selection = { kind: 'range' as const, start, end, result: { start, end } };
  return withEditorMix({ ...args, selection, audioOnly: true }, async (prepared, clips) => {
    let result: AudioBuffer | undefined;
    let cursor = 0;
    const segments = mixSegments(prepared);
    const length = Math.round((segments.at(-1)?.resultEnd ?? 0) * 48_000);
    if (!length || length > 30 * 48_000) throw new RangeError('Invalid review audition length.');
    await renderReviewMixPcm(
      {
        file: args.resource.file,
        ...mixSources(prepared),
        edits: prepared.edits,
        segments,
        clips,
        signal: args.signal,
        readProjectAsset: persistence.readProjectAsset,
      },
      (planes) => {
        result ??= new AudioBuffer({ numberOfChannels: planes.length, sampleRate: 48_000, length });
        for (const [channel, plane] of planes.entries())
          result.getChannelData(channel).set(plane, cursor);
        cursor += planes[0]!.length;
      }
    );
    if (!result || cursor !== length) throw new Error('Incomplete review audition.');
    return result;
  });
}

/** Owns acquired external audio through preparation, staging and final publication. */
export async function exportReviewedVideo(
  args: ReviewExportInput,
  deps: ReviewExportDependencies = persistence
) {
  const diagnostics =
    args.diagnostics ??
    createReviewExportDiagnostics({
      destination: args.destination ?? 'gallery',
      signal: args.signal,
    });
  try {
    if (args.render) requireBrowserRender(args.render);
    return await runWithAssetResourceRead(
      () => exportWithRetainedResources(args, deps, diagnostics),
      args.destination === 'preview' ? { notifyOnRelease: false } : undefined
    );
  } catch (error) {
    diagnostics.reportFailure(error);
    throw error;
  }
}

async function exportWithRetainedResources(
  args: ReviewExportInput,
  deps: ReviewExportDependencies,
  diagnostics: ReviewExportDiagnostics
) {
  const checkpointToken =
    args.destination !== 'preview' &&
    !args.selection &&
    !args.pendingOriginal &&
    args.snapshot.workspace.generation
      ? await beginReviewExportCheckpoint()
      : undefined;
  const prepared = await diagnostics.phase('prepare', () => prepareReviewExport(args, deps));
  args.signal.throwIfAborted();
  const { plan, advanced } = prepared;
  const checkpoint =
    checkpointToken && plan.video === 'render'
      ? await createReviewCheckpointIdentity(prepared, checkpointToken)
      : undefined;
  diagnostics.setRoute(
    plan.video === 'copy'
      ? 'copy'
      : resolveQuickEditEffectiveState(advanced).presentation
        ? 'presentation'
        : 'render'
  );
  diagnostics.setMetrics({
    width: prepared.outputProfile.width,
    height: prepared.outputProfile.height,
  });
  const { signal } = args;
  let exportAudio: ReviewExportClipPlan | undefined;
  let recordingHistory: ReviewRecordingRenderSource | null = null;
  const disposeAudio = () => {
    try {
      exportAudio?.dispose?.();
    } finally {
      recordingHistory?.dispose();
    }
  };
  let result: Awaited<ReturnType<typeof writePreparedReviewExport>>;
  const { sequence } = prepared.document;
  const source = prepared.original.sequenceSource;
  const owner =
    sequence && source
      ? createReviewSequenceMedia({
          signal,
          initial: { source, file: prepared.original.file, index: prepared.physical },
        })
      : null;
  let view: ReviewSequenceMediaView | undefined;
  try {
    if (sequence && owner) {
      view = owner.bind(sequence, signal);
      prepared.montage = prepareSequenceExecution(
        sequence,
        prepared.workspace.source,
        view,
        layerContent(prepared.document.advancedContent, prepared.advanced.ui),
        prepared.workspace.effectSnapshots,
        prepared.advanced.ui
      );
    }
    if (
      plan.video === 'render' &&
      !prepared.montage?.layerContext &&
      prepared.original.historyProject &&
      prepared.original.telemetry
    )
      recordingHistory = createReviewRecordingRenderSource({
        project: prepared.original.historyProject,
        telemetry: prepared.original.telemetry,
        source: prepared.original.source,
        advanced,
        edits: prepared.effectiveEdits,
      });
    let writing = args;
    if (plan.audio === 'process') {
      exportAudio = await diagnostics.phase('audio-prepare', () =>
        openMixClips(prepared, signal, deps)
      );
      if (advanced.audio.normalization === 'tutorial-v1') {
        const clips = exportAudio;
        const key = args.mixCache && reviewMixKey(args);
        const cached = key ? args.mixCache?.get(key) : undefined;
        const reusable =
          !!cached?.presentationStereo === !!presentationMix(prepared) ? cached : undefined;
        const scan =
          reusable ??
          (await diagnostics.phase('audio-prepare', () =>
            measurePreparedMix(
              prepared,
              prepared.original.file,
              clips,
              signal,
              deps.readProjectAsset,
              (fraction) => args.onProgress?.(0.15 * fraction)
            )
          ));
        signal.throwIfAborted();
        if (!reusable) {
          if (key) args.mixCache?.set(key, scan);
          writing = {
            ...args,
            onProgress: (fraction) => args.onProgress?.(0.15 + 0.85 * fraction),
          };
        }
        exportAudio = { ...clips, masterGain: 10 ** (scan.gainDb / 20) };
      }
    }
    result = await writePreparedReviewExport(
      writing,
      prepared,
      exportAudio,
      deps,
      diagnostics,
      recordingHistory,
      checkpoint
    );
  } catch (error) {
    return await cleanupReviewExportFailure(error, disposeAudio);
  } finally {
    view?.release();
    await owner?.dispose();
  }
  await diagnostics.phase('cleanup', disposeAudio);
  return result;
}

async function createReviewCheckpointIdentity(
  prepared: PreparedReviewExport,
  token: NonNullable<Awaited<ReturnType<typeof beginReviewExportCheckpoint>>>
): Promise<ReviewExportCheckpointIdentity | undefined> {
  const { workspace } = prepared;
  try {
    const mediaDependencies = [
      ...new Set([
        ...(prepared.document.sequence
          ? prepared.document.sequence.sources.flatMap((item) =>
              item.mediaId ? [item.mediaId] : []
            )
          : [workspace.sourceMediaId ?? workspace.aggregateId]),
        ...collectReviewAssetReferences(workspace),
      ]),
    ].sort();
    if (mediaDependencies.length > 1024 || mediaDependencies.some((id) => id.length > 512))
      return undefined;
    const storageKey = await reviewExportCheckpointKey({
      version: runtimeInfo.getVersion(),
      aggregateId: workspace.aggregateId,
      sourceAssetId: workspace.sourceAssetId,
      generation: workspace.generation,
      revision: workspace.revision,
      cursor: workspace.cursor,
      output: prepared.outputProfile,
      renderSettings: prepared.renderSettings,
      edits: prepared.edits,
      advanced: prepared.advanced,
      document: prepared.document,
      telemetry: prepared.original.telemetry,
      mediaDependencies,
      snapshots: workspace.effectSnapshots?.map(({ id, sha256 }) => ({ id, sha256 })),
    });
    return { projectId: workspace.aggregateId, storageKey, token, mediaDependencies };
  } catch {
    return undefined;
  }
}

async function writePreparedReviewExport(
  args: ReviewExportInput,
  prepared: PreparedReviewExport,
  exportAudio: ReviewExportClipPlan | undefined,
  deps: ReviewExportDependencies,
  diagnostics: ReviewExportDiagnostics,
  recordingHistory: ReviewRecordingRenderSource | null,
  checkpoint: ReviewExportCheckpointIdentity | undefined
) {
  const { signal } = args;
  const { index } = prepared;
  const { workspace, original, advanced, fragment, edits, renderSettings, outputProfile, plan } =
    prepared;
  const speedAudio =
    !!index.audioCodec &&
    buildReviewTimeMap(index.duration, edits).some((part) => part.kind === 'speed');
  if (speedAudio && !(index.outputAudioCodecs?.[outputProfile.format] ?? index.processedAudioCodec))
    throw new QuickEditExportUnavailable(['audio-encoder']);
  const audioReencoded = speedAudio || !!exportAudio;
  const createdAt = Date.now();
  // Omit the optional legacy edit comment when it cannot describe the source clock.
  const provenance = prepared.sourceRamp
    ? undefined
    : encodeReviewProvenance({
        format: 'sniptale.video-edit.v1',
        timeUnit: 'seconds',
        source: {
          ...(prepared.document.sequence && plan.video === 'render'
            ? { ...workspace.source, duration: index.duration }
            : original.source),
          filename: original.filename,
        },
        revision: workspace.revision,
        exportedAt: createdAt,
        edits: plan.packetEdits ?? edits,
        audioReencoded,
      });
  const id = crypto.randomUUID();
  const suffix = fragment
    ? `fragment-${fragment.start.toFixed(3)}-${fragment.end.toFixed(3)}`
    : 'edited';
  const filename = await diagnostics.phase('prepare', () =>
    createOutputFilename({
      category: 'recordings',
      type: 'video-review',
      title: original.filename.replace(/\.[^.]+$/, ''),
      extension: outputProfile.format,
      suffix,
    })
  );
  signal.throwIfAborted();
  await diagnostics.phase('prepare', () =>
    deps.assertAssetWriteAdmission(original.file.size + 1024 * 1024)
  );
  signal.throwIfAborted();
  // Cold database admission reserves the exclusive transition gate; it must settle
  // before the export writer holds a shared transition lease through publication.
  await diagnostics.phase('prepare', () => deps.initDB());
  signal.throwIfAborted();
  const runStagedExport = async (
    attemptCheckpoint: ReviewExportCheckpointIdentity | undefined,
    persistenceTransitionPermit?: PersistenceMutationTransitionPermit
  ) => {
    const writer = await diagnostics.phase('prepare', () =>
      persistenceTransitionPermit
        ? deps.createSeekableAssetObjectWriter(
            { mimeType: `video/${outputProfile.format}` },
            { persistenceTransitionPermit }
          )
        : deps.createSeekableAssetObjectWriter({
            mimeType: `video/${outputProfile.format}`,
          })
    );
    const timing = createReviewExportTiming(
      outputProfile,
      index,
      advanced,
      renderSettings,
      plan.video === 'render',
      signal,
      args.onTimeEstimate
    );
    let publishing = false;
    let released = false;
    try {
      const packetReceipt = await diagnostics.phase(
        plan.video === 'copy' ? 'encode' : 'compose',
        () =>
          withReviewExportCheckpoint(attemptCheckpoint, (identity) =>
            renderPreparedReviewExport(
              args,
              prepared,
              { writer, timing, provenance, exportAudio, recordingHistory },
              deps,
              identity
            )
          )
      );
      if (
        args.render?.preset === 'compatible' &&
        ((packetReceipt.audioPackets > 0 && packetReceipt.outputAudioCodec !== 'aac') ||
          (packetReceipt.outputAudioCodec && packetReceipt.outputAudioCodec !== 'aac'))
      )
        throw new QuickEditExportUnavailable(['audio-encoder']);
      if (plan.video === 'render')
        diagnostics.setMetrics({ completedFrames: packetReceipt.videoPackets });
      signal.throwIfAborted();
      timing.finish();
      args.onTimeEstimate?.(null);
      const stagedAsset = await diagnostics.phase('staging-finalize', () => writer.finalize());
      diagnostics.setMetrics({ bytes: stagedAsset.ref.size });
      const file = await diagnostics.phase('staging-read', () =>
        deps.readAssetFile(stagedAsset.ref, filename)
      );
      signal.throwIfAborted();
      if (args.destination === 'preview') {
        const previewFile = await diagnostics.phase('staging-read', () =>
          snapshotPreviewFile(file, filename, `video/${outputProfile.format}`, signal)
        );
        released = true;
        await diagnostics.phase('cleanup', () => writer.abort());
        signal.throwIfAborted();
        const receipt: ReviewExportReceipt = {
          ...packetReceipt,
          revision: workspace.revision,
          mediaId: null,
          filename,
          createdAt,
        };
        // Advisory display hint from the already admitted profile; decoded media remains authoritative.
        const outputDimensions = { width: outputProfile.width, height: outputProfile.height };
        return { file: previewFile, receipt, outputDimensions };
      }
      if (args.destination === 'download') {
        const receipt: ReviewExportReceipt = {
          ...packetReceipt,
          revision: workspace.revision,
          mediaId: null,
          filename,
          createdAt,
        };
        return {
          file,
          receipt,
          release: async () => {
            try {
              await diagnostics.phase('download-release', () => writer.abort());
            } catch (error) {
              diagnostics.reportFailure(error, 'download-release', 'download-release-failed');
              throw error;
            }
          },
        };
      }
      args.onPublishing?.();
      publishing = true;
      const outputSize = plan.video === 'render' ? outputProfile : workspace.source;
      await diagnostics.phase('publish', () =>
        deps.saveRecordingsBatchSafely([
          {
            id,
            filename,
            preparedAsset: stagedAsset,
            ...reviewRecordingMetadata(original),
            mediaMetadata: {
              kind: 'video',
              width: outputSize.width,
              height: outputSize.height,
              duration: packetReceipt.resultDuration,
            },
          },
        ])
      );
      await diagnostics.phase('release-protection', () =>
        deps.releaseAssetReadyProtection([writer.assetId])
      );
      const receipt: ReviewExportReceipt = {
        ...packetReceipt,
        revision: workspace.revision,
        mediaId: `recording:${id}`,
        filename,
        createdAt,
      };
      return { file, receipt };
    } catch (error) {
      return await cleanupReviewExportFailure(error, async () => {
        // Publication owns any ready journal from this point; abort must not delete referenced media.
        if (publishing) await deps.releaseAssetReadyProtection([writer.assetId]);
        else if (!released) await writer.abort();
      });
    } finally {
      args.onTimeEstimate?.(null);
    }
  };
  if (args.destination === 'preview') {
    const runWithTransition =
      deps.runWithPersistenceMutationTransition ?? runWithPersistenceMutationTransition;
    return runWithTransition((persistenceTransitionPermit) => {
      // Recheck cancellation after admission so an erased preview never creates OPFS roots.
      signal.throwIfAborted();
      return runStagedExport(undefined, persistenceTransitionPermit);
    });
  }
  return withReviewCheckpointFallback(
    checkpoint,
    signal,
    (identity) => runStagedExport(identity),
    () => args.onProgress?.(0)
  );
}

/** Materializes a browser-managed Blob from the staged OPFS stream so OPFS locks release before display. */
export async function snapshotPreviewFile(
  source: File,
  filename: string,
  mimeType: string,
  signal: AbortSignal
): Promise<File> {
  signal.throwIfAborted();
  const reader = source.stream().getReader();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  const abortError = (): unknown =>
    (signal.reason as unknown) ?? new DOMException('Preview aborted.', 'AbortError');
  const onAbort = () => {
    const reason = abortError();
    try {
      streamController?.error(reason);
    } catch {
      /* Stream may already be closed or errored. */
    }
    void reader.cancel(reason).catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      if (signal.aborted) onAbort();
    },
    async pull(controller) {
      if (signal.aborted) {
        const reason = abortError();
        controller.error(reason);
        await reader.cancel(reason).catch(() => undefined);
        return;
      }
      const chunk = await reader.read();
      if (signal.aborted) {
        const reason = abortError();
        controller.error(reason);
        await reader.cancel(reason).catch(() => undefined);
        return;
      }
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => undefined);
    },
  });
  try {
    const blob = await new Response(stream).blob();
    signal.throwIfAborted();
    return new File([blob], filename, {
      type: source.type || mimeType,
      lastModified: source.lastModified,
    });
  } catch (error) {
    if (signal.aborted) throw abortError();
    throw error;
  } finally {
    signal.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      /* Reader lock may already be released. */
    }
  }
}

async function renderPreparedReviewExport(
  args: ReviewExportInput,
  prepared: PreparedReviewExport,
  output: {
    writer: Awaited<ReturnType<typeof persistence.createSeekableAssetObjectWriter>>;
    timing: ReturnType<typeof createReviewExportTiming>;
    provenance: ReturnType<typeof encodeReviewProvenance> | undefined;
    exportAudio: ReviewExportClipPlan | undefined;
    recordingHistory: ReviewRecordingRenderSource | null;
  },
  deps: typeof persistence,
  checkpoint: ReviewExportCheckpointIdentity | undefined
) {
  const { signal } = args;
  const { index } = prepared;
  const { original, advanced, includeBookends, edits, renderSettings, plan, fragmentOffset } =
    prepared;
  const { writer, timing, provenance, exportAudio } = output;
  const context = prepared.montage?.layerContext;
  const telemetry = context
    ? plan.video === 'render' && advanced.keyAnimations?.some((style) => style.enabled)
      ? await sequenceHistory(context, { start: 0, end: index.duration }, signal)
      : null
    : original.telemetry;
  return plan.video === 'render'
    ? await deps.writeReviewFrames({
        includeBookends,
        renderSettings,
        ...(checkpoint ? { checkpoint } : {}),
        file: original.file,
        ...(prepared.montage ? { montage: prepared.montage } : {}),
        index,
        edits,
        advanced,
        cursorFacts: { facts: context ? null : original.telemetry, source: original.source },
        ...(output.recordingHistory ? { recordingHistory: output.recordingHistory } : {}),
        ...(prepared.fragment && edits.some((edit) => edit.kind === 'transition')
          ? { transitionFragment: { edits: prepared.effectiveEdits, offset: fragmentOffset } }
          : {}),
        captionTimeMap: buildReviewTimeMap(index.duration, prepared.effectiveEdits),
        ...(prepared.workspace.effectSnapshots
          ? { effectSnapshots: prepared.workspace.effectSnapshots }
          : {}),
        ...reviewExportPresentations(
          telemetry,
          advanced,
          index.duration,
          prepared.effectiveEdits,
          context?.sequence
        ),
        comments: [],
        fragmentOffset,
        writer,
        signal,
        ...(provenance ? { provenance } : {}),
        readProjectAsset: deps.readProjectAsset,
        ...(exportAudio ? { exportAudio } : {}),
        ...(args.onProgress ? { onProgress: args.onProgress } : {}),
        ...(args.onTimeEstimate ? { onTimeEstimate: timing.onTimeEstimate } : {}),
        onCheckpointReuse: timing.onCheckpointReuse,
      })
    : await deps.writeReviewPackets({
        file: original.file,
        index: prepared.physical,
        edits: plan.packetEdits ?? edits,
        writer,
        signal,
        ...(provenance ? { provenance } : {}),
        ...(exportAudio ? { exportAudio } : {}),
        ...(args.onProgress ? { onProgress: args.onProgress } : {}),
        ...(args.onTimeEstimate ? { onTimeEstimate: timing.onTimeEstimate } : {}),
      });
}

/** Join fresh source facts once before slicing; all authored animation clocks remain global. */
export function reviewExportPresentations(
  telemetry: Awaited<ReturnType<typeof loadVideoReviewSource>>['telemetry'],
  advanced: QuickEditAdvancedState,
  duration: number,
  edits: Parameters<typeof buildReviewTimeMap>[1],
  eventSequence?: ReviewSequenceExecution['sequence']
) {
  const markers = resolveQuickEditEffectiveFeatures(advanced).actionsApplied
    ? projectReviewTelemetry(
        telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
        duration,
        false,
        advanced.interactionTimeline,
        reviewEffectiveActionVisibility(advanced)
      ).markers
    : [];
  const segments = buildReviewTimeMap(duration, edits);
  return {
    keyCues: scheduleReviewKeys(
      canvasEvents(eventSequence, markers, advanced.interactionTimeline),
      advanced.keyAnimations ?? [],
      segments
    ),
    clickCues: scheduleReviewClicks(
      canvasEvents(eventSequence, markers, advanced.interactionTimeline),
      advanced.clickAnimations ?? [],
      segments
    ),
  };
}

/** Preserve source summary when present, otherwise derive it from admitted telemetry. */
function reviewRecordingMetadata(original: Awaited<ReturnType<typeof loadVideoReviewSource>>) {
  const recordingMetadata =
    original.recordingMetadata ??
    (original.telemetry ? summarizeRecordingMetadata(original.telemetry) : undefined);
  return recordingMetadata ? { recordingMetadata } : {};
}
