import { translate } from '../i18n';

export const VIDEO_THUMBNAIL_GENERATOR_VERSION = 2;

function drawCoverFrame(
  context: CanvasRenderingContext2D,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  draw: () => void,
  contain = false
) {
  context.fillStyle = '#0f172a';
  context.fillRect(0, 0, width, height);

  const scale = (contain ? Math.min : Math.max)(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const offsetX = (width - drawWidth) / 2;
  const offsetY = (height - drawHeight) / 2;

  context.save();
  context.translate(offsetX, offsetY);
  context.scale(drawWidth / sourceWidth, drawHeight / sourceHeight);
  draw();
  context.restore();
}

async function waitForVideoEvent(
  video: HTMLVideoElement,
  eventName: 'loadeddata' | 'seeked',
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const handleSuccess = () => {
      cleanup();
      resolve();
    };
    const handleError = () => {
      cleanup();
      reject(new Error(translate('shared.runtime.readBlobFailed')));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', handleError);
      video.removeEventListener(eventName, handleSuccess);
      video.removeEventListener('error', handleError);
    };

    signal?.addEventListener('abort', handleError, { once: true });
    video.addEventListener(eventName, handleSuccess, { once: true });
    video.addEventListener('error', handleError, { once: true });
  });
}

async function seekVideo(
  video: HTMLVideoElement,
  time: number,
  signal?: AbortSignal
): Promise<void> {
  const seeked = waitForVideoEvent(video, 'seeked', signal);
  video.currentTime = time;
  await seeked;
}

async function seekVideoToThumbnailFrame(
  video: HTMLVideoElement,
  signal?: AbortSignal
): Promise<void> {
  await waitForVideoEvent(video, 'loadeddata', signal);

  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    await seekVideo(video, Number.MAX_SAFE_INTEGER, signal);
  }

  const resolvedDuration = Number.isFinite(video.duration) ? video.duration : video.currentTime;
  if (!Number.isFinite(resolvedDuration) || resolvedDuration <= 0.25) {
    return;
  }

  const thumbnailTime = Math.min(3, Math.max(0.5, resolvedDuration * 0.1));
  await seekVideo(video, thumbnailTime, signal);
}

function drawVideoThumbnailFrame(
  video: HTMLVideoElement | HTMLCanvasElement,
  width: number,
  height: number,
  contain = false
) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error(translate('shared.runtime.thumbnailContextFailed'));
  }

  drawCoverFrame(
    context,
    video instanceof HTMLVideoElement ? video.videoWidth : video.width,
    video instanceof HTMLVideoElement ? video.videoHeight : video.height,
    width,
    height,
    () => context.drawImage(video, 0, 0),
    contain
  );

  return canvas;
}

async function canvasToThumbnailBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (value) => {
        if (value) {
          resolve(value);
          return;
        }

        reject(new Error(translate('shared.runtime.thumbnailContextFailed')));
      },
      'image/webp',
      0.88
    );
  });
}

function createThumbnailVideoElement(objectUrl: string) {
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;
  return video;
}

export async function createVideoThumbnailBlob(
  blob: Blob,
  width = 320,
  height = 180,
  signal?: AbortSignal
): Promise<Blob> {
  const objectUrl = URL.createObjectURL(blob);
  const video = createThumbnailVideoElement(objectUrl);

  try {
    await seekVideoToThumbnailFrame(video, signal);
    return canvasToThumbnailBlob(drawVideoThumbnailFrame(video, width, height));
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.src = '';
  }
}

/** Copy the visible frame synchronously before encoding so playback cannot advance the selection. */
export function createCurrentFrameThumbnail(frame: HTMLVideoElement | HTMLCanvasElement) {
  if (
    frame instanceof HTMLVideoElement
      ? frame.seeking || frame.readyState < 2 || !frame.videoWidth
      : !frame.width || !frame.height
  )
    throw new Error('frame-unavailable');
  return canvasToThumbnailBlob(drawVideoThumbnailFrame(frame, 320, 180, true));
}
