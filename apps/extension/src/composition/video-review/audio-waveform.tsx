import { ReviewAudioContext } from './review-resources';
import { BeatTicks } from '../../ui/audio/beat-fields';
import { visibleBeats } from '../../features/video/audio/rhythm';
import { audioGainAt, sampleGainContour } from '../../features/video/audio/source-envelope';
import { getAudioFadeFactor } from '../../features/video/audio/fades';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import type { SequenceWaveform } from './sequence-waveform';
import { useWaveformViewport } from './use-waveform-viewport';
import type { ReviewWaveformWindow } from '../../workflows/video-review/waveform';
import type { ReviewTrackProjection } from './track-projection';
import { useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  loadReviewWaveformWindow,
  loadReviewWaveform,
  type ReviewWaveform,
} from '../../workflows/video-review/waveform';
import { subscribeToMediaHubEvents } from '../../features/media-hub/events';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import type { QuickEditAudioClip } from '../../features/video/review/advanced/types';

/** A disposable waveform cache; stale reads cannot update a replaced editor. */
export function useReviewWaveforms(
  source: ReviewOriginal<Blob>,
  duration: number,
  audio: { voiceover: readonly QuickEditAudioClip[]; music: readonly QuickEditAudioClip[] },
  enabled: boolean,
  hasOriginalAudio = true,
  publishedAudio?: string
) {
  const connection = useContext(ReviewAudioContext);
  const [waveforms, setWaveforms] = useState<ReadonlyMap<string, ReviewWaveform>>(new Map());
  const [revision, setRevision] = useState(0);
  const cache = useRef(new Map<string, Promise<ReviewWaveform | null>>());
  useEffect(
    () =>
      subscribeToMediaHubEvents((event) => {
        if (event.type !== 'library-changed') return;
        for (const id of event.assetIds) cache.current.delete(id);
        setRevision((value) => value + 1);
      }),
    []
  );
  const assetIds = useRef<string[]>([]);
  assetIds.current = [
    ...new Set([...audio.voiceover, ...audio.music].map((clip) => clip.assetId)),
  ].sort();
  const ids = JSON.stringify(assetIds.current);
  useEffect(() => {
    cache.current.clear();
    setWaveforms(new Map());
  }, [source]);
  // The clip can mount before its library binding is published.
  useEffect(() => {
    if (publishedAudio) cache.current.delete(publishedAudio);
  }, [publishedAudio]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const read = (id: string, resolve: () => Promise<ReviewWaveform | null>) => {
      let pending = cache.current.get(id);
      if (!pending) {
        pending = resolve().catch(() => null);
        cache.current.set(id, pending);
      }
      void pending.then((value) => {
        if (active && value) setWaveforms((current) => new Map(current).set(id, value));
      });
    };
    if (hasOriginalAudio)
      read('original', async () => {
        if (!('url' in source)) return loadReviewWaveform(source, duration);
        const peaks = await connection?.waveform();
        if (!peaks?.length) return null;
        return {
          duration,
          peaks,
          loadWindow: (start, end, buckets, signal) =>
            loadReviewWaveformWindow(source, start, end, buckets, signal),
        };
      });
    for (const id of assetIds.current)
      read(id, async () => {
        const blob = await resolveReviewAssetBytes(id);
        return blob ? loadReviewWaveform(blob) : null;
      });
    return () => {
      active = false;
    };
  }, [source, duration, ids, enabled, hasOriginalAudio, revision, connection, publishedAudio]);
  return waveforms;
}

/** Peak envelope uses the actual trimmed source window; no decorative waveform is fabricated. */
export function ReviewAudioWaveform(props: {
  beatMarkers?: readonly number[] | undefined;
  gainPoints?: QuickEditAudioClip['gainPoints'];
  gainAt?: ((sourceTime: number) => number) | undefined;
  sampleTime?: ((fraction: number) => number) | undefined;
  projection?: ReviewTrackProjection | undefined;
  timelineStart?: number;
  waveform?: SequenceWaveform | undefined;
  offset?: number;
  duration: number;
  volume: number;
  muted: boolean;
  fadeIn?: number;
  fadeOut?: number;
}) {
  const viewport = useWaveformViewport(props.timelineStart);
  const wave = props.waveform;
  const { sampleTime, projection, duration, timelineStart, gainAt } = props;
  const localAt = useCallback(
    (fraction: number) => {
      if (sampleTime) return sampleTime(fraction);
      if (!projection) return fraction * duration;
      const start = projection.source(timelineStart ?? 0);
      const end = projection.source((timelineStart ?? 0) + duration, 'end');
      return projection.output(start + fraction * (end - start)) - (timelineStart ?? 0);
    },
    [projection, duration, timelineStart, sampleTime]
  );
  const start = Math.max(0, Math.floor((props.offset ?? 0) + localAt(viewport.start)));
  const end = Math.min(wave?.duration ?? 0, Math.ceil((props.offset ?? 0) + localAt(viewport.end)));
  const buckets = Math.max(
    1,
    Math.min(8192, Math.ceil(viewport.width * (viewport.end - viewport.start)))
  );
  const [loaded, setDetail] = useState<{
    wave: ReviewWaveform;
    value: ReviewWaveformWindow;
  } | null>(null);
  const cached = useMemo(
    () => wave?.cachedWindow?.(start, end, buckets),
    [wave, start, end, buckets]
  );
  const detail = cached ?? (loaded?.wave === wave ? loaded?.value : undefined);
  useEffect(() => {
    if (
      cached ||
      !wave?.loadWindow ||
      end <= start ||
      wave.duration / wave.peaks.length <= (end - start) / buckets
    )
      return;
    const controller = new AbortController();
    let active = true;
    void wave
      .loadWindow(start, end, buckets, controller.signal)
      .then((value) => {
        if (active && value) setDetail({ wave, value });
      })
      .catch(() => {
        /* The overview remains available when refinement cannot decode. */
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [cached, wave, start, end, buckets]);
  const { gainPoints, offset = 0, volume, fadeIn = 0, fadeOut = 0 } = props;
  const levelAt = useCallback(
    (local: number) =>
      volume *
      getAudioFadeFactor({ duration, fadeIn, fadeOut }, local) *
      (gainPoints?.length ? audioGainAt(gainPoints, offset + local) : 1),
    [volume, duration, fadeIn, fadeOut, gainPoints, offset]
  );
  const beats = useMemo(() => {
    if (!props.beatMarkers?.length) return undefined;
    const start = viewport.start,
      end = viewport.end;
    const from = localAt(start),
      span = localAt(end) - from;
    const times = visibleBeats(props.beatMarkers, offset + from, span);
    if (!sampleTime && !projection) return times.map((f) => start + f * (end - start));
    const positions: number[] = [];
    for (const fraction of times) {
      const target = from + fraction * span;
      let left = start,
        right = end;
      for (let i = 0; i < 24; i++) {
        const middle = (left + right) / 2;
        if (localAt(middle) < target) left = middle;
        else right = middle;
      }
      if (localAt(right) - target <= 0.001) positions.push(right);
    }
    return positions;
  }, [props.beatMarkers, offset, localAt, sampleTime, projection, viewport.start, viewport.end]);
  const contour = useMemo(() => {
    if (!gainPoints?.length || viewport.end <= viewport.start) return null;
    const position = (t: number) => viewport.start + t * (viewport.end - viewport.start);
    return sampleGainContour(buckets, (t) => levelAt(localAt(position(t))))
      .map(
        ([t, g], index) => (index ? 'L' : 'M') + position(t) * 100 + ' ' + (88 - 38 * g).toFixed(2)
      )
      .join('');
  }, [gainPoints, buckets, levelAt, localAt, viewport.start, viewport.end]);
  const path = useMemo(() => {
    const wave = props.waveform;
    if (!wave || (!wave.peaks.length && !detail)) return '';
    // One bar per three CSS pixels. Retain the peak of the entire time slice.
    const count = Math.min(
      Math.ceil(buckets / 3),
      Math.max(wave.peaks.length, detail?.peaks.length ?? 0)
    );
    let result = '';
    for (let i = 0; i < count; i++) {
      const fraction = viewport.start + (i / count) * (viewport.end - viewport.start);
      const nextFraction = viewport.start + ((i + 1) / count) * (viewport.end - viewport.start);
      const local = localAt(fraction);
      const start = (props.offset ?? 0) + local;
      const end = (props.offset ?? 0) + localAt(nextFraction);
      if (end <= start) continue;
      const window = detail && start >= detail.start && end <= detail.end ? detail : null;
      const peaks = window?.peaks ?? wave.peaks;
      const origin = window?.start ?? 0;
      const length = window ? window.end - window.start : wave.duration;
      const from = Math.max(0, Math.floor(((start - origin) / length) * peaks.length));
      const to = Math.min(
        peaks.length,
        Math.max(from + 1, Math.ceil(((end - origin) / length) * peaks.length))
      );
      let peak = 0;
      for (let sample = from; sample < to; sample++) peak = Math.max(peak, peaks[sample] ?? 0);
      const amplitude = Math.min(1, peak * levelAt(local) * (gainAt?.(start) ?? 1)) * 44;
      const x = ((fraction + nextFraction) / 2) * 100;
      result += `M${x.toFixed(2)} ${(50 - amplitude).toFixed(2)}V${(50 + amplitude).toFixed(2)}`;
    }
    return result;
  }, [
    buckets,
    detail,
    viewport.start,
    viewport.end,
    localAt,
    props.waveform,
    props.offset,
    levelAt,
    gainAt,
  ]);
  return (
    <svg
      ref={viewport.ref}
      data-ui="gallery.videoReview.waveform"
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full
        text-[color:var(--review-item-foreground,var(--sniptale-color-text-secondary))]"
      style={{ opacity: props.muted ? 0.2 : 'var(--review-waveform-opacity, 0.65)' }}
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth={160 / viewport.width} />
      <BeatTicks positions={beats} />
      {contour && (
        <path
          data-gain-curve=""
          d={contour}
          fill="none"
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.25"
        />
      )}
    </svg>
  );
}
