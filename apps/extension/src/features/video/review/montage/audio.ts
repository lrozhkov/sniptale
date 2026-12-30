import { parseAudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { placementProcessing } from '../../audio/effects/catalog';
import { firstSpeechLevel } from '../../audio/speech-levels';
import {
  speechProcessing,
  type ReviewSpeechEnhancement,
  type ReviewSpeechProcessing,
} from '../speech-enhancement';
import { duplicateAudioProcessing } from '../../audio/effects/presets';
import {
  buildAudioFadeEnvelope,
  getAudioFadeFactor,
  MAX_AUDIO_FADE_SECONDS,
} from '../../audio/fades';
import {
  composeSourceAudioRanges,
  sourceAudioGainAtTime,
  type AudioGainRange,
} from '../../audio/source-attenuation';
import { audioClipFields, type QuickEditOriginalAudio } from '../advanced/types';
import type { QuickEditAudioPlanEntry } from '../advanced/audio-plan';
import {
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  fileWindow,
  type ReviewTimeSegment,
} from '../time-segment';
import { movingTimeAt, sourceAtMovingTime, SpeedRamp } from '../speed-ramp';
import { firstSegmentEndingAfterResult } from '../voiceover-edits';
import { sameReviewValue } from '../history-value';
import { splitAt } from './clips';
import { clipEnd, endsAt, previousInstant, spanSegments } from './clock';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceGain,
  SequenceIds,
  SequenceMediaSpan,
  SequenceRange,
  SequenceSound,
  SequenceSource,
  SequenceTrack,
} from './model';

function applyAudioFades(target: { fadeIn?: number; fadeOut?: number }) {
  for (const edge of ['fadeIn', 'fadeOut'] as const) {
    const value = target[edge];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value < 0 || value > MAX_AUDIO_FADE_SECONDS)
      throw new RangeError('invalid-audio-fade');
    if (!value) delete target[edge];
  }
}

type ClipAudioPatch = Partial<
  Pick<NonNullable<SequenceClip['audio']>, 'offset' | 'muted' | 'speedMode' | 'fadeIn' | 'fadeOut'>
> & { volume?: number | null };

export type SequenceAudioSettings = Pick<
  QuickEditOriginalAudio,
  'muted' | 'volume' | 'audioProcessing'
>;

/** Leave any retained file automation with its own owner. Clearing a filter is explicit. */
export function updateSequenceAudio(
  current: QuickEditOriginalAudio,
  settings: SequenceAudioSettings
): QuickEditOriginalAudio {
  const { audioProcessing: _previous, ...rest } = current;
  const { volume, muted, audioProcessing } = settings;
  if (!validVolume(volume) || typeof muted !== 'boolean')
    throw new RangeError('invalid-audio-volume');
  if (
    audioProcessing !== undefined &&
    (!audioProcessing || !sameReviewValue(parseAudioProcessing(audioProcessing), audioProcessing))
  )
    throw new RangeError('invalid-audio-processing');
  return { ...rest, volume, muted, ...(audioProcessing ? { audioProcessing } : {}) };
}

export function sequenceTrackHasAudio(sequence: ReviewSequence, track?: SequenceTrack) {
  const audio = new Set(
    sequence.sources.filter((source) => source.hasAudio).map((source) => source.id)
  );
  return !!track?.clips.some(
    (clip) => !clip.cut && !clip.audio?.detached && audio.has(clip.sourceId)
  );
}

/** Offer only microphone placements that share an admitted recording group with the video. */
export function sequenceRecordingMicrophones(sequence: ReviewSequence, track?: SequenceTrack) {
  const sources = new Map(sequence.sources.map((source) => [source.id, source.recording]));
  const clips = track?.clips ?? sequence.tracks.flatMap((item) => item.clips);
  const groups = new Set(
    clips
      .filter((clip) => !clip.cut)
      .flatMap(({ sourceId }) => {
        const group = sources.get(sourceId)?.groupId;
        return group ? [group] : [];
      })
  );
  if (!track && groups.size !== 1) return [];
  return sequence.sounds.filter((sound) => {
    const source = sources.get(sound.sourceId);
    return (
      sound.lane === 'voiceover' && source?.role === 'microphone' && groups.has(source.groupId)
    );
  });
}

function validVolume(volume: number) {
  return volume >= audioClipFields.volume.min && volume <= audioClipFields.volume.max;
}

function attachedClip(track: SequenceTrack, clipId: string) {
  if (track.locked) throw new RangeError('track-locked');
  const clip = track.clips.find((item) => item.id === clipId);
  if (!clip || clip.cut || clip.audio?.detached) throw new RangeError('unavailable-clip-audio');
  return clip;
}

/** Offset is a delay in file seconds. Neither edge of the video moves. */
export function setSequenceClipAudio(
  track: SequenceTrack,
  clipId: string,
  patch: ClipAudioPatch
): SequenceTrack {
  const target = attachedClip(track, clipId);
  if (patch.volume != null && !validVolume(patch.volume))
    throw new RangeError('invalid-audio-volume');
  if (
    patch.offset !== undefined &&
    (!Number.isFinite(patch.offset) || Math.abs(patch.offset) > audioClipFields.sourceOffset.max)
  )
    throw new RangeError('invalid-audio-offset');
  const { volume, ...changes } = patch;
  const audio = { ...target.audio, ...changes };
  applyAudioFades(audio);
  if (volume === null) delete audio.volume;
  else if (volume !== undefined) audio.volume = volume;
  const { audio: _old, ...base } = target;
  const updated = Object.keys(audio).length ? { ...base, audio } : base;
  return { ...track, clips: track.clips.map((clip) => (clip === target ? updated : clip)) };
}

function gainDuration(gain: SequenceGain) {
  return gain.end - gain.start + (gain.phaseIn ?? 0) + (gain.phaseOut ?? 0);
}

/** One manual level per instant. Editing the existing ID replaces its whole range. */
export function setSequenceGain(
  gains: readonly SequenceGain[],
  value: SequenceGain
): readonly SequenceGain[] {
  if (
    !value.id ||
    !Number.isFinite(value.start) ||
    value.start < 0 ||
    !Number.isFinite(value.end) ||
    value.end - value.start < audioClipFields.duration.min ||
    !validVolume(value.volume)
  )
    throw new RangeError('invalid-audio-gain');
  if (
    ![value.fadeIn, value.fadeOut, value.phaseIn ?? 0, value.phaseOut ?? 0].every(
      (time) => Number.isFinite(time) && time >= 0
    ) ||
    Math.max(value.fadeIn, value.fadeOut) > MAX_AUDIO_FADE_SECONDS
  )
    throw new RangeError('invalid-audio-fade');
  const others = gains.filter((gain) => gain.id !== value.id);
  if (others.some((gain) => value.start < gain.end && gain.start < value.end))
    throw new RangeError('overlapping-audio-gain');
  const total = value.fadeIn + value.fadeOut;
  const duration = gainDuration(value);
  const factor = total > duration ? duration / total : 1;
  return [
    ...others,
    { ...value, fadeIn: value.fadeIn * factor, fadeOut: value.fadeOut * factor },
  ].sort((a, b) => a.start - b.start);
}

function gainAt(gain: SequenceGain | undefined, time: number) {
  if (!gain) return 1;
  if (gain.volume === 0) return 0;
  const phase = getAudioFadeFactor(
    { duration: gainDuration(gain), fadeIn: gain.fadeIn, fadeOut: gain.fadeOut },
    time - gain.start + (gain.phaseIn ?? 0)
  );
  return 1 + (gain.volume - 1) * phase;
}

function gainsForClip(
  track: Pick<SequenceTrack, 'gains'>,
  clip: SequenceMediaSpan,
  endTime: number,
  ids?: SequenceIds
) {
  return track.gains.flatMap((gain) => {
    const start = Math.max(clip.start, gain.start);
    const end = Math.min(endTime, gain.end);
    if (start >= end) return [];
    return [
      {
        ...gain,
        id: ids?.() ?? gain.id,
        start,
        end,
        phaseIn: (gain.phaseIn ?? 0) + (start - gain.start),
        phaseOut: (gain.phaseOut ?? 0) + (gain.end - end),
      },
    ];
  });
}

function clipAudio(
  track: Pick<SequenceTrack, 'audio'>,
  clip: SequenceClip
): QuickEditOriginalAudio {
  return {
    ...track.audio,
    muted: track.audio.muted || !!clip.audio?.muted,
    volume: clip.audio?.volume ?? track.audio.volume,
  };
}

type AudioWindow = Pick<SequenceSound, 'audioAdvance' | 'audioEnd'>;

function movingAudio(span: SequenceMediaSpan, advance: number, limit: number) {
  const parent = span.ramp!;
  const motion = SpeedRamp.restore(parent, span.rate, span.sourceStart, span.sourceEnd);
  const window = motion.window(span.sourceStart, Math.min(limit, parent.sourceEnd));
  const elapsed = movingTimeAt(window, Math.min(window.sourceEnd, window.sourceStart + advance));
  return { window, elapsed };
}

/** A split records file seconds already heard, even when a hold crosses a speed transition. */
export function soundAdvance(span: SequenceMediaSpan, initial: number): number {
  if (!span.ramp)
    return span.holds.reduce(
      (t, hold) => (hold.shiftAudio ? t : t + hold.duration * span.rate),
      initial
    );
  const extra = span.holds.reduce((t, hold) => (hold.shiftAudio ? t : t + hold.duration), 0);
  if (!extra && !initial) return 0;
  const { window, elapsed } = movingAudio(span, initial, span.ramp.sourceEnd);
  const end = elapsed + (span.ramp.windowEnd - span.ramp.windowStart) + extra;
  return Math.max(0, sourceAtMovingTime(window, Math.min(end, window.duration)) - span.sourceEnd);
}

/** Split pieces of one continuous insertion share the advance from unpaused holds. */
function trackAudioClocks(clips: readonly SequenceClip[]) {
  const clocks: { resultEnd: number; window: AudioWindow }[] = [];
  let first = 0;
  while (first < clips.length) {
    let tail = first;
    while (tail + 1 < clips.length) {
      const current = clips[tail]!;
      const next = clips[tail + 1]!;
      if (
        current.cut ||
        next.cut ||
        current.occurrenceId !== next.occurrenceId ||
        current.sourceEnd !== next.sourceStart ||
        !endsAt(current, next.start)
      )
        break;
      tail++;
    }
    let advance = 0;
    for (let i = first; i <= tail; i++) {
      const clip = clips[i]!;
      const next = clips[i + 1];
      const resultEnd = next && endsAt(clip, next.start) ? next.start : clipEnd(clip);
      const window: AudioWindow = {};
      if (advance) window.audioAdvance = advance;
      advance = soundAdvance(clip, advance);
      if (advance && i < tail) window.audioEnd = clips[tail]!.sourceEnd;
      clocks.push({ resultEnd, window });
    }
    first = tail + 1;
  }
  return clocks;
}

/** Transfer the current mix to a new independent placement in one immutable change. */
export function detachSequenceSound(
  sequence: ReviewSequence,
  trackId: string,
  clipId: string,
  lane: SequenceSound['lane'],
  ids: SequenceIds
): ReviewSequence {
  const track = sequence.tracks.find((entry) => entry.id === trackId);
  if (!track) throw new RangeError('missing-audio-track');
  const clip = attachedClip(track, clipId);
  if (!sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio)
    throw new RangeError('missing-audio-source');
  const audio = structuredClone(clipAudio(track, clip));
  const id = ids();
  if (!id || sequence.sounds.some((sound) => sound.id === id))
    throw new RangeError('invalid-sound-id');
  if (audio.audioProcessing) {
    try {
      audio.audioProcessing = duplicateAudioProcessing(audio.audioProcessing, ids);
    } catch {
      throw new RangeError('invalid-audio-processing');
    }
  }
  const clock = trackAudioClocks(track.clips)[track.clips.indexOf(clip)]!;
  const sound: SequenceSound = {
    id,
    lane,
    sourceId: clip.sourceId,
    start: clip.start,
    sourceStart: clip.sourceStart,
    sourceEnd: clip.sourceEnd,
    rate: clip.rate,
    ...(clip.ramp ? { ramp: structuredClone(clip.ramp) } : {}),
    holds: clip.holds.map((hold) => ({ ...hold, id: ids() })),
    offset: clip.audio?.offset ?? 0,
    ...(clip.audio?.speedMode ? { speedMode: clip.audio.speedMode } : {}),
    ...(clip.audio?.fadeIn ? { fadeIn: clip.audio.fadeIn } : {}),
    ...(clip.audio?.fadeOut ? { fadeOut: clip.audio.fadeOut } : {}),
    ...clock.window,
    audio,
    gains: gainsForClip(track, clip, clock.resultEnd, ids),
  };
  const clips = track.clips.map((item) =>
    item === clip ? { ...clip, audio: { ...clip.audio, detached: true } } : item
  );
  return {
    ...sequence,
    tracks: sequence.tracks.map((entry) => (entry === track ? { ...track, clips } : entry)),
    sounds: [...sequence.sounds, sound],
  };
}

export type SoundEdit =
  | { kind: 'fade'; edge: 'fadeIn' | 'fadeOut'; seconds: number }
  | { kind: 'remove' }
  | { kind: 'move' | 'split' | 'trim-start' | 'trim-end'; time: number }
  | { kind: 'settings'; audio: SequenceAudioSettings };

function editSound(sound: SequenceSound, edit: SoundEdit, ids: SequenceIds): SequenceSound[] {
  if (edit.kind === 'fade') {
    const updated = { ...sound, [edit.edge]: edit.seconds };
    applyAudioFades(updated);
    return [updated];
  }
  if (edit.kind === 'remove') return [];
  if (edit.kind === 'settings')
    return [{ ...sound, audio: updateSequenceAudio(sound.audio, edit.audio) }];
  const { time } = edit;
  if (edit.kind === 'move') {
    const shift = time - sound.start;
    return [
      {
        ...sound,
        start: time,
        gains: sound.gains.map((gain) => ({
          ...gain,
          start: gain.start + shift,
          end: gain.end + shift,
        })),
      },
    ];
  }
  const minimum = audioClipFields.duration.min;
  if (
    (edit.kind !== 'trim-start' && time < sound.start + minimum) ||
    (edit.kind !== 'trim-end' && time > clipEnd(sound) - minimum)
  )
    throw new RangeError('invalid-sound-boundary');
  const [left, right] = splitAt(sound, time, ids);
  const advance = soundAdvance(left, sound.audioAdvance ?? 0);
  const first: SequenceSound = {
    ...left,
    gains: gainsForClip(sound, left, time),
    ...(advance ? { audioEnd: sound.audioEnd ?? sound.sourceEnd } : {}),
  };
  if (edit.kind === 'trim-end') return [first];
  const last: SequenceSound = {
    ...right,
    gains: gainsForClip(sound, right, clipEnd(sound), edit.kind === 'split' ? ids : undefined),
    ...(advance ? { audioAdvance: advance } : {}),
  };
  if (edit.kind === 'split') {
    delete first.fadeOut;
    delete last.fadeIn;
  }
  return edit.kind === 'trim-start' ? [{ ...last, id: sound.id }] : [first, last];
}

/** A linked take follows both halves. Removing it releases only its own automatic mute. */
export function editSequenceSound(
  sequence: ReviewSequence,
  id: string,
  edit: SoundEdit,
  ids: SequenceIds,
  locked: ReadonlySet<SequenceSound['lane']>
): ReviewSequence {
  const original = sequence.sounds.find((sound) => sound.id === id);
  if (!original) throw new RangeError('missing-sound');
  if (locked.has(original.lane)) throw new RangeError('track-locked');
  const pieces = editSound(original, edit, ids);
  const sounds = sequence.sounds.flatMap((sound) => (sound === original ? pieces : [sound]));
  if (pieces.length === 1 || original.lane !== 'voiceover') return { ...sequence, sounds };
  function relink<T extends SequenceTrack | SequenceSound>(owner: T): T {
    const mutes = owner.audio.mutes;
    if (!mutes?.some((mute) => mute.kind === 'take' && mute.clipId === id)) return owner;
    if ('locked' in owner ? owner.locked : locked.has(owner.lane))
      throw new RangeError('track-locked');
    const updated = mutes.flatMap((mute) =>
      mute.kind !== 'take' || mute.clipId !== id
        ? [mute]
        : pieces.map((piece) => (piece.id === id ? mute : { ...mute, id: ids(), clipId: piece.id }))
    );
    return { ...owner, audio: { ...owner.audio, mutes: updated } };
  }
  return { ...sequence, sounds: sounds.map(relink), tracks: sequence.tracks.map(relink) };
}

/** Unpaused holds consume moving seconds. Only the opted-in holds leave silent gaps. */
function rampSoundSegments(
  span: SequenceMediaSpan,
  segments: ReviewTimeSegment[],
  advance: number,
  limit: number
): ReviewTimeSegment[] {
  if (!advance && span.holds.every((hold) => hold.shiftAudio))
    return segments.filter((part) => part.kind !== 'freeze');
  const { window, elapsed } = movingAudio(span, advance, limit);
  const audible: ReviewTimeSegment[] = [];
  let cursor = elapsed;
  let index = 0;
  for (const part of segments) {
    if (cursor >= window.duration) break;
    if (part.kind === 'freeze' && span.holds[index++]!.shiftAudio) continue;
    const end = Math.min(window.duration, cursor + (part.resultEnd - part.resultStart));
    const sourceStart = sourceAtMovingTime(window, cursor);
    const sourceEnd = sourceAtMovingTime(window, end);
    const duration = end - cursor;
    audible.push({
      sourceStart,
      sourceEnd,
      resultStart: part.resultStart,
      resultEnd:
        end === window.duration
          ? Math.min(part.resultEnd, part.resultStart + duration)
          : part.resultEnd,
      kind: 'speed',
      rate: span.rate,
      ramp: { ...window, sourceStart, sourceEnd, offset: window.offset + cursor, duration },
    });
    cursor = end;
  }
  return audible;
}

/** Holds advance either the audio clock or silence. The next pause stays at its scene instant. */
function soundSegments(span: SequenceMediaSpan, window: AudioWindow, resultEnd?: number) {
  const segments = spanSegments(span);
  const last = segments.at(-1);
  if (last && resultEnd !== undefined) last.resultEnd = resultEnd;
  let advance = window.audioAdvance ?? 0;
  const limit = window.audioEnd ?? span.sourceEnd;
  if (span.ramp) return rampSoundSegments(span, segments, advance, limit);
  const audible: ReviewTimeSegment[] = [];
  let index = 0;
  for (const part of segments) {
    const sourceStart = part.sourceStart + advance;
    if (sourceStart >= limit) break;
    if (part.kind === 'freeze') {
      const hold = span.holds[index++]!;
      if (hold.shiftAudio) continue;
      advance += hold.duration * span.rate;
    }
    const sourceEnd = part.sourceEnd + advance;
    audible.push({
      sourceStart,
      sourceEnd: Math.min(sourceEnd, limit),
      resultStart: part.resultStart,
      resultEnd:
        sourceEnd <= limit ? part.resultEnd : part.resultStart + (limit - sourceStart) / span.rate,
      kind: span.rate === 1 ? 'keep' : 'speed',
      rate: span.rate,
    });
  }
  return audible;
}

interface AudioPart extends ReviewTimeSegment {
  fade: { start: number; duration: number; fadeIn: number; fadeOut: number } | undefined;
  id: string;
  lane: SequenceSound['lane'] | 'original';
  occurrence: string;
  source: SequenceSource;
  audio: Pick<QuickEditOriginalAudio, 'volume' | 'audioProcessing'> & { ranges: AudioGainRange[] };
  manual: QuickEditOriginalAudio['audioProcessing'];
  gains: readonly SequenceGain[];
  resultRanges: readonly AudioGainRange[];
  silence: SequenceRange[];
  shared: string | undefined;
  priority: number;
}

/** Shared system audio has one owner even if the preferred track is attenuated to zero. */
function routeSharedAudio(rows: AudioPart[][]) {
  type Edge = { at: number; part: AudioPart; row: number; enters: boolean };
  const groups = new Map<string, Edge[]>();
  rows.forEach((parts, row) => {
    for (const part of parts) {
      if (!part.shared) continue;
      const edges = groups.get(part.shared) ?? [];
      edges.push({ at: part.resultStart, part, row, enters: true });
      edges.push({ at: part.resultEnd, part, row, enters: false });
      groups.set(part.shared, edges);
    }
  });
  for (const edges of groups.values()) {
    edges.sort((a, b) => a.at - b.at || Number(a.enters) - Number(b.enters));
    const active = new Map<AudioPart, Edge>();
    let previous = edges[0]!.at;
    for (const edge of edges) {
      if (edge.at > previous && active.size > 1) {
        let owner: Edge | undefined;
        for (const item of active.values())
          if (
            !owner ||
            item.part.priority < owner.part.priority ||
            (item.part.priority === owner.part.priority && item.row < owner.row)
          )
            owner = item;
        for (const item of active.values())
          if (item !== owner) item.part.silence.push({ start: previous, end: edge.at });
      }
      if (edge.enters) active.set(edge.part, edge);
      else active.delete(edge.part);
      previous = edge.at;
    }
  }
}

type AudioSequence = Pick<ReviewSequence, 'sources' | 'sounds'> & {
  tracks: readonly (Pick<SequenceTrack, 'audio' | 'clips' | 'gains'> & { id?: string })[];
};

/** An independent sound can still abut video or another sound at a fractional join. */
function soundEnds(sequence: AudioSequence) {
  const ends = new Map<string, number>();
  if (!sequence.sounds.length) return ends;
  const starts = sequence.sounds.map((sound) => sound.start);
  for (const track of sequence.tracks) {
    for (const clip of track.clips) starts.push(clip.start);
  }
  starts.sort((a, b) => a - b);
  const sounds = sequence.sounds.map((sound) => ({ sound, end: clipEnd(sound) }));
  let index = 0;
  for (const { sound, end } of sounds.sort((a, b) => a.end - b.end)) {
    while (index < starts.length && starts[index]! < end) index++;
    const previous = starts[index - 1] ?? -Infinity;
    const next = starts[index] ?? Infinity;
    const nearest = end - previous < next - end ? previous : next;
    ends.set(sound.id, nearest > sound.start && endsAt(sound, nearest) ? nearest : end);
  }
  return ends;
}

/** Effective controls are ephemeral and shared with the other sounds on each lane. */
export interface SequenceAudioMix {
  speechEnhancement?: ReviewSpeechEnhancement[];
  mode: 'advanced' | 'basic';
  occurrences?: readonly { occurrenceId: string; ranges: AudioGainRange[] }[];
  original: QuickEditOriginalAudio;
  voiceover: SequenceAudioSettings;
  music: SequenceAudioSettings;
}

/** Compile the active file clocks, hold choices and envelopes once for an immutable edit. */
export function createSequenceAudioPlan(sequence: AudioSequence, mix?: SequenceAudioMix) {
  const levels = new Map(mix?.occurrences?.map((item) => [item.occurrenceId, item.ranges]));
  const sources = new Map(
    sequence.sources.map((source, priority) => [source.id, { source, priority }])
  );
  const ends = soundEnds(sequence);
  const voices = new Map(
    sequence.sounds
      .filter((sound) => sound.lane === 'voiceover')
      .map((sound) => [sound.id, { start: sound.start, end: ends.get(sound.id)! }])
  );
  function parts(
    span: SequenceClip | SequenceSound,
    settings: QuickEditOriginalAudio,
    gains: readonly SequenceGain[],
    offset: number,
    speedMode: 'speed' | 'mute' | undefined,
    window: AudioWindow,
    resultEnd?: number,
    trackId?: string
  ): AudioPart[] {
    const input = sources.get(span.sourceId);
    if (!input?.source.hasAudio || settings.muted || (span.rate !== 1 && speedMode === 'mute'))
      return [];
    const { recording } = input.source;
    const master =
      'lane' in span
        ? recording?.role === 'microphone' && mix?.mode === 'basic'
          ? undefined
          : mix?.[span.lane]
        : mix?.original;
    if (master?.muted) return [];
    const shared =
      recording?.sharedAudioId && recording.role !== 'microphone'
        ? JSON.stringify([recording.groupId, recording.sharedAudioId])
        : undefined;
    const takes: SequenceRange[] = [];
    const attenuation: AudioGainRange[] = [];
    for (const mute of settings.mutes ?? []) {
      if (mute.kind === 'range') attenuation.push(mute);
      else {
        const voice = voices.get(mute.clipId);
        if (voice) takes.push(voice);
      }
    }
    // A plain source needs no effect catalog in a file-only composition.
    const manual =
      settings.audioProcessing !== undefined || master?.audioProcessing !== undefined
        ? placementProcessing(settings.audioProcessing, master?.audioProcessing)
        : undefined;
    const audioProcessing =
      'lane' in span
        ? span.lane === 'voiceover'
          ? speechProcessing(manual, mix?.speechEnhancement, 'sound', span.id)
          : manual
        : speechProcessing(manual, mix?.speechEnhancement, 'occurrence', span.occurrenceId, {
            trackId,
          });
    const audio = {
      ...settings,
      volume: settings.volume * (master?.volume ?? 1),
      ...(audioProcessing ? { audioProcessing } : {}),
      ranges: composeSourceAudioRanges(settings.ranges ?? [], attenuation),
    };
    const { fadeIn = 0, fadeOut = 0 } = ('lane' in span ? span : span.audio) ?? {};
    const fade =
      fadeIn || fadeOut
        ? {
            start: span.start,
            duration: (resultEnd ?? clipEnd(span)) - span.start,
            fadeIn,
            fadeOut,
          }
        : undefined;
    return soundSegments(span, window, resultEnd).flatMap((segment): AudioPart[] => {
      const file = fileWindow(segment, offset, input.source.duration);
      if (!file) return [];
      return [
        {
          ...file,
          ...input,
          fade,
          id: span.id,
          lane: 'lane' in span ? span.lane : 'original',
          occurrence: 'occurrenceId' in span ? span.occurrenceId : span.id,
          audio,
          manual,
          gains,
          resultRanges:
            'lane' in span ? [] : (levels.get(span.occurrenceId) ?? mix?.original.ranges ?? []),
          shared,
          silence: [...takes],
        },
      ];
    });
  }
  const rows = sequence.tracks.map((track) => {
    const clocks = trackAudioClocks(track.clips);
    return track.clips.flatMap((clip, index) => {
      if (clip.cut || clip.audio?.detached) return [];
      const clock = clocks[index]!;
      return parts(
        clip,
        clipAudio(track, clip),
        track.gains,
        clip.audio?.offset ?? 0,
        clip.audio?.speedMode,
        clock.window,
        clock.resultEnd,
        track.id
      );
    });
  });
  for (const sound of sequence.sounds) {
    const row = parts(
      sound,
      sound.audio,
      sound.gains,
      sound.offset,
      sound.speedMode,
      sound,
      ends.get(sound.id)
    );
    // Keep an untouched split in the same decoder and effect state. The point
    // sampler continues to publish the identity of the individual placement.
    const previous = rows.at(-1);
    const last = previous?.at(-1);
    const first = row[0];
    if (previous && last && first && followsSignal(last, first)) {
      for (const part of row) previous.push(part);
    } else rows.push(row);
  }
  routeSharedAudio(rows);
  return Object.assign((time: number) => mixAt(rows, time), {
    entries: () => rows.flatMap(playbackEntries),
    // Keep individual identities for corrections even when the regular renderer can join takes.
    speechParts: () =>
      rows.flatMap((row, index) =>
        row.flatMap((part) => {
          if (part.lane === 'music') return [];
          return playbackEntries([part], index).map((entry) => ({
            entry,
            target: {
              kind: part.lane === 'original' ? ('occurrence' as const) : ('sound' as const),
              id: part.occurrence,
            },
            ...(part.lane === 'original' ? { trackIndex: index } : {}),
            microphone: part.source.recording?.role === 'microphone',
          }));
        })
      ),
  });
}

interface AudioSample {
  id: string;
  sourceId: string;
  sourceTime: number;
  rate: number;
  volume: number;
  audioProcessing?: QuickEditOriginalAudio['audioProcessing'];
}

function levelAt(part: AudioPart, time: number, sourceTime: number) {
  const gain = part.gains.find((item) => item.start <= time && time < item.end);
  const base = part.silence.some((range) => range.start <= time && time < range.end)
    ? 0
    : part.audio.volume *
      sourceAudioGainAtTime(part.audio.ranges, sourceTime) *
      sourceAudioGainAtTime(part.resultRanges, time);
  return (at: number) =>
    base * gainAt(gain, at) * (part.fade ? getAudioFadeFactor(part.fade, at - part.fade.start) : 1);
}

/** Resolve the pre-DSP mix once per audible stream, independent of visual layer order. */
function mixAt(rows: AudioPart[][], time: number): AudioSample[] {
  if (!Number.isFinite(time)) throw new RangeError('invalid-audio-time');
  const output: AudioSample[] = [];
  for (const row of rows) {
    const part = row[firstSegmentEndingAfterResult(row, time)];
    if (!part || part.resultStart > time) continue;
    const position = reviewSegmentSourceTime(part, time);
    const sourceTime = position >= part.sourceEnd ? previousInstant(part.sourceEnd) : position;
    const volume = levelAt(part, time, sourceTime)(time);
    if (volume <= 0) continue;
    output.push({
      id: part.id,
      sourceId: part.source.id,
      sourceTime,
      rate: part.rate,
      volume,
      ...(part.audio.audioProcessing ? { audioProcessing: part.audio.audioProcessing } : {}),
    });
  }
  return output;
}

/** Source automation is stepped, lane fades are linear on the result clock. */
function appendLevels(part: AudioPart, origin: number, points: [number, number][]) {
  const knots = new Set([part.resultStart, part.resultEnd]);
  function add(time: number) {
    if (time > part.resultStart && time < part.resultEnd) knots.add(time);
  }
  if (part.fade) {
    for (const [at] of buildAudioFadeEnvelope({
      ...part.fade,
      intervalDuration: part.fade.duration,
      elapsed: 0,
    }))
      add(part.fade.start + at);
  }
  for (const range of part.audio.ranges) {
    for (const at of [range.start, range.end]) {
      if (at > part.sourceStart && at < part.sourceEnd) add(reviewSegmentResultTime(part, at));
    }
  }
  for (const range of [...part.silence, ...part.resultRanges]) {
    add(range.start);
    add(range.end);
  }
  for (const gain of part.gains) {
    if (gain.end <= part.resultStart || gain.start >= part.resultEnd) continue;
    add(gain.start);
    add(gain.end);
    add(gain.start + gain.fadeIn - (gain.phaseIn ?? 0));
    add(gain.end - gain.fadeOut + (gain.phaseOut ?? 0));
  }
  const times = [...knots].sort((a, b) => a - b);
  for (let i = 1; i < times.length; i++) {
    const start = times[i - 1]!;
    const end = times[i]!;
    // Sample ownership inside each open cell, then evaluate its two one-sided limits.
    const middle = (start + end) / 2;
    const level = levelAt(part, middle, reviewSegmentSourceTime(part, middle));
    const from = level(start);
    if (points.at(-1)?.[1] !== from) points.push([start - origin, from]);
    const to = level(end);
    if (part.fade && part.gains.length) {
      // The product of two ramps is quadratic. Bound chord error to 0.001 gain.
      const error = Math.abs(level(middle) - (from + to) / 2);
      const steps = Math.ceil(Math.sqrt(error / 0.001));
      for (let j = 1; j < steps; j++) {
        const at = start + ((end - start) * j) / steps;
        points.push([at - origin, level(at)]);
      }
    }
    points.push([end - origin, to]);
  }
}

/** A neutral split shares the same DSP origin. A replay has its own decoder position. */
function followsSignal(left: AudioPart, right: AudioPart) {
  return (
    left.lane === right.lane &&
    left.source === right.source &&
    left.rate === right.rate &&
    sameReviewValue(left.ramp?.profile, right.ramp?.profile) &&
    left.resultEnd === right.resultStart &&
    left.sourceEnd === right.sourceStart &&
    (left.lane === 'original'
      ? left.occurrence === right.occurrence
      : sameReviewValue(left.audio.audioProcessing, right.audio.audioProcessing))
  );
}

function playbackEntries(row: AudioPart[], rowIndex: number) {
  const entries: QuickEditAudioPlanEntry[] = [];
  for (let index = 0; index < row.length;) {
    const first = row[index]!;
    const points: [number, number][] = [];
    let tail = first;
    while (true) {
      appendLevels(tail, first.resultStart, points);
      const next = row[++index];
      if (!next || !followsSignal(tail, next)) break;
      tail = next;
    }
    if (!points.some(([, value]) => value > 0)) continue;
    // Test the full joined window. A later half can contain the only corrected phrase.
    const processing: ReviewSpeechProcessing | undefined = first.audio.audioProcessing;
    const levels = processing?.speechLevels;
    const phrase = levels?.[firstSpeechLevel(levels, first.sourceStart)];
    const audioProcessing =
      levels && !processing?.denoise?.enabled && (!phrase || phrase.start >= tail.sourceEnd)
        ? first.manual
        : processing;
    entries.push({
      lane: first.lane,
      source: { kind: 'sequence', sourceId: first.source.id },
      clipId: JSON.stringify(['sequence', rowIndex, first.id, first.resultStart]),
      timelineStart: first.resultStart,
      duration: tail.resultEnd - first.resultStart,
      sourceOffset: first.sourceStart,
      playbackRate: first.rate,
      ...(first.ramp && {
        ramp: {
          ...first.ramp,
          sourceEnd: tail.sourceEnd,
          duration: tail.resultEnd - first.resultStart,
        },
      }),
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      sequenceGain: points,
      ...(audioProcessing ? { audioProcessing } : {}),
    });
  }
  return entries;
}

/** Recognition and captions follow samples even when their gain is temporarily zero. */
export function sequenceSpeechClocks(sequence: ReviewSequence) {
  const sources = new Map(sequence.sources.map((source) => [source.id, source]));
  const occurrences = new Map<
    string,
    { source: SequenceSource; trackId: string; segments: ReviewTimeSegment[] }
  >();
  for (const track of sequence.tracks) {
    const clocks = trackAudioClocks(track.clips);
    for (const [index, clip] of track.clips.entries()) {
      const source = sources.get(clip.sourceId);
      if (!source?.hasAudio || clip.cut || clip.audio?.detached) continue;
      const clock = clocks[index]!;
      const parts = occurrences.get(clip.occurrenceId) ?? {
        source,
        trackId: track.id,
        segments: [] as ReviewTimeSegment[],
      };
      for (const segment of soundSegments(clip, clock.window, clock.resultEnd)) {
        const window = fileWindow(segment, clip.audio?.offset ?? 0, source.duration);
        if (window) parts.segments.push(window);
      }
      if (parts.segments.length) occurrences.set(clip.occurrenceId, parts);
    }
  }
  for (const item of occurrences.values())
    item.segments.sort((a, b) => a.resultStart - b.resultStart);
  return occurrences;
}
