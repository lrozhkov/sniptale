import { projectReviewVoiceover, anchorReviewVoiceover } from '../voiceover-edits';
import { buildReviewTimeMap } from '../timeline';
import { describe, expect, it } from 'vitest';
import {
  buildQuickEditAudioPlan,
  buildQuickEditOriginalAudioPlan,
  reviewVoiceoverKey,
  buildQuickEditClipEnvelope,
  planQuickEditClipPlayback,
  type QuickEditAudioPlanEntry,
  quickEditAudioSourceKey,
  iterateQuickEditActionAudioPlan,
} from './audio-plan';
import { buildReviewActionAudioPlan } from '../action-audio';
import type { QuickEditAudioClip } from './types';

it('separates project identities from bundled samples even when text IDs match', () => {
  expect(quickEditAudioSourceKey({ kind: 'project', assetId: 'key-01-v1' })).not.toBe(
    quickEditAudioSourceKey({ kind: 'bundled', sampleId: 'key-01-v1' })
  );
});

it('keeps main-time cue identity and waveform phase across fragment windows', () => {
  const plan = buildReviewActionAudioPlan({
    markers: [{ ref: { kind: 'signal', id: 'typing' }, eventType: 'typing', start: 0, end: 10 }],
    settings: [
      {
        ref: { kind: 'signal', id: 'typing' },
        enabled: true,
        presetId: 'typing-natural-v1',
        volume: 0.35,
        offset: 0,
      },
    ],
    segments: buildReviewTimeMap(10, []),
    applied: true,
  });
  const action = { plan, busGain: 0.5, offset: 2, bounds: { start: 2, end: 4 } };
  const whole = [...iterateQuickEditActionAudioPlan(action, { start: 0, end: 2 })].flat();
  const windows = [1, 0].flatMap((start) =>
    [...iterateQuickEditActionAudioPlan(action, { start, end: start + 1 })].flat()
  );
  const keyed = new Map(windows.map((entry) => [entry.clipId, entry]));
  expect([...keyed.values()].sort((a, b) => a.timelineStart - b.timelineStart)).toEqual(whole);
  expect(whole.length).toBeGreaterThan(5);
  expect(
    whole.every(
      (entry) =>
        entry.lane === 'action' && entry.source.kind === 'bundled' && entry.playbackRate === 1
    )
  ).toBe(true);
  expect(
    whole.every((entry) => entry.timelineStart >= 0 && entry.timelineStart + entry.duration <= 2)
  ).toBe(true);
  const first = whole[0]!;
  expect(first.sourceOffset).toBeGreaterThan(0);
  expect(first.fadeIn).toBeGreaterThan(0);
});

const clip = (patch: Partial<QuickEditAudioClip>): QuickEditAudioClip => ({
  id: 'a',
  assetId: 'project-asset:a',
  timelineStart: 2,
  sourceOffset: 0,
  duration: 4,
  volume: 1,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
  ...patch,
});

const entry = (patch: Partial<QuickEditAudioPlanEntry>): QuickEditAudioPlanEntry => ({
  lane: 'music',
  clipId: 'a',
  source: { kind: 'project' as const, assetId: 'project-asset:a' },
  timelineStart: 2,
  duration: 4,
  sourceOffset: 0,
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
  ...patch,
});

describe('buildQuickEditAudioPlan', () => {
  it('schedules absolute sequence automation with a right-continuous seek at a step', () => {
    const placement = entry({
      lane: 'original',
      source: { kind: 'sequence', sourceId: 'A' },
      sourceOffset: 2,
      playbackRate: 2,
      sequenceGain: [
        [0, 0.8],
        [2, 0.2],
        [2, 0],
        [3, 0],
        [3, 1],
        [4, 1],
      ],
    });
    expect(quickEditAudioSourceKey(placement.source)).not.toBe(
      quickEditAudioSourceKey({ kind: 'project', assetId: 'A' })
    );
    const schedule = (time: number) =>
      planQuickEditClipPlayback({ entry: placement, outputTime: time, audioNow: 10 })!;
    expect(schedule(3).envelope).toEqual([
      [10, 0.5],
      [11, 0.2],
      [11, 0],
      [12, 0],
      [12, 1],
      [13, 1],
    ]);
    expect(schedule(4).offset).toBe(6);
    expect(schedule(4).envelope[0]).toEqual([10, 0]);
    expect(schedule(5).envelope[0]).toEqual([10, 1]);
    expect(
      buildQuickEditClipEnvelope({ entry: placement, elapsed: 1, until: 2, duration: 4 })
    ).toEqual([
      [1, 0.5],
      [2, 0.2],
    ]);
  });
  it('projects both lanes and mutes into the entry volume', () => {
    expect(
      buildQuickEditAudioPlan({
        voiceover: [clip({ id: 'v', muted: true, volume: 2 })],
        music: [clip({ id: 'm', volume: 0.5 })],
      })
    ).toEqual([
      {
        lane: 'voiceover',
        clipId: 'v',
        source: { kind: 'project' as const, assetId: 'project-asset:a' },
        timelineStart: 2,
        duration: 4,
        sourceOffset: 0,
        volume: 0,
        fadeIn: 0,
        fadeOut: 0,
      },
      {
        lane: 'music',
        clipId: 'm',
        source: { kind: 'project' as const, assetId: 'project-asset:a' },
        timelineStart: 2,
        duration: 4,
        sourceOffset: 0,
        volume: 0.5,
        fadeIn: 0,
        fadeOut: 0,
      },
    ]);
  });
});

describe('buildQuickEditClipEnvelope', () => {
  it('resumes at the matching gain from a mid-clip fade position', () => {
    expect(
      buildQuickEditClipEnvelope({ entry: entry({ fadeIn: 1 }), duration: 4, elapsed: 0.5 })
    ).toEqual([
      [0.5, 0.5],
      [1, 1],
      [4, 1],
    ]);
  });

  it('starts at full gain when the fade already finished', () => {
    expect(
      buildQuickEditClipEnvelope({
        entry: entry({ fadeIn: 1, fadeOut: 1 }),
        duration: 4,
        elapsed: 2,
      })
    ).toEqual([
      [2, 1],
      [3, 1],
      [4, 0],
    ]);
  });

  it('repeats no fade-in for a late start and keeps an unmuted tail audible', () => {
    expect(
      buildQuickEditClipEnvelope({ entry: entry({ fadeOut: 2 }), duration: 6, elapsed: 1 })
    ).toEqual([
      [1, 1],
      [4, 1],
      [6, 0],
    ]);
  });

  it('keeps the authored fade phase across cut slices and speed changes', () => {
    expect(
      buildQuickEditClipEnvelope({
        entry: entry({ fadeIn: 1, fadeOut: 1, fadePhase: { offset: 0, duration: 4 } }),
        duration: 1,
        elapsed: 0,
      })
    ).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(
      buildQuickEditClipEnvelope({
        entry: entry({ fadeIn: 1, fadeOut: 1, fadePhase: { offset: 2, duration: 4 } }),
        duration: 2,
        elapsed: 0,
      })
    ).toEqual([
      [0, 1],
      [1, 1],
      [2, 0],
    ]);
    expect(
      planQuickEditClipPlayback({
        entry: entry({
          duration: 1,
          sourceOffset: 4,
          playbackRate: 2,
          fadePhase: { offset: 1, duration: 4 },
        }),
        outputTime: 2.25,
        audioNow: 10,
      })
    ).toMatchObject({ offset: 4.5, duration: 1.5, playbackRate: 2 });
  });
});

describe('planQuickEditClipPlayback', () => {
  it('schedules a running clip with an asset offset and matching envelope', () => {
    const schedule = planQuickEditClipPlayback({
      entry: entry({ sourceOffset: 1, fadeIn: 1 }),
      outputTime: 3,
      audioNow: 100,
    });
    expect(schedule).toEqual({
      when: 100,
      offset: 2,
      duration: 3,
      envelope: [
        [100, 1],
        [103, 1],
      ],
    });
  });

  it('schedules a future clip with lead-in', () => {
    const schedule = planQuickEditClipPlayback({
      entry: entry({ timelineStart: 6, fadeIn: 1 }),
      outputTime: 2,
      audioNow: 10,
    });
    expect(schedule).toEqual({
      when: 14,
      offset: 0,
      duration: 4,
      envelope: [
        [14, 0],
        [15, 1],
        [18, 1],
      ],
    });
  });

  it('returns nothing for ended and muted clips', () => {
    expect(
      planQuickEditClipPlayback({ entry: entry({ timelineStart: 0 }), outputTime: 4, audioNow: 1 })
    ).toBeNull();
    expect(
      planQuickEditClipPlayback({ entry: entry({ volume: 0 }), outputTime: 3, audioNow: 1 })
    ).toBeNull();
  });
});

it.each([0.5, 2])(
  'schedules own VoiceOver tempo %sx identically for preview/export and seek',
  (tempo) => {
    const map = buildReviewTimeMap(24, [
      {
        id: 'speed',
        kind: 'speed',
        start: 0,
        end: 8,
        requestedStart: 0,
        requestedEnd: 8,
        rate: 4,
        audio: 'speed',
      },
    ]);
    const voice = anchorReviewVoiceover(clip({ timelineStart: 0, duration: 4, tempo }), map);
    const plan = buildQuickEditAudioPlan({
      voiceover: projectReviewVoiceover([voice], map),
      music: [clip({ id: 'music' })],
    });
    expect(plan[0]).toMatchObject({ duration: 4 / tempo, playbackRate: tempo });
    expect(plan[1]).toMatchObject({ duration: 4, timelineStart: 2 });
    expect(plan[1]).not.toHaveProperty('playbackRate');
    const schedule = planQuickEditClipPlayback({ entry: plan[0]!, outputTime: 0.5, audioNow: 100 });
    expect(schedule).toMatchObject({
      when: 100,
      offset: 0.5 * tempo,
      duration: 4 - 0.5 * tempo,
      playbackRate: tempo,
    });
  }
);

it.each([undefined, { offset: 0, duration: 4 }, { offset: 2, duration: 4 }])(
  'preserves zero-fade gain through the end of native audio or a voiceover slice %j',
  (fadePhase) => {
    const duration = fadePhase?.offset ? 2 : 4;
    for (const elapsed of [0, duration / 2, duration - 0.01]) {
      const envelope = buildQuickEditClipEnvelope({
        entry: entry({ lane: 'voiceover', volume: 0.7, ...(fadePhase ? { fadePhase } : {}) }),
        duration,
        elapsed,
      });
      expect(envelope).toEqual([
        [elapsed, 0.7],
        [duration, 0.7],
      ]);
    }
  }
);

it('schedules ordinary projected voiceover with its native offset and rate', () => {
  const entry = {
    id: 'accepted:part',
    assetId: 'project-asset:accepted',
    timelineStart: 3,
    duration: 1,
    sourceOffset: 2,
    playbackRate: 2,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  const plan = buildQuickEditAudioPlan({ voiceover: [entry], music: [] });
  expect(plan).toEqual([
    {
      lane: 'voiceover',
      clipId: 'accepted:part',
      source: { kind: 'project' as const, assetId: 'project-asset:accepted' },
      timelineStart: 3,
      duration: 1,
      sourceOffset: 2,
      playbackRate: 2,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
    },
  ]);
  expect(
    planQuickEditClipPlayback({ entry: plan[0]!, outputTime: 3.25, audioNow: 100 })
  ).toMatchObject({ offset: 2.5, duration: 1.5, playbackRate: 2 });
});

it('does not interpret retained clip transcript replacements as another playback source', () => {
  const source = clip({
    transcript: {
      version: 1,
      phrases: [],
      replacements: [
        {
          id: 'old',
          phraseId: 'p',
          start: 0,
          end: 2,
          duration: 1,
          assetId: 'project-asset:old',
          revision: 0,
          text: 'Old',
          textSignature: 'sig',
          profile: { modelId: 'tts', voiceId: 'voice', responseFormat: 'wav' },
        },
      ],
    },
  });
  const before = structuredClone(source);
  const plan = buildQuickEditAudioPlan({ voiceover: [source], music: [] });
  expect(plan).toHaveLength(1);
  expect(plan[0]).toMatchObject({
    lane: 'voiceover',
    clipId: source.id,
    source: { kind: 'project', assetId: source.assetId },
    duration: source.duration,
  });
  expect(source).toEqual(before);
});

it('retains source-phase fade crossings after tempo changes and midclip resume', () => {
  const points = buildQuickEditClipEnvelope({
    entry: entry({
      volume: 0.5,
      fadeIn: 6,
      fadeOut: 4,
      playbackRate: 2,
      fadePhase: { offset: 1, duration: 8 },
    }),
    duration: 3.5,
    elapsed: 0.5,
  });
  expect(points.map(([time]) => time)).toEqual([0.5, 1.5, 1.9, 2.5, 3.5]);
  expect(points[2]?.[1]).toBeCloseTo(0.4, 12);
});

it('retains an independent processing snapshot in the common preview and export schedule', () => {
  const audioProcessing = { version: 1 as const, bypassed: false, effects: [] };
  const take: QuickEditAudioClip = {
    id: 'processed',
    assetId: 'audio',
    timelineStart: 1,
    sourceOffset: 2,
    duration: 3,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    audioProcessing,
  };
  const [entry] = buildQuickEditAudioPlan({ voiceover: [take], music: [] });
  expect(entry?.audioProcessing).toEqual(audioProcessing);
  expect(entry?.audioProcessing).not.toBe(audioProcessing);
  entry!.audioProcessing!.bypassed = true;
  expect(take.audioProcessing?.bypassed).toBe(false);
});

it('keeps whole original DSP intervals across cut and tempo while applying exact source gain boundaries', () => {
  const edits = [
    { id: 'cut', kind: 'cut' as const, start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 3,
      end: 7,
      requestedStart: 3,
      requestedEnd: 7,
      rate: 2 as const,
      audio: 'speed' as const,
    },
  ];
  const entries = buildQuickEditOriginalAudioPlan({
    sourceId: 'recording:source',
    segments: buildReviewTimeMap(10, edits),
    edits,
    original: {
      muted: false,
      volume: 0.8,
      audioProcessing: { version: 1, bypassed: false, effects: [] },
      ranges: [{ id: 'range', start: 4, end: 5, volume: 0.25 }],
    },
  });
  expect(entries.map((entry) => [entry.sourceOffset, entry.duration, entry.playbackRate])).toEqual([
    [0, 2, 1],
    [3, 2, 2],
    [7, 3, 1],
  ]);
  const schedule = planQuickEditClipPlayback({
    entry: entries[1]!,
    outputTime: 2.25,
    audioNow: 100,
  });
  expect(schedule).toEqual({
    when: 100,
    offset: 3.5,
    duration: 3.5,
    playbackRate: 2,
    envelopeMode: 'step',
    envelope: [
      [100, 0.8],
      [100.25, 0.2],
      [100.75, 0.8],
    ],
  });
});
it('represents overlapping voiceover windows by one immutable envelope in a plan and its key', () => {
  const speechLevels = [{ start: 0, end: 1, gain: 1.05, clarity: false }];
  const processing = { version: 1 as const, bypassed: false, effects: [], speechLevels };
  const voiceover = Array.from({ length: 8 }, (_, index) =>
    clip({ id: String(index), timelineStart: index, audioProcessing: { ...processing } })
  );
  const key = () => JSON.stringify(reviewVoiceoverKey(voiceover));
  const initialKey = key();
  expect(initialKey.match(/"clarity"/g)).toHaveLength(1);
  const snapshot = buildQuickEditAudioPlan({ voiceover, music: [] });
  const arrays = snapshot.map(
    (item) =>
      (item.audioProcessing as import('../speech-enhancement').ReviewSpeechProcessing).speechLevels
  );
  expect(new Set(arrays).size).toBe(1);
  speechLevels[0]!.gain = 0.9;
  expect(key()).not.toBe(initialKey);
  expect(arrays[0]![0]!.gain).toBe(1.05);
});

it('shares a single isolated speech snapshot across original segments, including the dry intervals', () => {
  const edits = [
    { id: 'cut', kind: 'cut' as const, start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ];
  const speechLevels = [{ start: 3.2, end: 4, gain: 1.1, clarity: true }];
  const audioProcessing = { version: 1 as const, bypassed: false, effects: [], speechLevels };
  const entries = buildQuickEditOriginalAudioPlan({
    sourceId: 'source',
    segments: buildReviewTimeMap(6, edits),
    edits,
    original: { muted: false, volume: 1, audioProcessing },
  });
  expect(entries).toHaveLength(2);
  const snapshots = entries.map(
    ({ audioProcessing }) =>
      (audioProcessing as import('../speech-enhancement').ReviewSpeechProcessing).speechLevels
  );
  expect(snapshots[0]).toEqual(speechLevels);
  expect(snapshots[0]).not.toBe(speechLevels);
  expect(snapshots[0]).toBe(snapshots[1]);
});

it('keeps original speed-mute separate from the configured DSP snapshot', () => {
  const edits = [
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
      rate: 2 as const,
      audio: 'mute' as const,
    },
  ];
  const original = {
    muted: false,
    volume: 1,
    audioProcessing: { version: 1 as const, bypassed: false, effects: [] },
  };
  const entries = buildQuickEditOriginalAudioPlan({
    sourceId: 'source',
    segments: buildReviewTimeMap(3, edits),
    edits,
    original,
  });
  expect(entries.map((entry) => entry.volume)).toEqual([1, 0, 1]);
  expect(entries[1]!.audioProcessing).toEqual(original.audioProcessing);
  expect(entries[1]!.audioProcessing).not.toBe(original.audioProcessing);
});

it('never schedules original DSP audio for a held frame', () => {
  const edits = [
    {
      id: 'hold',
      kind: 'freeze' as const,
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 2,
      frameDuration: 0.04,
    },
  ];
  const entries = buildQuickEditOriginalAudioPlan({
    sourceId: 'recording:source',
    edits,
    segments: buildReviewTimeMap(4, edits),
    original: {
      volume: 1,
      muted: false,
      audioProcessing: { version: 1, bypassed: false, effects: [] },
    },
  });
  expect(
    entries.map((entry) => [
      entry.timelineStart,
      entry.duration,
      entry.sourceOffset,
      entry.playbackRate,
    ])
  ).toEqual([
    [0, 2, 0, 1],
    [4, 2, 2, 1],
  ]);
});

it('resumes automation at the trimmed asset position with stretched rate and clipped end', () => {
  const entry: QuickEditAudioPlanEntry = {
    lane: 'music',
    clipId: 'm',
    source: { kind: 'project', assetId: 'm' },
    sourceOffset: 10,
    timelineStart: 1,
    duration: 3,
    playbackRate: 2,
    fadeIn: 0,
    fadeOut: 0,
    volume: 0.5,
    gainPoints: [
      { at: 10, gain: 1 },
      { at: 12, gain: 0 },
      { at: 14, gain: 1 },
    ],
  };
  expect(planQuickEditClipPlayback({ entry, outputTime: 1.5, audioNow: 10 })?.envelope).toEqual([
    [10, 0.25],
    [10.5, 0],
    [11.5, 0.5],
    [12.5, 0.5],
  ]);
  expect(buildQuickEditClipEnvelope({ entry, elapsed: 0.5, until: 1.5, duration: 3 })).toEqual([
    [0.5, 0.25],
    [1, 0],
    [1.5, 0.25],
  ]);
});

it('seeks and steps original gain in output seconds while mute covers only the ramp', () => {
  function entries(audio: 'speed' | 'mute') {
    const edits = [
      {
        id: 'speed',
        kind: 'speed',
        start: 2,
        end: 10,
        requestedStart: 2,
        requestedEnd: 10,
        rate: 4,
        audio,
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
      },
    ] as const;
    return buildQuickEditOriginalAudioPlan({
      sourceId: 'screen',
      edits,
      segments: buildReviewTimeMap(12, edits),
      includeDry: true,
      original: {
        muted: false,
        volume: 1,
        ranges: [{ id: 'step', start: 2.3125, end: 3, volume: 0.5 }],
      },
    });
  }
  expect(entries('mute').map((entry) => entry.volume)).toEqual([1, 0, 1]);
  const entry = entries('speed')[1]!;
  const seek = planQuickEditClipPlayback({ entry, outputTime: 2.2, audioNow: 1 })!;
  expect(seek.offset).toBeCloseTo(2.3125, 12);
  expect(seek.duration).toBeCloseTo(7.6875, 12);
  expect(seek.result?.offset).toBeCloseTo(0.2, 12);
  expect(seek.result?.duration).toBeCloseTo(2.25, 12);
  expect(seek.envelope).toEqual([
    [1, 0.5],
    [expect.closeTo(1.2, 12), 1],
  ]);
});
