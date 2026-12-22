import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Film } from 'lucide-react';
import type { SequenceClip } from '../../features/video/review/montage/model';
import { prepareTrackClock, spanDuration } from '../../features/video/review/montage/clock';
import { createSequenceDrawing } from '../../workflows/video-review/sequence-draw';
import { createPreviewSourceProvider } from '../../workflows/video/preview-source';
import {
  acquireSequenceFrame,
  type ReviewSequenceExecution,
} from '../../workflows/video-review/sequence-frames';
import { readReviewFreezeFrame } from '../../workflows/video-review/freeze-frame';
import { useSequenceExecution } from './use-sequence';

// Limit background decoding to one visible poster per editor at a time.
const queues = new WeakMap<ReviewSequenceExecution['media'], Promise<void>>();

export async function paintSequencePoster(
  execution: ReviewSequenceExecution,
  clip: SequenceClip,
  canvas: HTMLCanvasElement,
  signal: AbortSignal
) {
  const source = execution.sequence.sources.find((s) => s.id === clip.sourceId);
  const time = posterTime(clip);
  if (!source || time === undefined) return;
  return paintSample(execution.media, source.id, time, source.duration, canvas, signal);
}

function posterTime(clip: SequenceClip) {
  const time = clip.start + Math.min(0.15, spanDuration(clip) / 2);
  return prepareTrackClock([clip]).sample(time)?.address.sourceTime;
}

async function paintSample(
  media: ReviewSequenceExecution['media'],
  id: string,
  time: number,
  duration: number,
  canvas: HTMLCanvasElement,
  signal: AbortSignal
) {
  const next = async () => {
    signal.throwIfAborted();
    const { file } = await media.read(id, signal);
    signal.throwIfAborted();
    await readReviewFreezeFrame(file, time, duration, signal, (sample) => {
      signal.throwIfAborted();
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) return;
      const scale = Math.min(
        canvas.width / sample.displayWidth,
        canvas.height / sample.displayHeight
      );
      const width = sample.displayWidth * scale;
      const height = sample.displayHeight * scale;
      context.fillStyle = 'black';
      context.fillRect(0, 0, canvas.width, canvas.height);
      sample.draw(context, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      canvas.hidden = false;
    });
  };
  return enqueue(media, next);
}

function enqueue(media: ReviewSequenceExecution['media'], next: () => Promise<void>) {
  const pending = (queues.get(media) ?? Promise.resolve()).then(next);
  queues.set(
    media,
    pending.catch(() => undefined)
  );
  return pending;
}

/** Never decode scrolled-out clips or cover the hit region of a short segment. */
export const SequencePoster = memo(function SequencePoster({
  clip,
  cell = false,
  at,
}: {
  clip: SequenceClip;
  cell?: boolean;
  at?: number;
}) {
  const execution = useSequenceExecution();
  const media = execution?.media;
  const id = clip.sourceId;
  const duration = execution?.sequence.sources.find((source) => source.id === id)?.duration;
  const time =
    at === undefined ? posterTime(clip) : prepareTrackClock([clip]).sample(at)?.address.sourceTime;
  const ref = useVisiblePoster(
    useCallback(
      async (canvas, signal) => {
        if (media && duration !== undefined && time !== undefined)
          await paintSample(media, id, time, duration, canvas, signal);
      },
      [media, id, time, duration]
    )
  );
  return useMemo(
    () => (
      <span
        aria-hidden
        className={
          cell
            ? 'absolute inset-0 flex items-center justify-center'
            : 'relative flex h-[82%] max-h-7 aspect-video shrink-0 items-center ' +
              'justify-center overflow-hidden rounded-sm @max-[128px]/clip:hidden'
        }
      >
        <Film size={13} />
        <canvas
          hidden
          ref={ref}
          width={96}
          height={54}
          className="absolute inset-0 h-full w-full object-contain"
        />
      </span>
    ),
    [cell, ref]
  );
});

function useVisiblePoster(
  paint: (canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<void>
) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const node = canvas?.parentElement;
    if (!canvas || !node || typeof IntersectionObserver === 'undefined') return;
    canvas.hidden = true;
    let active: AbortController | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRect.width > 0)) {
        active?.abort();
        active = undefined;
      } else if (!active && canvas.hidden) {
        active = new AbortController();
        void paint(canvas, active.signal).catch(() => undefined);
      }
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      active?.abort();
    };
  }, [paint]);

  return ref;
}

type ReadAsset = Parameters<typeof createSequenceDrawing>[0]['readAsset'];

// Use the montage renderer with its own decoder cursor. A thumbnail never
// seeks the player or borrows a frame from another scene.
export async function paintScenePoster(
  execution: ReviewSequenceExecution,
  time: number,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  fps: number,
  readAsset?: ReadAsset
) {
  signal.throwIfAborted();
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return;
  const provider = createPreviewSourceProvider({ preparedPlayback: true });
  try {
    const drawing = createSequenceDrawing({ readAsset });
    try {
      const lease = await acquireSequenceFrame(
        execution,
        drawing,
        provider,
        time,
        signal,
        { discontinuity: true },
        fps,
        { width: canvas.width, height: canvas.height }
      );
      try {
        signal.throwIfAborted();
        const source = lease.bindings.get('source')?.source;
        if (!source) throw Error('Missing composition frame');
        const scale = Math.min(
          canvas.width / source.sourceWidth,
          canvas.height / source.sourceHeight
        );
        const width = source.sourceWidth * scale,
          height = source.sourceHeight * scale;
        context.fillStyle = 'black';
        context.fillRect(0, 0, canvas.width, canvas.height);
        source.draw(
          context,
          (canvas.width - width) / 2,
          (canvas.height - height) / 2,
          width,
          height
        );
        canvas.hidden = false;
      } finally {
        lease.release();
      }
    } finally {
      drawing.dispose();
    }
  } finally {
    provider.dispose();
  }
}

const thumbs = new WeakMap<ReviewSequenceExecution, Map<string, HTMLCanvasElement>>();
export const ScenePoster = memo(function ScenePoster({
  time,
  fps,
  readAsset,
}: {
  time: number;
  fps: number;
  readAsset: ReadAsset;
}) {
  const execution = useSequenceExecution();
  const ref = useVisiblePoster(
    useCallback(
      async (canvas, signal) => {
        if (!execution) return;
        await enqueue(execution.media, async () => {
          signal.throwIfAborted();
          const cache = thumbs.get(execution) ?? new Map<string, HTMLCanvasElement>();
          const key = fps + ':' + time;
          let image = cache.get(key);
          if (!image) {
            image = document.createElement('canvas');
            image.width = canvas.width;
            image.height = canvas.height;
            await paintScenePoster(execution, time, image, signal, fps, readAsset);
            signal.throwIfAborted();
            if (cache.size >= 32) cache.delete(cache.keys().next().value!);
            cache.set(key, image);
            thumbs.set(execution, cache);
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(image, 0, 0);
            canvas.hidden = false;
          }
        });
      },
      [execution, time, fps, readAsset]
    )
  );
  return (
    <>
      <Film size={16} aria-hidden />
      <canvas
        aria-hidden
        hidden
        ref={ref}
        width={320}
        height={180}
        className="absolute inset-0 h-full w-full object-contain"
      />
    </>
  );
});
