import { expect, it, vi } from 'vitest';
import { createAudioEffectInstance } from '../../features/video/audio/effects/catalog';
import { enhanceSpeechPlane } from '../../features/video/audio/speech-levels';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import { divideClip, videoTrack } from '../../features/video/review/montage/clips';
import {
  createSequenceAudioPlan,
  detachSequenceSound,
} from '../../features/video/review/montage/audio';
import type { ReviewDocument } from '../../features/video/review/types';
import type { ReviewSpeechEnhancement } from '../../features/video/review/speech-enhancement';
import { openReviewAudioClipSource } from './audio-clip-source';
import {
  analyzeSpeech,
  removeSpeechInRange,
  speechAuditionDocument,
  speechProposal,
  type SpeechAnalysis,
  type SpeechChoices,
} from './speech-enhancement';

vi.mock('./audio-clip-source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./audio-clip-source')>()),
  openReviewAudioClipSource: vi.fn(),
}));

const choices: SpeechChoices = { level: true, clarity: false, denoise: false, reference: 'auto' };
const target = { kind: 'voiceover' as const, id: 'take' };
const phrase = {
  target,
  start: 1,
  end: 2,
  position: 4,
  until: 5,
  db: -26,
  peak: 0.2,
  mixed: false,
  canClarify: true,
  canDenoise: true,
};
const analysis: SpeechAnalysis = {
  measured: [
    { target, phrases: [phrase], window: { start: 1, end: 2 }, result: { start: 4, end: 5 } },
  ],
  neighbours: [
    { ...phrase, target: { kind: 'original', id: 'original' }, position: 2.8, until: 3.8, db: -18 },
    { ...phrase, target: { kind: 'voiceover', id: 'later' }, position: 6, until: 7, db: -30 },
  ],
  selected: false,
  duration: 10,
  excluded: 0,
};

function fixture(): ReviewDocument {
  return {
    advancedContent: createQuickEditAdvancedContent(),
    edits: [],
    annotations: [],
    canvasComments: [],
  };
}

it('uses the nearer recorded phrase by default and lets the author choose the other side without altering it', () => {
  const suggested = speechProposal(analysis, choices)!;
  expect(suggested.corrected).toBe(1);
  expect(suggested.edits).toHaveLength(1);
  expect(suggested.edits[0]!.phrases[0]!.gain).toBeCloseTo(10 ** (6 / 20));
  expect(suggested.moments[0]).toEqual({ start: 2, end: 8, time: 4 });
  const other = speechProposal(analysis, { ...choices, reference: 'after' })!;
  expect(other.edits[0]!.phrases[0]!.gain).toBeCloseTo(10 ** (-4 / 20));
  expect(speechProposal(analysis, { ...choices, level: false })!.canApply).toBe(false);
  expect(speechProposal({ ...analysis, measured: [] }, choices)).toBeUndefined();
});

it('replaces corrections inside the interval and preserves the rest on repeat application', () => {
  const edits: ReviewSpeechEnhancement[] = [
    {
      ...target,
      denoise: true,
      phrases: [{ start: 0, end: 3, gain: 0.8, clarity: false }],
    },
  ];
  const selected = { ...analysis, selected: true };
  const proposed = speechProposal(selected, choices, edits)!;
  expect(proposed.edits[0]).toEqual({
    ...target,
    denoise: true,
    phrases: [
      { start: 0, end: 1, gain: 0.8, clarity: false },
      { start: 1, end: 2, gain: 10 ** (6 / 20), clarity: false },
      { start: 2, end: 3, gain: 0.8, clarity: false },
    ],
  });
  expect(speechProposal(selected, choices, proposed.edits)!.edits).toEqual(proposed.edits);
});

it('isolates a dry take on an unpublished document without changing the user mix', () => {
  const document = fixture();
  const audio = document.advancedContent.audio;
  const clip = createQuickEditAudioClip({
    id: 'take',
    assetId: 'voice',
    duration: 2,
    timelineStart: 2,
    endMax: 10,
  });
  const processing = { version: 1 as const, bypassed: false, effects: [] };
  audio.voiceover = [
    { ...clip, audioProcessing: processing },
    { ...clip, id: 'other' },
  ];
  audio.roleProcessing = { voiceover: processing };
  audio.music = [{ ...clip, id: 'bg' }];
  const before = structuredClone(document);
  const proposed = speechProposal(analysis, choices)!;
  const mix = speechAuditionDocument(document, target, proposed.edits, false, false);
  expect(mix.advancedContent.audio).toEqual({ ...audio, speechEnhancement: proposed.edits });
  const solo = speechAuditionDocument(document, target, proposed.edits, true, false).advancedContent
    .audio;
  expect(solo.music).toMatchObject([{ id: 'bg', muted: true, volume: 0 }]);
  expect(solo.original.muted).toBe(true);
  expect(solo.voiceover[0]).toEqual(audio.voiceover[0]);
  expect(solo.voiceover[1]).toMatchObject({ id: 'other', muted: true, volume: 0 });
  expect(solo.roleProcessing).toEqual(audio.roleProcessing);
  const dry = speechAuditionDocument(document, target, undefined, true, true).advancedContent.audio;
  expect(dry.voiceover[0]).toEqual(clip);
  expect(dry.roleProcessing).toBeUndefined();
  expect(dry.speechEnhancement).toBeUndefined();
  expect(document).toEqual(before);
});

it('reads only the selected source interval in basic mode and releases the decoder on failure', async () => {
  const sampleRate = 16000;
  const dispose = vi.fn();
  const read = vi.fn(async (start: number, end: number) => ({
    start,
    planes: [
      Float32Array.from(
        { length: end - start },
        (_, i) =>
          0.2 * (i < sampleRate / 2 ? 0.5 : 1) * Math.sin((2 * Math.PI * 200 * i) / sampleRate)
      ),
    ],
  }));
  vi.mocked(openReviewAudioClipSource).mockResolvedValue({
    sampleRate,
    numberOfChannels: 1,
    length: sampleRate * 4,
    read,
    dispose,
  });
  const input = {
    document: fixture(),
    ui: createQuickEditAdvancedState().ui,
    duration: 4,
    sourceDuration: 4,
    scope: { kind: 'original' as const },
    range: { start: 1, end: 2 },
    originalAvailable: true,
    original: new File([], 'source.webm'),
    signal: new AbortController().signal,
  };
  const result = await analyzeSpeech(input);
  expect(read).toHaveBeenCalledWith(sampleRate, 2 * sampleRate, input.signal);
  expect(result.measured[0]!.phrases[0]).toMatchObject({
    target: { kind: 'original', id: 'original' },
    start: 1,
    end: 2,
    mixed: true,
    canDenoise: false,
  });
  expect(dispose).toHaveBeenCalledTimes(1);
  read.mockRejectedValueOnce(new Error('decoder closed'));
  await expect(analyzeSpeech(input)).rejects.toThrow('decoder closed');
  expect(dispose).toHaveBeenCalledTimes(2);
});

it('disables the selected part of a recording without removing changes outside its boundaries', () => {
  const phrase = { start: 0, end: 4, gain: 0.8, clarity: false };
  const removed = removeSpeechInRange(
    {
      document: fixture(),
      ui: createQuickEditAdvancedState().ui,
      sourceDuration: 4,
      scope: { kind: 'original' },
      originalAvailable: true,
    },
    { start: 1, end: 3 },
    [{ kind: 'original', id: 'original', denoise: false, phrases: [phrase] }]
  );
  expect(removed?.[0]?.phrases).toEqual([
    { ...phrase, end: 1 },
    { ...phrase, start: 3 },
  ]);
});

it('removes only audible voiceover corrections in source time and keeps clip-wide noise suppression', () => {
  const document = fixture();
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  ui.tracks.audio = true;
  const clip = {
    ...createQuickEditAudioClip({
      id: target.id,
      assetId: 'voice',
      duration: 2,
      timelineStart: 2,
      endMax: 10,
    }),
    sourceOffset: 3,
  };
  document.advancedContent.audio.voiceover = [clip, { ...clip, id: 'hidden', muted: true }];
  const input = {
    ui,
    document,
    scope: { kind: 'lane' as const },
    sourceDuration: 10,
    originalAvailable: false,
  };
  const level = { start: 3, end: 5, gain: 1.4, clarity: false };
  const current = { ...target, denoise: true, phrases: [level] };
  const hidden = { ...current, id: 'hidden' };
  const original = { kind: 'original' as const, id: 'original', denoise: false, phrases: [level] };
  const previous = [original, hidden, current];
  expect(removeSpeechInRange(input, { start: 2, end: 3 }, previous)).toEqual([
    original,
    hidden,
    { ...current, phrases: [{ ...level, start: 4 }] },
  ]);
  expect(removeSpeechInRange(input, { start: 2, end: 4 }, previous)).toEqual([
    original,
    hidden,
    { ...current, phrases: [] },
  ]);
  expect(removeSpeechInRange(input, { start: 4, end: 5 }, previous)).toBeUndefined();
  expect(
    removeSpeechInRange(input, { start: 2, end: 4 }, [{ ...current, denoise: false }])
  ).toEqual([]);
  expect(current.phrases).toEqual([level]);
});

it('keeps clarity and noise reduction independently selectable when the take is already level', () => {
  const stable = { ...analysis, neighbours: [] };
  const clear = speechProposal(stable, { ...choices, level: false, clarity: true })!;
  expect(clear.corrected).toBe(0);
  expect(clear.canApply).toBe(true);
  expect(clear.edits).toEqual([
    {
      ...target,
      denoise: false,
      phrases: [{ start: 1, end: 2, gain: 1, clarity: true }],
    },
  ]);
  const quiet = speechProposal(stable, { ...choices, level: false, denoise: true }, clear.edits)!;
  expect(quiet.canApply).toBe(true);
  expect(quiet.edits).toEqual([{ ...target, denoise: true, phrases: [] }]);
  expect(speechProposal(stable, choices, quiet.edits)?.canApply).toBe(false);
});

it('compares isolated recording and detached voice without changing their accepted processing', () => {
  const document = fixture();
  const base = sequenceFixture(5);
  const processing = { version: 1 as const, bypassed: false, effects: [] };
  const sound = detachSequenceSound(base, 'screen', 'a1', 'voiceover', () => 'mic').sounds[0]!;
  document.sequence = {
    ...base,
    tracks: base.tracks.map((track) => ({
      ...track,
      audio: { ...track.audio, volume: 0.8, audioProcessing: processing },
    })),
    sounds: [{ ...sound, audio: { ...sound.audio, volume: 0.6, audioProcessing: processing } }],
  };
  const saved = structuredClone(document);
  const track = { kind: 'track' as const, id: 'screen' };
  const voice = { kind: 'sound' as const, id: 'mic' };
  const screen = speechAuditionDocument(document, track, undefined, true, true).sequence!;
  expect(screen.tracks[0]!.audio).toMatchObject({ muted: false, volume: 0.8 });
  expect(screen.tracks[0]!.audio.audioProcessing).toBeUndefined();
  expect(screen.sounds[0]!.audio.muted).toBe(true);
  const current = speechAuditionDocument(document, voice, undefined, true, false).sequence!;
  expect(current.tracks[0]!.audio.muted).toBe(true);
  expect(current.sounds[0]!.audio).toEqual(document.sequence.sounds[0]!.audio);
  const raw = speechAuditionDocument(document, voice, undefined, true, true).sequence!;
  expect(raw.sounds[0]!.audio).toMatchObject({ muted: false, volume: 0.6 });
  expect(raw.sounds[0]!.audio.audioProcessing).toBeUndefined();
  expect(document).toEqual(saved);
});

it('keeps denoise for a whole take if only its first slice has background noise', () => {
  const clean = {
    target,
    phrases: [{ ...phrase, start: 3, end: 4, position: 6, until: 7, canDenoise: false }],
    window: { start: 3, end: 4 },
    result: { start: 6, end: 7 },
  };
  const other = { ...target, id: 'other' };
  const separate = {
    ...clean,
    target: other,
    phrases: [{ ...clean.phrases[0]!, target: other }],
  };
  const noiseOnly = { ...choices, level: false, denoise: true };
  for (const measured of [
    [...analysis.measured, clean, separate],
    [clean, ...analysis.measured, separate],
  ]) {
    const proposal = speechProposal({ ...analysis, measured }, noiseOnly)!;
    expect(proposal.canApply).toBe(true);
    expect(proposal.count).toBe(1);
    expect(proposal.edits).toEqual([{ ...target, denoise: true, phrases: [] }]);
  }
  const selected = speechProposal({ ...analysis, selected: true }, noiseOnly)!;
  expect(selected.canApply).toBe(false);
  expect(selected.edits).toEqual([]);
});

it('checks speech-free slices of the same take for peaks when denoise changes', () => {
  const spoken = { start: 0, end: 2 };
  const tail = { start: 2, end: 12 };
  const other = { start: 12, end: 15 };
  const measured = [
    { target, window: spoken, result: spoken, phrases: [{ ...phrase, position: 1, until: 2 }] },
    { target, window: tail, result: tail, phrases: [] },
    { target: { ...target, id: 'other' }, window: other, result: other, phrases: [] },
  ];
  const sample = { ...analysis, duration: 15, measured };
  const full = { start: 0, end: 12 };
  const enabled = speechProposal(sample, { ...choices, denoise: true })!;
  expect(enabled.affected).toEqual(full);
  expect(enabled.edits[0]?.denoise).toBe(true);
  const removed = speechProposal(sample, choices, enabled.edits)!;
  expect(removed.canApply).toBe(true);
  expect(removed.edits[0]?.denoise).toBe(false);
  expect(removed.affected).toEqual(full);
  const selected = speechProposal({ ...sample, selected: true }, choices, enabled.edits)!;
  expect(selected.edits[0]?.denoise).toBe(true);
  expect(selected.affected).toEqual(spoken);
});

const local = {
  version: 1 as const,
  bypassed: false,
  effects: [createAudioEffectInstance('eq', 'ba954931-898c-4707-be69-f67ac9995fa4')],
};
const shared = {
  ...local,
  effects: [createAudioEffectInstance('saturation', 'a7b3b310-1256-455b-80ee-f506e5144797')],
};

it('auditions just one dry voice in the current mix and preserves peer corrections and effect order', () => {
  const document = fixture();
  document.advancedContent.actionsEnabled = true;
  const audio = document.advancedContent.audio;
  const clip = createQuickEditAudioClip({
    id: 'take',
    assetId: 'voice',
    duration: 2,
    timelineStart: 2,
    endMax: 10,
  });
  const peer = { ...clip, id: 'peer', audioProcessing: local };
  audio.original = { ...audio.original, volume: 0.7, audioProcessing: shared };
  audio.voiceover = [{ ...clip, audioProcessing: local }, peer];
  audio.roleProcessing = { voiceover: shared, music: local };
  audio.music = [{ ...clip, id: 'bg' }];
  const current = { ...target, denoise: true, phrases: [] };
  const other = { ...current, id: peer.id };
  audio.speechEnhancement = [current, other];
  const saved = structuredClone(document);
  const dry = speechAuditionDocument(document, target, undefined, false, true).advancedContent;
  expect(dry.actionsEnabled).toBe(true);
  expect(dry.audio).toEqual({
    ...audio,
    roleProcessing: { music: local },
    speechEnhancement: [other],
    voiceover: [clip, { ...peer, audioProcessing: { ...local, afterClip: shared } }],
  });
  expect(document).toEqual(saved);
});

it('bypasses shared original processing only for the chosen video track in a dry mix', () => {
  const document = fixture();
  const base = sequenceFixture(5);
  const first = base.tracks[0]!;
  const audio = { ...first.audio, volume: 0.8, audioProcessing: local };
  const second = {
    ...first,
    id: 'other',
    clips: [{ ...first.clips[0]!, id: 'b1', occurrenceId: 'second' }],
    audio,
  };
  document.sequence = {
    ...base,
    tracks: [{ ...first, audio }, second],
    sounds: detachSequenceSound(base, 'screen', 'a1', 'voiceover', () => 'mic').sounds,
  };
  const mix = document.advancedContent.audio;
  mix.original = { ...mix.original, volume: 0.6, audioProcessing: shared };
  mix.roleProcessing = { voiceover: shared };
  const current = {
    kind: 'occurrence' as const,
    id: 'first',
    denoise: false,
    phrases: [{ start: 1, end: 2, gain: 0.9, clarity: false }],
  };
  const other = { ...current, id: 'second' };
  mix.speechEnhancement = [current, other];
  const saved = structuredClone(document);
  const track = { kind: 'track' as const, id: first.id };
  const dry = speechAuditionDocument(document, track, undefined, false, true);
  expect(dry.advancedContent.audio.speechEnhancement).toEqual([other]);
  expect(dry.advancedContent.audio.original).toEqual({ muted: false, volume: 0.6 });
  expect(dry.advancedContent.audio.roleProcessing).toEqual(mix.roleProcessing);
  expect(dry.sequence!.sounds).toEqual(document.sequence.sounds);
  expect(dry.sequence!.tracks[0]!.audio).toEqual({ muted: false, volume: 0.8 });
  expect(dry.sequence!.tracks[1]!.audio.audioProcessing).toEqual({ ...local, afterClip: shared });
  expect(document).toEqual(saved);
});

it('keeps a shared occurrence processed on the other track during a dry mix audition', () => {
  const document = fixture();
  const base = sequenceFixture(6);
  const split = divideClip(base.tracks[0]!, 'a1', 3, () => 'second-half');
  document.sequence = {
    ...base,
    tracks: [{ ...split, clips: [split.clips[0]!] }, videoTrack('other', split.clips[1]!)],
  };
  const phrases = [{ start: 2, end: 4, gain: 1.5, clarity: false }];
  document.advancedContent.audio.speechEnhancement = [
    { kind: 'occurrence', id: 'first', denoise: false, phrases },
  ];
  const saved = structuredClone(document);
  function entries(source: ReviewDocument) {
    const state = createQuickEditAdvancedState();
    state.ui.mode = 'advanced';
    state.audio = source.advancedContent.audio;
    const sequence = source.sequence!;
    const mix = resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix;
    return createSequenceAudioPlan(sequence, mix).entries();
  }
  const accepted = entries(document);
  expect(accepted).toMatchObject([
    { audioProcessing: { speechLevels: phrases } },
    { audioProcessing: { speechLevels: phrases } },
  ]);
  const scope = { kind: 'track' as const, id: split.id };
  const dry = speechAuditionDocument(document, scope, undefined, false, true);
  const mix = entries(dry);
  expect(mix).toHaveLength(2);
  expect(mix[0]!.audioProcessing).toBeUndefined();
  expect(mix[1]).toEqual(accepted[1]);
  expect(dry.sequence).toEqual(saved.sequence);
  expect(document).toEqual(saved);
});

it('protects another track reading the same file interval on analysis and removal', async () => {
  const document = fixture();
  const base = sequenceFixture(6);
  const split = divideClip(base.tracks[0]!, 'a1', 3, () => 'second-half');
  const peer = videoTrack('other', {
    ...split.clips[1]!,
    start: 10,
    audio: { offset: 3 },
  });
  document.sequence = { ...base, tracks: [{ ...split, clips: [split.clips[0]!] }, peer] };
  const edit = {
    kind: 'occurrence' as const,
    id: 'first',
    denoise: false,
    phrases: [{ start: 0, end: 3, gain: 0.75, clarity: false }],
  };
  document.advancedContent.audio.speechEnhancement = [edit];
  const ui = createQuickEditAdvancedState().ui;
  ui.mode = 'advanced';
  const read = vi.fn(async () => {
    throw new Error('Ambiguous source must not be read');
  });
  const input = {
    ui,
    document,
    scope: { kind: 'track' as const, id: split.id },
    sourceDuration: 6,
    duration: 13,
    originalAvailable: true,
    original: new File([], 'source.webm'),
    signal: new AbortController().signal,
    media: { read },
  };
  for (const muted of [false, true]) {
    peer.audio.muted = muted;
    const saved = structuredClone(document);
    const result = await analyzeSpeech(input);
    expect(result.shared).toBe(true);
    expect(speechProposal(result, choices, [edit])).toBeUndefined();
    expect(removeSpeechInRange(input, { start: 0, end: 3 }, [edit])).toBeUndefined();
    expect(document).toEqual(saved);
  }
  expect(read).not.toHaveBeenCalled();
  // With overlap only at [2, 3), an independent selection remains editable.
  peer.clips = [{ ...peer.clips[0]!, audio: { offset: 1 } }];
  peer.audio = { muted: false, volume: 1.5 };
  const independent = removeSpeechInRange(input, { start: 0, end: 1 }, [edit]);
  expect(independent).toEqual([{ ...edit, phrases: [{ ...edit.phrases[0]!, start: 1 }] }]);
  expect(removeSpeechInRange(input, { start: 2, end: 3 }, [edit])).toBeUndefined();
  const peerSamples = (phrases: typeof edit.phrases) =>
    enhanceSpeechPlane(new Float32Array(4800).fill(0.8), 96000, 48000, phrases, 9).map(
      (sample) => sample * peer.audio.volume
    );
  const original = peerSamples(edit.phrases);
  expect(original[480]).toBeCloseTo(0.9, 6);
  expect(peerSamples([{ ...edit.phrases[0]!, start: 2 }])[480]).toBeCloseTo(1.125, 6);
  expect(peerSamples(independent![0]!.phrases)).toEqual(original);
  for (const range of [
    { start: 0, end: 2 },
    { start: 0, end: 1.99 },
  ]) {
    expect((await analyzeSpeech({ ...input, range })).shared).toBe(true);
    expect(removeSpeechInRange(input, range, [edit])).toBeUndefined();
  }
  // The opposite trim would shorten the previous clip's release.
  const right = { ...input, scope: { kind: 'track' as const, id: peer.id } };
  const spanning = { ...edit, phrases: [{ ...edit.phrases[0]!, end: 5 }] };
  document.advancedContent.audio.speechEnhancement = [spanning];
  const range = { start: 11, end: 13 };
  expect((await analyzeSpeech({ ...right, range })).shared).toBe(true);
  expect(removeSpeechInRange(right, range, [spanning])).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it('keeps a second recording microphone independent of the advanced role chain in basic mode', () => {
  const document = fixture();
  const base = sequenceFixture(5);
  const mic = detachSequenceSound(base, 'screen', 'a1', 'voiceover', () => 'mic').sounds[0]!;
  const sound = { ...mic, sourceId: 'mic-input', audio: { ...mic.audio, audioProcessing: local } };
  document.sequence = {
    ...base,
    sources: [
      ...base.sources,
      {
        ...base.sources[0]!,
        id: sound.sourceId,
        assetId: 'mic-asset',
        mediaId: 'mic-media',
        width: 0,
        height: 0,
        mimeType: 'audio/webm',
        recording: { id: 'mic', groupId: 'lesson', role: 'microphone' },
      },
    ],
    sounds: [sound, { ...sound, id: 'peer' }],
  };
  document.advancedContent.audio.roleProcessing = { voiceover: shared };
  const scope = { kind: 'sound' as const, id: mic.id };
  const basic = speechAuditionDocument(document, scope, undefined, false, true, 'basic');
  expect(basic.sequence!.sounds[0]!.audio.audioProcessing).toBeUndefined();
  expect(basic.sequence!.sounds[1]!.audio).toEqual(sound.audio);
  const advanced = speechAuditionDocument(document, scope, undefined, false, true, 'advanced');
  expect(advanced.sequence!.sounds[1]!.audio.audioProcessing).toEqual({
    ...local,
    afterClip: shared,
  });
});
