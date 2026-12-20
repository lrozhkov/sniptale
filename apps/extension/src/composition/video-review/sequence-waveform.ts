import { useMemo } from 'react';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import type {
  ReviewSequence,
  SequenceSound,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { ReviewSequenceAudio } from '../../workflows/video-review/audio-render';
import {
  loadReviewWaveformWindow,
  type ReviewWaveform,
  type ReviewWaveformWindow,
} from '../../workflows/video-review/waveform';
import { useSequenceExecution, useSequenceValue } from './use-sequence';

type FileReader = ReviewSequenceAudio['media'];
export type SequenceWaveform = ReviewWaveform & { levelAt?(time: number): number };

/** Overview and detail share the same bounded decoder. An absent piece leaves only its own gap. */
export function sequenceWaveform(
  sequence: Pick<ReviewSequence, 'sources'>,
  row: Pick<SequenceTrack, 'id' | 'audio' | 'clips' | 'gains'> | SequenceSound,
  media: FileReader,
  duration: number
): SequenceWaveform {
  const offset = 'lane' in row ? row.start : 0;
  const audio = { ...row.audio, muted: false, volume: row.audio.volume || 1 };
  const at = createSequenceAudioPlan({
    sources: sequence.sources,
    tracks: 'clips' in row ? [{ ...row, audio }] : [],
    sounds: 'lane' in row ? [{ ...row, audio }] : [],
  });
  const entries = at.entries();
  return {
    duration,
    peaks: [],
    levelAt(time) {
      return at(time + offset)[0]?.volume ?? 0;
    },
    async loadWindow(start, end, buckets, signal) {
      signal.throwIfAborted();
      if (!(end > start) || buckets < 1) return null;
      const peaks = new Array<number>(Math.min(8192, Math.ceil(buckets))).fill(0);
      const scale = peaks.length / (end - start);
      let decoded = false;
      for (const entry of entries) {
        const { source, sourceOffset, playbackRate = 1 } = entry;
        const origin = entry.timelineStart - offset;
        const left = Math.max(start, origin);
        const right = Math.min(end, origin + entry.duration);
        if (right <= left || source.kind !== 'sequence') continue;
        const first = Math.max(0, Math.floor((left - start) * scale));
        const last = Math.min(peaks.length, Math.ceil((right - start) * scale));
        try {
          const { file } = await media.read(source.sourceId, signal);
          signal.throwIfAborted();
          const window = await loadReviewWaveformWindow(
            file,
            sourceOffset + (left - origin) * playbackRate,
            sourceOffset + (right - origin) * playbackRate,
            last - first,
            signal
          );
          signal.throwIfAborted();
          if (!window) continue;
          decoded = true;
          for (let i = first; i < last; i++)
            peaks[i] = Math.max(peaks[i]!, window.peaks[i - first] ?? 0);
        } catch {
          signal.throwIfAborted();
        }
      }
      return decoded ? { start, end, peaks } : null;
    },
  };
}

/** A sole unchanged placement can reuse the original file's peak cache, including in npm. */
export function hasDirectWaveform(
  track: SequenceTrack | undefined,
  sourceId: string | undefined,
  duration: number
) {
  const clip = track?.clips[0];
  return (
    !!track &&
    track.clips.length === 1 &&
    !!clip &&
    !clip.cut &&
    !clip.audio &&
    clip.sourceId === sourceId &&
    !clip.start &&
    !clip.sourceStart &&
    clip.sourceEnd === duration &&
    clip.rate === 1 &&
    !clip.holds.length &&
    !track.gains.length
  );
}

/** A video strip and its audio row share only the windows still visible in this editor. */
export function shareSequenceWaveform(wave: SequenceWaveform): SequenceWaveform {
  const load = wave.loadWindow;
  if (!load) return wave;
  const windows = new Map<
    string,
    {
      controller: AbortController;
      result: Promise<ReviewWaveformWindow | null>;
      readers: number;
    }
  >();
  return {
    ...wave,
    async loadWindow(start, end, buckets, signal) {
      signal.throwIfAborted();
      const key = [start, end, buckets].join('/');
      let entry = windows.get(key);
      if (!entry) {
        const controller = new AbortController();
        const result = Promise.resolve().then(() => {
          controller.signal.throwIfAborted();
          return load(start, end, buckets, controller.signal);
        });
        entry = { controller, result, readers: 0 };
        windows.set(key, entry);
      }
      const reader = entry;
      reader.readers++;
      signal.addEventListener(
        'abort',
        () => {
          if (--reader.readers) return;
          if (windows.get(key) === reader) windows.delete(key);
          reader.controller.abort();
        },
        { once: true }
      );
      let value: ReviewWaveformWindow | null = null;
      try {
        value = await reader.result;
      } finally {
        if (!value && windows.get(key) === reader) windows.delete(key);
      }
      signal.throwIfAborted();
      return value;
    },
  };
}

/** Muting and visual changes must not invalidate visible file windows.
 * Read only the timeline and gain fields used by the waveform audio plan. */
export function useSequenceWaveform(
  row: SequenceTrack | SequenceSound | undefined,
  duration: number
) {
  const execution = useSequenceExecution();
  const media = execution?.media;
  const sources = useSequenceValue(execution?.sequence.sources);
  const input = useMemo(() => {
    if (!row) return;
    const audio = { ...row.audio, muted: false, volume: row.audio.volume || 1 };
    if ('lane' in row) return { ...row, audio };
    const { id, clips, gains } = row;
    return { id, clips, gains, audio };
  }, [row]);
  const stable = useSequenceValue(input);
  return useMemo(() => {
    if (!sources || !media || !stable) return;
    return sequenceWaveform({ sources }, stable, media, duration);
  }, [sources, media, stable, duration]);
}

export function useSequenceWaveforms(
  waves: ReadonlyMap<string, ReviewWaveform>,
  track: SequenceTrack | undefined,
  duration: number,
  direct: boolean
) {
  const projected = useSequenceWaveform(direct ? undefined : track, duration);
  const wave = direct && track ? waves.get('original') : projected;
  const waveform = useMemo(() => wave && shareSequenceWaveform(wave), [wave]);
  return useMemo(() => {
    if (waveform) return new Map(waves).set('original', waveform);
    if (direct || !waves.has('original')) return waves;
    const map = new Map(waves);
    map.delete('original');
    return map;
  }, [waves, waveform, direct]);
}
