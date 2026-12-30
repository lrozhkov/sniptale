import { graphicDraft } from './graphic-gesture';
import { hasReviewTransitions } from '../../features/video/review/transition-edit';
import { hasSourceImageFilters } from '../../features/image-filters/contract';
import { hasActiveReviewRecordedCursorOverlay } from '../../features/video/review/advanced/cursor-appearance';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import type { QuickPreviewPreferences } from '../../features/video/preview/quick-preferences';
import type { QuickEditWebcamPlacement } from '../../features/video/review/advanced/webcam';
import { useReviewCutTransitionProvider } from './cut-transition-preview';
import type { ReviewWebcamManualBinding } from './webcam-overlay';
import { hasVisibleSpeedRamp } from '../../features/video/review/timeline';
import { createManualPresentationOwner } from './preview-presentation-session';
import type { PreviewDiagnosticStatus } from './preview-performance';
import {
  resolvePresentationDescription,
  createPresentationFeedback,
  createPresentationFrameStatistics,
  retainPresentationBounds,
  PREVIEW_STATISTICS_INTERVAL_MS,
  type PresentationInput,
  type ReviewPreviewPresentationStatus,
  type PresentationCameraState,
  type Prepared,
} from './preview-presentation-state';

export type ReviewPreviewPresentationInput = PresentationInput;
type Owner = ReturnType<typeof createManualPresentationOwner>;
const inactiveStatus: ReviewPreviewPresentationStatus = {
  phase: 'inactive',
  actualRaster: null,
  presentedFPS: null,
  nativeVideoFPS: null,
};
function presentationMetadata({
  presentedFPS: _presentedFPS,
  nativeVideoFPS: _nativeVideoFPS,
  ...metadata
}: ReviewPreviewPresentationStatus) {
  return metadata;
}
const inactiveMetadata = presentationMetadata(inactiveStatus);
const inactiveDiagnostics = (): PreviewDiagnosticStatus => 'idle';
const noDiagnosticsSubscription = () => () => {};

/** Current stays hybrid; detailed pause retains one manual owner throughout a gesture. */
export function isReviewPreviewManual(preferences: QuickPreviewPreferences, playing: boolean) {
  return (
    preferences.rasterPreset !== 'current' ||
    preferences.frameRate !== 'current' ||
    (!playing && preferences.pausedQuality === 'detailed')
  );
}

/** Owns the complete manual raster and its providers; it never mutates the native transport. */
export function useReviewPreviewPresentation(input: ReviewPreviewPresentationInput) {
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== 'hidden');
  const [comments, setComments] = useState<Record<string, { x: number; y: number }>>({});
  const [clicks, setClicks] = useState<Record<string, { x: number; y: number }>>({});
  const [placement, setPlacement] = useState<QuickEditWebcamPlacement | null>(null);
  const [reported, setReported] = useState({ key: '', status: inactiveMetadata });
  const [bounds, setBounds] = useState<Prepared['watermarkBounds'] | null>(null);
  const [camera, setCamera] = useState<PresentationCameraState>({
    phase: 'loading',
    duration: 0,
    ready: false,
  });
  const interacting =
    input.interacting ||
    !!input.annotationGesture ||
    placement !== null ||
    Object.keys(comments).length > 0 ||
    Object.keys(clicks).length > 0;
  const variableSpeed = useMemo(
    () => hasVisibleSpeedRamp(input.cut?.edits ?? []),
    [input.cut?.edits]
  );
  // A raw-source dissolve cannot represent two independently decorated camera poses.
  const manual =
    !!input.montage ||
    !!(input.scene.sourceFilters && hasSourceImageFilters(input.scene.sourceFilters)) ||
    !!input.scene.sourceStyles?.length ||
    (typeof navigator !== 'undefined' && !!navigator.gpu) ||
    isReviewPreviewManual(input.preferences, input.playing) ||
    // Temporal compositions use the existing frame scheduler, not sampled React chrome time.
    input.scene.zoomRegions.length > 0 ||
    input.scene.keys.length > 0 ||
    input.scene.clicks.length > 0 ||
    (input.scene.outerFadePlan?.visualEnvelope.fadeIn ?? 0) > 0 ||
    (input.scene.outerFadePlan?.visualEnvelope.fadeOut ?? 0) > 0 ||
    !!(
      input.scene.webcam?.enabled &&
      (input.scene.webcam.split || input.scene.webcam.positions.some((position) => position.split))
    ) ||
    (!!input.scene.annotationEffects?.lane.enabled &&
      (input.scene.annotationEffects.lane.instances.some((instance) => instance.enabled) ||
        !!input.scene.annotationEffects.lane.shapeClips?.some((clip) => clip.enabled) ||
        !!input.scene.annotationEffects.lane.textClips?.some(
          (clip) => clip.enabled && clip.text.trim()
        ))) ||
    !!input.scene.cursorMotions?.some((m) => m.enabled) ||
    hasActiveReviewRecordedCursorOverlay(
      input.scene.cursorAppearance,
      input.scene.recordedCursor
    ) ||
    !!input.scene.captions?.settings?.enabled ||
    !!input.cut?.edits.some((edit) => edit.kind === 'freeze') ||
    variableSpeed ||
    input.scene.webcam?.timeDomain === 'result' ||
    hasReviewTransitions(input.cut?.edits ?? []);
  const active = manual && input.visible !== false && pageVisible;
  const retained =
    (manual || input.preferences.pausedQuality === 'detailed') &&
    input.visible !== false &&
    pageVisible;
  // Editing changes the scene. Only a new media binding retires the decoder and front frame.
  const media = input.montage?.media;
  const binding = useRef({ revision: 0, media });
  if (binding.current.media !== media)
    binding.current = { revision: binding.current.revision + 1, media };
  const lifetimeKey = JSON.stringify([
    binding.current.revision,
    retained,
    input.sourceIdentity,
    input.webcam?.settings.assetId,
    input.webcam?.editor.resourceAttempt,
  ]);
  const lifetime = useRef<ReturnType<typeof createPresentationSlot> | null>(null);
  if (lifetime.current?.key !== lifetimeKey) lifetime.current = createPresentationSlot(lifetimeKey);
  const owner = lifetime.current;
  const cut = useReviewCutTransitionProvider(
    active ? input.cut : undefined,
    true,
    owner.admit,
    input.seekRevision
  );
  const latest = useRef({ input, cut, placement });
  latest.current = { input, cut, placement };
  const onCommentPreview = useCallback((id: string, position: { x: number; y: number } | null) => {
    setComments((current) => {
      const next = { ...current };
      if (position) next[id] = position;
      else delete next[id];
      return next;
    });
  }, []);
  const onClickPreview = useCallback((id: string, point: { x: number; y: number } | null) => {
    setClicks((current) => {
      if (point === null) {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      }
      const existing = current[id];
      if (existing && existing.x === point.x && existing.y === point.y) return current;
      return { ...current, [id]: point };
    });
  }, []);
  const onWebcamPreview = useCallback(
    (value: QuickEditWebcamPlacement | null) => setPlacement(value),
    []
  );
  useEffect(() => {
    const change = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useLayoutEffect(() => {
    setCamera({ phase: 'loading', duration: 0, ready: false });
    setBounds(null);
    setReported({ key: owner.key, status: inactiveMetadata });
    owner.frameStatistics.publish(inactiveStatus);
    latest.current.input.onStatistics?.(inactiveStatus);
    return () => {
      owner.current?.dispose();
      owner.current = null;
      owner.frameStatistics.publish(inactiveStatus);
    };
  }, [owner]);
  const diagnostics = input.diagnostics;
  const diagnosticStatus = useSyncExternalStore(
    diagnostics?.subscribe ?? noDiagnosticsSubscription,
    diagnostics?.readStatus ?? inactiveDiagnostics
  );
  const diagnosticVisible = input.visible !== false && pageVisible;
  useLayoutEffect(() => {
    diagnostics?.setPlayback(diagnosticVisible, input.playing);
  }, [diagnostics, diagnosticVisible, input.playing]);
  useLayoutEffect(() => () => diagnostics?.setPlayback(false, false), [diagnostics]);
  const reportPresentation = useMemo(
    () =>
      createPresentationFeedback(
        (value) => setReported({ key: owner.key, status: presentationMetadata(value) }),
        (value) => latest.current.input.onStatistics?.(value),
        owner.frameStatistics.publish
      ),
    [owner]
  );
  useNativePreviewCadence(
    input.video,
    input.sourceIdentity,
    !manual &&
      input.visible !== false &&
      pageVisible &&
      input.playing &&
      (input.preferences.showFrameRate || diagnosticStatus === 'recording'),
    reportPresentation,
    input.preferences.showFrameRate,
    useCallback(
      (node: HTMLVideoElement, metadata: VideoFrameCallbackMetadata, count: number) => {
        if (!diagnostics?.active()) return;
        const live = latest.current.input.readPosition?.();
        diagnostics.publish(
          {
            backend: 'legacy',
            fallback: latest.current.input.preferences.renderer === 'gpu' ? 'unavailable' : null,
            route: 'native',
            width: node.videoWidth,
            height: node.videoHeight,
            phase: 'ready',
            ...(live?.resultTime != null ? { resultTime: live.resultTime } : {}),
            ...(live?.source
              ? { sourceTime: live.source.sourceTime, sourceKind: live.source.kind }
              : {}),
            acceptedSourceTime: metadata.mediaTime,
          },
          count
        );
      },
      [diagnostics]
    )
  );
  const stable = useRef<ReturnType<typeof resolvePresentationDescription> | null>(null);
  const montage = useMemo(() => {
    const execution = input.montage;
    if (!execution?.layerContext || !Object.keys(clicks).length) return execution;
    return { ...execution, layerContext: { ...execution.layerContext, clickPreview: clicks } };
  }, [input.montage, clicks]);
  stable.current = resolvePresentationDescription(
    montage && montage !== input.montage ? { ...input, montage } : input,
    comments,
    placement,
    !!interacting,
    stable.current,
    clicks
  );
  const key = stable.current.key;
  // The canvas already contains the draft. Layer-owned graphics are excluded from that
  // scene, so their edits must also update the projection captured by the compositor.
  const layerGesture =
    active &&
    !input.playing &&
    !input.preparingPlayback &&
    montage?.layerContext &&
    !montage.layerContext.eventsOnly
      ? input.graphicGesture
      : undefined;
  const before = layerGesture?.before;
  const after = layerGesture?.after;
  useLayoutEffect(() => {
    const current = stable.current!;
    if (diagnostics) {
      const context = latest.current.input;
      const position = context.readPosition?.();
      diagnostics.configuration({
        requestedRenderer: current.description.renderer ?? 'gpu',
        targetFPS: current.description.fps ?? 30,
        targetWidth: current.description.dimensions.backing.width,
        targetHeight: current.description.dimensions.backing.height,
        resultTime: position?.resultTime ?? context.pausedResultTime,
        sourceTime: position?.source?.sourceTime ?? context.pausedSourceTime,
        ...(context.seekRevision !== undefined ? { seekRevision: context.seekRevision } : {}),
      });
    }
    if (active && !owner.current) {
      owner.current = createManualPresentationOwner(
        () => latest.current,
        reportPresentation,
        (value) => setBounds((previous) => retainPresentationBounds(previous, value)),
        setCamera,
        diagnostics
      );
    }
    const draft = before && after && graphicDraft(current.description, before, after);
    const layered = draft && draft.montage !== current.description.montage ? draft : null;
    owner.current?.update(
      layered ?? current.description,
      current.generation,
      !!interacting || !!layered,
      active
    );
  }, [
    active,
    before,
    after,
    owner,
    key,
    interacting,
    input.playing,
    input.preparingPlayback,
    reportPresentation,
    diagnostics,
  ]);
  const graphics = input.annotationMovement?.graphics;
  useLayoutEffect(() => {
    const presenter = owner.current;
    const baseline = stable.current;
    if (!active || !presenter || !baseline || !graphics || input.playing || input.preparingPlayback)
      return;
    let token: object | undefined;
    let source = baseline.description;
    return graphics.subscribe((change) => {
      if (baseline.key !== stable.current?.key || owner.current !== presenter) return false;
      if (!change) {
        if (token) presenter.update(baseline.description, baseline.generation, !!interacting, true);
        token = undefined;
        return false;
      }
      if (token !== change.token) source = { ...baseline.description };
      const next = graphicDraft(source, change.before, change.after);
      if (!next) return false;
      token = change.token;
      presenter.update(next, baseline.generation, true, true);
      return true;
    });
  }, [graphics, active, key, owner, interacting, input.playing, input.preparingPlayback]);
  const registerVisualStart = input.registerVisualStart;
  useLayoutEffect(() => {
    if (!active || !owner.current || !registerVisualStart) return;
    return registerVisualStart(owner.current.prepareVisualStart);
  }, [active, owner, registerVisualStart]);
  useEffect(
    () =>
      input.annotationMovement?.subscribe((instance) => {
        if (!instance) {
          owner.current?.endAnnotationMovement();
          return false;
        }
        return owner.current?.moveAnnotation(instance) ?? false;
      }),
    [input.annotationMovement, owner]
  );
  useEffect(() => {
    owner.current?.ready();
  }, [owner, cut.current, camera.ready, camera.phase]);
  const retryCut = cut.retry;
  const retry = useCallback(() => {
    retryCut();
    if (camera.phase === 'failed') void latest.current.input.webcam?.editor.retry();
    else owner.current?.retry();
  }, [retryCut, owner, camera.phase]);
  const webcamManual: ReviewWebcamManualBinding = {
    ...camera,
    onPreviewPlacement: onWebcamPreview,
  };
  const sameLifetime = reported.key === lifetimeKey;
  const currentScene =
    active &&
    sameLifetime &&
    reported.status.sceneKey !== undefined &&
    reported.status.sceneKey === key;
  const staleFailure = sameLifetime && reported.status.phase === 'failed' && !currentScene;
  const status: ReturnType<typeof presentationMetadata> = !sameLifetime
    ? inactiveMetadata
    : staleFailure
      ? {
          ...reported.status,
          phase: active ? 'pending' : 'inactive',
          sceneKey: undefined,
          generation: undefined,
          currentScene: false,
        }
      : { ...reported.status, currentScene };
  const presentationStatus: ReturnType<typeof presentationMetadata> = manual
    ? status
    : {
        ...status,
        currentScene: false,
        // The DOM compositor owns Current mode when WebGPU is unavailable.
        renderer: {
          backend: 'legacy',
          ...(input.preferences.renderer === 'gpu' ? { fallback: 'unavailable' } : {}),
        },
      };
  return {
    active: manual,
    status: presentationStatus,
    frameStatistics: owner.frameStatistics.source,
    retry,
    onCommentPreview,
    onClickPreview,
    clickPreviews: clicks,
    onWebcamPreview,
    webcamManual,
    watermarkManual: { bounds },
  };
}

/** Each mounted source/camera lifetime gets its own endpoint reservation receiver. */
function createPresentationSlot(key: string) {
  const slot = {
    key,
    current: null as Owner | null,
    frameStatistics: createPresentationFrameStatistics(),
    admit(bytes: readonly [number, number]) {
      if (!slot.current) throw new Error('Preview endpoint owner unavailable');
      return slot.current.retainEndpoints(bytes);
    },
  };
  return slot;
}

/** Native readout has no compositor or managed raster lifetime. */
function useNativePreviewCadence(
  video: RefObject<HTMLVideoElement | null>,
  sourceIdentity: string,
  enabled: boolean,
  report: (value: ReviewPreviewPresentationStatus) => void,
  showFrameRate: boolean,
  observeDiagnostic: (
    node: HTMLVideoElement,
    metadata: VideoFrameCallbackMetadata,
    count: number
  ) => void
) {
  useEffect(() => {
    const node = video.current;
    if (!enabled || !node?.requestVideoFrameCallback) return;
    let disposed = false;
    let callback = 0;
    let start: { time: number; frames: number } | null = null;
    let previousFrames: number | undefined;
    const reset = () => {
      start = null;
      previousFrames = undefined;
      if (showFrameRate) report(inactiveStatus);
    };
    reset();
    node.addEventListener('seeking', reset);
    const observe: VideoFrameRequestCallback = (_now, metadata) => {
      if (disposed) return;
      if (node.seeking) {
        reset();
        callback = node.requestVideoFrameCallback(observe);
        return;
      }
      observeDiagnostic(
        node,
        metadata,
        Math.max(1, metadata.presentedFrames - (previousFrames ?? metadata.presentedFrames - 1))
      );
      previousFrames = metadata.presentedFrames;
      if (!start) start = { time: metadata.expectedDisplayTime, frames: metadata.presentedFrames };
      const elapsed = metadata.expectedDisplayTime - start.time;
      if (elapsed >= PREVIEW_STATISTICS_INTERVAL_MS) {
        const nativeVideoFPS = ((metadata.presentedFrames - start.frames) * 1000) / elapsed;
        const next: ReviewPreviewPresentationStatus = {
          phase: 'inactive',
          actualRaster: null,
          presentedFPS: null,
          nativeVideoFPS,
        };
        if (showFrameRate) report(next);
        start = { time: metadata.expectedDisplayTime, frames: metadata.presentedFrames };
      }
      callback = node.requestVideoFrameCallback(observe);
    };
    callback = node.requestVideoFrameCallback(observe);
    return () => {
      disposed = true;
      node.cancelVideoFrameCallback(callback);
      node.removeEventListener('seeking', reset);
      if (showFrameRate) report(inactiveStatus);
    };
  }, [enabled, video, sourceIdentity, report, showFrameRate, observeDiagnostic]);
}
