import { useEffect, useRef, useState } from 'react';
import { GUIDE_LIMITS } from '@sniptale/runtime-contracts/scenario/types/guide';
import { TOUR_LIMITS } from '@sniptale/runtime-contracts/scenario/types/tour';
import { guideVideoActionAt } from './runtime/video-actions';
import type {
  GuideImageImportPlacement,
  TourImageImportPlacement,
  GuideImageImportSource,
} from '../../composition/persistence/scenario/store/public';
import type { Translate } from '../../platform/i18n';
import {
  captureGuideVideoFrame,
  loadGuideVideoSource,
  type GuideVideoSource,
} from './runtime/video-frame';
const FRAME_TIME_EPSILON = 0.005;
const GUIDE_MULTI_FRAME_LIMIT = 50;

export type VideoResourcesProps = {
  mediaId: string;
  disabled: boolean;
  onPendingChange?: (pending: boolean) => void;
  target?: GuideImageImportPlacement | TourImageImportPlacement;
  onComplete?: () => void;
  onAddTextStep?: ((title: string, description: string) => boolean) | undefined;
  t: Translate;
  onImport: (input: {
    sources: readonly GuideImageImportSource[];
    placement: GuideImageImportPlacement | TourImageImportPlacement;
    signal: AbortSignal;
    onProgress: (completed: number, total: number) => void;
  }) => Promise<boolean>;
};

type SelectedVideoFrame = {
  id: string;
  timeSeconds: number;
  thumbnailUrl: string | null;
};

function multiFrameLimit(target: VideoResourcesProps['target']): number {
  if (!target || target.kind === 'steps' || target.kind === 'blocks') {
    return GUIDE_MULTI_FRAME_LIMIT;
  }
  if (target.kind === 'tour-slides') return TOUR_LIMITS.maxSlides;
  return 0;
}

function clampVideoTime(time: number, duration: number | null | undefined): number {
  const safe = Number.isFinite(time) && time >= 0 ? time : 0;
  if (duration !== null && duration !== undefined && Number.isFinite(duration) && duration > 0) {
    return Math.min(duration, safe);
  }
  return safe;
}

function captureThumbnailDataUrl(video: HTMLVideoElement): string | null {
  if (video.readyState < 2 || video.seeking || !video.videoWidth || !video.videoHeight) {
    return null;
  }
  const scale = Math.min(96 / video.videoWidth, 54 / video.videoHeight, 1);
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, width, height);
    const url = canvas.toDataURL('image/jpeg', 0.72);
    return url.startsWith('data:image/') ? url : null;
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function seekVideoForCapture(
  video: HTMLVideoElement,
  targetTime: number,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  video.pause();
  if (video.error) throw new Error('Video source error.');
  const clamped = clampVideoTime(targetTime, video.duration);
  if (Math.abs(video.currentTime - clamped) <= 0.001 && !video.seeking && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      video.removeEventListener('seeked', onReady);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onReady = () => {
      if (video.error) {
        finish(() => reject(new Error('Video seek failed.')));
        return;
      }
      if (!video.seeking && video.readyState >= 2) {
        if (Math.abs(video.currentTime - clamped) > FRAME_TIME_EPSILON) {
          finish(() => reject(new Error('Video position changed during capture.')));
          return;
        }
        finish(resolve);
      }
    };
    const onError = () => finish(() => reject(new Error('Video seek failed.')));
    const onAbort = () =>
      finish(() => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')));
    video.addEventListener('seeked', onReady);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    video.currentTime = clamped;
    if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - clamped) <= 0.001) {
      finish(resolve);
    }
  });
}

/** Owns local video source lifetime, ordered multi-frame queue, and capture-to-import transactions. */
export function useVideoFrames(props: VideoResourcesProps) {
  const video = useRef<HTMLVideoElement>(null);
  const job = useRef<AbortController | null>(null);
  const [source, setSource] = useState<(GuideVideoSource & { url: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [applied, setApplied] = useState(false);
  const [lastOperation, setLastOperation] = useState<'single' | 'batch'>('single');
  const [batchProgress, setBatchProgress] = useState<{ completed: number; total: number } | null>(
    null
  );
  const [selected, setSelected] = useState<SelectedVideoFrame[]>([]);
  const [limitReached, setLimitReached] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  const multiLimit = multiFrameLimit(props.target);
  const multiEnabled = multiLimit > 0;
  const overLimit = multiEnabled && selected.length > multiLimit;

  useEffect(() => {
    setTitle('');
    setDescription('');
    setPending(false);
    setSelected([]);
    setLimitReached(false);
    setBatchProgress(null);
    setCurrentTime(0);
    setLastOperation('single');
  }, [props.mediaId]);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | null = null;
    setSource(null);
    setReady(false);
    setFailed(false);
    setApplied(false);
    setLoading(true);
    void loadGuideVideoSource({ mediaId: props.mediaId }, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(value.blob);
        setSource({ ...value, url });
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
      job.current?.abort();
      job.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [props.mediaId, attempt]);

  useEffect(() => {
    const node = video.current;
    if (!node || !source) return;
    const syncTime = () => {
      if (job.current) return;
      if (Number.isFinite(node.currentTime)) setCurrentTime(node.currentTime);
    };
    syncTime();
    node.addEventListener('timeupdate', syncTime);
    node.addEventListener('seeked', syncTime);
    node.addEventListener('loadeddata', syncTime);
    node.addEventListener('pause', syncTime);
    node.addEventListener('durationchange', syncTime);
    return () => {
      node.removeEventListener('timeupdate', syncTime);
      node.removeEventListener('seeked', syncTime);
      node.removeEventListener('loadeddata', syncTime);
      node.removeEventListener('pause', syncTime);
      node.removeEventListener('durationchange', syncTime);
    };
  }, [source]);

  const currentSelected = multiEnabled
    ? (selected.find((item) => Math.abs(item.timeSeconds - currentTime) < FRAME_TIME_EPSILON) ??
      null)
    : null;

  const toggleTime = (rawTime: number, captureThumb = false) => {
    if (!multiEnabled || !source || !ready || props.disabled || pending) return;
    const node = video.current;
    const clamped = clampVideoTime(rawTime, node?.duration);
    setFailed(false);
    setApplied(false);
    const existing = selected.find(
      (item) => Math.abs(item.timeSeconds - clamped) < FRAME_TIME_EPSILON
    );
    if (existing) {
      setSelected((current) => current.filter((item) => item.id !== existing.id));
      setLimitReached(false);
      return;
    }
    if (selected.length >= multiLimit) {
      setLimitReached(true);
      return;
    }
    const thumbnailUrl =
      captureThumb && node && Math.abs(node.currentTime - clamped) < FRAME_TIME_EPSILON
        ? captureThumbnailDataUrl(node)
        : null;
    setLimitReached(false);
    setSelected((current) =>
      [...current, { id: crypto.randomUUID(), timeSeconds: clamped, thumbnailUrl }].sort(
        (a, b) => a.timeSeconds - b.timeSeconds
      )
    );
  };

  const toggleCurrentFrame = () => {
    const node = video.current;
    if (!node || !ready) return;
    const time = clampVideoTime(node.currentTime, node.duration);
    setCurrentTime(time);
    toggleTime(time, true);
  };

  const selectActionTimes = (times: readonly number[]) => {
    if (!multiEnabled || !source || !ready || props.disabled || pending || !times.length) return;
    const node = video.current;
    setFailed(false);
    setApplied(false);
    let exceeded = false;
    const next = [...selected];
    for (const raw of times) {
      const clamped = clampVideoTime(raw, node?.duration);
      if (next.some((item) => Math.abs(item.timeSeconds - clamped) < FRAME_TIME_EPSILON)) {
        continue;
      }
      if (next.length >= multiLimit) {
        exceeded = true;
        break;
      }
      const thumbnailUrl =
        node && Math.abs(node.currentTime - clamped) < FRAME_TIME_EPSILON
          ? captureThumbnailDataUrl(node)
          : null;
      next.push({ id: crypto.randomUUID(), timeSeconds: clamped, thumbnailUrl });
    }
    next.sort((a, b) => a.timeSeconds - b.timeSeconds);
    setSelected(next);
    setLimitReached(exceeded);
  };

  const removeFrame = (id: string) => {
    if (props.disabled || pending) return;
    setSelected((current) => current.filter((item) => item.id !== id));
    setLimitReached(false);
    setFailed(false);
  };

  const clearSelected = () => {
    if (props.disabled || pending) return;
    setSelected([]);
    setLimitReached(false);
    setFailed(false);
  };

  const seekToFrame = (timeSeconds: number) => {
    const node = video.current;
    if (!node || !ready || pending) return;
    node.pause();
    const clamped = clampVideoTime(timeSeconds, node.duration);
    node.currentTime = clamped;
    setCurrentTime(clamped);
    node.dispatchEvent(new Event('timeupdate'));
  };

  const insert = async (batch: boolean, afterFrame?: () => void) => {
    if (
      job.current ||
      !source ||
      !video.current ||
      props.disabled ||
      (batch && (!ready || !multiEnabled || !selected.length || selected.length > multiLimit))
    ) {
      return;
    }
    const controller = new AbortController();
    job.current = controller;
    const items = batch ? selected : [{ timeSeconds: video.current.currentTime }];
    const restoreTime = video.current.currentTime;
    setLastOperation(batch ? 'batch' : 'single');
    setPending(true);
    setFailed(false);
    setApplied(false);
    setLimitReached(false);
    setBatchProgress(batch ? { completed: 0, total: items.length * 2 } : null);
    try {
      const captured: GuideImageImportSource[] = [];
      for (let index = 0; index < items.length; index += 1) {
        controller.signal.throwIfAborted();
        const item = items[index]!;
        if (batch) await seekVideoForCapture(video.current, item.timeSeconds, controller.signal);
        controller.signal.throwIfAborted();
        const frame = await captureGuideVideoFrame(video.current, controller.signal);
        controller.signal.throwIfAborted();
        const activeAction = guideVideoActionAt(source.actions ?? [], frame.timeSeconds);
        captured.push({
          kind: 'video-frame',
          blob: frame.blob,
          source: {
            kind: 'video-frame',
            recordingId: source.recordingId,
            filename: source.filename.slice(0, GUIDE_LIMITS.maxLabelLength),
            timeSeconds: frame.timeSeconds,
            ...(activeAction ? { action: activeAction } : {}),
          },
          title: batch ? '' : title,
          description: batch ? '' : description,
        });
        if (batch && job.current === controller && !controller.signal.aborted) {
          setBatchProgress({ completed: index + 1, total: items.length * 2 });
        }
      }
      controller.signal.throwIfAborted();
      const accepted = await props.onImport({
        sources: captured,
        placement: props.target ?? { kind: 'steps' },
        signal: controller.signal,
        onProgress: (completed, total) => {
          if (batch && job.current === controller && !controller.signal.aborted) {
            setBatchProgress({ completed: items.length + completed, total: items.length + total });
          }
        },
      });
      if (job.current !== controller || controller.signal.aborted) return;
      if (accepted) {
        if (batch) setSelected([]);
        else if (
          !props.target ||
          props.target.kind === 'steps' ||
          props.target.kind === 'tour-slides'
        ) {
          setTitle('');
          setDescription('');
          afterFrame?.();
        }
        setApplied(true);
        props.onComplete?.();
      } else {
        setFailed(true);
      }
    } catch {
      if (job.current === controller && !controller.signal.aborted) setFailed(true);
    } finally {
      if (job.current === controller) {
        const node = video.current;
        if (batch && node && !node.error && Number.isFinite(restoreTime)) {
          const clamped = clampVideoTime(restoreTime, node.duration);
          node.currentTime = clamped;
          setCurrentTime(clamped);
          node.dispatchEvent(new Event('timeupdate'));
        }
        job.current = null;
        setPending(false);
        setBatchProgress(null);
      }
    }
  };

  return {
    video,
    source,
    loading,
    ready,
    pending,
    failed,
    applied,
    lastOperation,
    batchProgress,
    selected,
    currentSelected,
    currentTime,
    multiLimit,
    multiEnabled,
    overLimit,
    limitReached,
    title,
    description,
    submit: (afterFrame?: () => void) => insert(false, afterFrame),
    submitBatch: () => insert(true),
    toggleCurrentFrame,
    toggleTime,
    selectActionTimes,
    removeFrame,
    clearSelected,
    seekToFrame,
    retry: () => setAttempt((value) => value + 1),
    onReadyChange: setReady,
    writeTitle: (value: string) => setTitle(value),
    writeDescription: (value: string) => setDescription(value),
    cancel: () => {
      job.current?.abort();
    },
  };
}
