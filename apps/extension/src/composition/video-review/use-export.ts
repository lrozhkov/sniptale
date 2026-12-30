import { useSequenceExecution } from './use-sequence';
import { sequenceVideoSource } from '../../workflows/video-review/source';
import { previousInstant } from '../../features/video/review/montage/clock';
import {
  sequenceBoundaries,
  sequenceOutput,
  effectiveSequence,
} from '../../features/video/review/montage/output';
import { useConnectedExport } from './use-connected-export';
import { createReviewMixCache } from '../../workflows/video-review/mix-cache';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { translate } from '../../platform/i18n';
import type { ExportEnhancementErrorCode } from '../../features/video/composition/export-enhancement/enhancer';
import type { VideoExportDetailMode } from '../../features/video/project/types/export';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { buildReviewTimeMap, sourceToReviewResult } from '../../features/video/review/timeline';
import {
  exportReviewedMaterial,
  hasReviewProjectAudioSources,
  resolveMaterialAnimationDimensions,
  resolveMaterialFrameDimensions,
  ReviewMaterialExportError,
  type MaterialAnimationResolution,
  type MaterialExportRequest,
  type ReviewMaterialExportErrorCode,
} from '../../workflows/video-review/material-export';
import type { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { hasQuickEditActionAudio } from '../../features/video/review/advanced/audio-plan';
import { gallerySizeChoice } from './size-export';
import { reviewTrialSettings } from '../../workflows/video-review/render-planner';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import { useReviewSizeEstimate } from './use-size-estimate';
import { useReviewExportSettings } from './use-review-export-settings';
import type { RenderIntent } from '@sniptale/runtime-contracts/video/render-jobs';
import { projectExportChoice, reviewExportFacts, type ExportIndex } from './export-projection';
import type { ReviewFragmentSelection } from '../../features/video/review/fragment';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  resolveQuickEditEffectiveState,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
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
  ExportRequest,
  ReviewPreviewSample,
  SavedRenderPreset,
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
  const exportMaterial = async (material: MaterialExportRequest) => {
    await run(async () => {
      pause();
      await flushPending();
      await exporter.exportMaterial(material);
    });
  };
  const desktop = exporter.desktop;
  const saveForDesktop = async () => {
    let saved: NonNullable<typeof desktop>['snapshot'] | undefined;
    await run(async () => {
      pause();
      await flushPending();
      saved = await desktop?.save();
    });
    if (!saved) throw new Error('stale');
    return saved;
  };
  return {
    ...exporter,
    ...(desktop ? { desktop: { ...desktop, save: saveForDesktop } } : {}),
    start,
    exportMaterial,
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
  switch (code ?? '') {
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

function materialFailureDetail(code: string | null | undefined): string | null {
  switch (code ?? '') {
    case 'empty-range':
      return translate('gallery.videoReview.exportRangeEmpty');
    case 'duration-limit':
      return translate('gallery.videoReview.exportAnimationTooLong');
    case 'no-audio':
      return translate('gallery.videoReview.exportAudioNoSources');
    case 'invalid-time':
      return translate('gallery.videoReview.exportMaterialInvalidTime');
    case 'canvas-unavailable':
      return translate('gallery.videoReview.exportMaterialCanvasUnavailable');
    case 'encoding-failed':
      return translate('gallery.videoReview.exportMaterialEncodingFailed');
    default:
      return null;
  }
}

/** Keeps dismissible feedback independent from the retained report receipt. */
function useReviewExportCompletion({
  setProgress,
  setTimeEstimate,
}: Pick<ReturnType<typeof useReviewExportProgress>, 'setProgress' | 'setTimeEstimate'>) {
  const [failure, setFailure] = useState<
    EnhancementFailure | { material: ReviewMaterialExportErrorCode } | 'generic' | 'download' | null
  >(null);
  const [completion, setCompletion] = useState<{
    destination: 'gallery' | 'download';
    mediaId: string | null;
  } | null>(null);
  const completionGeneration = useRef(0);
  const dismissCompletion = useCallback(() => {
    completionGeneration.current++;
    setCompletion(null);
  }, []);
  const beginAttempt = (mounted: RefObject<boolean>) => {
    dismissCompletion();
    setFailure(null);
    const generation = completionGeneration.current;
    const isCurrent = () => mounted.current && completionGeneration.current === generation;
    const fail = (kind: 'download' | 'generic') => {
      if (!isCurrent()) return;
      dismissCompletion();
      setFailure(kind);
    };
    return {
      async reportFailure(error: unknown, signal: AbortSignal) {
        const detail =
          error instanceof ReviewMaterialExportError
            ? { material: error.code }
            : await readEnhancementFailure(error);
        if (isCurrent() && !signal.aborted) setFailure(detail ?? 'generic');
      },
      showCompletion(value: NonNullable<typeof completion>) {
        if (!isCurrent()) return;
        setProgress(100);
        setTimeEstimate(null);
        setCompletion(value);
      },
      downloadBlob(file: Blob, filename: string, release?: ExportResult['release']) {
        downloadGalleryBlob(
          file,
          filename,
          release,
          () => fail('generic'),
          (state) => {
            // Export readiness does not depend on browser confirmation.
            if (state === 'interrupted') fail('download');
          }
        );
      },
      onDownloadFailure: () => fail('download'),
    };
  };
  return {
    view: {
      completion,
      dismissCompletion,
      failed: failure !== null,
      failureDetail:
        failure && typeof failure === 'object'
          ? 'material' in failure
            ? materialFailureDetail(failure.material)
            : enhancementFailureDetail(failure.code)
          : failure === 'download'
            ? translate('gallery.videoReview.quickPreviewDownloadFailed')
            : null,
    },
    dismissCompletion,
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
    return { hasBookends, duration: null, frameMain: undefined };
  const mainDuration = buildReviewTimeMap(index.duration, edits).at(-1)?.resultEnd ?? 0;
  const plan = (settings?: ReviewRenderSettings) => {
    const result = planReviewPresentationSequence({
      settings: presentation,
      mainDuration,
      fragmentOffset: 0,
      includeBookends: true,
      rate: resolveReviewOutputProfile(index, advanced, settings).rate,
    });
    return result.ok ? result.plan : null;
  };
  const duration = plan(renderSettings);
  // PNG samples the source rate even when the video profile changes the bookend boundaries.
  const frames = hasBookends && renderSettings?.frameRate ? plan() : duration;
  const frameMain = hasBookends
    ? frames?.segments.find((segment) => segment.name === 'main')
    : undefined;
  return { hasBookends, duration, frameMain };
}

/** Only an open PNG panel needs the rate of a different first included video. */
function alternateFrameTiming(
  facts: ReturnType<typeof reviewExportFacts>,
  media: LoadedReview['sequenceMedia'],
  openedAssetId: string | undefined
) {
  const { index, document, advanced } = facts;
  const { sequence } = document;
  if (!index || !media || !sequence || sequence.sources.every((s) => s.assetId === openedAssetId))
    return;
  let source;
  try {
    source = sequenceVideoSource(sequence);
  } catch (error) {
    return () => Promise.reject(error);
  }
  if (!source || source.assetId === openedAssetId) return;
  return async (signal: AbortSignal) => {
    // Each attempt needs its own view. Playback caches missing files until its view closes.
    const view = media.bind({ sources: [source] }, signal);
    let physical: ReviewMediaIndex;
    try {
      const material = await view.read(source.id, signal);
      physical = await material.index(signal);
      signal.throwIfAborted();
    } finally {
      view.release();
    }
    const timing = reviewPresentationMetadata(
      { ...physical, duration: index.duration },
      advanced,
      document.edits,
      undefined
    );
    if (!timing.frameMain)
      throw new ReviewMaterialExportError('empty-range', 'Missing main presentation segment.');
    return timing.frameMain;
  };
}

type PreviewProfile = { settings: ReviewRenderSettings; render?: RenderIntent };

function trialProfile({ preset, settings, targetBytes }: SavedRenderPreset): PreviewProfile {
  return {
    settings: reviewTrialSettings(preset, settings),
    render: { preset, ...(targetBytes === undefined ? {} : { targetBytes }) },
  };
}

/** Keep one attempt for both files. A partial pair is never available to the player. */
async function renderPreviewFiles(
  options: ReviewSelectionPreviewOptions,
  current: PreviewProfile,
  render: (
    profile: PreviewProfile,
    options: ReviewSelectionPreviewOptions
  ) => Promise<ReviewPreviewSample>,
  validate: (sample: ReviewPreviewSample) => void
): Promise<ReviewSelectionPreviewResult> {
  const { compare, signal } = options;
  if (!compare) return render(current, options);
  const trial = async (side: 0 | 1) => {
    signal.throwIfAborted();
    const sample = await render(trialProfile(compare[side]), {
      signal,
      onProgress: (progress) => options.onProgress?.(Math.round((side * 100 + progress) / 2)),
    });
    signal.throwIfAborted();
    validate(sample);
    if (!sample.receipt.videoReencoded) throw new Error('unavailable');
    return sample;
  };
  const first = await trial(0);
  const second = await trial(1);
  if (first.receipt.revision !== second.receipt.revision) throw new Error('stale');
  return { ...first, comparison: { profiles: compare, second } };
}

/** Adapts page lifetime to workflow cancellation; the workflow owns publication and cleanup. */
export function useReviewExport(resource: LoadedReview) {
  // Recording history can supply new audible events after the editor has already opened.
  const mixCache = useMemo(createReviewMixCache, [
    resource.session,
    resource.file,
    resource.telemetry,
  ]);
  const { sourceIndex, indexing } = useReviewSourceIndex(resource.file);
  const { document, snapshot } = resource.session.getSnapshot();
  const advanced = useMemo(
    () => ({ ui: snapshot.workspace.advanced.ui, ...document.advancedContent }),
    [snapshot.workspace.advanced.ui, document.advancedContent]
  );
  const montage = useSequenceExecution();
  const firstId = resource.sequenceSource?.id;
  const source = useMemo<ExportIndex | null>(
    () =>
      !sourceIndex || !montage
        ? sourceIndex
        : {
            ...sourceIndex,
            ...montage.canvas,
            duration: montage.projection.duration,
            physical: sourceIndex,
            originalId: firstId,
            boundaries: sequenceBoundaries(montage.sequence, firstId ?? '', sourceIndex.boundaries),
          },
    [sourceIndex, montage, firstId]
  );
  const ui = snapshot.workspace.advanced.ui;
  const facts = useMemo(
    () => reviewExportFacts(document, ui, resource.telemetry, resource.source.duration, source),
    [document, ui, resource.telemetry, resource.source.duration, source]
  );
  const {
    index: physicalIndex,
    renderSettings,
    setRenderSettings,
    checkingCodecs,
    render,
    presetControls,
  } = useReviewExportSettings(sourceIndex, advanced, resource.video, facts);
  const index = useMemo<ExportIndex | null>(
    () =>
      physicalIndex && source?.physical
        ? {
            ...source,
            physical: physicalIndex,
            ...(physicalIndex.outputCodecs ? { outputCodecs: physicalIndex.outputCodecs } : {}),
          }
        : physicalIndex,
    [source, physicalIndex]
  );
  const choices = useMemo(() => {
    const currentFacts = {
      ...facts,
      index:
        facts.index && index
          ? { ...facts.index, ...(index.outputCodecs ? { outputCodecs: index.outputCodecs } : {}) }
          : null,
    };
    const current = projectExportChoice(currentFacts, renderSettings, render);
    const { quality: _quality, ...sourceSettings } = renderSettings;
    const sourcePlan =
      renderSettings.quality === undefined
        ? current.plan
        : projectExportChoice(currentFacts, sourceSettings, render).plan;
    return {
      ...current,
      estimateIndex: currentFacts.index,
      sourceVideoAvailable: sourcePlan.kind === 'ready' && sourcePlan.video === 'copy',
    };
  }, [facts, index, renderSettings, render]);
  const sizeTarget = render?.preset === 'size' ? render.targetBytes : undefined;
  const serverSize = useMemo(
    () =>
      !resource.video && sizeTarget !== undefined
        ? gallerySizeChoice({ resource, exporter: { index } }, { snapshot, document }, sizeTarget)
        : undefined,
    [resource, index, snapshot, document, sizeTarget]
  );
  const connected = useConnectedExport(resource.video);
  const {
    hasBookends,
    duration: presentationDuration,
    frameMain,
  } = useMemo(
    () =>
      reviewPresentationMetadata(facts.index, facts.advanced, facts.document.edits, renderSettings),
    [facts, renderSettings]
  );
  const loadFrameMain = useMemo(
    () =>
      hasBookends
        ? alternateFrameTiming(facts, resource.sequenceMedia, resource.sequenceSource?.assetId)
        : undefined,
    [hasBookends, facts, resource.sequenceMedia, resource.sequenceSource?.assetId]
  );
  const { phase, progress, timeEstimate, changePhase, setProgress, setTimeEstimate } =
    useReviewExportProgress();
  const feedback = useReviewExportCompletion({ setProgress, setTimeEstimate });
  const context = reviewExportContext(resource, renderSettings, render);
  const [blocked, setBlocked] = useState<ReviewExportBlocker | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const { active, publishing, mounted, cancel } = useReviewExportLifetime(
    resource.file,
    setResult,
    feedback.dismissCompletion,
    setTimeEstimate
  );
  const plan = (selection?: ReviewFragmentSelection) => {
    const current = resource.session.getSnapshot();
    return projectExportChoice(
      reviewExportFacts(
        current.document,
        current.snapshot.workspace.advanced.ui,
        resource.telemetry,
        resource.source.duration,
        index,
        selection
      ),
      renderSettings,
      render
    ).plan;
  };
  const sizeEstimate = useReviewSizeEstimate({
    resource,
    index: choices.estimateIndex,
    renderSettings: choices.renderSettings,
    ...(render ? { request: { render, settings: renderSettings } } : {}),
    context,
    enabled:
      !checkingCodecs &&
      (!connected || connected.view.phase === 'idle') &&
      phase === 'idle' &&
      !previewActive &&
      choices.plan.kind === 'ready' &&
      choices.plan.video === 'render',
  });
  const currentProfile: PreviewProfile = {
    settings: renderSettings,
    ...(render ? { render } : {}),
  };
  const exportSource = (
    requestedIndex: ReviewMediaIndex,
    snapshot = resource.session.getSnapshot().snapshot
  ) => {
    const pendingOriginal =
      resource.original && resource.session.hasPendingOriginal() ? resource.original : undefined;
    return {
      index: physicalIndex ?? requestedIndex,
      indexAssetId: resource.sequenceSource?.assetId,
      snapshot,
      ...(pendingOriginal ? { pendingOriginal } : {}),
    };
  };
  const exportCurrentSnapshot = (
    options: Omit<
      Parameters<typeof exportReviewedVideo>[0],
      'renderSettings' | 'snapshot' | 'pendingOriginal' | 'render'
    >,
    profile = currentProfile,
    snapshot?: LoadedReview['snapshot']
  ) =>
    exportReviewedVideo({
      ...options,
      ...exportSource(options.index, snapshot),
      mixCache,
      renderSettings: profile.settings,
      ...(profile.render ? { render: profile.render } : {}),
    });
  const runExport = async (request: ExportRequest & { destination: 'gallery' | 'download' }) => {
    if (active.current || !index || checkingCodecs) return;
    const attempt = feedback.beginAttempt(mounted);
    sizeEstimate.cancel();
    const attemptContext = reviewExportContext(resource, renderSettings, render);
    if (!('material' in request)) {
      const currentPlan = plan(request.selection);
      if (currentPlan.kind === 'unavailable') {
        setBlocked({
          context: reviewExportContext(resource, renderSettings, render),
          reasons: currentPlan.reasons,
        });
        return;
      }
    }
    setBlocked(null);
    if (connected) return connected.start(request);
    const { destination } = request;
    const controller = new AbortController();
    const { signal } = controller;
    const diagnostics =
      'material' in request ? undefined : createReviewExportDiagnostics({ destination, signal });
    const onProgress = (fraction: number) => {
      if (mounted.current) setProgress(Math.round(fraction * 100));
    };
    active.current = controller;
    publishing.current = false;
    changePhase('exporting');
    try {
      if ('material' in request) {
        const value = await exportReviewedMaterial({
          ...exportSource(index),
          signal,
          material: request.material,
          onProgress,
        });
        if (mounted.current && !signal.aborted) {
          attempt.downloadBlob(value.file, value.receipt.filename);
          attempt.showCompletion({ destination: 'download', mediaId: null });
        }
        return;
      }
      const { selection } = request;
      const value = await exportCurrentSnapshot({
        ...(diagnostics ? { diagnostics } : {}),
        index,
        signal,
        destination,
        ...(selection ? { selection } : {}),
        onProgress,
        onTimeEstimate: (estimate) => {
          if (active.current === controller && !signal.aborted && !publishing.current)
            setTimeEstimate(estimate);
        },
        onPublishing: () => {
          publishing.current = true;
          if (mounted.current) changePhase('publishing');
        },
      });
      if (!mounted.current || signal.aborted) await value.release?.();
      else {
        if (!selection) setResult(value);
        if (destination === 'download')
          attempt.downloadBlob(value.file, value.receipt.filename, value.release);
        attempt.showCompletion({
          destination,
          mediaId: destination === 'gallery' ? value.receipt.mediaId : null,
        });
      }
    } catch (error) {
      diagnostics?.reportFailure(error);
      if (error instanceof QuickEditExportUnavailable) {
        if (mounted.current && !signal.aborted)
          setBlocked({
            context: attemptContext,
            reasons: error.reasons,
            cameraConflicts: error.cameraConflicts,
            transitionConflict: error.transitionConflict,
          });
      } else {
        await attempt.reportFailure(error, signal);
      }
    } finally {
      active.current = null;
      publishing.current = false;
      if (mounted.current) changePhase('idle');
    }
  };
  const start = (
    destination: 'gallery' | 'download' = 'gallery',
    selection?: ReviewFragmentSelection
  ) =>
    runExport({
      destination,
      ...currentProfile,
      ...(selection ? { selection } : {}),
    });
  const exportMaterial = (material: MaterialExportRequest) =>
    runExport({ destination: 'download', material });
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
    const captured = resource.session.getSnapshot();
    const version = options.compare ? resource.video?.version() : undefined;
    const onAbort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener('abort', onAbort, { once: true });
    const { signal } = controller;
    active.current = controller;
    if (mounted.current) setPreviewActive(true);
    const validate = (sample?: ReviewPreviewSample) => {
      signal.throwIfAborted();
      if (!options.compare) return;
      const latest = resource.session.getSnapshot();
      if (
        latest.snapshot !== captured.snapshot ||
        latest.document !== captured.document ||
        version !== resource.video?.version() ||
        (!connected && sample && sample.receipt.revision !== captured.snapshot.workspace.revision)
      )
        throw new Error('stale');
    };
    const encode = async (profile: PreviewProfile, progress: ReviewSelectionPreviewOptions) => {
      validate();
      if (connected)
        return connected.preview(
          { destination: 'preview', ...profile, selection },
          progress,
          version
        );
      const diagnostics = createReviewExportDiagnostics({ destination: 'preview', signal });
      try {
        const value = await exportCurrentSnapshot(
          {
            diagnostics,
            index,
            signal,
            destination: 'preview',
            selection,
            onProgress: (fraction) => {
              if (active.current === controller && !signal.aborted)
                progress.onProgress?.(Math.round(fraction * 100));
            },
            onTimeEstimate: (estimate) => {
              if (active.current === controller && !signal.aborted)
                progress.onTimeEstimate?.(estimate);
            },
          },
          profile,
          captured.snapshot
        );
        if (!mounted.current || signal.aborted) {
          await value.release?.();
          throw signal.reason ?? new DOMException('Preview aborted.', 'AbortError');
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
      }
    };
    try {
      return await renderPreviewFiles({ ...options, signal }, currentProfile, encode, validate);
    } finally {
      options.signal.removeEventListener('abort', onAbort);
      if (active.current === controller) active.current = null;
      if (mounted.current) setPreviewActive(false);
    }
  };
  const materialSummary = useMemo(() => {
    // A user-entered interval is a selection on the editor timeline, including excluded scenes.
    const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, advanced.ui.mode);
    const baseDuration = index?.duration ?? resource.source.duration;
    const segments = baseDuration > 0 ? buildReviewTimeMap(baseDuration, effectiveEdits) : [];
    const mainResultDuration = segments.at(-1)?.resultEnd ?? 0;
    const fullOutput =
      facts.document.sequence === document.sequence || !facts.index
        ? mainResultDuration
        : (buildReviewTimeMap(facts.index.duration, facts.document.edits).at(-1)?.resultEnd ?? 0);
    const resultDuration =
      hasBookends && presentationDuration
        ? presentationDuration.totalDurationUs / 1_000_000
        : fullOutput;
    const actionPlan = buildReviewActionAudioPlan({
      markers: projectReviewTelemetry(
        resource.telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
        baseDuration > 0 ? baseDuration : 0,
        false,
        advanced.interactionTimeline,
        reviewEffectiveActionVisibility(advanced)
      ).markers,
      settings: advanced.actionAudio ?? [],
      segments,
      applied: resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied,
    });
    const actionAudioPresent =
      !!(
        resource.telemetry?.recordingEvents?.totalBlocks &&
        resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied &&
        advanced.actionAudio?.some(
          (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
        )
      ) ||
      hasQuickEditActionAudio(
        { plan: actionPlan, offset: 0, busGain: 1 },
        { start: 0, end: actionPlan.duration }
      );
    const hasAudioSources = hasReviewProjectAudioSources({
      index: facts.index,
      document: facts.document,
      advanced: facts.advanced,
      includeBookends: true,
      actionAudioPresent: facts.actionAudioPresent,
    });
    const excludedScenes =
      advanced.ui.mode === 'advanced'
        ? (document.sequence?.structure?.scenes.filter((scene) => scene.excluded) ?? [])
        : [];
    const hasMainAudioSources = hasReviewProjectAudioSources({
      index,
      document,
      advanced,
      includeBookends: false,
      actionAudioPresent,
    });
    const sourceSize = {
      width: index?.width ?? resource.source.width,
      height: index?.height ?? resource.source.height,
    };
    const effective = resolveQuickEditEffectiveState(advanced);
    return {
      resultDuration,
      mainResultDuration,
      hasAudioSources,
      hasMainAudioSources,
      resolveFrameDimensions: (resolution: VideoResolutionPreset) => {
        if (!index) return null;
        const dims = resolveMaterialFrameDimensions(sourceSize, effective, resolution);
        return { ...dims.backing, supported: dims.supported };
      },
      resolveAnimationDimensions: (resolution: MaterialAnimationResolution) => {
        if (!index) return null;
        const dims = resolveMaterialAnimationDimensions(sourceSize, effective, resolution);
        return { ...dims.backing, supported: dims.supported };
      },
      ...(loadFrameMain && { loadFrameMain }),
      resolvePlayheadResultTime: (
        sourceTime: number,
        resultTime?: number | null,
        main = frameMain
      ) => {
        const candidate =
          resultTime !== null && resultTime !== undefined && Number.isFinite(resultTime)
            ? resultTime
            : segments.length > 0
              ? (sourceToReviewResult(sourceTime, segments) ?? 0)
              : sourceTime;
        const time = Number.isFinite(candidate) ? Math.max(0, candidate) : 0;
        // End shows the last frame. Interior boundaries still select the incoming scene.
        const frameTime =
          mainResultDuration > 0 && time >= mainResultDuration
            ? previousInstant(mainResultDuration)
            : time;
        let skipped = 0;
        for (const scene of excludedScenes) {
          if (frameTime < scene.start) break;
          if (frameTime < scene.end) return null;
          skipped += scene.end - scene.start;
        }
        const outputTime = Math.max(0, time - skipped);
        if (!main) return Math.min(fullOutput, outputTime);
        const timeUs = main.startUs + outputTime * 1_000_000;
        return Math.min(main.endUs - 1, timeUs) / 1_000_000;
      },
    };
  }, [
    document,
    advanced,
    index,
    resource.source.duration,
    resource.source.width,
    resource.source.height,
    resource.telemetry,
    facts,
    hasBookends,
    presentationDuration,
    frameMain,
    loadFrameMain,
  ]);
  const connectedFailureDetail = connected?.view.errorCode
    ? materialFailureDetail(connected.view.errorCode)
    : null;
  return {
    index,
    mixCache,
    ...(connected || resource.video
      ? {}
      : {
          desktop: {
            snapshot,
            ...(serverSize ? { size: serverSize } : {}),
            save: async () => resource.session.getSnapshot().snapshot,
          },
        }),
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
    ...(render
      ? {
          profile: {
            ...presetControls,
            effective: choices.renderSettings,
            budgetTooSmall: choices.budgetTooSmall,
          },
        }
      : {}),
    renderSettings,
    setRenderSettings,
    start,
    exportMaterial,
    materialSummary,
    retryAssetAvailability: () => {
      if (!active.current) setBlocked(clearMissingAssetBlocker);
    },
    downloadSelection: (selection: ReviewFragmentSelection) => start('download', selection),
    renderSelectionPreview,
    cancel,
    ...connected?.view,
    ...(connectedFailureDetail ? { failureDetail: connectedFailureDetail } : {}),
    download: async () => {
      if (active.current) return;
      const attempt = feedback.beginAttempt(mounted);
      if (connected) return start('download');
      await downloadReviewExport({
        resource,
        context: reviewExportContext(resource, renderSettings, render),
        plan: plan(),
        setBlocked,
        render: () => start('download'),
        downloadBlob: attempt.downloadBlob,
        onCopy: () => attempt.showCompletion({ destination: 'download', mediaId: null }),
        onFailure: attempt.onDownloadFailure,
      });
    },
  };
}

/** Successful resource recovery clears only the corresponding export reason. */
function clearMissingAssetBlocker(current: ReviewExportBlocker | null) {
  if (!current?.reasons.includes('asset-missing')) return current;
  const reasons = current.reasons.filter((reason) => reason !== 'asset-missing');
  return reasons.length ? { ...current, reasons } : null;
}

/** Bind failures to the actual committed input after the export entry point has flushed edits. */
function reviewExportContext(
  resource: LoadedReview,
  settings: ReviewRenderSettings,
  render?: RenderIntent
): string {
  const { workspace } = resource.session.getSnapshot().snapshot;
  return JSON.stringify([
    workspace.aggregateId,
    workspace.sourceAssetId,
    workspace.revision,
    workspace.advanced.ui.mode,
    settings,
    render,
  ]);
}

/** Download keeps copy-through admission separate from rendered export execution. */
async function downloadReviewExport(args: {
  resource: LoadedReview;
  context: string;
  plan: QuickEditExportPlan;
  setBlocked(value: ReviewExportBlocker): void;
  render(): Promise<void>;
  downloadBlob(file: Blob, filename: string): void;
  onCopy(): void;
  onFailure(): void;
}) {
  const diagnostics = createReviewExportDiagnostics({ destination: 'download', route: 'copy' });
  try {
    const { resource, context, plan } = args;
    if (plan.kind === 'unavailable') {
      args.setBlocked({
        context,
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
      } else args.downloadBlob(resource.file, resource.filename);
      args.onCopy();
    } else await args.render();
  } catch (error) {
    diagnostics.reportFailure(error);
    args.onFailure();
  }
}
