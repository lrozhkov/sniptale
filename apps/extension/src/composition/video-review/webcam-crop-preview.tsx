import { RefreshCw } from 'lucide-react';
import type { CameraSplitSide } from '../../features/video/project/camera/split';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cameraContentFrame } from '../../features/video/project/camera/appearance';
import type {
  QuickEditWebcam,
  QuickEditWebcamCrop,
} from '../../features/video/review/advanced/webcam';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { createInspectorPreviewPresentationSession } from '../../features/video/composition/canvas/preview-presentation';
import { ReviewPreviewRendererContext } from './use-preview-preferences';
import { createWebcamCropPaintOwner } from './webcam-crop-paint';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { PreviewLoadingOverlay } from './preview-loading-overlay';

/** Inspector framing changes image crop only; the scene placement is edited on the main canvas. */
export function ReviewWebcamCropPreview(props: {
  camera: QuickEditWebcam;
  /** A borrowed URL belongs to the mounted sequence owner until this signal aborts. */
  sourceUrl?: (signal: AbortSignal) => Promise<string>;
  crop: QuickEditWebcamCrop;
  time: number;
  width: number;
  height: number;
  paneSide?: CameraSplitSide | undefined;
  onChange(crop: QuickEditWebcamCrop): void;
}) {
  const [draft, setDraft] = useState<QuickEditWebcamCrop | null>(null);
  const gesture = useRef<{
    node: HTMLButtonElement;
    pointer: number;
    x: number;
    y: number;
    dx: number;
    dy: number;
    origin: QuickEditWebcamCrop;
    value: QuickEditWebcamCrop;
  } | null>(null);
  const crop = draft ?? props.crop;
  const { video, canvas, gpuHost, ready, failed, unavailable, retry, sourceSize } =
    useWebcamCropFrame(props, crop);
  const showPresentation = !props.paneSide || ready;
  const clamp = (value: number) => Math.max(-1, Math.min(1, value));
  const cancel = () => {
    const current = gesture.current;
    gesture.current = null;
    setDraft(null);
    if (current?.node.hasPointerCapture(current.pointer))
      current.node.releasePointerCapture(current.pointer);
  };
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);
  useEffect(() => {
    if (props.paneSide && gesture.current) cancel();
  }, [props.paneSide, props.width, props.height, showPresentation]);
  return (
    <div
      data-ui="gallery.videoReview.webcamCrop"
      className="review-webcam-crop-preview"
      data-in-pane={!!props.paneSide || undefined}
    >
      <video ref={video} muted playsInline preload="auto" hidden />
      <button
        type="button"
        aria-label={translate('videoEditor.sidebar.cameraCropPreview')}
        disabled={!ready}
        className="relative mx-auto block w-full touch-none overflow-hidden rounded-sm outline-none
          focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-canvas-selection)]
          bg-[var(--sniptale-color-surface-muted)]"
        style={{
          aspectRatio: `${props.width} / ${props.height}`,
          ...(props.paneSide
            ? { height: '100%' }
            : { maxWidth: `${(144 * props.width) / props.height}px` }),
          cursor: ready ? (draft ? 'grabbing' : 'grab') : undefined,
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !ready || !video.current) return;
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          const box = event.currentTarget.getBoundingClientRect();
          const content = cameraContentFrame(
            box.width,
            box.height,
            sourceSize?.width ?? video.current.videoWidth,
            sourceSize?.height ?? video.current.videoHeight,
            { ...props.camera.appearance, ...props.crop, shape: 'rounded' }
          );
          gesture.current = {
            node: event.currentTarget,
            pointer: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            dx: box.width - content.width,
            dy: box.height - content.height,
            origin: props.crop,
            value: props.crop,
          };
          setDraft(props.crop);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = gesture.current;
          if (!current || current.pointer !== event.pointerId) return;
          current.value = {
            ...current.origin,
            panX:
              Math.abs(current.dx) < 0.01
                ? 0
                : clamp(
                    current.origin.panX +
                      (2 * (event.clientX - current.x) * (props.camera.mirrored ? -1 : 1)) /
                        current.dx
                  ),
            panY:
              Math.abs(current.dy) < 0.01
                ? 0
                : clamp(current.origin.panY + (2 * (event.clientY - current.y)) / current.dy),
          };
          setDraft(current.value);
        }}
        onPointerUp={(event) => {
          const current = gesture.current;
          if (!current || current.pointer !== event.pointerId) return;
          cancel();
          if (
            current.value.panX !== current.origin.panX ||
            current.value.panY !== current.origin.panY
          )
            props.onChange(current.value);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && gesture.current) {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            return;
          }
          const delta = (
            {
              ArrowLeft: [0.1, 0],
              ArrowRight: [-0.1, 0],
              ArrowUp: [0, 0.1],
              ArrowDown: [0, -0.1],
            } as Record<string, number[]>
          )[event.key];
          if (!delta) return;
          event.preventDefault();
          event.stopPropagation();
          props.onChange({
            ...props.crop,
            panX: clamp(props.crop.panX + delta[0]! * (props.camera.mirrored ? -1 : 1)),
            panY: clamp(props.crop.panY + delta[1]!),
          });
        }}
      >
        <canvas
          ref={canvas}
          className="pointer-events-none block h-full w-full"
          style={showPresentation ? undefined : { visibility: 'hidden' }}
        />
        <div
          ref={gpuHost}
          data-ui="gallery.videoReview.webcamCrop.gpuHost"
          style={showPresentation ? undefined : { visibility: 'hidden' }}
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
        <PreviewLoadingOverlay
          active={!ready && !failed && !unavailable}
          label={translate('videoEditor.sidebar.framingPreviewLoading')}
        />
        {!ready && failed ? (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-xs">
            {translate('videoEditor.sidebar.framingPreviewFailed')}
          </span>
        ) : null}
      </button>
      {failed ? (
        <div className={props.paneSide ? 'absolute bottom-1 right-1' : undefined}>
          <ReviewButton
            leadingIcon={RefreshCw}
            label={translate('gallery.videoReview.retry')}
            onClick={retry}
          />
        </div>
      ) : null}
    </div>
  );
}

type CropSourceRequest = NonNullable<
  Parameters<ReturnType<typeof createWebcamCropPaintOwner>['request']>[0]['source']
>;

/** Asset lifetime is independent from seeking and authored crop changes. */
function useWebcamCropFrame(
  props: Parameters<typeof ReviewWebcamCropPreview>[0],
  crop: QuickEditWebcamCrop
) {
  const video = useRef<HTMLVideoElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    gpuHost = useRef<HTMLDivElement>(null);
  const renderer = useContext(ReviewPreviewRendererContext);
  const managed = typeof VideoFrame !== 'undefined';
  const [asset, setAsset] = useState<{ assetId: string; attempt: number; url: string } | null>(
    null
  );
  const [displayed, setDisplayed] = useState<{
    source: CropSourceRequest;
    width: number;
    height: number;
    nextTimestamp?: number;
    heldAtEnd?: true;
    heldSourceEnd?: number;
  } | null>(null);
  const [source, setSource] = useState<{ assetId: string; attempt: number; time: number } | null>(
    null
  );
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0),
    [attempt, setAttempt] = useState(0);
  const paint = useRef<ReturnType<typeof createWebcamCropPaintOwner> | null>(null);
  const sample = props.time - props.camera.offsetSeconds;
  const time = Math.max(0, sample);
  const media = video.current;
  const hasAsset = asset?.assetId === props.camera.assetId && asset.attempt === attempt;
  const duration =
    hasAsset && media && media.getAttribute('src') === asset.url ? media.duration : NaN;
  const heldEnd =
    hasAsset && displayed?.source.url === asset.url && displayed.heldAtEnd
      ? (displayed.heldSourceEnd ?? displayed.nextTimestamp)
      : undefined;
  const end = managed ? heldEnd : Number.isFinite(duration) ? duration : undefined;
  const inPane = !!props.paneSide;
  const unavailable = inPane && (sample < 0 || (end !== undefined && sample >= end));
  const currentSource = useMemo(
    () =>
      hasAsset && !unavailable
        ? { ...asset, time, ...(inPane ? { strictCoverage: true as const } : {}) }
        : null,
    [asset, hasAsset, time, inPane, unavailable]
  );
  const latestSource = useRef<CropSourceRequest | null>(currentSource);
  latestSource.current = currentSource;
  useLayoutEffect(() => {
    const target = canvas.current,
      media = video.current;
    if (!target || !media) return;
    const presenter = createInspectorPreviewPresentationSession({
      fallback: () => canvas.current,
      host: () => gpuHost.current,
    });
    const owner = createWebcamCropPaintOwner({
      target,
      media,
      presenter,
      fail: () => setFailed(true),
      readSource: () => latestSource.current,
      accept: (input, image) => {
        if (input.source) setDisplayed({ source: input.source, ...image });
      },
    });
    paint.current = owner;
    return () => {
      paint.current = null;
      owner.dispose();
      presenter.dispose();
    };
  }, []);
  const latestTime = useRef(time);
  latestTime.current = time;
  const htmlReady =
    !unavailable &&
    source?.assetId === props.camera.assetId &&
    source.attempt === attempt &&
    source.time === time &&
    !failed;
  const displayedEnd = displayed?.heldSourceEnd ?? displayed?.nextTimestamp;
  const publishedSource = displayed?.source;
  const publishedCurrentAsset =
    !!currentSource &&
    publishedSource?.assetId === currentSource.assetId &&
    publishedSource.attempt === currentSource.attempt &&
    publishedSource.url === currentSource.url &&
    publishedSource.strictCoverage === currentSource.strictCoverage;
  const publishedCurrentTime = publishedCurrentAsset && publishedSource.time === time;
  const ready = managed
    ? !failed &&
      (publishedCurrentTime ||
        (publishedCurrentAsset &&
          displayed?.heldAtEnd === true &&
          displayedEnd !== undefined &&
          time >= displayedEnd))
    : htmlReady && (!inPane || publishedCurrentTime);
  const paintReady = managed ? !!currentSource && !failed : htmlReady;
  const { sourceUrl } = props;
  useEffect(() => {
    const media = video.current!;
    const lease = new AbortController();
    let disposed = false,
      url: string | undefined;
    paint.current?.cancel();
    setSource(null);
    setAsset(null);
    setFailed(false);
    const seek = () => {
      media.currentTime = Number.isFinite(media.duration)
        ? Math.min(Math.max(0, media.duration - 0.001), latestTime.current)
        : latestTime.current;
    };
    const loaded = () => {
      if (managed) return;
      if (
        disposed ||
        !url ||
        (media.currentSrc || media.src) !== url ||
        media.seeking ||
        media.readyState < 2
      )
        return;
      const expected = Math.min(Math.max(0, media.duration - 0.001), latestTime.current);
      if (!Number.isFinite(expected) || Math.abs(media.currentTime - expected) > 0.001) return;
      setSource({ assetId: props.camera.assetId, attempt, time: latestTime.current });
      setRevision((value) => value + 1);
    };
    const error = () => {
      if (!disposed) {
        paint.current?.cancel();
        setSource(null);
        setFailed(true);
      }
    };
    const mediaError = () => {
      if (!managed) error();
    };
    const metadata = () => {
      seek();
      setRevision((value) => value + 1);
    };
    media.addEventListener('loadedmetadata', metadata);
    media.addEventListener('loadeddata', loaded);
    media.addEventListener('seeked', loaded);
    media.addEventListener('error', mediaError);
    const source = sourceUrl
      ? sourceUrl(lease.signal)
      : resolveReviewAssetBytes(props.camera.assetId);
    void source
      .then((resource) => {
        if (disposed) return;
        if (!resource) {
          error();
          return;
        }
        url = typeof resource === 'string' ? resource : URL.createObjectURL(resource);
        setAsset({ assetId: props.camera.assetId, attempt, url });
        media.src = url;
        media.load();
      })
      .catch(error);
    return () => {
      disposed = true;
      paint.current?.cancel();
      media.removeEventListener('loadedmetadata', metadata);
      media.removeEventListener('loadeddata', loaded);
      media.removeEventListener('seeked', loaded);
      media.removeEventListener('error', mediaError);
      media.pause();
      media.removeAttribute('src');
      media.load();
      if (url && !sourceUrl) URL.revokeObjectURL(url);
      lease.abort();
    };
  }, [props.camera.assetId, sourceUrl, attempt, managed]);
  useEffect(() => {
    const media = video.current;
    paint.current?.cancel();
    if (media && media.readyState >= 1 && !Number.isNaN(media.duration)) {
      const target = Number.isFinite(media.duration)
        ? Math.min(Math.max(0, media.duration - 0.001), time)
        : time;
      if (media.currentTime !== target) {
        setSource(null);
        media.currentTime = target;
      } else if (!media.seeking && media.readyState >= 2) {
        setSource((current) =>
          current?.assetId === props.camera.assetId && current.attempt === attempt
            ? { ...current, time }
            : current
        );
      }
    }
  }, [time, props.camera.assetId, attempt]);
  useEffect(() => {
    const target = canvas.current;
    if (!target || !paintReady) {
      paint.current?.cancel();
      return;
    }
    const framing = { zoom: crop.zoom, panX: crop.panX, panY: crop.panY };
    const draw = () =>
      paint.current?.request({
        camera: props.camera,
        crop: framing,
        renderer,
        ...(currentSource ? { source: currentSource } : {}),
      });
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(target);
    return () => {
      observer.disconnect();
      paint.current?.cancel();
    };
  }, [
    paintReady,
    currentSource,
    revision,
    props.camera,
    crop.zoom,
    crop.panX,
    crop.panY,
    props.width,
    props.height,
    renderer,
  ]);
  return {
    video,
    canvas,
    gpuHost,
    ready,
    sourceSize: managed ? displayed : null,
    failed: failed && !unavailable,
    unavailable,
    retry: () => {
      paint.current?.reset();
      setAttempt((value) => value + 1);
    },
  };
}
