import {
  requireMediaImportMimeType,
  resolveMediaImportCreatedAt,
} from '../../features/media-hub/media-import-profile';
import { saveProjectAssetSafely, saveRecordingsBatchSafely } from './store';

interface VideoFileMetadata {
  duration: number;
  height: number;
  width: number;
}

// Chromium can defer a detached video element indefinitely in a background tab.
async function decodeHiddenVideo(file: File, signal: AbortSignal): Promise<VideoFileMetadata> {
  const { Input, BlobSource, ALL_FORMATS, VideoSampleSink } = await import('mediabunny');
  signal.throwIfAborted();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const dispose = () => input.dispose();
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('video-required');
    const sample = await new VideoSampleSink(track).getSample(await track.getFirstTimestamp());
    if (!sample) throw new Error('video-decode-failed');
    sample.close();
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const duration = await input.computeDuration();
    if (!width || !height || !Number.isFinite(duration) || duration <= 0)
      throw new Error('video-metadata-unavailable');
    return { width, height, duration };
  } catch {
    signal.throwIfAborted();
    throw new Error('video-decode-failed');
  } finally {
    signal.removeEventListener('abort', dispose);
    if (!signal.aborted) input.dispose();
  }
}

function loadVideoFileMetadata(file: File, signal: AbortSignal): Promise<VideoFileMetadata> {
  if (document.hidden) return decodeHiddenVideo(file, signal);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let hasDecodedFrame = false;
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.onloadedmetadata = null;
      video.ondurationchange = null;
      video.onloadeddata = null;
      video.ontimeupdate = null;
      video.onerror = null;
      signal.removeEventListener('abort', fail);
      video.src = '';
      URL.revokeObjectURL(url);
    };
    const finish = () => {
      if (settled) return;
      if (
        !hasDecodedFrame ||
        !video.videoWidth ||
        !video.videoHeight ||
        !Number.isFinite(video.duration)
      )
        return;
      settled = true;
      const metadata = {
        duration: Math.max(0, video.duration),
        height: video.videoHeight,
        width: video.videoWidth,
      };
      cleanup();
      resolve(metadata);
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video metadata is unavailable.'));
    };
    const probeDuration = () => {
      finish();
      if (!settled) {
        try {
          video.currentTime = 1e101;
        } catch {
          fail();
        }
      }
    };
    const decodeFrame = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        if (!context) return fail();
        context.drawImage(video, 0, 0, 1, 1);
        hasDecodedFrame = true;
        finish();
      } catch {
        fail();
      }
    };
    const timeoutId = window.setTimeout(fail, 5_000);
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = probeDuration;
    video.ondurationchange = finish;
    video.onloadeddata = decodeFrame;
    video.ontimeupdate = finish;
    video.onerror = fail;
    signal.addEventListener('abort', fail, { once: true });
    video.src = url;
  });
}

const COMPLETED_ATTEMPTS_LIMIT = 200;
const completedImportAttempts = new Map<string, string>();

function recordCompletedAttempt(attemptId: string | undefined, id: string): string {
  if (!attemptId) return id;
  if (completedImportAttempts.size >= COMPLETED_ATTEMPTS_LIMIT) {
    const oldest = completedImportAttempts.keys().next().value;
    if (oldest !== undefined) completedImportAttempts.delete(oldest);
  }
  completedImportAttempts.set(attemptId, id);
  return id;
}

interface ImportLocalMediaOptions {
  /** Stable attempt key so retrying after a lost response reuses the already-saved ID. */
  attemptId?: string | undefined;
  /** Recheck the caller's access before publication or disclosure of a saved ID. */
  assertCurrent?: () => void;
}

export async function importLocalMediaFile(
  file: File,
  signal: AbortSignal,
  options?: ImportLocalMediaOptions
): Promise<string | undefined> {
  if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
  const existing = options?.attemptId ? completedImportAttempts.get(options.attemptId) : undefined;
  if (existing) {
    options?.assertCurrent?.();
    return existing;
  }
  const mimeType = requireMediaImportMimeType(file);
  const createdAt = resolveMediaImportCreatedAt(file);
  const typedBlob = file.type === mimeType ? file : file.slice(0, file.size, mimeType);
  if (mimeType.startsWith('image/') || mimeType.startsWith('audio/')) {
    if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
    const id = crypto.randomUUID();
    options?.assertCurrent?.();
    await saveProjectAssetSafely(id, typedBlob, mimeType, file.name, createdAt);
    return recordCompletedAttempt(options?.attemptId, id);
  }
  const metadata = await loadVideoFileMetadata(file, signal);
  if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
  const id = crypto.randomUUID();
  options?.assertCurrent?.();
  await saveRecordingsBatchSafely([
    {
      blob: typedBlob,
      createdAt,
      filename: file.name,
      id,
      mediaMetadata: { ...metadata, kind: 'video' },
      mimeType,
    },
  ]);
  return recordCompletedAttempt(options?.attemptId, id);
}
