import { useSequenceExecution } from './use-sequence';
import {
  sequenceBoundaries,
  sequenceOutput,
  effectiveSequence,
} from '../../features/video/review/montage/output';
import { useConnectedExport } from './use-connected-export';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { translate } from '../../platform/i18n';
import type { ExportEnhancementErrorCode } from '../../features/video/composition/export-enhancement/enhancer';
import type { VideoExportDetailMode } from '../../features/video/project/types/export';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { hasQuickEditActionAudio } from '../../features/video/review/advanced/audio-plan';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import { useReviewSizeEstimate } from './use-size-estimate';
import { useReviewExportSettings } from './use-review-export-settings';
import { configuredReviewExportPlan } from '../../workflows/video-review/export-configuration';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  inspectReviewMedia,
  type ReviewMediaIndex,
  type ReviewRenderSettings,
} from '../../workflows/video-review/media-index';
import {
  exportReviewedVideo,
  QuickEditExportUnavailable,
} from '../../workflows/video-review/export-lifecycle';
import {
  type QuickEditExportPlan,
  type QuickEditExportReason,
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import { hasUsableRecordedCursorTrack } from '../../features/video/review/advanced/cursor-appearance';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import type { LoadedReview } from './use-session';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';

type ReviewExportBlocker = {
  context: string;
  reasons: readonly QuickEditExportReason[];
  cameraConflicts?: QuickEditExportUnavailable['cameraConflicts'];
  transitionConflict?: QuickEditExportUnavailable['transitionConflict'];
};

type ExportResult = Awaited<ReturnType<typeof exportReviewedVideo>>;

import type {
  ReviewSelectionPreviewOptions,
  ReviewSelectionPreviewResult,
} from './export-contract';
export type {
  ReviewSelectionPreviewOptions,
  ReviewSelectionPreviewResult,
} from './export-contract';
/** Export starts only after debounced editor content reaches the shared session. */
export function prepareReviewExporter(
  exporter: ReturnType<typeof useReviewExport>,
  run: (action: () => Promise<unknown>) => Promise<unknown>,
  flushPending: () => Promise<void>,
  pause: () => void
): ReturnType<typeof useReviewExport> {
  const start = async (
    destination: 'gallery' | 'download' = 'gallery',
    selection?: ReviewFragmentSelection
  ) => {
    await run(async () => {
      pause();
      await flushPending();
      await exporter.start(destination, selection);
    });
  };
  const renderSelectionPreview = async (
    selection: ReviewFragmentSelection,
    options: ReviewSelectionPreviewOptions
  ): Promise<ReviewSelectionPreviewResult> => {
    let output: ReviewSelectionPreviewResult | undefined;
    let caught: unknown;
    let hasError = false;
    await run(async () => {
      pause();
      await flushPending();
      if (options.signal.aborted) {
        caught = options.signal.reason ?? new DOMException('Preview aborted.', 'AbortError');
        hasError = true;
        return;
      }
      try {
        output = await exporter.renderSelectionPreview(selection, options);
      } catch (error) {
        caught = error;
        hasError = true;
      }
    });
    if (hasError) throw caught;
    if (!output) {
      options.signal.throwIfAborted();
      throw new Error('Preview was not admitted.');
    }
    return output;
  };
  return {
    ...exporter,
    start,
    downloadSelection: (selection) => start('download', selection),
    renderSelectionPreview,
    download: async () => {
      await run(async () => {
        pause();
        await flushPending();
        await exporter.download();
      });
    },
  };
}

type ReviewExportProgress = {
  phase: 'idle' | 'exporting' | 'publishing';
  progress: number;
  timeEstimate: VideoProjectExportTimeEstimate | null;
};

/** Phase transitions invalidate advisory timing; progress is disposable presentation state. */
function useReviewExportProgress() {
  const [state, setState] = useState<ReviewExportProgress>({
    phase: 'idle',
    progress: 0,
    timeEstimate: null,
  });
  return {
    ...state,
    changePhase: (phase: ReviewExportProgress['phase']) =>
      setState((current) => ({
        phase,
        progress: phase === 'exporting' ? 0 : current.progress,
        timeEstimate: null,
      })),
    setProgress: (progress: number) => setState((current) => ({ ...current, progress })),
    setTimeEstimate: (timeEstimate: VideoProjectExportTimeEstimate | null) =>
      setState((current) => ({ ...current, timeEstimate })),
  };
}

/** Media inspection has its own cancellable lifetime, independent of an export attempt. */
export function useReviewSourceIndex(file: ReviewOriginal) {
  const [sourceIndex, setIndex] = useState<ReviewMediaIndex | null>(null);
  const [indexing, setIndexing] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    if ('url' in file) return;
    setIndex(null);
    setIndexing(true);
    void inspectReviewMedia(file, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setIndex(value);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setIndexing(false);
      });
    return () => controller.abort();
  }, [file]);
  return 'url' in file ? { sourceIndex: file.index, indexing: false } : { sourceIndex, indexing };
}

type EnhancementFailure = { mode: VideoExportDetailMode; code: ExportEnhancementErrorCode };

export async function readEnhancementFailure(error: unknown): Promise<EnhancementFailure | null> {
  const seen = new Set<Error>();
  let current = error;
  while (current instanceof Error && seen.size < 8 && !seen.has(current)) {
    seen.add(current);
    if (current.name === 'ExportEnhancementError') {
      try {
        const { ExportEnhancementError } =
          await import('../../features/video/composition/export-enhancement/enhancer');
        if (current instanceof ExportEnhancementError)
          return { mode: current.mode, code: current.code };
      } catch {
        return null;
      }
    }
    current = current.cause;
  }
  return null;
}

export function enhancementFailureDetail(code: ExportEnhancementErrorCode): string {
  switch (code) {
    case 'unavailable':
      return translate('videoEditor.exportDialog.detailEnhancementUnavailable');
    case 'initialization-failed':
      return translate('videoEditor.exportDialog.detailEnhancementInitFailed');
    case 'device-lost':
      return translate('videoEditor.exportDialog.detailEnhancementDeviceLost');
    case 'busy':
    case 'disposed':
    case 'invalid-input':
    case 'invalid-output':
      return translate('videoEditor.exportDialog.detailEnhancementFailed');
  }
}

/** Keeps dismissible feedback independent from the retained report receipt. */
function useReviewExportCompletion({
  setProgress,
  setTimeEstimate,
}: Pick<ReturnType<typeof useReviewExportProgress>, 'setProgress' | 'setTimeEstimate'>) {
  const [failure, setFailure] = useState<EnhancementFailure | 'generic' | null>(null);
  const setFailed = useCallback((value: boolean) => setFailure(value ? 'generic' : null), []);
  const [completion, setCompletion] = useState<{
    destination: 'gallery' | 'download';
    mediaId: string | null;
  } | null>(null);
  const completionGeneration = useRef(0);
  const dismissCompletion = useCallback(() => {
    completionGeneration.current++;
    setCompletion(null);
  }, []);
  const showCompletion = (
    value: NonNullable<typeof completion>,
    generation = completionGeneration.current
  ) => {
    if (completionGeneration.current !== generation) return;
    setProgress(100);
    setTimeEstimate(null);
    setCompletion(value);
  };
  const beginAttempt = () => {
    dismissCompletion();
    setFailed(false);
    return completionGeneration.current;
  };
  return {
    view: {
      completion,
      dismissCompletion,
      failed: failure !== null,
      failureDetail:
        failure && failure !== 'generic' ? enhancementFailureDetail(failure.code) : null,
    },
    completionGeneration,
    dismissCompletion,
    showCompletion,
    setFailed,
    reportFailure: async (error: unknown, current: () => boolean) => {
      const detail = await readEnhancementFailure(error);
      if (current()) setFailure(detail ?? 'generic');
    },
    beginAttempt,
  };
}

function useReviewExportLifetime(
  file: ReviewOriginal,
  setResult: (value: null) => void,
  dismissCompletion: () => void,
  clearTimeEstimate: (value: null) => void
) {
  const active = useRef<AbortController | null>(null);
  const publishing = useRef(false);
  const mounted = useRef(true);
  const abortActive = useCallback(() => active.current?.abort(), []);
  useEffect(() => {
    mounted.current = true;
    setResult(null);
    dismissCompletion();
    return () => {
      mounted.current = false;
      abortActive();
    };
  }, [file, setResult, dismissCompletion, abortActive]);
  const cancel = () => {
    if (!publishing.current) {
      abortActive();
      clearTimeEstimate(null);
    }
  };
  return { active, publishing, mounted, cancel };
}

/** Pure full-sequence timing for the export inspector; fragment options do not change it. */
function reviewPresentationMetadata(
  index: ReviewMediaIndex | null,
  advanced: Parameters<typeof resolveReviewOutputProfile>[1],
  edits: Parameters<typeof buildReviewTimeMap>[1],
  renderSettings: ReviewRenderSettings | undefined
) {
  const presentation = advanced.presentation;
  const hasBookends =
    advanced.ui.mode === 'advanced' &&
    !!presentation &&
    (presentation.intro.mode !== 'none' || presentation.outro.mode !== 'none');
  if (!index || !presentation || advanced.ui.mode !== 'advanced')
    return { hasBookends, duration: null };
  const result = planReviewPresentationSequence({
    settings: presentation,
    mainDuration: buildReviewTimeMap(index.duration, edits).at(-1)?.resultEnd ?? 0,
    fragmentOffset: 0,
    includeBookends: true,
    rate: resolveReviewOutputProfile(index, advanced, renderSettings).rate,
  });
  return { hasBookends, duration: result.ok ? result.plan : null };
}

/** Adapts page lifetime to workflow cancellation; the workflow owns publication and cleanup. */
export function useReviewExport(resource: LoadedReview) {
  const { sourceIndex, indexing } = useReviewSourceIndex(resource.file);
  const { document, snapshot } = resource.session.getSnapshot();
  const advanced = useMemo(
    () => ({ ui: snapshot.workspace.advanced.ui, ...document.advancedContent }),
    [snapshot.workspace.advanced.ui, document.advancedContent]
  );
  const {
    index: physicalIndex,
    renderSettings,
    setRenderSettings,
    checkingCodecs,
  } = useReviewExportSettings(sourceIndex, advanced, resource.video);
  const montage = useSequenceExecution();
  const firstId = resource.sequenceSource?.id;
  const index = useMemo<ExportIndex | null>(
    () =>
      !physicalIndex || !montage
        ? physicalIndex
        : {
            ...physicalIndex,
            ...montage.canvas,
            duration: montage.projection.duration,
            physical: physicalIndex,
            originalId: firstId,
            boundaries: sequenceBoundaries(
              montage.sequence,
              firstId ?? '',
              physicalIndex.boundaries
            ),
          },
    [physicalIndex, montage, firstId]
  );
  const connected = useConnectedExport(resource.video);
  const { hasBookends, duration: presentationDuration } = useMemo(
    () => reviewPresentationMetadata(index, advanced, document.edits, renderSettings),
    [index, advanced, document.edits, renderSettings]
  );
  const { phase, progress, timeEstimate, changePhase, setProgress, setTimeEstimate } =
    useReviewExportProgress();
  const feedback = useReviewExportCompletion({ setProgress, setTimeEstimate });
  const context = reviewExportContext(resource, renderSettings);
  const [blocked, setBlocked] = useState<ReviewExportBlocker | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const { active, publishing, mounted, cancel } = useReviewExportLifetime(
    resource.file,
    setResult,
    feedback.dismissCompletion,
    setTimeEstimate
  );
  const plan = (selection?: ReviewFragmentSelection) =>
    reviewExportPlan(resource, index, renderSettings, selection);
  const choices = useReviewExportChoices(resource, index, renderSettings);
  const sizeEstimate = useReviewSizeEstimate({
    resource,
    index,
    renderSettings,
    context,
    enabled:
      !checkingCodecs &&
      (!connected || connected.view.phase === 'idle') &&
      phase === 'idle' &&
      !previewActive &&
      choices.rendering,
  });
  const exportCurrentSnapshot = (
    options: Omit<
      Parameters<typeof exportReviewedVideo>[0],
      'renderSettings' | 'snapshot' | 'pendingOriginal'
    >
  ) => {
    const { snapshot } = resource.session.getSnapshot();
    const pendingOriginal =
      resource.original && resource.session.hasPendingOriginal() ? resource.original : undefined;
    return exportReviewedVideo({
      ...options,
      index: physicalIndex ?? options.index,
      indexAssetId: resource.sequenceSource?.assetId,
      renderSettings,
      snapshot,
      ...(pendingOriginal ? { pendingOriginal } : {}),
    });
  };
  const start = async (
    destination: 'gallery' | 'download' = 'gallery',
    selection?: ReviewFragmentSelection
  ) => {
    if (active.current || !index || checkingCodecs) return;
    const generation = feedback.beginAttempt();
    sizeEstimate.cancel();
    const attemptContext = reviewExportContext(resource, renderSettings);
    const currentPlan = plan(selection);
    if (currentPlan.kind === 'unavailable') {
      setBlocked({
        context: reviewExportContext(resource, renderSettings),
        reasons: currentPlan.reasons,
      });
      return;
    }
    setBlocked(null);
    if (connected)
      return connected.start({
        destination,
        settings: renderSettings,
        ...(selection ? { selection } : {}),
      });
    const controller = new AbortController();
    const diagnostics = createReviewExportDiagnostics({ destination, signal: controller.signal });
    active.current = controller;
    publishing.current = false;
    changePhase('exporting');
    try {
      const value = await exportCurrentSnapshot({
        diagnostics,
        index,
        signal: controller.signal,
        destination,
        ...(selection ? { selection } : {}),
        onProgress: (fraction) => {
          if (mounted.current) setProgress(Math.round(fraction * 100));
        },
        onTimeEstimate: (estimate) => {
          if (active.current === controller && !controller.signal.aborted && !publishing.current)
            setTimeEstimate(estimate);
        },
        onPublishing: () => {
          publishing.current = true;
          if (mounted.current) changePhase('publishing');
        },
      });
      if (!mounted.current || controller.signal.aborted) await value.release?.();
      else {
        if (destination === 'download')
          downloadGalleryBlob(value.file, value.receipt.filename, value.release, () => {
            if (mounted.current && feedback.completionGeneration.current === generation) {
              feedback.dismissCompletion();
              feedback.setFailed(true);
            }
          });
        if (!selection) setResult(value);
        feedback.showCompletion(
          { destination, mediaId: destination === 'gallery' ? value.receipt.mediaId : null },
          generation
        );
      }
    } catch (error) {
      diagnostics.reportFailure(error);
      if (error instanceof QuickEditExportUnavailable) {
        if (mounted.current && !controller.signal.aborted)
          setBlocked({
            context: attemptContext,
            reasons: error.reasons,
            cameraConflicts: error.cameraConflicts,
            transitionConflict: error.transitionConflict,
          });
      } else {
        await feedback.reportFailure(error, () => mounted.current && !controller.signal.aborted);
      }
    } finally {
      active.current = null;
      publishing.current = false;
      if (mounted.current) changePhase('idle');
    }
  };
  const renderSelectionPreview = async (
    selection: ReviewFragmentSelection,
    options: ReviewSelectionPreviewOptions
  ): Promise<ReviewSelectionPreviewResult> => {
    options.signal.throwIfAborted();
    if (active.current || !index || checkingCodecs)
      throw new Error('Review renderer is currently unavailable.');
    sizeEstimate.cancel();
    const currentPlan = plan(selection);
    if (currentPlan.kind === 'unavailable')
      throw new QuickEditExportUnavailable(currentPlan.reasons);
    const controller = new AbortController();
    if (connected) {
      setPreviewActive(true);
      try {
        return await connected.preview(
          { destination: 'preview', settings: renderSettings, selection },
          options
        );
      } finally {
        if (mounted.current) setPreviewActive(false);
      }
    }
    const onAbort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener('abort', onAbort, { once: true });
    const diagnostics = createReviewExportDiagnostics({
      destination: 'preview',
      signal: controller.signal,
    });
    active.current = controller;
    if (mounted.current) setPreviewActive(true);
    try {
      const value = await exportCurrentSnapshot({
        diagnostics,
        index,
        signal: controller.signal,
        destination: 'preview',
        selection,
        onProgress: (fraction) => {
          if (active.current === controller && !controller.signal.aborted)
            options.onProgress?.(Math.round(fraction * 100));
        },
        onTimeEstimate: (estimate) => {
          if (active.current === controller && !controller.signal.aborted)
            options.onTimeEstimate?.(estimate);
        },
      });
      if (!mounted.current || controller.signal.aborted) {
        await value.release?.();
        throw controller.signal.reason ?? new DOMException('Preview aborted.', 'AbortError');
      }
      return {
        file: value.file,
        receipt: value.receipt,
        ...('outputDimensions' in value && value.outputDimensions
          ? { outputDimensions: value.outputDimensions }
          : {}),
      };
    } catch (error) {
      diagnostics.reportFailure(error);
      throw error;
    } finally {
      options.signal.removeEventListener('abort', onAbort);
      if (active.current === controller) active.current = null;
      if (mounted.current) setPreviewActive(false);
    }
  };
  return {
    index,
    hasBookends,
    presentationDuration,
    indexing,
    phase,
    previewActive,
    progress,
    timeEstimate,
    ...feedback.view,
    blocked: blocked?.context === context ? blocked.reasons : null,
    cameraConflicts: blocked?.context === context ? (blocked.cameraConflicts ?? []) : [],
    ...(blocked?.context === context && blocked.transitionConflict
      ? { transitionConflict: blocked.transitionConflict }
      : {}),
    checkingCodecs,
    sizeEstimate: sizeEstimate.status,
    setSizeEstimateVisible: sizeEstimate.setVisible,
    result,
    plan,
    sourceVideoAvailable: choices.sourceVideoAvailable,
    renderSettings,
    setRenderSettings,
    start,
    retryAssetAvailability: () => {
      if (!active.current) setBlocked(clearMissingAssetBlocker);
    },
    downloadSelection: (selection: ReviewFragmentSelection) => start('download', selection),
    renderSelectionPreview,
    cancel,
    ...connected?.view,
    download: async () => {
      if (active.current) return;
      feedback.beginAttempt();
      if (connected) return start('download');
      await downloadReviewExport({
        resource,
        renderSettings,
        plan: plan(),
        setBlocked,
        render: () => start('download'),
        onCopy: () => feedback.showCompletion({ destination: 'download', mediaId: null }),
        onFailure: () => {
          if (mounted.current) feedback.setFailed(true);
        },
      });
    },
  };
}

type ExportIndex = ReviewMediaIndex & {
  physical?: ReviewMediaIndex;
  originalId?: string | undefined;
};
type ExportDocument = ReturnType<LoadedReview['session']['getSnapshot']>['document'];
type ExportUi = ReturnType<
  LoadedReview['session']['getSnapshot']
>['snapshot']['workspace']['advanced']['ui'];

/** Advisory choices use explicit immutable inputs; export actions read the session again. */
function useReviewExportChoices(
  resource: LoadedReview,
  index: ReviewMediaIndex | null,
  settings: ReviewRenderSettings
) {
  const { document, snapshot } = resource.session.getSnapshot();
  const ui = snapshot.workspace.advanced.ui;
  const telemetry = resource.telemetry;
  const duration = resource.source.duration;
  return useMemo(() => {
    const current = reviewExportInputPlan(document, ui, telemetry, duration, index, settings);
    const { quality: _quality, ...sourceSettings } = settings;
    const source =
      settings.quality === undefined
        ? current
        : reviewExportInputPlan(document, ui, telemetry, duration, index, sourceSettings);
    return {
      sourceVideoAvailable: source.kind === 'ready' && source.video === 'copy',
      rendering: current.kind === 'ready' && current.video === 'render',
    };
  }, [document, ui, telemetry, duration, index, settings]);
}

/** Successful resource recovery clears only the corresponding export reason. */
function clearMissingAssetBlocker(current: ReviewExportBlocker | null) {
  if (!current?.reasons.includes('asset-missing')) return current;
  const reasons = current.reasons.filter((reason) => reason !== 'asset-missing');
  return reasons.length ? { ...current, reasons } : null;
}

/** One applied-state capability plan for all export entry points. */
function reviewExportPlan(
  resource: LoadedReview,
  index: ReviewMediaIndex | null,
  renderSettings: ReviewRenderSettings,
  selection?: ReviewFragmentSelection
): QuickEditExportPlan {
  const state = resource.session.getSnapshot();
  return reviewExportInputPlan(
    state.document,
    state.snapshot.workspace.advanced.ui,
    resource.telemetry,
    resource.source.duration,
    index,
    renderSettings,
    selection
  );
}

function reviewExportInputPlan(
  document: ExportDocument,
  ui: ExportUi,
  telemetry: LoadedReview['telemetry'],
  duration: number,
  index: ExportIndex | null,
  renderSettings: ReviewRenderSettings,
  selection?: ReviewFragmentSelection
): QuickEditExportPlan {
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, ui.mode);
  const sequence = document.sequence && effectiveSequence(document.sequence, ui.mode);
  const source = sequence?.sources.find((item) => item.id === index?.originalId);
  const fragment =
    selection && index
      ? createReviewFragment({
          selection,
          duration: index.duration,
          boundaries: index.boundaries,
          snapToKeyframes: ui.mode !== 'advanced' && (!sequence || sequenceOutput(sequence).native),
          edits: effectiveEdits,
        })
      : null;
  const advanced = { ui: ui, ...document.advancedContent };
  const fullMap = buildReviewTimeMap(duration, effectiveEdits);
  const actionPlan = buildReviewActionAudioPlan({
    markers: projectReviewTelemetry(
      telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
      duration,
      false,
      advanced.interactionTimeline,
      reviewEffectiveActionVisibility(advanced)
    ).markers,
    settings: advanced.actionAudio ?? [],
    segments: fullMap,
    applied: resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied,
  });
  const actionAudioPresent =
    !!(
      telemetry?.recordingEvents?.totalBlocks &&
      resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied &&
      advanced.actionAudio?.some(
        (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
      )
    ) ||
    hasQuickEditActionAudio(
      { plan: actionPlan, offset: 0, busGain: 1 },
      fragment?.result ?? { start: 0, end: actionPlan.duration }
    );
  return configuredReviewExportPlan({
    includeBookends: !selection,
    recordedCursorAvailable: hasUsableRecordedCursorTrack(telemetry),
    index,
    renderSettings,
    document: { ...document, edits: [...(fragment ? fragment.edits : effectiveEdits)] },
    advanced,
    actionAudioPresent,
    sequenceCanvasChanged:
      !!sequence &&
      ((!selection &&
        ui.mode === 'advanced' &&
        !!sequence.structure?.scenes.some((s) => s.excluded)) ||
        !source ||
        source.width !== index?.width ||
        source.height !== index.height),
    ...(index ? { videoCopyBoundaries: index.physical?.boundaries ?? index.boundaries } : {}),
  });
}

/** Bind failures to the actual committed input after the export entry point has flushed edits. */
function reviewExportContext(resource: LoadedReview, settings: ReviewRenderSettings): string {
  const { workspace } = resource.session.getSnapshot().snapshot;
  return JSON.stringify([
    workspace.aggregateId,
    workspace.sourceAssetId,
    workspace.revision,
    workspace.advanced.ui.mode,
    settings,
  ]);
}

/** Download keeps copy-through admission separate from rendered export execution. */
async function downloadReviewExport(args: {
  resource: LoadedReview;
  renderSettings: ReviewRenderSettings;
  plan: QuickEditExportPlan;
  setBlocked(value: ReviewExportBlocker): void;
  render(): Promise<void>;
  onCopy(): void;
  onFailure(): void;
}) {
  const diagnostics = createReviewExportDiagnostics({ destination: 'download', route: 'copy' });
  try {
    const { resource, renderSettings, plan } = args;
    if (plan.kind === 'unavailable') {
      args.setBlocked({
        context: reviewExportContext(resource, renderSettings),
        reasons: plan.reasons,
      });
      return;
    }
    const state = resource.session.getSnapshot();
    const effectiveEdits = resolveQuickEditEffectiveEdits(
      state.document.edits,
      state.snapshot.workspace.advanced.ui.mode
    );
    const sequence = state.document.sequence;
    const unchanged =
      !sequence ||
      (sequence.sources[0]?.assetId === resource.sequenceSource?.assetId &&
        sequenceOutput(effectiveSequence(sequence, state.snapshot.workspace.advanced.ui.mode))
          .native);
    const applied =
      !!sequence?.structure?.scenes.some((scene) => scene.excluded) ||
      !unchanged ||
      plan.video === 'render' ||
      plan.audio === 'process' ||
      effectiveEdits.length > 0;
    if (!applied) {
      if ('url' in resource.file) {
        const link = document.createElement('a');
        link.href = resource.url;
        link.download = resource.filename;
        link.click();
      } else downloadGalleryBlob(resource.file, resource.filename);
      args.onCopy();
    } else await args.render();
  } catch (error) {
    diagnostics.reportFailure(error);
    args.onFailure();
  }
}
