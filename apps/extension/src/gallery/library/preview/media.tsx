import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AudioPreviewPlayer } from '../audio-transport';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';
import { DelayedLoadingFallback } from '@sniptale/ui/loading-delay';
import { translate } from '../../../platform/i18n';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryScenarioExportItem,
  isGalleryScenarioItem,
  isGalleryVideoProjectItem,
} from '../items';
import { isImageKind, isVideoKind, MediaThumb } from '../ui';
import { PreviewVideo } from '../../../composition/library-preview/video-player';
import { PreviewFloatingControl } from '../../../composition/library-preview/preview-floating-control';
import { PreviewZoomControls } from '../../../composition/library-preview/image-zoom-controls';
import { PreviewScenarioStage } from './scenario-stage';
import type { PreviewPanelProps } from './types';
import { usePreviewImageZoom } from '../../../composition/library-preview/usePreviewImageZoom';
import './navigation-zones.css';
import { PreviewNavigationZone } from './navigation-zones';
import {
  usePreviewMediaTransition,
  usePreviewMediaTransitionAnimation,
} from './usePreviewMediaTransition';

type VideoDurationListener = (itemId: string, src: string, duration: number) => void;

function PreviewNavigationControls({
  navigation,
}: {
  navigation: PreviewPanelProps['navigation'];
}) {
  if (!navigation) {
    return <div />;
  }

  return (
    <div className="flex items-center gap-1">
      <PreviewFloatingControl
        ariaLabel={translate('gallery.preview.previous')}
        disabled={!navigation.hasPrevious}
        onClick={navigation.onPrevious}
      >
        <ChevronLeft className="h-[18px] w-[18px]" />
      </PreviewFloatingControl>
      <span
        className="min-w-12 px-1.5 py-1 text-center text-[13px] leading-5 font-medium
          tabular-nums text-[var(--sniptale-color-text-secondary)]"
      >
        {navigation.current} / {navigation.total}
      </span>
      <PreviewFloatingControl
        ariaLabel={translate('gallery.preview.next')}
        disabled={!navigation.hasNext}
        onClick={navigation.onNext}
      >
        <ChevronRight className="h-[18px] w-[18px]" />
      </PreviewFloatingControl>
    </div>
  );
}

function PreviewMediaControls(
  props: Pick<PreviewPanelProps, 'inspectorCollapsed' | 'selection'> & {
    isImagePreview: boolean;
    zoomCommandsEnabled: boolean;
    selectionPending: boolean;
    imageZoom: ReturnType<typeof usePreviewImageZoom>;
    navigation: PreviewPanelProps['navigation'];
  }
) {
  return (
    <div
      data-ui="gallery.preview.toolbar"
      className={`relative col-span-full row-start-1 z-10 flex min-h-12 shrink-0 flex-wrap
        items-center justify-between gap-2
        py-1.5 pl-4
        ${props.inspectorCollapsed ? 'pr-24' : 'pr-4'}`}
    >
      <div className="flex shrink-0 items-center gap-2">
        <PreviewNavigationControls navigation={props.navigation} />
        {props.selection && (
          <div className="flex items-center gap-2">
            {props.navigation && (
              <span
                aria-hidden="true"
                className="h-4 w-px bg-[var(--sniptale-color-border-soft)]"
              />
            )}
            <ProductActionButton
              compact
              tone="toggle"
              active={props.selection.selected}
              aria-pressed={props.selection.selected}
              aria-disabled={props.selectionPending}
              className="w-24 shrink-0"
              onClick={props.selectionPending ? undefined : props.selection.toggle}
            >
              {props.selection.selected && <Check size={16} aria-hidden="true" />}
              {translate(
                props.selection.selected
                  ? 'gallery.app.previewSelected'
                  : 'gallery.app.previewSelect'
              )}
            </ProductActionButton>
          </div>
        )}
      </div>
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
        {props.isImagePreview ? (
          <PreviewZoomControls
            controls={props.imageZoom.controls}
            disabled={!props.zoomCommandsEnabled}
          />
        ) : null}
      </div>
    </div>
  );
}

function PreviewMediaSurface(props: {
  children: ReactNode;
  containerRef: ReturnType<typeof usePreviewImageZoom>['viewport']['containerRef'];
  imageZoom: ReturnType<typeof usePreviewImageZoom>;
  isImagePreview: boolean;
  isScenarioPreview: boolean;
  isVideoPreview: boolean;
  transitionRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      ref={(element) => {
        props.containerRef.current = element;
        props.transitionRef.current = element;
      }}
      onPointerDown={props.imageZoom.viewport.handlePointerDown}
      onPointerMove={props.imageZoom.viewport.handlePointerMove}
      onPointerUp={props.imageZoom.viewport.handlePointerEnd}
      onPointerCancel={props.imageZoom.viewport.handlePointerEnd}
      className={`relative ${props.isImagePreview ? 'col-span-full' : 'col-start-2'} row-start-2 min-h-0
        min-w-0 flex-1 overscroll-contain
        ${props.isVideoPreview ? 'p-0' : props.isScenarioPreview ? 'px-4 pt-2 pb-6' : 'p-4'}
        ${
          props.isImagePreview
            ? 'touch-none overflow-auto'
            : props.isScenarioPreview
              ? 'overflow-y-auto'
              : 'overflow-hidden'
        }
        ${
          props.imageZoom.controls.isZoomedFromFit
            ? props.imageZoom.viewport.isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : ''
        }`}
    >
      <div
        data-ui={props.isImagePreview ? 'preview.media.scrollable' : 'preview.media.contained'}
        className={
          props.isImagePreview
            ? 'grid h-max min-h-full w-max min-w-full place-items-center'
            : props.isScenarioPreview
              ? 'grid min-h-full w-full min-w-0 place-items-start justify-items-center'
              : 'grid h-full min-h-0 w-full min-w-0 place-items-center'
        }
      >
        {props.children}
      </div>
    </div>
  );
}

function PreviewMediaContent(
  props: Pick<PreviewPanelProps, 'item' | 'previewUrl' | 'trashMode'> & {
    imageStyle: ReturnType<typeof usePreviewImageZoom>['image']['style'];
    imageReady: ReturnType<typeof usePreviewImageZoom>['image']['ready'];
    isImagePreview: boolean;
    onImageLoad: ReturnType<typeof usePreviewImageZoom>['image']['handleImageLoad'];
    onMediaError: () => void;
    prepareVideo?: boolean;
    spacePlayback?: Parameters<typeof PreviewVideo>[0]['spacePlayback'];
    onVideoReady?: (() => void) | undefined;
    onDuration?: ((duration: number) => void) | undefined;
  }
) {
  if (props.isImagePreview) {
    return (
      <img
        src={props.previewUrl ?? undefined}
        alt={props.item.filename}
        onLoad={props.onImageLoad}
        onError={props.onMediaError}
        style={{ ...props.imageStyle, visibility: props.imageReady ? 'visible' : 'hidden' }}
        draggable={false}
        className="block max-h-none max-w-none shrink-0 select-none ring-1 ring-[var(--sniptale-color-border-subtle)]"
      />
    );
  }

  if (isGalleryMediaItem(props.item) && props.previewUrl && isVideoKind(props.item.kind)) {
    return (
      <div
        data-ui="gallery.preview.video-frame"
        className="h-full min-h-0 w-full min-w-0 overflow-hidden"
        onErrorCapture={props.onMediaError}
      >
        <PreviewVideo
          key={props.previewUrl}
          src={props.previewUrl}
          trashMode={Boolean(props.trashMode)}
          prepare={props.prepareVideo ?? false}
          {...(props.spacePlayback ? { spacePlayback: props.spacePlayback } : {})}
          onReady={props.onVideoReady}
          onDuration={props.onDuration}
          onMediaError={props.onMediaError}
        />
      </div>
    );
  }

  if (isGalleryMediaItem(props.item) && props.previewUrl && props.item.kind === 'audio') {
    return (
      <AudioPreviewPlayer
        key={props.previewUrl}
        src={props.previewUrl}
        name={props.item.filename}
        trashMode={Boolean(props.trashMode)}
        onDuration={props.onDuration}
        onError={props.onMediaError}
      />
    );
  }

  if (isGalleryScenarioItem(props.item) || isGalleryScenarioExportItem(props.item)) {
    return <PreviewScenarioStage item={props.item} trashMode={Boolean(props.trashMode)} />;
  }

  if (
    isGalleryRemoteItem(props.item) ||
    isGalleryVideoProjectItem(props.item) ||
    props.item.type === 'quick-edit-project'
  ) {
    return (
      <div
        data-ui="gallery.preview.project-thumbnail"
        className="grid h-full max-h-[360px] w-full max-w-[640px] place-items-center
          overflow-hidden"
      >
        <MediaThumb item={props.item} fit="contain" />
      </div>
    );
  }

  return null;
}

function PreviewMediaLoadFeedback(props: {
  status: 'loading' | 'missing' | 'error' | 'invalid';
  filename: string;
}) {
  const messageKey = {
    loading: 'gallery.preview.mediaLoading',
    missing: 'gallery.preview.mediaMissing',
    error: 'gallery.preview.mediaUnavailable',
    invalid: 'gallery.preview.mediaInvalid',
  } as const;
  return (
    <p
      data-ui="gallery.preview.mediaStatus"
      role={props.status === 'loading' ? 'status' : 'alert'}
      aria-live={props.status === 'loading' ? 'polite' : 'assertive'}
      className="max-w-md rounded-[4px] border border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)] px-4 py-3 text-center text-sm
        text-[var(--sniptale-color-text-primary)]"
    >
      {translate(messageKey[props.status])}
      {props.status === 'loading' ? (
        <span className="mt-1 block break-words text-xs text-[var(--sniptale-color-text-secondary)]">
          {props.filename}
        </span>
      ) : null}
    </p>
  );
}

function isImagePreviewItem(item: PreviewPanelProps['item']) {
  return (
    item.type === 'image-project' ||
    (isGalleryMediaItem(item) && (isImageKind(item.kind) || item.kind === 'web-archive'))
  );
}

function PreviewMediaFrames(
  props: Pick<PreviewPanelProps, 'item' | 'previewUrl' | 'trashMode'> & {
    transition: ReturnType<typeof usePreviewMediaTransition>;
    imageZoom: ReturnType<typeof usePreviewImageZoom>;
    onVideoDuration?: VideoDurationListener | undefined;
  }
) {
  const { transition, imageZoom } = props;
  const frame = transition.frame;
  const isImagePreview = Boolean(frame?.previewUrl && isImagePreviewItem(frame.item));
  const layers = frame ? [frame] : [];
  if (transition.prepareVideo)
    layers.push({
      item: props.item,
      previewUrl: props.previewUrl,
      naturalSize: null,
      requestKey: 'prepared',
    });

  return (
    <>
      {layers.map((layer) => {
        const prepared = layer.requestKey === 'prepared';
        const layerIsScenario =
          isGalleryScenarioItem(layer.item) || isGalleryScenarioExportItem(layer.item);
        return (
          <div
            key={`${layer.item.id}:${layer.previewUrl ?? ''}`}
            data-ui="gallery.preview.frame"
            data-presented={!prepared}
            inert={prepared || transition.pending}
            aria-hidden={prepared || transition.pending}
            className={
              prepared
                ? 'pointer-events-none absolute inset-4 invisible'
                : layerIsScenario
                  ? 'col-start-1 row-start-1 w-full min-w-0 grid content-start justify-items-center'
                  : 'col-start-1 row-start-1 h-full min-h-0 w-full min-w-0 grid place-items-center'
            }
          >
            <PreviewMediaContent
              item={layer.item}
              trashMode={Boolean(props.trashMode)}
              previewUrl={layer.previewUrl}
              imageStyle={imageZoom.image.style}
              imageReady={imageZoom.image.ready}
              isImagePreview={!prepared && isImagePreview}
              onImageLoad={imageZoom.image.handleImageLoad}
              onMediaError={prepared || !transition.pending ? transition.fail : () => undefined}
              prepareVideo={prepared}
              spacePlayback={prepared ? undefined : transition.pending ? 'blocked' : 'enabled'}
              onVideoReady={prepared ? transition.commitVideo : undefined}
              onDuration={(duration) => {
                if (layer.previewUrl)
                  props.onVideoDuration?.(layer.item.id, layer.previewUrl, duration);
              }}
            />
          </div>
        );
      })}
    </>
  );
}

export function PreviewMedia(
  props: Pick<
    PreviewPanelProps,
    | 'inspectorCollapsed'
    | 'selection'
    | 'item'
    | 'navigation'
    | 'previewUrl'
    | 'previewLoadStatus'
    | 'previewRequestRevision'
    | 'onPresented'
    | 'onEdit'
    | 'trashMode'
  > & { onVideoDuration?: VideoDurationListener | undefined }
) {
  const isImageTarget = isImagePreviewItem(props.item);
  const transition = usePreviewMediaTransition({
    item: props.item,
    previewUrl: props.previewUrl,
    loadStatus: props.previewLoadStatus,
    requestRevision: props.previewRequestRevision,
    onPresented: props.onPresented,
  });
  const frame = transition.frame;
  const isImagePreview = Boolean(frame?.previewUrl && isImagePreviewItem(frame.item));
  const isScenarioPreview = Boolean(
    frame && (isGalleryScenarioItem(frame.item) || isGalleryScenarioExportItem(frame.item))
  );
  const isVideoPreview = Boolean(
    frame?.previewUrl && isGalleryMediaItem(frame.item) && isVideoKind(frame.item.kind)
  );
  const imageZoom = usePreviewImageZoom(
    isImagePreview,
    frame?.previewUrl ?? null,
    frame?.naturalSize ?? null,
    !transition.pending
  );
  const transitionRef = useRef<HTMLDivElement>(null);
  usePreviewMediaTransitionAnimation(transitionRef, frame);
  const feedbackStatus = transition.invalid
    ? 'invalid'
    : props.previewLoadStatus === 'missing' || props.previewLoadStatus === 'error'
      ? props.previewLoadStatus
      : transition.pending
        ? 'loading'
        : null;
  const zoomCommandsEnabled =
    isImagePreview && imageZoom.image.ready && !transition.pending && !transition.invalid;

  return (
    <div
      data-navigation={props.navigation ? 'true' : undefined}
      className="gallery-preview-media @container/preview-media relative flex min-w-0 flex-1 flex-col overflow-hidden
        bg-[var(--sniptale-color-surface-canvas)]"
    >
      <PreviewMediaControls
        selection={props.selection}
        selectionPending={transition.pending}
        inspectorCollapsed={props.inspectorCollapsed}
        isImagePreview={isImageTarget}
        zoomCommandsEnabled={zoomCommandsEnabled}
        navigation={props.navigation}
        imageZoom={imageZoom}
      />
      <div data-ui="gallery.preview.content-row" className="contents">
        {props.navigation ? (
          <PreviewNavigationZone direction="previous" navigation={props.navigation} />
        ) : null}
        <PreviewMediaSurface
          containerRef={imageZoom.viewport.containerRef}
          imageZoom={imageZoom}
          isImagePreview={isImagePreview}
          isScenarioPreview={isScenarioPreview}
          isVideoPreview={isVideoPreview}
          transitionRef={transitionRef}
        >
          <PreviewMediaFrames
            onVideoDuration={props.onVideoDuration}
            transition={transition}
            imageZoom={imageZoom}
            item={props.item}
            previewUrl={props.previewUrl}
            trashMode={Boolean(props.trashMode)}
          />
          {feedbackStatus ? (
            <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
              {feedbackStatus === 'loading' ? (
                <DelayedLoadingFallback
                  key={`${props.previewRequestRevision}:${props.item.id}:${props.previewUrl}`}
                  fallback={
                    <PreviewMediaLoadFeedback status="loading" filename={props.item.filename} />
                  }
                />
              ) : (
                <PreviewMediaLoadFeedback status={feedbackStatus} filename={props.item.filename} />
              )}
            </div>
          ) : null}
        </PreviewMediaSurface>
        {props.navigation ? (
          <PreviewNavigationZone direction="next" navigation={props.navigation} />
        ) : null}
      </div>
    </div>
  );
}
