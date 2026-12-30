import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import type { ReviewDocument } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  activeProcessingChains,
  placementProcessing,
} from '../../features/video/audio/effects/catalog';
import {
  createSpeechProbe,
  proposeSpeechLevel,
  speechChangeWindow,
  type SpeechLevel,
  type SpeechPhrase,
} from '../../features/video/audio/speech-levels';
import {
  bypassSpeechTrack,
  parseSpeechEnhancements,
  sameSpeechPlacement,
  withSpeechEnhancement,
  type ReviewSpeechEnhancement,
  type SpeechPlacement,
} from '../../features/video/review/speech-enhancement';
import {
  createSequenceAudioPlan,
  sequenceSpeechClocks,
} from '../../features/video/review/montage/audio';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import {
  buildQuickEditAudioPlan,
  buildQuickEditOriginalAudioPlan,
  type QuickEditAudioPlanEntry,
} from '../../features/video/review/advanced/audio-plan';
import { openReviewAudioClipSource } from './audio-clip-source';
import type { ReviewSequenceMediaView } from './sequence-media';
import { resolveReviewAssetBytes } from './asset-bytes';
import { reviewExportTimeline } from './export-lifecycle';
import type { ReviewOriginal } from './original-source';

export type SpeechScope =
  | { kind: 'original' }
  | { kind: 'track'; id: string }
  | { kind: 'lane' }
  | { kind: 'voiceover' | 'sound'; id: string };

export type SpeechWindow = { start: number; end: number };

interface SpeechPart {
  entry: QuickEditAudioPlanEntry;
  target: SpeechPlacement;
  microphone: boolean;
  trackIndex?: number;
}

export function matchesSpeechScope(
  target: SpeechPlacement,
  scope: SpeechScope,
  document: ReviewDocument
) {
  switch (scope.kind) {
    case 'lane':
      return target.kind === 'voiceover' || target.kind === 'sound';
    case 'track':
      return (
        target.kind === 'occurrence' &&
        !!document.sequence?.tracks
          .find((track) => track.id === scope.id)
          ?.clips.some((clip) => clip.occurrenceId === target.id)
      );
    case 'original':
      return target.kind === 'original';
    case 'sound':
    case 'voiceover':
      return sameSpeechPlacement(target, scope);
  }
}

/** Use the accepted placement map, including the independent audio clock for holds. */
function speechParts(
  document: ReviewDocument,
  ui: QuickEditAdvancedState['ui'],
  duration: number,
  originalAvailable: boolean
) {
  const { audioMap, fullMap, advanced, effectiveEdits } = reviewExportTimeline(
    document,
    ui,
    duration
  );
  const sequence = document.sequence && effectiveSequence(document.sequence, ui.mode);
  const { speechEnhancement: _proposal, ...base } = advanced.audio;
  const effective = resolveQuickEditEffectiveState(
    { ...advanced, audio: base },
    undefined,
    sequence
  );
  const parts: SpeechPart[] = [];
  if (sequence) {
    parts.push(...createSequenceAudioPlan(sequence, effective.sequenceMix).speechParts());
  } else if (originalAvailable) {
    const originals = buildQuickEditOriginalAudioPlan({
      original: effective.originalAudio,
      segments: audioMap ?? fullMap,
      edits: effectiveEdits,
      sourceId: 'original',
      includeDry: true,
    });
    for (const entry of originals)
      parts.push({
        entry,
        target: { kind: 'original', id: 'original' },
        microphone: false,
      });
  }
  const clips = buildQuickEditAudioPlan({ voiceover: effective.voiceover, music: [] });
  if (clips.length) {
    const timeline = advanced.audioTimeline ?? base.voiceoverSegments;
    let index = 0;
    for (const clip of base.voiceover) {
      for (const slice of projectReviewVoiceover([clip], timeline)) {
        if (slice.dormant) continue;
        const entry = clips[index++];
        if (!entry || entry.clipId !== slice.id) throw new Error('Speech placement changed.');
        parts.push({ entry, target: { kind: 'voiceover', id: clip.id }, microphone: false });
      }
    }
  }
  return parts.filter(({ entry }) => entry.volume > 0);
}

interface MeasuredPhrase extends SpeechPhrase {
  target: SpeechPlacement;
  position: number;
  until: number;
  mixed: boolean;
  canDenoise: boolean;
  canClarify: boolean;
}

interface MeasuredPart {
  target: SpeechPlacement;
  window: SpeechWindow;
  result: SpeechWindow;
  phrases: MeasuredPhrase[];
}

export interface SpeechAnalysis {
  measured: MeasuredPart[];
  shared?: true;
  neighbours: MeasuredPhrase[];
  excluded: number;
  selected: boolean;
  duration: number;
}

interface AnalysisInput {
  document: ReviewDocument;
  ui: QuickEditAdvancedState['ui'];
  duration: number;
  originalAvailable: boolean;
  sourceDuration: number;
  scope: SpeechScope;
  range?: SpeechWindow | undefined;
  original: ReviewOriginal;
  media?: Pick<ReviewSequenceMediaView, 'read'> | undefined;
  signal: AbortSignal;
}

function audible(entry: QuickEditAudioPlanEntry, source: number) {
  if (
    entry.sourceGainRanges?.some(
      ({ start, end, volume }) => source >= start && source < end && volume < 1
    )
  )
    return false;
  const at = (source - entry.sourceOffset) / (entry.playbackRate ?? 1);
  if (!entry.sequenceGain) return true;
  let previous = entry.sequenceGain[0];
  for (const next of entry.sequenceGain) {
    if (next[0] > at) return !!previous && (previous[1] > 0 || next[1] > 0);
    previous = next;
  }
  return !!previous?.[1];
}

function sourceWindow(entry: QuickEditAudioPlanEntry, range: SpeechWindow) {
  const rate = entry.playbackRate ?? 1;
  const start =
    entry.sourceOffset + (Math.max(entry.timelineStart, range.start) - entry.timelineStart) * rate;
  const end = entry.sourceOffset + Math.min(range.end - entry.timelineStart, entry.duration) * rate;
  return { start, end };
}

async function measurePart(
  part: SpeechPart,
  range: SpeechWindow,
  input: AnalysisInput
): Promise<MeasuredPart> {
  const { signal } = input;
  const { entry, target, microphone } = part;
  const rate = entry.playbackRate ?? 1;
  const { start, end } = sourceWindow(entry, range);
  const source = entry.source;
  const file =
    target.kind === 'original'
      ? input.original
      : source.kind === 'sequence'
        ? (await input.media?.read(source.sourceId, signal))?.file
        : source.kind === 'project'
          ? await resolveReviewAssetBytes(source.assetId)
          : undefined;
  signal.throwIfAborted();
  if (!file) throw new Error('Speech source unavailable.');
  const decoder = await openReviewAudioClipSource(file, signal);
  try {
    if (decoder.numberOfChannels > 2) throw new Error('Unsupported speech source.');
    const hz = decoder.sampleRate;
    const first = Math.ceil(start * hz);
    const stop = Math.min(decoder.length, Math.floor(end * hz));
    const probe = createSpeechProbe(hz, first / hz);
    for (let frame = first; frame < stop; frame += hz * 4) {
      const result = await decoder.read(frame, Math.min(frame + hz * 4, stop), signal);
      signal.throwIfAborted();
      probe.push(result.planes);
    }
    const { phrases, background } = probe.finish();
    const mixed = entry.lane === 'original' || (target.kind === 'sound' && !microphone);
    const chains = entry.audioProcessing ? activeProcessingChains(entry.audioProcessing) : [];
    const canDenoise =
      !mixed && !input.range && background && !chains.some((chain) => chain.denoise?.enabled);
    const canClarify = !chains.some((chain) =>
      chain.effects.some((effect) => effect.kind === 'eq' && effect.enabled && effect.wet > 0)
    );
    const peakGain =
      entry.sequenceGain?.reduce((max, [, gain]) => Math.max(max, gain), 0) ?? entry.volume;
    return {
      target,
      window: { start, end },
      result: {
        start: Math.max(entry.timelineStart, range.start),
        end: Math.min(entry.timelineStart + entry.duration, range.end),
      },
      phrases: phrases
        .filter((phrase) => audible(entry, (phrase.start + phrase.end) / 2))
        .map((phrase) => ({
          ...phrase,
          db: phrase.db + 20 * Math.log10(peakGain),
          peak: phrase.peak * Math.max(1, peakGain),
          position: entry.timelineStart + (phrase.start - entry.sourceOffset) / rate,
          until: entry.timelineStart + (phrase.end - entry.sourceOffset) / rate,
          target,
          mixed,
          canDenoise,
          canClarify,
        })),
    };
  } finally {
    decoder.dispose();
  }
}

function matchesPart(part: SpeechPart, scope: SpeechScope, document: ReviewDocument) {
  return scope.kind === 'track'
    ? part.trackIndex !== undefined && document.sequence?.tracks[part.trackIndex]?.id === scope.id
    : matchesSpeechScope(part.target, scope, document);
}

function intersects(part: SpeechPart, window: SpeechWindow) {
  return (
    part.entry.timelineStart < window.end &&
    part.entry.timelineStart + part.entry.duration > window.start
  );
}

/** Source automation cannot distinguish two placements of the same occurrence and file time. */
function selectedSpeechParts(
  parts: SpeechPart[],
  { document, scope, ui }: Pick<AnalysisInput, 'document' | 'scope' | 'ui'>,
  range: SpeechWindow,
  previous = document.advancedContent.audio.speechEnhancement
) {
  const selected = parts.filter(
    (part) => matchesPart(part, scope, document) && intersects(part, range)
  );
  if (scope.kind !== 'track' || !document.sequence || !selected.length) return selected;
  // Include muted peers. Their accepted sound must survive a later unmute.
  const sequence = effectiveSequence(document.sequence, ui.mode);
  const clocks = (onTrack: boolean) =>
    sequenceSpeechClocks({
      ...sequence,
      tracks: sequence.tracks.filter((track) => (track.id === scope.id) === onTrack),
    });
  const own = clocks(true);
  const peers = clocks(false);
  const phrases = new Map(
    previous?.filter((item) => item.kind === 'occurrence').map((item) => [item.id, item.phrases])
  );
  const windows = new Map<string, SpeechWindow[]>();
  for (const { target, entry } of selected) {
    const group = windows.get(target.id) ?? [];
    group.push(speechChangeWindow(phrases.get(target.id) ?? [], sourceWindow(entry, range)));
    windows.set(target.id, group);
  }
  for (const [id, group] of windows) {
    // Protect every peer window, including a phrase cut exactly at the start of another track.
    const protectedRanges = (peers.get(id)?.segments ?? []).map(({ sourceStart, sourceEnd }) => ({
      start: sourceStart,
      end: sourceEnd,
    }));
    // The selected track can itself repeat the same file time after an audio slip.
    const spans = own.get(id)?.segments ?? [];
    spans.sort((a, b) => a.sourceStart - b.sourceStart);
    let latest = 0;
    for (const span of spans) {
      const start = span.sourceStart;
      const end = Math.min(latest, span.sourceEnd);
      latest = Math.max(latest, span.sourceEnd);
      if (end > start) protectedRanges.push({ start, end });
    }
    group.sort((a, b) => a.start - b.start);
    protectedRanges.sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const { start, end } of protectedRanges) {
      // Ignore arithmetic noise at adjacent split boundaries, well below a PCM sample.
      if (end - start <= 1e-9) continue;
      while (cursor < group.length && group[cursor]!.end <= start + 1e-9) cursor++;
      if (cursor < group.length && group[cursor]!.start < end - 1e-9) return;
    }
  }
  return selected;
}

/** Analyse targeted material locally. Only a short adjacent sample is needed for a new take. */
export async function analyzeSpeech(input: AnalysisInput): Promise<SpeechAnalysis> {
  const { document, scope, signal } = input;
  const all = speechParts(document, input.ui, input.sourceDuration, input.originalAvailable);
  const range = input.range ?? { start: 0, end: input.duration };
  const selected = selectedSpeechParts(all, input, range);
  if (!selected)
    return {
      shared: true,
      measured: [],
      neighbours: [],
      excluded: 0,
      selected: !!input.range,
      duration: input.duration,
    };
  const measured: MeasuredPart[] = [];
  const neighbours: MeasuredPhrase[] = [];
  for (const part of selected) {
    signal.throwIfAborted();
    measured.push(await measurePart(part, range, input));
  }
  const phrases = measured.flatMap((part) => part.phrases).sort((a, b) => a.position - b.position);
  if (phrases.length && (scope.kind === 'voiceover' || scope.kind === 'sound')) {
    const from = phrases[0]!.position;
    const to = phrases.at(-1)!.until;
    const windows = [
      { start: Math.max(0, from - 6), end: from },
      { start: to, end: to + 6 },
    ];
    const nearby = all.filter((part) => !matchesPart(part, scope, document));
    for (const window of windows) {
      for (const part of nearby.filter((item) => intersects(item, window))) {
        signal.throwIfAborted();
        const sample = await measurePart(part, window, input);
        const accepted = document.advancedContent.audio.speechEnhancement?.find((item) =>
          sameSpeechPlacement(part.target, item)
        );
        for (const phrase of sample.phrases) {
          const midpoint = (phrase.start + phrase.end) / 2;
          const adjustment = accepted?.phrases.find(
            (level) => level.start <= midpoint && level.end > midpoint
          );
          neighbours.push(
            adjustment ? { ...phrase, db: phrase.db + 20 * Math.log10(adjustment.gain) } : phrase
          );
        }
      }
    }
  }
  const considered =
    scope.kind === 'lane'
      ? document.advancedContent.audio.voiceover.length +
        (document.sequence?.sounds.filter((item) => item.lane === 'voiceover').length ?? 0)
      : selected.length;
  const matched = measured
    .filter((part) => part.phrases.length)
    .map(({ target }) => target.kind + ':' + target.id);
  return {
    measured,
    neighbours: neighbours.sort((a, b) => a.position - b.position),
    excluded: Math.max(
      0,
      considered - (scope.kind === 'lane' ? new Set(matched).size : matched.length)
    ),
    selected: !!input.range,
    duration: input.duration,
  };
}

export interface SpeechChoices {
  level: boolean;
  clarity: boolean;
  denoise: boolean;
  reference: 'auto' | 'before' | 'after';
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index]! : (sorted[index - 1]! + sorted[index]!) / 2;
}

function outsideWindow(phrases: SpeechLevel[], window: SpeechWindow) {
  if (!phrases.some((level) => level.end > window.start && level.start < window.end))
    return phrases;
  return phrases.flatMap((level) => {
    if (level.end <= window.start || level.start >= window.end) return [level];
    return [
      ...(level.start < window.start ? [{ ...level, end: window.start }] : []),
      ...(level.end > window.end ? [{ ...level, start: window.end }] : []),
    ];
  });
}

/** Only the visible part of a recording belongs to this selection, even after a cut or a split. */
export function removeSpeechInRange(
  input: Pick<AnalysisInput, 'document' | 'ui' | 'scope' | 'sourceDuration' | 'originalAvailable'>,
  range: SpeechWindow,
  previous: ReviewSpeechEnhancement[]
) {
  const { document, ui, scope } = input;
  if (range.end <= range.start) return;
  const parts = selectedSpeechParts(
    speechParts(document, ui, input.sourceDuration, input.originalAvailable),
    input,
    range,
    previous
  );
  if (!parts) return;
  let changed = false;
  const edits = previous.flatMap((edit) => {
    if (!matchesSpeechScope(edit, scope, document)) return [edit];
    let phrases = edit.phrases;
    for (const part of parts) {
      if (sameSpeechPlacement(part.target, edit))
        phrases = outsideWindow(phrases, sourceWindow(part.entry, range));
    }
    if (phrases === edit.phrases) return [edit];
    changed = true;
    return phrases.length || edit.denoise ? [{ ...edit, phrases }] : [];
  });
  if (!changed) return;
  return edits.length ? (parseSpeechEnhancements(edits) ?? undefined) : [];
}

export function speechProposal(
  analysis: SpeechAnalysis,
  choices: SpeechChoices,
  previous: ReviewSpeechEnhancement[] = []
) {
  const all = analysis.measured
    .flatMap((part) => part.phrases)
    .sort((a, b) => a.position - b.position);
  const first = all[0],
    last = all.at(-1);
  if (!first || !last) return;
  const before = analysis.neighbours.findLast((phrase) => phrase.until <= first.position);
  const after = analysis.neighbours.find((phrase) => phrase.position >= last.until);
  const adjacent =
    before && after
      ? first.position - before.until <= after.position - last.until
        ? before
        : after
      : (before ?? after);
  const reference =
    choices.reference === 'before' ? before : choices.reference === 'after' ? after : adjacent;
  const target = reference?.db ?? median(all.map((phrase) => phrase.db));
  const changes = all.map((phrase) => {
    const gain = proposeSpeechLevel(phrase.db, target, phrase.peak, phrase.mixed);
    return {
      phrase,
      gain,
      clarity: phrase.canClarify && phrase.peak * (choices.level ? gain : 1) < 0.75,
      gap: Math.abs(phrase.db - target),
    };
  });
  const byPhrase = new Map(changes.map((item) => [item.phrase, item]));
  const corrected = changes.filter((item) => item.gain !== 1);
  const canClarify = changes.some((item) => item.clarity);
  // Denoise belongs to a placement, even when cuts project it into several slices.
  const noisy = new Set(
    all.filter((phrase) => phrase.canDenoise).map(({ target }) => target.kind + ':' + target.id)
  );
  const canDenoise = !analysis.selected && noisy.size > 0;
  const edits = previous.slice();
  const applying = new Set<string>();
  const changedDenoise = new Set<string>();
  for (const part of analysis.measured) {
    if (!part.phrases.length) continue;
    const index = edits.findIndex((edit) => sameSpeechPlacement(edit, part.target));
    const prior = edits[index];
    const outside = outsideWindow(prior?.phrases ?? [], part.window);
    const within = part.phrases.flatMap((phrase) => {
      const { gain, clarity } = byPhrase.get(phrase)!;
      return (choices.level && gain !== 1) || (choices.clarity && clarity)
        ? [
            {
              start: phrase.start,
              end: Math.min(phrase.end, part.window.end),
              gain: choices.level ? gain : 1,
              clarity: choices.clarity && clarity,
            },
          ]
        : [];
    });
    const key = part.target.kind + ':' + part.target.id;
    const denoise = analysis.selected
      ? (prior?.denoise ?? false)
      : choices.denoise && noisy.has(key);
    if (denoise !== (prior?.denoise ?? false)) changedDenoise.add(key);
    const phrases = [...outside, ...within].sort((a, b) => a.start - b.start);
    if (within.length || (denoise && !analysis.selected)) applying.add(key);
    if (index >= 0) edits.splice(index, 1);
    if (phrases.length || denoise) edits.push({ ...part.target, phrases, denoise });
  }
  const affected = analysis.measured
    .filter(
      ({ phrases, target }) => phrases.length || changedDenoise.has(target.kind + ':' + target.id)
    )
    .reduce(
      ({ start, end }, { result }) => ({
        start: Math.min(start, result.start),
        end: Math.max(end, result.end),
      }),
      { start: analysis.duration, end: 0 }
    );
  const validated = edits.length ? parseSpeechEnhancements(edits) : [];
  if (!validated) throw new Error('Invalid speech enhancement.');
  return {
    edits: validated,
    affected,
    canApply:
      (choices.level && !!corrected.length) ||
      (choices.clarity && canClarify) ||
      (choices.denoise && canDenoise),
    canClarify,
    canDenoise,
    before,
    after,
    corrected: corrected.length,
    excluded:
      analysis.excluded +
      new Set(all.map(({ target }) => target.kind + ':' + target.id)).size -
      applying.size,
    mixed: all.some((phrase) => phrase.mixed),
    count: applying.size,
    moments: (corrected.length ? corrected : changes)
      .sort((a, b) => b.gap - a.gap)
      .map(({ phrase }) => {
        const time =
          reference && reference === after && phrase === last ? phrase.until : phrase.position;
        return {
          start: Math.max(0, time - 2),
          end: Math.min(analysis.duration, time + 4),
          time,
        };
      }),
  };
}

function rawSpeechEdits(document: ReviewDocument, scope: SpeechScope, solo: boolean) {
  const edits = document.advancedContent.audio.speechEnhancement;
  if (!edits || solo || scope.kind !== 'track')
    return edits?.filter((edit) => !matchesSpeechScope(edit, scope, document));

  // A split can leave one source occurrence on multiple tracks, even across a single phrase.
  const selected = new Set<string>();
  const peers = new Set<string>();
  for (const track of document.sequence?.tracks ?? []) {
    const occurrences = track.id === scope.id ? selected : peers;
    for (const clip of track.clips) occurrences.add(clip.occurrenceId);
  }
  return edits.flatMap((edit) => {
    if (edit.kind !== 'occurrence' || !selected.has(edit.id)) return [edit];
    return peers.has(edit.id) ? [{ ...edit, [bypassSpeechTrack]: scope.id }] : [];
  });
}

/** Audition changes only an unpublished document. Timing, fades and source attenuation survive. */
export function speechAuditionDocument(
  document: ReviewDocument,
  scope: SpeechScope,
  edits: ReviewSpeechEnhancement[] | undefined,
  solo: boolean,
  raw: boolean,
  mode: QuickEditAdvancedState['ui']['mode'] = 'advanced'
): ReviewDocument {
  const content = document.advancedContent;
  const audio = withSpeechEnhancement(
    content.audio,
    raw ? rawSpeechEdits(document, scope, solo) : edits
  );
  if (!solo && !raw) return { ...document, advancedContent: { ...content, audio } };
  const original = scope.kind === 'original' || scope.kind === 'track';
  const { roleProcessing, ...rest } = audio;
  const { voiceover, ...musicRoles } = roleProcessing ?? {};
  const roles = raw && !original ? musicRoles : roleProcessing;
  const sequence = document.sequence;
  const silent = { volume: 0, muted: true };

  // Remove the shared chain from the selected bus and keep it after each peer's own effects.
  // This derived pair belongs only to the audition and must never be saved.
  function placement<T extends { audioProcessing?: AudioProcessing }>(
    item: T,
    selected: boolean,
    shared?: AudioProcessing
  ) {
    if (solo && !selected) return { ...item, ...silent };
    if (!raw) return item;
    if (selected) {
      const { audioProcessing: _manual, ...clean } = item;
      return clean;
    }
    const audioProcessing = shared && placementProcessing(item.audioProcessing, shared);
    return audioProcessing ? { ...item, audioProcessing } : item;
  }

  return {
    ...document,
    advancedContent: {
      ...content,
      ...(solo ? { actionsEnabled: false } : {}),
      audio: {
        ...rest,
        ...(roles && Object.keys(roles).length ? { roleProcessing: roles } : {}),
        original: placement(audio.original, original),
        music: solo ? audio.music.map((clip) => ({ ...clip, ...silent })) : audio.music,
        voiceover: audio.voiceover.map((clip) =>
          placement(
            clip,
            scope.kind === 'lane' || (scope.kind === 'voiceover' && scope.id === clip.id),
            original ? undefined : voiceover
          )
        ),
      },
    },
    ...(sequence
      ? {
          sequence: {
            ...sequence,
            tracks: sequence.tracks.map((track) => ({
              ...track,
              audio: placement(
                track.audio,
                scope.kind === 'track' && track.id === scope.id,
                original ? audio.original.audioProcessing : undefined
              ),
            })),
            sounds: sequence.sounds.map((sound) => {
              const voice = sound.lane === 'voiceover';
              const selected =
                voice &&
                (scope.kind === 'lane' || (scope.kind === 'sound' && sound.id === scope.id));
              const independent =
                mode === 'basic' &&
                sequence.sources.find((source) => source.id === sound.sourceId)?.recording?.role ===
                  'microphone';
              return {
                ...sound,
                audio: placement(
                  sound.audio,
                  selected,
                  voice && !original && !independent ? voiceover : undefined
                ),
              };
            }),
          },
        }
      : {}),
  };
}
