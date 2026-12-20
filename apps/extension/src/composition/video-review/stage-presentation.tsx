import { useSequenceExecution } from './use-sequence';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { LoaderCircle, X } from 'lucide-react';
import { tryRunWithPersistenceMutationPermit } from '../persistence/infrastructure/mutation-barrier';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import type { ReviewPreviewRendererStatus } from './preview-presentation-state';
import { DelayedLoadingFallback } from '@sniptale/ui/loading-delay';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type PointerEvent,
} from 'react';
import { ReviewRecordingHistoryContext } from './use-recording-history';
import { sameQuickEditCamera } from '../../features/video/review/advanced/motion-blur';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { resolveQuickEditSourceAppearanceAtTime } from '../../features/video/review/advanced/source-style';
import { resolveOverlayComments } from '../../features/video/review/comments';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import { translate, useAppLocale } from '../../platform/i18n';
import type {
  ReviewPreviewFrameStatisticsSource,
  ReviewPreviewPresentationStatus,
} from './preview-presentation-state';
import { ReviewButton } from './controls';
import { useReviewPreviewPresentation } from './use-preview-presentation';
import type { ReviewStageScene } from './stage-geometry';
import type { ReviewStageFocus } from './stage-focus';
import type {
  CanvasComment,
  ReviewAnnotation,
  ReviewSource,
} from '../../features/video/review/types';

type PreviewInput = Parameters<typeof useReviewPreviewPresentation>[0];
/** Presentation input is independent of the stage component that consumes this adapter. */
type PresentationProps = {
  annotationEditing?: Pick<ReviewAnnotationEditing, 'editor'> | undefined;
  cursorAppearance?: PreviewInput['scene']['cursorAppearance'];
  cursorMotions?: PreviewInput['scene']['cursorMotions'];
  recordedCursor?: PreviewInput['scene']['recordedCursor'];
  captions?: PreviewInput['scene']['captions'];
  annotationEffects?: PreviewInput['scene']['annotationEffects'];
  readAsset?: PreviewInput['readAsset'];
  backgroundPending?: boolean | undefined;
  onCaptionSelect?: ((id: string) => void) | undefined;
  video: PreviewInput['video'];
  url: string;
  source: ReviewSource;
  scene?: ReviewStageScene;
  zoom?: Pick<ReviewStageFocus, 'region' | 'projectedRegionIds' | 'selectedKeyId'> | undefined;
  outerFadePlan?: PreviewInput['scene']['outerFadePlan'];
  watermark?:
    | { settings?: PreviewInput['scene']['watermark']; pending?: boolean | undefined }
    | undefined;
  webcam?: PreviewInput['webcam'];
  sourceTime?: number;
  comments?: {
    items: readonly CanvasComment[];
    annotations: readonly ReviewAnnotation[];
    time: number;
  };
  keyCues?: PreviewInput['scene']['keys'] | undefined;
  clickCues?: PreviewInput['scene']['clicks'] | undefined;
  preview?:
    | {
        preferences: PreviewInput['preferences'];
        diagnostics?: PreviewInput['diagnostics'];
        playing: boolean;
        preparingPlayback?: boolean;
        registerVisualStart?: PreviewInput['registerVisualStart'];
        onPresentationActive?: PreviewInput['onPresentationActive'];
        onDecodedSurfaceOwnership?: PreviewInput['onDecodedSurfaceOwnership'];
        interacting?: boolean;
        sourceToResult: PreviewInput['sourceToResult'];
        readPosition?: PreviewInput['readPosition'];
        seekRevision?: number | undefined;
        onRendererStatus?: ((status: ReviewPreviewRendererStatus | null) => void) | undefined;
        onRaster?: ((size: { width: number; height: number } | null) => void) | undefined;
        sourceFrameRate?: number | undefined;
      }
    | undefined;
  cutPreview?: PreviewInput['cut'];
};

/** Assemble authored stage layers into the renderer scene, including editor-visible comments. */
function stagePresentationScene(
  props: Pick<
    PresentationProps,
    | 'cursorAppearance'
    | 'cursorMotions'
    | 'recordedCursor'
    | 'source'
    | 'captions'
    | 'annotationEffects'
    | 'scene'
    | 'outerFadePlan'
    | 'watermark'
    | 'webcam'
    | 'comments'
    | 'keyCues'
    | 'clickCues'
  >
): Parameters<typeof useReviewPreviewPresentation>[0]['scene'] {
  return {
    ...(props.cursorAppearance ? { cursorAppearance: props.cursorAppearance } : {}),
    ...(props.cursorMotions ? { cursorMotions: props.cursorMotions } : {}),
    ...(props.recordedCursor !== undefined ? { recordedCursor: props.recordedCursor } : {}),
    ...(props.captions ? { captions: props.captions } : {}),
    ...(props.annotationEffects ? { annotationEffects: props.annotationEffects } : {}),
    outerFadePlan: props.outerFadePlan,
    source: { width: props.source.width, height: props.source.height },
    ...(props.scene?.sourceFilters ? { sourceFilters: props.scene.sourceFilters } : {}),
    ...(props.scene?.sourceStyles?.length ? { sourceStyles: props.scene.sourceStyles } : {}),
    ...(props.scene?.canvas ? { canvas: props.scene.canvas } : {}),
    background: props.scene?.background ?? { enabled: false },
    ...(props.scene?.windowHeader ? { windowHeader: props.scene.windowHeader } : {}),
    ...(props.watermark ? { watermark: props.watermark.settings } : {}),
    ...(props.webcam ? { webcam: props.webcam.settings } : {}),
    zoomRegions: props.scene?.focus?.regions ?? [],
    comments: resolveOverlayComments({
      canvasComments: [...(props.comments?.items ?? [])],
      annotations: [...(props.comments?.annotations ?? [])],
    }),
    keys: props.keyCues ?? [],
    clicks: props.clickCues ?? [],
  };
}

/** Paused target editing overrides interpolation only when its camera actually differs. */
function pausedCameraOverride(
  scene: PresentationProps['scene'],
  playing: boolean,
  source: ReviewSource
) {
  if (playing || !scene) return undefined;
  const time = scene.focus?.time ?? 0;
  const appearance = scene.sourceStyles?.length
    ? resolveQuickEditSourceAppearanceAtTime(
        {
          background: scene.background,
          ...(scene.windowHeader ? { windowHeader: scene.windowHeader } : {}),
          ...(scene.sourceFilters ? { sourceFilters: scene.sourceFilters } : {}),
        },
        scene.sourceStyles,
        time
      )
    : null;
  const evaluated = evaluateQuickEditCameraAtTime(scene.focus?.regions ?? [], time, {
    ...scene,
    ...(appearance
      ? { background: appearance.background, windowHeader: appearance.windowHeader }
      : {}),
    source,
  });
  return sameQuickEditCamera(scene.camera, evaluated) ? undefined : scene.camera;
}

/** Convert stage geometry and gesture state into one manual presentation request. */
export function useStagePresentation(
  props: PresentationProps,
  publication: RefObject<HTMLDivElement | null>,
  watermarkOutput: { width: number; height: number },
  size: { width: number; height: number },
  onGeometry?: PreviewInput['onGeometry']
) {
  const [interaction, setInteraction] = useState<number | null>(null);
  const nextInteraction = useRef(0);
  const pendingInteraction = useRef<{
    pointerId: number | undefined;
    x: number;
    y: number;
  } | null>(null);
  const pointerMoveListener = useRef<((event: globalThis.PointerEvent) => void) | null>(null);
  useEffect(() => {
    const stopPending = () => {
      pendingInteraction.current = null;
      if (pointerMoveListener.current) {
        globalThis.window.removeEventListener('pointermove', pointerMoveListener.current, true);
        pointerMoveListener.current = null;
      }
    };
    const finish = () => {
      stopPending();
      setInteraction(null);
    };
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
    };
    globalThis.window.addEventListener('pointerup', finish);
    globalThis.window.addEventListener('pointercancel', finish);
    globalThis.window.addEventListener('blur', finish);
    globalThis.window.addEventListener('keydown', cancel);
    return () => {
      stopPending();
      globalThis.window.removeEventListener('pointerup', finish);
      globalThis.window.removeEventListener('pointercancel', finish);
      globalThis.window.removeEventListener('blur', finish);
      globalThis.window.removeEventListener('keydown', cancel);
    };
  }, []);
  const recordingHistory = useContext(ReviewRecordingHistoryContext);
  const focus = props.zoom?.region;
  const areaKind = focus?.border
    ? 'border'
    : focus?.spotlight?.effect === 'magnify'
      ? 'spotlight'
      : null;
  const focusAreaGesture: PreviewInput['focusAreaGesture'] =
    interaction !== null && focus && areaKind
      ? {
          id: focus.id,
          projectedRegionIds: props.zoom?.projectedRegionIds,
          keyId: props.zoom?.selectedKeyId,
          kind: areaKind,
          sequence: interaction,
        }
      : undefined;
  const montage = useSequenceExecution();
  const presentation = useReviewPreviewPresentation({
    ...(montage ? { montage } : {}),
    video: props.video,
    ...(onGeometry ? { onGeometry } : {}),
    host: publication,
    sourceIdentity: props.url,
    ...(recordingHistory && recordingHistory.sourceIdentity === props.url
      ? { recordingHistory }
      : {}),
    ...(props.preview?.onPresentationActive
      ? { onPresentationActive: props.preview.onPresentationActive }
      : {}),
    ...(props.preview?.onDecodedSurfaceOwnership
      ? { onDecodedSurfaceOwnership: props.preview.onDecodedSurfaceOwnership }
      : {}),
    ...(props.readAsset ? { readAsset: props.readAsset } : {}),
    sourceFrameRate: props.preview?.sourceFrameRate,
    assetsPending: Boolean(props.backgroundPending || props.watermark?.pending),
    scene: stagePresentationScene(props),
    canonical: watermarkOutput,
    css: size,
    preferences: props.preview?.preferences ?? DEFAULT_QUICK_PREVIEW_PREFERENCES,
    diagnostics: props.preview?.diagnostics,
    playing: props.preview?.playing ?? false,
    preparingPlayback: props.preview?.preparingPlayback ?? false,
    registerVisualStart: props.preview?.registerVisualStart,
    interacting: interaction !== null || !!props.preview?.interacting,
    annotationMovement: props.annotationEditing?.editor.movement,
    annotationGesture: props.annotationEditing?.editor.lane?.instances.find(
      (entry) => entry.id === props.annotationEditing?.editor.gestureId
    ),
    focusAreaGesture,
    visible: true,
    pausedSourceTime:
      props.sourceTime ?? props.comments?.time ?? props.video.current?.currentTime ?? 0,
    pausedResultTime: props.scene?.focus?.time ?? 0,
    sourceToResult: props.preview?.sourceToResult ?? ((time) => time),
    readPosition: props.preview?.readPosition,
    seekRevision: props.preview?.seekRevision,
    cameraTransform: pausedCameraOverride(
      props.scene,
      props.preview?.playing ?? false,
      props.source
    ),
    cut: props.cutPreview,
    webcam: props.webcam,
  });
  const onRendererStatus = props.preview?.onRendererStatus;
  const rendererBackend = presentation.status.renderer?.backend;
  const rendererFallback = presentation.status.renderer?.fallback;
  const decodedSourceIdentity = presentation.status.renderer?.decodedSourceIdentity;
  useEffect(() => {
    onRendererStatus?.(
      rendererBackend
        ? {
            backend: rendererBackend,
            ...(rendererFallback ? { fallback: rendererFallback } : {}),
            ...(decodedSourceIdentity ? { decodedSourceIdentity } : {}),
          }
        : null
    );
  }, [onRendererStatus, rendererBackend, rendererFallback, decodedSourceIdentity]);
  const onRaster = props.preview?.onRaster;
  const rasterWidth = presentation.status.actualRaster?.width;
  const rasterHeight = presentation.status.actualRaster?.height;
  useEffect(() => {
    onRaster?.(
      rasterWidth === undefined || rasterHeight === undefined
        ? null
        : { width: rasterWidth, height: rasterHeight }
    );
  }, [onRaster, rasterWidth, rasterHeight]);
  return {
    presentation,
    beginInteraction(event: PointerEvent<HTMLDivElement>) {
      // Feedback navigation must not reprepare and unmount its own click target.
      if (
        event.target instanceof Element &&
        event.target.closest('[data-ui="gallery.videoReview.captionConflicts"]')
      )
        return;
      if (event.button !== 0) return;
      const pointerId = typeof event.pointerId === 'number' ? event.pointerId : undefined;
      pendingInteraction.current = { pointerId, x: event.clientX, y: event.clientY };
      if (!pointerMoveListener.current) {
        const onPointerMove = (moveEvent: globalThis.PointerEvent) => {
          const pending = pendingInteraction.current;
          if (!pending) return;
          const movePointerId =
            typeof moveEvent.pointerId === 'number' ? moveEvent.pointerId : undefined;
          if (
            pending.pointerId !== undefined &&
            movePointerId !== undefined &&
            movePointerId !== pending.pointerId
          )
            return;
          if (moveEvent.clientX === pending.x && moveEvent.clientY === pending.y) return;
          pendingInteraction.current = null;
          if (pointerMoveListener.current === onPointerMove) {
            globalThis.window.removeEventListener('pointermove', onPointerMove, true);
            pointerMoveListener.current = null;
          }
          setInteraction(++nextInteraction.current);
        };
        pointerMoveListener.current = onPointerMove;
        globalThis.window.addEventListener('pointermove', onPointerMove, true);
      }
    },
  };
}

const CAPTION_CONFLICT_DISMISSED_STORAGE_KEY = 'sniptale.gallery.caption-conflict-dismissed';

function readCaptionConflictDismissed(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage.getItem(CAPTION_CONFLICT_DISMISSED_STORAGE_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function writeCaptionConflictDismissed(): Promise<void> {
  try {
    if (typeof window === 'undefined') return Promise.resolve();
    const storage = window.localStorage;
    return tryRunWithPersistenceMutationPermit(() => {
      try {
        storage.setItem(CAPTION_CONFLICT_DISMISSED_STORAGE_KEY, '1');
      } catch {
        // Advisory notice dismissal must fail soft.
      }
    }).then(
      () => undefined,
      () => undefined
    );
  } catch {
    return Promise.resolve();
  }
}

const FOCUS_HIDDEN_SELECTOR = '[hidden],[aria-hidden="true"],[inert],fieldset:disabled';
const PREVIEW_FOCUSABLE_SELECTOR =
  'button:not(:disabled),summary,input:not(:disabled),[tabindex="0"]';

function isUsableFocusTarget(
  element: HTMLElement | null,
  notice: HTMLElement | null
): element is HTMLElement {
  if (!element || !element.isConnected || element === document.body || notice?.contains(element)) {
    return false;
  }
  if (element.closest(FOCUS_HIDDEN_SELECTOR)) return false;
  return !('disabled' in element && Boolean((element as HTMLButtonElement).disabled));
}

function findPreviewFallbackFocus(notice: HTMLElement): HTMLElement | null {
  const container =
    notice.closest<HTMLElement>('[data-ui="gallery.videoReview.previewFrame"]') ??
    notice.closest<HTMLElement>('[data-ui="gallery.videoReview.workspaceSurface"]') ??
    notice.parentElement;
  if (!container) return null;
  const control =
    Array.from(container.querySelectorAll<HTMLElement>(PREVIEW_FOCUSABLE_SELECTOR)).find((el) =>
      isUsableFocusTarget(el, notice)
    ) ?? null;
  if (control) return control;
  if (!container.hasAttribute('tabindex')) container.tabIndex = -1;
  return container;
}

/** Presentation feedback is independent of authored scene layers and handles. */
export function ReviewStagePresentationFeedback({
  presentation,
  showFrameRate,
  waitingReason,
  nativeWaiting,
  captions,
  onCaptionSelect,
}: {
  presentation: Omit<
    ReturnType<typeof useReviewPreviewPresentation>,
    'frameStatistics' | 'status' | 'onClickPreview' | 'clickPreviews'
  > & {
    frameStatistics?: ReviewPreviewFrameStatisticsSource | undefined;
    status: ReturnType<typeof useReviewPreviewPresentation>['status'] &
      Partial<Pick<ReviewPreviewPresentationStatus, 'presentedFPS' | 'nativeVideoFPS'>>;
  };
  showFrameRate: boolean;
  waitingReason?: string | undefined;
  nativeWaiting?: boolean | undefined;
  captions?: PresentationProps['captions'];
  onCaptionSelect?: PresentationProps['onCaptionSelect'];
}) {
  const [captionConflictsDismissed, setCaptionConflictsDismissed] = useState(
    readCaptionConflictDismissed
  );
  const captionConflictsNotice = useRef<HTMLDivElement>(null);
  const priorCaptionConflictFocus = useRef<HTMLElement | null>(null);
  const manual = presentation.active;
  const showCaptionConflicts =
    manual &&
    presentation.status.phase === 'ready' &&
    !captionConflictsDismissed &&
    !!presentation.status.captionConflicts?.length;
  useEffect(() => {
    if (!showCaptionConflicts) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !captionConflictsNotice.current?.contains(active)
    ) {
      priorCaptionConflictFocus.current = active;
    }
  }, [showCaptionConflicts]);
  const dismissCaptionConflicts = () => {
    const notice = captionConflictsNotice.current;
    if (notice?.contains(document.activeElement)) {
      const destination = isUsableFocusTarget(priorCaptionConflictFocus.current, notice)
        ? priorCaptionConflictFocus.current
        : findPreviewFallbackFocus(notice);
      destination?.focus({ preventScroll: true });
    }
    setCaptionConflictsDismissed(true);
    void writeCaptionConflictDismissed();
  };
  const cameraFailed = manual && presentation.webcamManual.phase === 'failed';
  const failed = cameraFailed || presentation.status.phase === 'failed';
  const replacing =
    manual && presentation.status.phase === 'pending' && presentation.status.actualRaster !== null;
  const waiting = [
    waitingReason,
    manual && !failed && presentation.status.phase !== 'ready'
      ? translate(
          replacing ? 'gallery.videoReview.previewUpdating' : 'gallery.videoReview.previewLoading'
        )
      : nativeWaiting && !failed
        ? translate('gallery.videoReview.previewLoading')
        : null,
  ]
    .filter(
      (value, index, items): value is string => Boolean(value) && items.indexOf(value) === index
    )
    .join('\n');
  return (
    <>
      {showCaptionConflicts && (
        <div
          ref={captionConflictsNotice}
          role="alert"
          data-ui="gallery.videoReview.captionConflicts"
          onFocus={(event) => {
            if (
              event.relatedTarget instanceof HTMLElement &&
              event.relatedTarget !== document.body &&
              !captionConflictsNotice.current?.contains(event.relatedTarget)
            ) {
              priorCaptionConflictFocus.current = event.relatedTarget;
            }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape') {
              event.preventDefault();
              dismissCaptionConflicts();
            }
          }}
          className={[
            'absolute inset-x-0 top-0 z-40 flex max-h-32 items-start gap-2 overflow-y-auto',
            'bg-[var(--sniptale-color-surface-panel)] px-3 py-1 text-xs',
          ].join(' ')}
        >
          <div className="min-w-0 flex-1">
            <p>{translate('gallery.videoReview.captionConflict')}</p>
            <p>{translate('gallery.videoReview.captionConflictHint')}</p>
            {presentation.status.captionConflicts?.some((entry) => entry.conservative) && (
              <p>{translate('gallery.videoReview.captionConflictPossible')}</p>
            )}
            {[
              ...new Set(
                (presentation.status.captionConflicts ?? []).map((entry) => entry.fragmentId)
              ),
            ]
              .slice(0, 5)
              .map((id) => {
                const fragment = captions?.document?.fragments.find((entry) => entry.id === id);
                return fragment && onCaptionSelect ? (
                  <ReviewButton
                    key={id}
                    className="max-w-full justify-start"
                    label={translate('gallery.videoReview.captionConflictJump').replace(
                      '{text}',
                      fragment.text.slice(0, 80)
                    )}
                    onClick={() => onCaptionSelect(id)}
                  >
                    <span className="min-w-0 truncate">
                      {fragment.text.slice(0, 80)}
                      {fragment.text.length > 80 ? '…' : ''}
                    </span>
                  </ReviewButton>
                ) : null;
              })}
          </div>
          <ContentToolbarButton
            type="button"
            tone="utility"
            size="compact"
            className="shrink-0"
            dataUi="gallery.videoReview.captionConflictsDismiss"
            data-local-space-activation="true"
            title={translate('gallery.videoReview.dismissFeedback')}
            aria-label={translate('gallery.videoReview.dismissFeedback')}
            onClick={dismissCaptionConflicts}
          >
            <X size={16} aria-hidden="true" />
          </ContentToolbarButton>
        </div>
      )}
      {failed ? (
        <div
          role="alert"
          data-ui="gallery.videoReview.previewFailure"
          className={[
            'absolute inset-x-0 top-0 z-40 flex max-h-full items-start gap-3 overflow-y-auto border-b',
            'border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel-glass)] p-3',
            'text-sm text-[var(--sniptale-color-text-primary)] shadow-[var(--sniptale-shadow-sm)]',
            'backdrop-blur-[var(--sniptale-glass-blur)]',
          ].join(' ')}
        >
          <span className="min-w-0 flex-1 self-center">
            {translate(
              cameraFailed
                ? 'gallery.videoReview.webcamFailed'
                : 'gallery.videoReview.previewFailed'
            )}
          </span>
          <ReviewButton
            className="shrink-0"
            label={translate('gallery.videoReview.retry')}
            onClick={presentation.retry}
          />
        </div>
      ) : null}
      <div
        data-ui="gallery.videoReview.previewPerformance"
        className={[
          'absolute bottom-2 left-2 z-40 flex items-center gap-1.5 rounded',
          'bg-[var(--sniptale-color-surface-panel)] px-1.5 py-0.5 text-xs tabular-nums empty:hidden',
        ].join(' ')}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {waiting ? (
          <DelayedLoadingFallback
            delayMs={1000}
            fallback={
              <span
                role="status"
                data-ui="gallery.videoReview.previewWaiting"
                className="inline-flex items-center"
                title={waiting}
                aria-label={waiting}
              >
                <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
              </span>
            }
          />
        ) : null}
        {showFrameRate ? (
          <ReviewPreviewFrameRate
            source={presentation.frameStatistics}
            manual={manual}
            presentedFPS={presentation.status.presentedFPS ?? null}
            nativeVideoFPS={presentation.status.nativeVideoFPS ?? null}
          />
        ) : null}
      </div>
    </>
  );
}

const noFrameStatisticsSubscription = () => () => {};

/** FPS publications update only this output; renderer readiness stays with the stage. */
function ReviewPreviewFrameRate(props: {
  source: ReviewPreviewFrameStatisticsSource | undefined;
  manual: boolean;
  presentedFPS: number | null;
  nativeVideoFPS: number | null;
}) {
  useAppLocale();
  const fallback = useMemo(
    () => ({ presentedFPS: props.presentedFPS, nativeVideoFPS: props.nativeVideoFPS }),
    [props.presentedFPS, props.nativeVideoFPS]
  );
  const value = useSyncExternalStore(
    props.source?.subscribe ?? noFrameStatisticsSubscription,
    props.source?.read ?? (() => fallback)
  );
  return (
    <output
      data-ui="gallery.videoReview.previewFPS"
      title={translate(
        props.manual
          ? 'gallery.videoReview.previewPresentedFrameRate'
          : 'gallery.videoReview.previewNativeFrameRate'
      )}
    >
      {(props.manual ? value.presentedFPS : value.nativeVideoFPS)?.toFixed(1) ?? '—'} FPS
    </output>
  );
}

/** Header loading has its own recoverable notice above the rendered scene. */
export function ReviewHeaderFailure(props: { failed: boolean; retry(): void }) {
  if (!props.failed) return null;
  return (
    <div
      role="alert"
      className={[
        'absolute inset-x-0 top-0 z-20 flex items-center gap-2',
        'bg-[var(--sniptale-color-surface-panel)] p-2 text-xs',
      ].join(' ')}
    >
      <span>{translate('gallery.videoReview.windowHeaderFailed')}</span>
      <ReviewButton label={translate('gallery.videoReview.retry')} onClick={props.retry} />
    </div>
  );
}
