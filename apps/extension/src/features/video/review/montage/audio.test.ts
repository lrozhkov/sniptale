import { expect, it, vi } from 'vitest';
import * as catalog from '../../audio/effects/catalog';
import { planQuickEditClipPlayback } from '../advanced/audio-plan';
import { createQuickEditAdvancedState } from '../advanced/defaults';
import { resolveQuickEditEffectiveState } from '../advanced/effective';
import { changeOriginalAudioMute } from '../advanced/original-audio-mutes';
import { buildReviewTimeMap } from '../timeline';
import {
  createSequenceAudioPlan,
  sequenceRecordingMicrophones,
  detachSequenceSound,
  editSequenceSound,
  setSequenceClipAudio,
  setSequenceGain,
} from './audio';
import { cutMaterial, divideClip, restoreMaterial } from './clips';
import type {
  ReviewSequence,
  SequenceClip,
  SequenceGain,
  SequenceSource,
  SequenceTrack,
} from './model';
import { sequenceFixture } from './test-support';
import { insertRecordingGroup } from './recording-group';

const { createAudioEffectInstance } = catalog;

function ids() {
  let serial = 0;
  return () => '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
}

const initial = sequenceFixture();
const screen = initial.tracks[0]!;
const first = screen.clips[0]!;
const original = initial.sources[0]!;
const duck: SequenceGain = { id: 'duck', start: 2, end: 8, fadeIn: 2, fadeOut: 2, volume: 0.25 };

function onTrack(changes: Partial<SequenceTrack>): ReviewSequence {
  return { ...initial, tracks: [{ ...screen, ...changes }] };
}

function withClip(changes: Partial<SequenceClip>): ReviewSequence {
  return onTrack({ clips: [{ ...first, ...changes }] });
}

function level(sequence: ReviewSequence, time: number) {
  return (
    createSequenceAudioPlan(sequence)(time).find((sample) => sample.sourceId === 'A')?.volume ?? 0
  );
}

function scheduled(sequence: ReviewSequence, time: number) {
  return createSequenceAudioPlan(sequence)
    .entries()
    .flatMap((entry) => {
      if (entry.source.kind !== 'sequence' || time < entry.timelineStart) return [];
      const playback = planQuickEditClipPlayback({ entry, outputTime: time, audioNow: 0 });
      const volume = playback?.envelope[0]?.[1];
      return !playback || !volume
        ? []
        : [{ sourceId: entry.source.sourceId, sourceTime: playback.offset, volume }];
    });
}

function expectPlayback(sequence: ReviewSequence, times: number[]) {
  const at = createSequenceAudioPlan(sequence);
  for (const time of times) {
    const actual = scheduled(sequence, time);
    const expected = at(time);
    expect(actual.map((part) => part.sourceId)).toEqual(expected.map((part) => part.sourceId));
    expected.forEach((part, index) => {
      expect(actual[index]!.sourceTime).toBeCloseTo(part.sourceTime, 11);
      expect(actual[index]!.volume).toBeCloseTo(part.volume, 11);
    });
  }
}

it('keeps the delayed file clock continuous through a split, with silence at uncovered edges', () => {
  const delayed = setSequenceClipAudio(screen, 'a1', { offset: 1 });
  const split = divideClip(delayed, 'a1', 4, ids());
  const delayedAt = createSequenceAudioPlan(onTrack(split));
  expect(delayedAt(0.9)).toEqual([]);
  expect(delayedAt(1)[0]?.sourceTime).toBe(0);
  expect(delayedAt(4)[0]).toMatchObject({ id: split.clips[1]!.id, sourceTime: 3 });
  expect(delayedAt(12)).toEqual([]);
  const advancedAt = createSequenceAudioPlan(withClip({ rate: 2, audio: { offset: -1 } }));
  expect(advancedAt(5)[0]).toMatchObject({ sourceTime: 11, rate: 2 });
  expect(advancedAt(5.5)).toEqual([]);
  expect(delayed.clips[0]).toMatchObject(first);
  expect(screen.clips[0]!.audio).toBeUndefined();
  expectPlayback(onTrack(split), [0, 0.9, 1, 4, 11, 12]);
  expectPlayback(withClip({ rate: 2, audio: { offset: -1 } }), [0, 5, 5.5, 6]);
});

it('keeps one DSP origin through twenty neutral cuts, with a second origin for a replay', () => {
  const clips = Array.from({ length: 21 }, (_, index) => ({
    ...first,
    start: index / 4,
    id: 'piece' + index,
    sourceStart: index / 2,
    sourceEnd: (index + 1) / 2,
    rate: 2 as const,
  }));
  const audio = {
    ...screen.audio,
    audioProcessing: {
      version: 1 as const,
      bypassed: false,
      effects: [createAudioEffectInstance('eq', ids()())],
    },
  };
  const replay = { ...clips[0]!, id: 'again', occurrenceId: 'again', start: 5.25 };
  const sequence = onTrack({ clips: [...clips, replay], audio, gains: [duck] });
  const entries = createSequenceAudioPlan(sequence).entries();
  expect(entries).toHaveLength(2);
  expect(entries[0]).toMatchObject({
    timelineStart: 0,
    duration: 5.25,
    sourceOffset: 0,
    playbackRate: 2,
    audioProcessing: audio.audioProcessing,
  });
  expect(entries[1]).toMatchObject({ timelineStart: 5.25, duration: 0.25, sourceOffset: 0 });
  expectPlayback(sequence, [0, 0.25, 2.125, 3.5, 5, 5.25]);
});

it('preserves one DSP origin through a detached split until a half moves or changes processing', () => {
  const next = ids();
  const sequence = onTrack({
    gains: [duck],
    audio: {
      ...screen.audio,
      audioProcessing: {
        version: 1,
        bypassed: false,
        effects: [createAudioEffectInstance('eq', next())],
      },
    },
  });
  const detached = detachSequenceSound(sequence, 'screen', 'a1', 'music', next);
  const sound = detached.sounds[0]!;
  const split = editSequenceSound(detached, sound.id, { kind: 'split', time: 3 }, next, new Set());
  expect(createSequenceAudioPlan(split).entries()).toMatchObject([
    {
      timelineStart: 0,
      duration: 12,
      audioProcessing: sound.audio.audioProcessing,
    },
  ]);
  expectPlayback(split, [1, 2.5, 3, 3.5, 8]);
  const secondId = split.sounds[1]!.id;
  for (const edit of [
    { kind: 'move', time: 4 },
    { kind: 'settings', audio: { muted: false, volume: 1 } },
  ] as const) {
    const changed = editSequenceSound(split, secondId, edit, next, new Set());
    expect(createSequenceAudioPlan(changed).entries()).toHaveLength(2);
  }
});

it('applies one continuous relative level on A → B → A without cutting or restarting ramps', () => {
  const sequence: ReviewSequence = {
    ...initial,
    sources: [original, { ...original, id: 'B', assetId: 'bytes-B', duration: 2 }],
    tracks: [
      {
        ...screen,
        audio: { volume: 0.8, muted: false },
        clips: [
          { ...first, sourceEnd: 3 },
          { ...first, sourceId: 'B', occurrenceId: 'second', id: 'b', start: 3, sourceEnd: 2 },
          { ...first, occurrenceId: 'repeat', id: 'a2', start: 5 },
        ],
        gains: setSequenceGain([], duck),
      },
    ],
  };
  const at = createSequenceAudioPlan(sequence);
  expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((time) => at(time)[0]?.volume)).toEqual([
    0.8, 0.8, 0.5, 0.2, 0.2, 0.2, 0.5, 0.8, 0.8,
  ]);
  expect(at(3)[0]?.sourceId).toBe('B');
  expect(at(5)[0]?.id).toBe('a2');
  expect(() => at(NaN)).toThrow('invalid-audio-time');
  expect(sequence.tracks[0]!.clips).toHaveLength(3);
  expectPlayback(sequence, [1, 2, 2.75, 3, 3.5, 4, 5, 6, 6.5, 8, 9]);
});

it('fits short fade pairs, refuses conflicting edits and silences the entire half-open interval', () => {
  const gains = setSequenceGain([], { ...duck, end: 2.5 });
  expect(gains[0]).toMatchObject({ fadeIn: 0.25, fadeOut: 0.25 });
  expect(level(onTrack({ gains }), 2.25)).toBe(0.25);
  expect(() => setSequenceGain(gains, { ...duck, id: 'new' })).toThrow('overlapping-audio-gain');
  const silent = setSequenceGain(gains, { ...duck, volume: 0 });
  expect(silent).toHaveLength(1);
  const sequence = onTrack({ gains: silent });
  expect([1, 2, 2.01, 7.99, 8].map((time) => level(sequence, time))).toEqual([1, 0, 0, 0, 1]);
  expect(level(onTrack({ gains }), 2.25)).toBe(0.25);
});

it('limits the original mute to the recognized occurrence while preserving a free take across all originals', () => {
  const sequence = {
    ...initial,
    tracks: [
      screen,
      { ...screen, id: 'again', clips: [{ ...first, id: 'repeat', occurrenceId: 'next' }] },
    ],
  };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.voiceover = true;
  const snapshot = {
    kind: 'gallery' as const,
    textId: 'deleted',
    text: 'Hi',
    revision: 1,
    timingRevision: 1,
    start: 1,
    end: 3,
    timeDomain: 'source' as const,
    occurrenceId: 'first',
  };
  const clip = {
    id: 'take',
    assetId: 'voice',
    binding: 'timeline' as const,
    timeDomain: 'result' as const,
    duration: 2,
    sourceOffset: 0,
    timelineStart: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  state.audio.voiceoverSegments = buildReviewTimeMap(12, []);
  state.audio.voiceover = [
    { ...clip, textSnapshot: snapshot },
    { ...clip, id: 'free', timelineStart: 4 },
  ];
  state.audio.original.mutes = [
    { id: 'one', kind: 'take', clipId: 'take' },
    { id: 'both', kind: 'take', clipId: 'free' },
  ];
  const plan = () =>
    createSequenceAudioPlan(
      sequence,
      resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix
    );
  const at = plan();
  expect(at(1).map((item) => item.id)).toEqual(['repeat']);
  expect(at(3)).toHaveLength(2);
  expect(at(4)).toHaveLength(0);
  expect(at(6)).toHaveLength(2);
  expect(
    at
      .entries()
      .map(
        (entry) =>
          planQuickEditClipPlayback({ entry, outputTime: 2, audioNow: 0 })?.envelope[0]?.[1]
      )
  ).toEqual([0, 1]);
  const next = changeOriginalAudioMute({
    audio: state.audio,
    id: 'mute:one:0',
    patch: { volume: 0.4 },
    duration: 12,
  });
  const moved = resolveQuickEditEffectiveState({ ...state, audio: next! }, undefined, sequence);
  expect(
    createSequenceAudioPlan(sequence, moved.sequenceMix)(1).map((item) => item.volume)
  ).toEqual([0.4, 1]);
  snapshot.occurrenceId = 'removed';
  expect(plan()(1)).toHaveLength(2);
  state.ui.tracks.voiceover = false;
  expect(plan()(4)).toHaveLength(2);
});

it('composes source gain, local level, static attenuation and linked takes without overwriting manual levels', () => {
  const before = onTrack({
    audio: {
      muted: false,
      volume: 0.8,
      ranges: [{ id: 'boost', start: 2, end: 9, volume: 1.5 }],
      mutes: [
        { id: 'voice', kind: 'take', clipId: 'take' },
        { id: 'quiet', kind: 'range', start: 5, end: 7, volume: 0.5 },
        { id: 'softer', kind: 'range', start: 5, end: 6, volume: 0.25 },
      ],
    },
    gains: [duck],
  });
  const replaced: ReviewSequence = {
    ...before,
    sources: [...before.sources, { ...original, id: 'voice', assetId: 'voice-bytes' }],
    sounds: [
      {
        id: 'take',
        lane: 'voiceover',
        sourceId: 'voice',
        start: 4,
        sourceStart: 1,
        sourceEnd: 2,
        holds: [],
        rate: 1,
        audio: { muted: false, volume: 1 },
        gains: [],
        offset: 0,
      },
    ],
  };
  expect(createSequenceAudioPlan(replaced)(4).map((sample) => sample.id)).toEqual(['take']);
  expect(level({ ...replaced, sounds: [] }, 4)).toBeCloseTo(0.3, 12);
  expect(level(replaced, 5)).toBeCloseTo(0.075, 12);
  expect(level(replaced, 6)).toBeCloseTo(0.15, 12);
  expect(level(replaced, 8)).toBeCloseTo(1.2, 12);
  expectPlayback(replaced, [1, 2, 2.5, 3.5, 4, 4.5, 5, 5.5, 6, 6.9, 7, 8, 9]);
});

it('keeps picture visibility independent of silent edits, mute switches and rate-dependent mute', () => {
  const boost = { ...duck, volume: 2 };
  expect(
    level(onTrack({ gains: [boost], visible: false, hidden: [{ start: 0, end: 7 }] }), 4)
  ).toBe(2);
  for (const mode of ['background', 'ripple'] as const) {
    expect(level(withClip({ cut: { id: 'cut', mode } }), 4)).toBe(0);
  }
  const clip: SequenceClip = { ...first, rate: 2, audio: { speedMode: 'mute' } };
  expect(level(onTrack({ clips: [clip], gains: [boost] }), 4)).toBe(0);
  expect(level(withClip({ audio: { speedMode: 'mute' } }), 4)).toBe(1);
  expect(level(withClip({ audio: { muted: true } }), 4)).toBe(0);
  expect(level(onTrack({ audio: { muted: true, volume: 1 }, gains: [boost] }), 4)).toBe(0);
});

it('respects opted-out holds and starts later pauses at their original result positions', () => {
  const hold = {
    id: 'skip',
    at: 2,
    frameTime: 2,
    frameDuration: 1 / 30,
    shiftAudio: false,
    shiftCamera: true,
    duration: 1,
  };
  const sequence = withClip({
    holds: [hold, { ...hold, id: 'pause', at: 4, frameTime: 4, shiftAudio: true }],
  });
  const transferred = detachSequenceSound(sequence, 'screen', 'a1', 'music', ids());
  for (const project of [sequence, transferred]) {
    const at = createSequenceAudioPlan(project);
    expect(at(2.5)[0]?.sourceTime).toBe(2.5);
    expect(at(5)).toEqual([]);
    expect(at(6)[0]?.sourceTime).toBe(5);
    expect(at(13)).toEqual([]);
    expectPlayback(project, [0, 2, 2.5, 3, 5, 5.5, 6, 8, 12.5, 13]);
  }
  expect(transferred.sounds[0]!.holds[0]!.id).not.toBe(hold.id);
});

it.each([2.5, 4, 5.5])(
  'plays through an unpaused hold before and after splitting at %s and transferring both pieces',
  (boundary) => {
    const hold = {
      id: 'skip',
      at: 2,
      frameTime: 2,
      frameDuration: 1 / 30,
      shiftAudio: false,
      shiftCamera: true,
      duration: 1,
    };
    const sequence = withClip({
      audio: { offset: 0.25 },
      holds: [hold, { ...hold, id: 'pause', at: 4, frameTime: 4, shiftAudio: true }],
    });
    const nextId = ids();
    const split = divideClip(sequence.tracks[0]!, 'a1', boundary, nextId);
    const moved = detachSequenceSound(onTrack(split), 'screen', 'a1', 'music', nextId);
    const both = detachSequenceSound(moved, 'screen', split.clips[1]!.id, 'voiceover', nextId);
    expect(both.sounds[0]).toMatchObject({ audioEnd: 12, offset: 0.25 });
    expect(both.sounds[1]).toMatchObject({ audioAdvance: Math.min(1, boundary - 2), offset: 0.25 });
    const originalAt = createSequenceAudioPlan(sequence);
    for (const project of [onTrack(split), moved, { ...both, tracks: [] }]) {
      const at = createSequenceAudioPlan(project);
      for (const time of [1.5, 2, 2.5, 3.5, 4, 5, 5.5, 6, 12.5, 13]) {
        expect(at(time).map((sample) => sample.sourceTime)).toEqual(
          originalAt(time).map((sample) => sample.sourceTime)
        );
      }
    }
  }
);

it.each([0.1, 1.3, 10])(
  'uses the right stream exactly at a fractional join from %s',
  (sourceStart) => {
    const left = { ...first, sourceStart, sourceEnd: sourceStart + 0.2 };
    const right = { ...first, id: 'b', start: 0.2 };
    const sequence = onTrack({ clips: [left, right] });
    const nextId = ids();
    const detached = detachSequenceSound(sequence, 'screen', 'a1', 'music', nextId);
    const both = detachSequenceSound(detached, 'screen', 'b', 'voiceover', nextId);
    for (const project of [sequence, detached, { ...both, tracks: [] }]) {
      const at = createSequenceAudioPlan(project);
      const before = at(0.19999999999999998);
      expect(before[0]?.id).toBe(project.sounds[0]?.id ?? 'a1');
      expect(before[0]?.sourceTime).toBeLessThan(left.sourceEnd);
      expect(at(0.2).map((part) => part.id)).toEqual([project.sounds[1]?.id ?? 'b']);
    }
    const gap = createSequenceAudioPlan(onTrack({ clips: [left, { ...right, start: 0.2000001 }] }));
    expect(gap(0.20000005)).toEqual([]);
  }
);

it.each(['ripple', 'background'] as const)(
  'cuts only the linked signal and restores its gain after %s',
  (mode) => {
    const track = { ...screen, gains: [duck] };
    const cut = cutMaterial(track, { start: 4, end: 6 }, mode, ids());
    const project: ReviewSequence = {
      ...onTrack(cut),
      sounds: [
        {
          ...first,
          lane: 'voiceover',
          id: 'voice',
          offset: 0,
          audio: { muted: false, volume: 1 },
          gains: [],
        },
      ],
    };
    const atCut = createSequenceAudioPlan(project)(4);
    expect(atCut.find((sample) => sample.id === 'voice')?.sourceTime).toBe(4);
    const embedded = atCut.find((sample) => sample.id !== 'voice');
    if (mode === 'ripple') expect(embedded).toMatchObject({ sourceTime: 6, volume: 0.25 });
    else expect(embedded).toBeUndefined();
    const cutId = cut.clips.find((clip) => clip.cut)!.cut!.id;
    const restored = onTrack(restoreMaterial(cut, cutId));
    expect(createSequenceAudioPlan(restored)(4)[0]).toMatchObject({ sourceTime: 4, volume: 0.25 });
    expect(level(restored, 7)).toBe(0.625);
  }
);

it('selects one shared system stream independently of layer order and keeps two independent microphones', () => {
  const sources = ['display', 'display', 'microphone', 'microphone'].map(
    (role, i): SequenceSource => ({
      ...original,
      id: 'source' + i,
      assetId: 'asset' + i,
      recording: {
        id: 'recording' + i,
        groupId: 'group',
        sharedAudioId: 'system',
        role: role === 'display' ? 'display' : 'microphone',
      },
    })
  );
  const tracks = sources.map((source, i) => ({
    ...screen,
    id: 'track' + i,
    clips: [{ ...first, id: 'clip' + i, sourceId: source.id, occurrenceId: 'entry' + i }],
  }));
  const sequence = { ...initial, sources, tracks };
  const audible = (project: ReviewSequence) =>
    createSequenceAudioPlan(project)(1)
      .map((s) => s.sourceId)
      .sort();
  const expected = ['source0', 'source2', 'source3'];
  expect(audible(sequence)).toEqual(expected);
  expectPlayback(sequence, [0, 2, 12]);
  const delayed = setSequenceClipAudio(tracks[0]!, 'clip0', { offset: 1 });
  const mixed = { ...sequence, tracks: [delayed, ...tracks.slice(1)] };
  expectPlayback(mixed, [0, 0.75, 1, 3, 12]);
  expect(scheduled(mixed, 0).map((part) => part.sourceId)).toEqual([
    'source1',
    'source2',
    'source3',
  ]);
  expect(audible({ ...sequence, tracks: [...tracks].reverse() })).toEqual(expected);
  expect(audible(detachSequenceSound(sequence, 'track0', 'clip0', 'music', ids()))).toEqual(
    expected
  );
});

it.each(['voiceover', 'music'] as const)(
  'transfers processing and both partial ramps to %s without doubling',
  (lane) => {
    const nextId = ids();
    const effect = createAudioEffectInstance('eq', nextId());
    const sequence = onTrack({
      clips: [
        {
          ...first,
          start: 3,
          sourceStart: 1,
          sourceEnd: 9,
          rate: 2,
          audio: { offset: 0.5, volume: 0.8 },
        },
      ],
      audio: {
        volume: 1,
        muted: false,
        audioProcessing: { version: 1, bypassed: false, effects: [effect] },
      },
      gains: [duck],
    });
    const prior = structuredClone(sequence);
    const detached = detachSequenceSound(sequence, 'screen', 'a1', lane, nextId);
    const sound = detached.sounds[0]!;
    expect(sound).toMatchObject({ sourceId: 'A', lane, offset: 0.5, rate: 2 });
    expect(sound.gains[0]).toMatchObject({ start: 3, end: 7, phaseIn: 1, phaseOut: 1 });
    const processing = sound.audio.audioProcessing!;
    expect(processing.effects[0]!.id).not.toBe(effect.id);
    expect(processing.effects[0]!.parameters).toEqual(effect.parameters);
    const linkedAt = createSequenceAudioPlan(sequence);
    const detachedAt = createSequenceAudioPlan(detached);
    const removedAt = createSequenceAudioPlan({ ...detached, tracks: [] });
    for (const time of [3, 3.5, 5, 6.5]) {
      const old = linkedAt(time)[0]!;
      const samples = detachedAt(time);
      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatchObject({
        id: sound.id,
        sourceTime: old.sourceTime,
        volume: old.volume,
        audioProcessing: processing,
      });
      expect(removedAt(time)).toEqual(samples);
    }
    expect(detachedAt(7)).toEqual([]);
    expectPlayback(detached, [3, 3.5, 5, 6.5, 7]);
    expect(sequence).toEqual(prior);
    expect(() => detachSequenceSound(detached, 'screen', 'a1', lane, nextId)).toThrow(
      'unavailable-clip-audio'
    );
  }
);

it('refuses missing, muted-by-cut or locked targets and invalid levels before changing either lane', () => {
  const silent = { ...initial, sources: [{ ...original, hasAudio: false }] };
  const take = (seq: ReviewSequence) => detachSequenceSound(seq, 'screen', 'a1', 'music', ids());
  expect(createSequenceAudioPlan(silent)(1)).toEqual([]);
  expect(() => take(silent)).toThrow('missing-audio-source');
  expect(() => take(withClip({ cut: { id: 'cut', mode: 'background' } }))).toThrow(
    'unavailable-clip-audio'
  );
  expect(() => take(onTrack({ locked: true }))).toThrow('track-locked');
  expect(() => setSequenceClipAudio(screen, 'a1', { volume: 2.01 })).toThrow(RangeError);
  expect(() => setSequenceClipAudio(screen, 'a1', { offset: NaN })).toThrow(RangeError);
  expect(() => setSequenceGain([], { ...duck, start: 8 })).toThrow(RangeError);
  expect(() => setSequenceGain([], { ...duck, fadeIn: -1 })).toThrow(RangeError);
  expect(() => setSequenceGain([], { ...duck, volume: Infinity })).toThrow(RangeError);
  expect(initial).toEqual(sequenceFixture());
});

it('keeps the detached take isolated from screen levels when the same file is used twice', () => {
  const { sounds } = detachSequenceSound(initial, 'screen', 'a1', 'voiceover', () => 'voice');
  const sequence = { ...initial, sounds };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const phrases = [{ start: 1, end: 2, gain: 1.5, clarity: false }];
  state.audio.speechEnhancement = [{ kind: 'sound', id: 'voice', denoise: false, phrases }];
  const planner = () =>
    createSequenceAudioPlan(
      sequence,
      resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix
    );
  expect(
    planner()
      .speechParts()
      .map(({ target }) => target)
  ).toEqual([
    { kind: 'occurrence', id: 'first' },
    { kind: 'sound', id: 'voice' },
  ]);
  const [original, voice] = planner().entries();
  expect(original?.audioProcessing).toBeUndefined();
  expect(voice?.audioProcessing).toMatchObject({ speechLevels: phrases });
  state.audio.speechEnhancement = [{ kind: 'occurrence', id: 'first', denoise: false, phrases }];
  const swapped = planner().entries();
  expect(swapped[0]?.audioProcessing).toMatchObject({ speechLevels: phrases });
  expect(swapped[1]?.audioProcessing).toBeUndefined();
});

it('shares immutable speech in both neutral splits and overlapping file windows', () => {
  const state = createQuickEditAdvancedState();
  const phrases = [1, 7].map((start) => ({ start, end: start + 1, gain: 1.2, clarity: true }));
  state.audio.speechEnhancement = [{ kind: 'occurrence', id: 'first', phrases, denoise: false }];
  const track = divideClip(screen, 'a1', 4, ids());
  const sequence = { ...initial, tracks: [track] };
  const mix = resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix;
  const plan = createSequenceAudioPlan(sequence, mix);
  expect(plan.entries()).toMatchObject([{ audioProcessing: { speechLevels: phrases } }]);
  expect(plan.speechParts().map(({ entry }) => [entry.sourceOffset, entry.duration])).toEqual([
    [0, 4],
    [4, 8],
  ]);
  const repeated = createSequenceAudioPlan(
    onTrack({
      clips: Array.from({ length: 8 }, (_, i) => ({ ...first, id: 'clip-' + i, start: i * 12 })),
    }),
    mix
  );
  for (const entries of [repeated.entries(), repeated.speechParts().map((part) => part.entry)]) {
    expect(entries).toHaveLength(8);
    for (const entry of entries)
      expect(
        (entry.audioProcessing as import('../speech-enhancement').ReviewSpeechProcessing)
          .speechLevels
      ).toBe(phrases);
  }
});

it('processes the joined window but skips independent repeats outside its only phrase', () => {
  const state = createQuickEditAdvancedState();
  const phrases = [{ start: 7, end: 8, gain: 1.2, clarity: true }];
  state.audio.speechEnhancement = [{ kind: 'occurrence', id: 'first', phrases, denoise: false }];
  const split = divideClip(screen, 'a1', 4, ids());
  const tail = { ...split.clips[0]!, id: 'again', start: 12 };
  const sequence = onTrack({ clips: [...split.clips, tail] });
  const mix = resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix;
  const plan = createSequenceAudioPlan(sequence, mix);
  expect(plan.entries()[0]).toMatchObject({
    duration: 12,
    audioProcessing: { speechLevels: phrases },
  });
  expect(plan.entries()[1]!.audioProcessing).toBeUndefined();
  const manual = {
    version: 1 as const,
    bypassed: false,
    effects: [createAudioEffectInstance('eq', ids()())],
  };
  const withEq = onTrack({
    clips: sequence.tracks[0]!.clips,
    audio: { ...screen.audio, audioProcessing: manual },
  });
  expect(createSequenceAudioPlan(withEq, mix).entries()[1]!.audioProcessing).toEqual(manual);
});

it('links a confirmed microphone by recording group and keeps the separate signal in basic mode', () => {
  const display: SequenceSource = {
    ...original,
    recording: { id: 'screen', groupId: 'lesson', role: 'display' },
  };
  const microphone: SequenceSource = {
    ...original,
    id: 'mic',
    assetId: 'mic-asset',
    mediaId: 'mic-media',
    width: 0,
    height: 0,
    mimeType: 'audio/webm',
    recording: { id: 'independent', groupId: 'lesson', role: 'microphone' },
  };
  const sequence = insertRecordingGroup(
    { ...initial, sources: [display] },
    [{ source: microphone, offset: 0 }],
    ids()
  );
  expect(sequenceRecordingMicrophones(sequence, screen)).toEqual(sequence.sounds);
  const foreign = { ...microphone, recording: { ...microphone.recording!, groupId: 'other' } };
  expect(
    sequenceRecordingMicrophones({ ...sequence, sources: [display, foreign] }, screen)
  ).toEqual([]);
  const state = createQuickEditAdvancedState();
  const id = sequence.sounds[0]!.id;
  const phrases = [{ start: 0, end: 1, gain: 1.2, clarity: false }];
  state.audio.speechEnhancement = [{ kind: 'sound', id, phrases, denoise: false }];
  const plan = createSequenceAudioPlan(
    sequence,
    resolveQuickEditEffectiveState(state, undefined, sequence).sequenceMix
  );
  expect(plan.speechParts().find((item) => item.microphone)?.target).toEqual({ kind: 'sound', id });
  expect(plan.entries()[1]?.audioProcessing).toMatchObject({ speechLevels: phrases });
  expect(plan.entries()[0]?.audioProcessing).toBeUndefined();
});

it('keeps plain source audio without opening the catalog but refuses a required unavailable chain', () => {
  const processing = {
    version: 1 as const,
    bypassed: false,
    effects: [createAudioEffectInstance('eq', ids()())],
  };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  const mix = resolveQuickEditEffectiveState(state, undefined, initial).sequenceMix!;
  const combine = vi.spyOn(catalog, 'placementProcessing').mockImplementation(() => {
    throw Error('catalog unavailable');
  });
  try {
    expect(createSequenceAudioPlan(initial)(1)).toMatchObject([
      { sourceId: original.id, volume: 1, sourceTime: 1 },
    ]);
    expect(combine).not.toHaveBeenCalled();
    const local = onTrack({ audio: { ...screen.audio, audioProcessing: processing } });
    expect(() => createSequenceAudioPlan(local)).toThrow('catalog unavailable');
    expect(combine).toHaveBeenLastCalledWith(processing, undefined);
    expect(() =>
      createSequenceAudioPlan(initial, {
        ...mix,
        mode: 'advanced',
        original: { ...screen.audio, audioProcessing: processing },
      })
    ).toThrow('catalog unavailable');
    expect(combine).toHaveBeenLastCalledWith(undefined, processing);
  } finally {
    combine.mockRestore();
  }
});

function rampTrack() {
  return {
    ...first,
    sourceStart: 2,
    sourceEnd: 10,
    rate: 4,
    ramp: {
      version: 1,
      mode: 'speed',
      curve: 'smooth',
      sourceStart: 2,
      sourceEnd: 10,
      seconds: 2.45,
      inSeconds: 0.4,
      outSeconds: 0.8,
      windowStart: 0,
      windowEnd: 2.45,
    },
  } satisfies SequenceClip;
}

it('keeps one ramp across a neutral audio split and preserves its file slip and gain boundaries', () => {
  const clip = { ...rampTrack(), audio: { offset: 0.25, fadeIn: 0.1 } };
  const screenAudio = {
    ...screen.audio,
    ranges: [{ id: 'step', start: 2.0625, end: 2.75, volume: 0.5 }],
  };
  const sequence = onTrack({ clips: [clip], audio: screenAudio });
  const split = divideClip(sequence.tracks[0]!, clip.id, 0.2, ids());
  for (const project of [
    sequence,
    onTrack(split),
    detachSequenceSound(sequence, 'screen', 'a1', 'music', ids()),
  ]) {
    const at = createSequenceAudioPlan(project);
    expect(at(0.2)[0]).toMatchObject({ sourceTime: 2.0625, volume: 0.5 });
    expect(at(0.4)[0]?.sourceTime).toBeCloseTo(2.75, 12);
    expect(at(1.15)[0]?.sourceTime).toBeCloseTo(5.75, 12);
    expect(at.entries()).toHaveLength(1);
    expect(at.entries()[0]?.ramp?.duration).toBeCloseTo(2.45, 12);
    expectPlayback(project, [0.05, 0.2, 0.4, 1.15, 2.36]);
  }
  const clipped = withClip({ ...clip, audio: { offset: 2.3125 } });
  expect(createSequenceAudioPlan(clipped).entries()[0]?.timelineStart).toBeCloseTo(0.2, 12);
  expect(createSequenceAudioPlan(clipped)(0.1)).toEqual([]);
  expect(createSequenceAudioPlan(clipped)(0.4)[0]?.sourceTime).toBeCloseTo(0.6875, 12);
});

it('advances a ramp through an opted out hold then pauses the source and keeps independent music', () => {
  const hold = {
    id: 'skip',
    at: 2.3125,
    duration: 0.2,
    frameTime: 2.3125,
    frameDuration: 1 / 30,
    shiftAudio: false,
    shiftCamera: true,
  };
  const clip = {
    ...rampTrack(),
    holds: [hold, { ...hold, id: 'stop', at: 6, frameTime: 6, shiftAudio: true }],
  };
  const sequence = withClip(clip);
  const detached = detachSequenceSound(sequence, 'screen', 'a1', 'music', ids());
  const split = editSequenceSound(
    detached,
    detached.sounds[0]!.id,
    { kind: 'split', time: 0.4 },
    () => 'split',
    new Set()
  );
  for (const project of [sequence, detached, split]) {
    const at = createSequenceAudioPlan(project);
    expect(at(0.4)[0]?.sourceTime).toBeCloseTo(3, 12);
    expect(at(1.15)[0]?.sourceTime).toBeCloseTo(6, 12);
    expect(at(1.4)).toEqual([]);
    expect(at(1.6)[0]?.sourceTime).toBeCloseTo(7, 12);
    expect(at(2.66)).toEqual([]);
    expectPlayback(project, [0, 0.21, 0.42, 0.88, 1.4, 1.6, 2.4]);
  }
  const muted = withClip({ ...clip, audio: { speedMode: 'mute' } });
  expect(createSequenceAudioPlan(muted)(0.2)).toEqual([]);
  expect(
    createSequenceAudioPlan({ ...muted, sounds: detached.sounds })(0.2)[0]?.sourceTime
  ).toBeCloseTo(2.3125, 12);
});
