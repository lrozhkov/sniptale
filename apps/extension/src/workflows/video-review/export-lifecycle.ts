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

type ReviewExportInput = {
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

async function prepareReviewExport(args: ReviewExportInput, deps: typeof persistence) {
  const { signal } = args;
  const snapshot = structuredClone(args.snapshot);
  const workspace = snapshot.workspace;
  signal.throwIfAborted();
  const originalDocument = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const authored =
    args.selection || workspace.advanced.ui.mode !== 'advanced'
      ? originalDocument
      : includedDocument(originalDocument);
  // Content flows through history ops; ui chrome stays with the whole-state record.
  const sequence =
    authored.sequence && effectiveSequence(authored.sequence, workspace.advanced.ui.mode);
  const document =
    sequence && sequence !== authored.sequence ? { ...authored, sequence } : authored;
  const exportSource = sequence && sequenceVideoSource(sequence);
  if (sequence && (!exportSource || !sequenceDuration(sequence, document.advancedContent.audio)))
    throw new Error('Empty sequence.');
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
      ? await inspectReviewMedia(original.file, signal)
      : args.index;
  const output =
    sequence && sequenceOutput(sequence, physical.boundaries, document.advancedContent.audio);
  const index =
    sequence && output && original.sequenceSource
      ? {
          ...physical,
          duration: output.duration,
          width: workspace.source.width,
          height: workspace.source.height,
          boundaries: sequenceBoundaries(sequence, original.sequenceSource.id, physical.boundaries),
        }
      : physical;
  const canvasChanged =
    !!sequence &&
    (original.source.width !== workspace.source.width ||
      original.source.height !== workspace.source.height);
  const { effectiveEdits, fullMap, audioMap, advanced } = reviewExportTimeline(
    document,
    workspace.advanced.ui,
    index.duration
  );
  const fragment = args.selection
    ? createReviewFragment({
        selection: args.selection,
        duration: index.duration,
        boundaries: index.boundaries,
        snapToKeyframes: advanced.ui.mode !== 'advanced' && (!sequence || !!output?.native),
        edits: effectiveEdits,
      })
    : null;
  if (
    (args.selection || args.destination === 'preview') &&
    (!fragment || (args.destination !== 'download' && args.destination !== 'preview'))
  )
    throw new Error('A nonempty fragment requires a temporary download or preview.');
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
  const plan = configuredReviewExportPlan({
    includeBookends,
    recordingHistory: !!original.historyProject,
    recordedCursorAvailable: projectEvents || hasUsableRecordedCursorTrack(original.telemetry),
    index,
    renderSettings,
    document: { ...document, edits },
    advanced,
    originalAudioTimelineIndependent: originalTimeline !== undefined,
    videoCopyBoundaries: physical.boundaries,
    sequenceCanvasChanged: canvasChanged,
    actionAudioPresent,
  });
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
  return {
    workspace,
    original,
    index,
    physical,
    output,
    montage: undefined as ReviewSequenceExecution | undefined,
    document,
    advanced,
    fragment,
    includeBookends,
    effectiveEdits,
    edits,
    renderSettings,
    outputProfile,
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

type PreparedReviewExport = Awaited<ReturnType<typeof prepareReviewExport>>;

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
    args.snapshot.workspace.generation &&
    args.renderSettings?.frameRateMode !== 'adaptive'
      ? await beginReviewExportCheckpoint()
      : undefined;
  const prepared = await diagnostics.phase('prepare', () => prepareReviewExport(args, deps));
  args.signal.throwIfAborted();
  const { plan, advanced, fragmentOffset } = prepared;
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
  let recordingActionSource: RecordingProjectActionAudioSource | null = null;
  let recordingHistory: ReviewRecordingRenderSource | null = null;
  const disposeAudio = () => {
    try {
      exportAudio?.dispose?.();
    } finally {
      try {
        recordingActionSource?.dispose();
      } finally {
        recordingHistory?.dispose();
      }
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
    if (prepared.sequenceActions && prepared.montage?.layerContext)
      recordingActionSource = createSequenceActionAudioSource({
        context: prepared.montage.layerContext,
        duration: prepared.index.duration,
        settings: advanced.actionAudio ?? [],
        applied: true,
        interactionTimeline: advanced.interactionTimeline,
        interactionEnabled: reviewEffectiveActionVisibility(advanced),
      });
    else if (prepared.recordingAudioRequest)
      recordingActionSource = createReviewRecordingActionAudioSource(
        prepared.recordingAudioRequest
      );
    if (plan.audio === 'process') {
      exportAudio = await diagnostics.phase('audio-prepare', () =>
        buildReviewExportClipPlan(
          {
            advanced,
            ...(prepared.montage ? { sequenceAudio: prepared.montage } : {}),
            fragmentOffset,
            sourceMap: prepared.fullMap,
            ...(prepared.originalTimeline ? { originalTimeline: prepared.originalTimeline } : {}),
            signal,
            readProjectAsset: deps.readProjectAsset,
            ...(prepared.action ? { action: prepared.action } : {}),
            ...(recordingActionSource
              ? {
                  recordingAction: {
                    source: recordingActionSource,
                    offset: fragmentOffset,
                    bounds: prepared.actionBounds,
                  },
                }
              : {}),
          },
          { openAudioSource: deps.openAudioSource, createActionSource: deps.createActionSource }
        )
      );
    }
    result = await writePreparedReviewExport(
      args,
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
  const provenance = encodeReviewProvenance({
    format: 'sniptale.video-edit.v1',
    timeUnit: 'seconds',
    source: {
      ...(prepared.output && plan.video === 'render'
        ? { ...workspace.source, duration: index.duration }
        : original.source),
      filename: original.filename,
    },
    revision: workspace.revision,
    exportedAt: createdAt,
    edits: plan.video === 'copy' ? (prepared.output?.cuts ?? edits) : edits,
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
    provenance: ReturnType<typeof encodeReviewProvenance>;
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
        provenance,
        readProjectAsset: deps.readProjectAsset,
        ...(exportAudio ? { exportAudio } : {}),
        ...(args.onProgress ? { onProgress: args.onProgress } : {}),
        ...(args.onTimeEstimate ? { onTimeEstimate: timing.onTimeEstimate } : {}),
        onCheckpointReuse: timing.onCheckpointReuse,
      })
    : await deps.writeReviewPackets({
        file: original.file,
        index: prepared.physical,
        edits: prepared.output?.cuts ?? edits,
        writer,
        signal,
        provenance,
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
