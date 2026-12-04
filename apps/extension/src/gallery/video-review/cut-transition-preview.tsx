import { createReviewDecodedSampleSink } from '../../workflows/video-review/decoded-video-sample';
import { prepareDecodedVideoFrame } from '../../features/video/composition/draw/decoded-sample';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import {
  planReviewCutTransitions,
  reviewCutTransitionAt,
  type ReviewCutTransitionPlan,
} from '../../features/video/review/cuts';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  createReviewTransitionFrames,
  reviewTransitionFrameKey,
  isReviewTransitionFrame,
  paintReviewCutTransition,
  type ReviewTransitionFrames,
} from '../../workflows/video-review/cut-transition-frames';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { PreviewLoadingOverlay } from './preview-loading-overlay';
import type { ReviewPreviewRangeSource } from '../../workflows/video-review/preview-rendered-range';

/** Preview-only media input; persistent edits and the native playback clock remain caller-owned. */
export interface ReviewCutPreviewBinding {
  readTimeMap?: (() => import('./transport').ReviewTransportTimeMapSnapshot) | undefined;
  file: File;
  duration: number;
  edits: readonly ReviewEdit[];
  time: number;
  renderedRange?: ReviewPreviewRangeSource | undefined;
}

export type ReviewCutPreviewRaster = { active: boolean; frame: HTMLCanvasElement | null };

/** Keep asynchronous plane conversion outside the callback that owns native presentation time. */
async function captureNativeCutRaster(
  video: HTMLVideoElement,
  previous: HTMLCanvasElement | null,
  signal: AbortSignal,
  isCurrent: () => boolean
) {
  const raster = previous ?? document.createElement('canvas');
  raster.width = Math.max(1, video.videoWidth);
  raster.height = Math.max(1, video.videoHeight);
  const context = raster.getContext('2d');
  if (!context) return null;
  const captured = await prepareDecodedVideoFrame(new VideoFrame(video), signal);
  try {
    if (signal.aborted || !isCurrent() || video.seeking) return null;
    context.drawImage(captured, 0, 0, raster.width, raster.height);
    return raster;
  } finally {
    captured.close();
  }
}

/** Conceals the native raster while composing a transition, including pending seeks and loads. */
export function ReviewCutTransitionPreview(props: {
  binding: ReviewCutPreviewBinding;
  video: RefObject<HTMLVideoElement | null>;
  style: CSSProperties;
  onRaster?: ((raster: ReviewCutPreviewRaster) => void) | undefined;
}) {
  const { binding, onRaster } = props;
  const { plans, blend, current, retry } = useReviewCutTransitionProvider(binding);
  const canvas = useRef<HTMLCanvasElement>(null);
  const mediaTime = useRef(NaN);
  const nativeRaster = useRef<HTMLCanvasElement | null>(null);
  const latest = useRef({
    blend,
    frames: current?.frames ?? null,
    lease: current?.lease,
    plans,
  });
  latest.current = {
    blend,
    frames: current?.frames ?? null,
    lease: current?.lease,
    plans,
  };
  const paint = () => {
    const node = canvas.current;
    const video = props.video.current;
    const context = node?.getContext('2d');
    const state = latest.current;
    if (!node || !video || !context || !state.blend) return;
    const active = state.blend;
    if (!state.frames || !state.lease?.active) return;
    node.width = Math.max(1, video.videoWidth);
    node.height = Math.max(1, video.videoHeight);
    paintReviewCutTransition(context, node, active, state.frames, {
      timestamp: video.seeking ? NaN : mediaTime.current,
      draw: (target, x, y, width, height) =>
        target.drawImage(nativeRaster.current!, x, y, width, height),
    });
  };
  const paintRef = useRef(paint);
  paintRef.current = paint;
  useLayoutEffect(() => paintRef.current(), [blend, current]);
  const activeBlend = Boolean(blend);
  useLayoutEffect(() => {
    onRaster?.({
      active: activeBlend,
      frame: activeBlend && current?.frames ? canvas.current : null,
    });
  }, [activeBlend, current, onRaster]);
  useLayoutEffect(() => () => onRaster?.({ active: false, frame: null }), [onRaster]);
  useEffect(() => {
    mediaTime.current = NaN;
    nativeRaster.current = null;
    const video = props.video.current;
    if (!video || !video.requestVideoFrameCallback) return;
    let callback = 0;
    const controller = new AbortController();
    let revision = 0;
    const seeking = () => {
      revision += 1;
      mediaTime.current = NaN;
    };
    video.addEventListener('seeking', seeking);
    const frame: VideoFrameRequestCallback = async (_now, metadata) => {
      mediaTime.current = NaN;
      const permitted = latest.current.plans.some(
        (plan) =>
          isReviewTransitionFrame(metadata.mediaTime, plan.left) ||
          isReviewTransitionFrame(metadata.mediaTime, plan.right)
      );
      if (!video.seeking && permitted) {
        const capturedRevision = revision;
        try {
          const raster = await captureNativeCutRaster(
            video,
            nativeRaster.current,
            controller.signal,
            () => revision === capturedRevision
          );
          if (
            raster &&
            !controller.signal.aborted &&
            revision === capturedRevision &&
            !video.seeking
          ) {
            nativeRaster.current = raster;
            mediaTime.current = metadata.mediaTime;
          }
        } catch {
          // Endpoint frames remain authoritative when the native capture is unavailable.
          if (!controller.signal.aborted && revision === capturedRevision) mediaTime.current = NaN;
        }
      }
      if (!controller.signal.aborted) {
        paintRef.current();
        callback = video.requestVideoFrameCallback(frame);
      }
    };
    callback = video.requestVideoFrameCallback(frame);
    return () => {
      controller.abort();
      video.removeEventListener('seeking', seeking);
      video.cancelVideoFrameCallback(callback);
    };
  }, [props.video, binding.file]);
  if (!blend) return null;
  return (
    <>
      <canvas
        ref={canvas}
        data-ui="gallery.videoReview.cutTransitionCanvas"
        className="pointer-events-none bg-black"
        style={props.style}
      />
      {!current?.frames ? (
        current?.failed ? (
          <div
            role="alert"
            className={`absolute inset-0 flex flex-col items-center justify-center gap-2
              bg-black p-2 text-center text-xs text-white`}
          >
            <span>{translate('gallery.videoReview.cutTransitionFramesUnavailable')}</span>
            <ReviewButton label={translate('gallery.videoReview.retry')} onClick={retry} />
          </div>
        ) : (
          <div
            role="status"
            aria-label={translate('gallery.videoReview.zoomPreviewLoading')}
            className="pointer-events-none absolute inset-0 bg-black"
          >
            <PreviewLoadingOverlay
              active
              label={translate('gallery.videoReview.zoomPreviewLoading')}
            />
          </div>
        )
      ) : null}
    </>
  );
}

/** Endpoint acquisition without the hybrid painter or native frame callback loop.
 * Read after preparation and consume synchronously while the returned lease remains active.
 */
export function useReviewCutTransitionProvider(
  binding: ReviewCutPreviewBinding | undefined,
  managed = false,
  admit?: (bytes: readonly [number, number]) => { release(): void }
) {
  const { plans, blend } = useReviewCutTransitionProjection(binding, managed);
  const file = binding?.file;
  const bindingTime = binding?.time;
  const [requested, setRequested] = useState<{
    file: File | undefined;
    plans: readonly ReviewCutTransitionPlan[];
    bindingTime: number | undefined;
    next: ReviewCutTransitionPlan | undefined;
  }>();
  const finalPlan = plans.at(-1);
  const next =
    managed &&
    requested?.plans === plans &&
    requested.file === file &&
    requested.bindingTime === bindingTime
      ? requested.next
      : (blend?.plan ?? plans.find((plan) => plan.seam + plan.after > (bindingTime ?? 0)));
  const { current, retry } = useTransitionEndpoints(
    file,
    next,
    managed,
    admit,
    managed && finalPlan ? reviewTransitionFrameKey(finalPlan) : undefined
  );
  const snapshot = { file, plans, current, managed, next, bindingTime };
  const latest = useRef(snapshot);
  latest.current = snapshot;
  return {
    plans,
    blend,
    current,
    retry,
    read(time: number, advance = true) {
      const value = latest.current;
      const sampled = reviewCutTransitionAt(time, value.plans);
      const next = sampled?.plan ?? value.plans.find((plan) => plan.seam + plan.after > time);
      // Only a change of endpoint pair reaches React; frame time remains transport-owned.
      if (advance && value.managed && next !== value.next) {
        value.next = next;
        setRequested({
          file: value.file,
          plans: value.plans,
          bindingTime: value.bindingTime,
          next,
        });
      }
      if (!sampled) return null;
      const key = reviewTransitionFrameKey(sampled.plan);
      const admitted =
        value.current?.lease.active && value.current.key === key ? value.current : null;
      return {
        blend: sampled,
        allocationBytes: admitted?.allocationBytes ?? null,
        frames: admitted?.frames ?? null,
        lease: admitted?.lease,
        failed: admitted?.failed ?? false,
      };
    },
  };
}

type TransitionEndpointLease = {
  active: boolean;
  retain(): (() => void) | undefined;
};

/** Owns endpoint decoding and invalidates every published pair before disposing it. */
function useTransitionEndpoints(
  file: File | undefined,
  next: ReviewCutTransitionPlan | undefined,
  managed: boolean,
  admit: ((bytes: readonly [number, number]) => { release(): void }) | undefined,
  finalKey: string | undefined
) {
  const latest = useRef(next);
  latest.current = next;
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    file: File;
    key: string;
    frames: ReviewTransitionFrames | null;
    allocationBytes: readonly [number, number] | null;
    failed: boolean;
    lease: TransitionEndpointLease;
  } | null>(null);
  // Keep only an already admitted final pair for a backward seek on the same file.
  const retained =
    loaded?.lease.active && loaded.file === file && loaded.frames && loaded.key === finalKey;
  const key = next ? reviewTransitionFrameKey(next) : retained ? loaded.key : '';
  useEffect(() => {
    const next = latest.current;
    if (!file || !next || reviewTransitionFrameKey(next) !== key) return;
    const controller = new AbortController();
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    let owner: ReturnType<typeof createReviewTransitionFrames> | null = null;
    let reservation: { release(): void } | undefined;
    let borrowers = 0;
    let disposed = false;
    const disposeRetired = () => {
      if (lease.active || borrowers || disposed) return;
      disposed = true;
      owner?.dispose();
      reservation?.release();
      reservation = undefined;
      input.dispose();
    };
    const lease: TransitionEndpointLease = {
      active: true,
      retain() {
        if (!lease.active) return;
        borrowers++;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          borrowers--;
          disposeRetired();
        };
      },
    };
    setLoaded(null);
    void (async () => {
      try {
        const track = await input.getPrimaryVideoTrack();
        controller.signal.throwIfAborted();
        if (!track) throw new Error('Video track unavailable.');
        owner = createReviewTransitionFrames(
          createReviewDecodedSampleSink(
            new VideoSampleSink(track),
            controller.signal,
            await track.getDecoderConfig()
          ),
          controller.signal
        );
        const frames = await owner.load(next);
        controller.signal.throwIfAborted();
        const allocationBytes = managed && frames ? transitionAllocation(frames) : null;
        if (allocationBytes) reservation = admit?.(allocationBytes);
        setLoaded({ file, key, frames, allocationBytes, failed: !frames, lease });
      } catch {
        owner?.dispose();
        reservation?.release();
        reservation = undefined;
        if (!controller.signal.aborted)
          setLoaded({ file, key, frames: null, allocationBytes: null, failed: true, lease });
      }
    })();
    return () => {
      lease.active = false;
      controller.abort();
      disposeRetired();
    };
  }, [file, key, attempt, managed, admit]);
  const current =
    loaded?.lease.active && loaded.file === file && loaded.key === key ? loaded : null;
  return { current, retry: () => setAttempt((value) => value + 1) };
}

/** Measure decoder payload before publishing or retaining a managed endpoint pair. */
function transitionAllocation(frames: ReviewTransitionFrames): readonly [number, number] {
  const left = frames.left.allocationSize?.();
  const right = frames.right.allocationSize?.();
  if (
    left === undefined ||
    right === undefined ||
    ![left, right, left + right].every((bytes) => Number.isSafeInteger(bytes) && bytes > 0)
  )
    throw new Error('Transition allocation unavailable');
  return [left, right];
}

/** Final output-plane fade, independent of source raster geometry and decoder readiness. */
export function ReviewCutBlackout({ binding }: { binding: ReviewCutPreviewBinding | undefined }) {
  const { blend } = useReviewCutTransitionProjection(binding);
  return blend?.plan.type === 'fade-black' && blend.black > 0 ? (
    <div
      aria-hidden="true"
      data-ui="gallery.videoReview.cutBlackout"
      className="pointer-events-none absolute inset-0 z-40"
      style={{ opacity: blend.black, backgroundColor: blend.plan.color ?? '#000000' }}
    />
  ) : null;
}

function useReviewCutTransitionProjection(
  binding: ReviewCutPreviewBinding | undefined,
  includeStandalone = false
) {
  const duration = binding?.duration;
  const edits = binding?.edits;
  const plans = useMemo(() => {
    if (duration === undefined || !edits) return [];
    const plans = planReviewCutTransitions(duration, edits);
    return includeStandalone
      ? plans
      : plans.filter(
          (plan) =>
            plan.sourceSplit === undefined && !plan.standaloneSplice && plan.scope !== 'video'
        );
  }, [duration, edits, includeStandalone]);
  const blend = reviewCutTransitionAt(binding?.time ?? 0, plans);
  return { plans, blend };
}
