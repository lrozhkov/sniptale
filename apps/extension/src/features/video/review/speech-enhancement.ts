import type { AudioPlacementProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { AUDIO_DSP_ASSETS, activeProcessingChains } from '../audio/effects/catalog';
import { firstSpeechLevel, type SpeechLevel } from '../audio/speech-levels';
import type {
  QuickEditAudioState,
  QuickEditOriginalAudio,
  ReviewSpeechEnhancement,
} from './advanced/types';
export type { ReviewSpeechEnhancement } from './advanced/types';
import type { ReviewSequence } from './montage/model';

/** A dry comparison can bypass one track of a split occurrence. Never part of the stored data. */
export const bypassSpeechTrack = Symbol('bypassSpeechTrack');

export type SpeechPlacement = Pick<ReviewSpeechEnhancement, 'kind' | 'id'>;

function boundedNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** Limit the total retained automation, including inactive placements, before allocating copies. */
export function parseSpeechEnhancements(value: unknown): ReviewSpeechEnhancement[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 512) return null;
  let remaining = 8192;
  const seen = new Set<string>();
  const result: ReviewSpeechEnhancement[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    const { kind, id, denoise, phrases } = raw;
    if (
      (kind !== 'original' && kind !== 'voiceover' && kind !== 'occurrence' && kind !== 'sound') ||
      typeof id !== 'string' ||
      !id ||
      id.length > 256 ||
      id.trim() !== id ||
      (kind === 'original' && id !== 'original') ||
      typeof denoise !== 'boolean' ||
      (denoise && (kind === 'original' || kind === 'occurrence')) ||
      !Array.isArray(phrases) ||
      phrases.length > remaining ||
      (!denoise && !phrases.length) ||
      Object.keys(raw).length !== 4
    )
      return null;
    remaining -= phrases.length;
    const key = kind + ':' + id;
    if (seen.has(key)) return null;
    seen.add(key);
    const levels: SpeechLevel[] = [];
    let last = 0;
    for (const item of phrases) {
      if (!isRecord(item)) return null;
      const { start, end, gain, clarity } = item;
      if (
        !boundedNumber(start, last, 86400) ||
        !boundedNumber(end, start, 86400) ||
        end <= start ||
        !boundedNumber(gain, 0.5, 2) ||
        typeof clarity !== 'boolean' ||
        Object.keys(item).length !== 4
      )
        return null;
      levels.push({ start, end, gain, clarity });
      last = end;
    }
    result.push({ kind, id, denoise, phrases: levels });
  }
  return result;
}

export function sameSpeechPlacement(a: SpeechPlacement, b: SpeechPlacement) {
  return a.kind === b.kind && a.id === b.id;
}

/** One discrete history operation. The authored effects, gain points and region fades stay intact. */
export function withSpeechEnhancement(
  audio: QuickEditAudioState,
  edits: ReviewSpeechEnhancement[] | undefined
): QuickEditAudioState {
  const { speechEnhancement: _previous, ...rest } = audio;
  return edits?.length ? { ...rest, speechEnhancement: edits } : rest;
}

/** The bounded source reader consumes these fields before the fixed Worklet contract. */
export interface ReviewSpeechProcessing extends AudioPlacementProcessing {
  speechLevels?: readonly SpeechLevel[];
}

/** Preserve the original attack and release when a phrase crosses a cut. */
export function speechLevelsInRange(phrases: readonly SpeechLevel[], start: number, end: number) {
  const first = firstSpeechLevel(phrases, start);
  let limit = first;
  while (limit < phrases.length && phrases[limit]!.start < end) limit++;
  return phrases.slice(first, limit);
}

// A cut can project the same immutable recording hundreds of times.
const underManualEq = new WeakMap<SpeechLevel[], SpeechLevel[]>();
function levelsWithoutClarity(phrases: SpeechLevel[]) {
  let result = underManualEq.get(phrases);
  if (!result) {
    result = phrases.map((phrase) => ({ ...phrase, clarity: false }));
    underManualEq.set(phrases, result);
  }
  return result;
}

export function speechProcessing(
  manual: AudioPlacementProcessing | undefined,
  edits: QuickEditAudioState['speechEnhancement'],
  kind: ReviewSpeechEnhancement['kind'],
  id: string,
  window?: { start: number; end: number } | { trackId: string | undefined }
): ReviewSpeechProcessing | undefined {
  const edit: (ReviewSpeechEnhancement & { [bypassSpeechTrack]?: string }) | undefined =
    edits?.find((item) => item.kind === kind && item.id === id);
  if (
    !edit ||
    (window && 'trackId' in window && window.trackId && edit[bypassSpeechTrack] === window.trackId)
  )
    return manual;
  const chain: AudioPlacementProcessing =
    manual && !manual.bypassed ? manual : { version: 1, bypassed: false, effects: [] };
  const existing = activeProcessingChains(chain);
  const denoise = edit.denoise && !existing.some((item) => item.denoise?.enabled);
  const hasEq = existing.some((item) =>
    item.effects.some((effect) => effect.kind === 'eq' && effect.enabled && effect.wet > 0)
  );
  // One immutable array for every projection, even if imported clips reuse the same source window.
  const speechLevels = hasEq ? levelsWithoutClarity(edit.phrases) : edit.phrases;
  if (window && 'start' in window && !denoise) {
    const first = speechLevels[firstSpeechLevel(speechLevels, window.start)];
    if (!first || first.start >= window.end) return manual;
  }
  if (!speechLevels.length && !denoise) return manual;
  return {
    ...chain,
    ...(denoise
      ? { denoise: { enabled: true, processor: AUDIO_DSP_ASSETS.denoise.processor } }
      : {}),
    speechLevels,
  };
}

export function originalSpeechProcessing(
  original: QuickEditOriginalAudio,
  edits: QuickEditAudioState['speechEnhancement']
) {
  if (!edits) return original;
  const audioProcessing = speechProcessing(original.audioProcessing, edits, 'original', 'original');
  return audioProcessing ? { ...original, audioProcessing } : original;
}

export function originalSpeechApplied(
  edits: QuickEditAudioState['speechEnhancement'],
  sequence: ReviewSequence | undefined,
  originalAvailable: boolean
) {
  return edits?.some((item) =>
    sequence
      ? item.kind === 'occurrence' &&
        sequence.tracks.some((track) =>
          track.clips.some(
            (clip) => !clip.cut && !clip.audio?.detached && clip.occurrenceId === item.id
          )
        )
      : item.kind === 'original' && originalAvailable
  );
}

/** Copying a take creates a new placement, with no mutable settings shared with its source. */
export function copySpeechPlacements(
  audio: QuickEditAudioState,
  from: QuickEditAudioState,
  destinations: (item: SpeechPlacement) => readonly SpeechPlacement[]
) {
  const copies = from.speechEnhancement?.flatMap((edit) =>
    destinations(edit).map((target) => ({ ...structuredClone(edit), ...target }))
  );
  if (!copies?.length) return audio;
  const edits = parseSpeechEnhancements([...(audio.speechEnhancement ?? []), ...copies]);
  if (!edits) throw new RangeError('invalid-speech-enhancement');
  return withSpeechEnhancement(audio, edits);
}

/** Keep split takes coherent. A replacement recording has a different signal, even at the same time. */
export function transferSpeechPlacements(
  before: ReviewSequence,
  after: ReviewSequence,
  audio: QuickEditAudioState,
  source: SpeechPlacement | undefined
) {
  if (!audio.speechEnhancement) return audio;
  const next = new Map(after.sounds.map(({ id, sourceId }) => [id, sourceId]));
  const old = new Map(before.sounds.map(({ id, sourceId }) => [id, sourceId]));
  const active = new Set(
    after.tracks.flatMap(({ clips }) =>
      clips.filter((clip) => !clip.audio?.detached).map(({ occurrenceId }) => occurrenceId)
    )
  );
  const kept = audio.speechEnhancement.filter((edit) => {
    if (edit.kind === 'occurrence') return active.has(edit.id);
    if (edit.kind === 'sound') return next.has(edit.id) && next.get(edit.id) === old.get(edit.id);
    return true;
  });
  const result =
    kept.length === audio.speechEnhancement.length ? audio : withSpeechEnhancement(audio, kept);
  const added = after.sounds.find((sound) => sound.lane === 'voiceover' && !old.has(sound.id));
  if (!added || !source) return result;
  return copySpeechPlacements(result, audio, (item) =>
    sameSpeechPlacement(item, source) ? [{ kind: 'sound', id: added.id }] : []
  );
}
