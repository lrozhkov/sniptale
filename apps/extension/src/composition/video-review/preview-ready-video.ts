import type { ReviewPreparedRangeVideo } from '../../workflows/video-review/preview-rendered-range';

const WEBM_PHASE_TOLERANCE = 0.00051;

export interface ReviewReadyVideoClock {
  time: number;
  epoch: number;
  mapRevision: number;
  seekRevision: number | undefined;
}

function sameEpoch(left: ReviewReadyVideoClock, right: ReviewReadyVideoClock) {
  return (
    left.epoch === right.epoch &&
    left.mapRevision === right.mapRevision &&
    left.seekRevision === right.seekRevision
  );
}

export function supportsReviewReadyVideo() {
  return (
    typeof HTMLVideoElement !== 'undefined' &&
    typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function' &&
    typeof HTMLVideoElement.prototype.cancelVideoFrameCallback === 'function'
  );
}

/** This layer consumes ready media. The live Canvas continues to own the fallback and geometry. */
export function createReviewReadyVideoLayer(args: {
  host: HTMLDivElement;
  media: ReviewPreparedRangeVideo;
  readClock(): ReviewReadyVideoClock | undefined;
  reserve(): { release(): void };
}) {
  const { host, media } = args;
  const element = host.ownerDocument.createElement('video');
  const reservation = args.reserve();
  const period = 1 / media.fps;
  let epoch: ReviewReadyVideoClock | undefined;
  let observedMediaTime: number | undefined;
  let successor: number | undefined;
  let frameCallback: number | undefined;
  let attempt: object | undefined;
  let shown = false;
  let completed = false;
  let disposed = false;

  function setShown(value: boolean) {
    shown = value;
    element.style.opacity = value ? '1' : '0';
  }

  function finish() {
    setShown(false);
    completed = true;
    attempt = undefined;
    if (!element.paused) element.pause();
  }

  function reset() {
    finish();
    completed = false;
    successor = undefined;
    if (element.readyState > 0 && element.currentTime > WEBM_PHASE_TOLERANCE) {
      observedMediaTime = undefined;
      element.currentTime = 0;
    }
  }

  function advance(clock: ReviewReadyVideoClock | undefined) {
    if (disposed) return;
    if (epoch && (!clock || !sameEpoch(epoch, clock))) reset();
    epoch = clock;
    if (!clock || !shown || completed) return;
    if (
      clock.time >= media.handoffEnd + period ||
      (attempt && element.ended && successor !== undefined)
    ) {
      finish();
      return;
    }
    if (attempt || clock.time < media.start) return;
    if (clock.time > media.start + period) {
      finish();
      return;
    }
    const request = {};
    attempt = request;
    void element.play().catch(() => {
      if (attempt === request) dispose();
    });
  }

  function matchSuccessor() {
    if (
      shown &&
      successor !== undefined &&
      observedMediaTime !== undefined &&
      Math.abs(successor - (media.start + observedMediaTime)) <= WEBM_PHASE_TOLERANCE
    )
      finish();
  }

  function observeFrame(_now: number, frame: VideoFrameCallbackMetadata) {
    if (disposed) return;
    observedMediaTime = frame.mediaTime;
    const clock = args.readClock();
    if (!epoch || !clock || !sameEpoch(epoch, clock)) advance(clock);
    else if (shown) {
      const expected = clock.time + (frame.expectedDisplayTime - performance.now()) / 1000;
      const actual = media.start + frame.mediaTime;
      if (attempt && frame.mediaTime > 0 && Math.abs(actual - expected) > period) finish();
      else matchSuccessor();
    }
    if (!disposed) frameCallback = element.requestVideoFrameCallback(observeFrame);
  }

  function publish(resultTime: number, clock: ReviewReadyVideoClock | undefined) {
    advance(clock);
    if (disposed || !clock || completed) return;
    if (shown) {
      if (resultTime >= media.handoffEnd - WEBM_PHASE_TOLERANCE) finish();
      else if (resultTime >= media.end - WEBM_PHASE_TOLERANCE) {
        successor = resultTime;
        matchSuccessor();
      }
      return;
    }
    if (
      Math.abs(resultTime - media.start) <= WEBM_PHASE_TOLERANCE &&
      clock.time <= media.start + period &&
      element.readyState >= 2 &&
      !element.seeking &&
      observedMediaTime === 0 &&
      element.videoWidth === media.size.width &&
      element.videoHeight === media.size.height
    ) {
      setShown(true);
      advance(clock);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    finish();
    if (frameCallback !== undefined) element.cancelVideoFrameCallback(frameCallback);
    element.removeEventListener('error', dispose);
    element.removeAttribute('src');
    try {
      element.load();
    } finally {
      element.remove();
      reservation.release();
    }
  }

  try {
    element.muted = true;
    element.defaultMuted = true;
    element.playsInline = true;
    element.disablePictureInPicture = true;
    element.preload = 'auto';
    element.setAttribute('aria-hidden', 'true');
    element.dataset['ui'] = 'gallery.videoReview.readyVideo';
    element.className = 'pointer-events-none absolute inset-0 z-10 h-full w-full object-fill';
    setShown(false);
    element.addEventListener('error', dispose);
    host.append(element);
    frameCallback = element.requestVideoFrameCallback(observeFrame);
    element.src = media.url;
    return { element, advance, publish, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
