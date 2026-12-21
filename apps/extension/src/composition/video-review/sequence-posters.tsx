import { memo, useEffect, useMemo, useRef } from 'react';
import { Film } from 'lucide-react';
import type { SequenceClip } from '../../features/video/review/montage/model';
import { prepareTrackClock, spanDuration } from '../../features/video/review/montage/clock';
import type { ReviewSequenceExecution } from '../../workflows/video-review/sequence-frames';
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
}: {
  clip: SequenceClip;
  cell?: boolean;
}) {
  const execution = useSequenceExecution();
  const media = execution?.media;
  const id = clip.sourceId;
  const duration = execution?.sequence.sources.find((source) => source.id === id)?.duration;
  const time = posterTime(clip);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const node = canvas?.parentElement;
    if (
      !canvas ||
      !node ||
      !media ||
      duration === undefined ||
      time === undefined ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    canvas.hidden = true;
    let active: AbortController | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting && entry.intersectionRect.width > 0)) {
        active?.abort();
        active = undefined;
      } else if (!active && canvas.hidden) {
        active = new AbortController();
        void paintSample(media, id, time, duration, canvas, active.signal).catch(() => undefined);
      }
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      active?.abort();
    };
  }, [media, id, time, duration]);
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
    [cell]
  );
});
