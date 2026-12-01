import { resolveVideoCompositionActions } from '../composition/timeline/frame/actions';
import { expect, it } from 'vitest';
import { resolveVideoProjectActionOccurrences } from './action-occurrences';
import { resolveVideoProjectActionPresentations } from './action-presentation';
import { createProject, createVideoClip } from './timeline/project-meta.test.helpers';
import {
  areVideoClipInteractionClocksContinuous,
  areVideoClipSourceClocksContinuous,
} from './timeline/rate';
import type { VideoProjectActionEvent, VideoProjectVideoClip } from './types';

function fact(id: string, sourceTime: number): VideoProjectActionEvent {
  return {
    id,
    kind: 'CLICK',
    label: 'Click',
    data: {},
    point: { x: 0.4, y: 0.5 },
    anchor: {
      kind: 'recording-source',
      recordingId: 'rec-asset-video',
      sourceInstanceId: 'instance',
      sourceEventId: id,
      sourceTime,
    },
    capturedDuration: 0,
  };
}

function fragment(id: string, sourceStart: number, startTime: number, duration = 1) {
  return createVideoClip({
    id,
    sourceInstanceId: 'instance',
    sourceStart,
    startTime,
    duration,
    sourceDuration: duration,
  });
}

it('projects zero, one and repeated occurrences without changing the retained source fact', () => {
  const captured = fact('a', 2.5);
  const project = createProject([fragment('first', 0, 0)]);
  project.actionEvents = [captured];
  expect(resolveVideoProjectActionOccurrences(project)).toEqual([]);
  project.clips = [fragment('first', 2, 4)];
  expect(resolveVideoProjectActionOccurrences(project)).toMatchObject([
    { eventId: 'a', clipId: 'first', time: 4.5 },
  ]);
  project.clips.push(fragment('replay', 2, 8));
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences.map(({ eventId, clipId, time }) => ({ eventId, clipId, time }))).toEqual([
    { eventId: 'a', clipId: 'first', time: 4.5 },
    { eventId: 'a', clipId: 'replay', time: 8.5 },
  ]);
  expect(occurrences.every(({ event }) => event === captured)).toBe(true);
  expect(captured.anchor).toMatchObject({ sourceTime: 2.5 });
});

it('uses a half-open source boundary and joins unique continuous split fragments', () => {
  const project = createProject([fragment('left', 0, 0), fragment('right', 1, 1)]);
  project.actionEvents = [fact('before', 0.9), fact('cut', 1)];
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences.map(({ eventId, clipId }) => ({ eventId, clipId }))).toEqual([
    { eventId: 'before', clipId: 'left' },
    { eventId: 'cut', clipId: 'right' },
  ]);
  expect(occurrences[0]?.playbackRun).toEqual(occurrences[1]?.playbackRun);
  expect(occurrences[0]?.playbackRun?.clipIds).toEqual(['left', 'right']);
  const presentations = resolveVideoProjectActionPresentations(project);
  expect(presentations[1]).toMatchObject({
    enabled: false,
    reason: 'suppressed',
    suppressedByOccurrence: { eventId: 'before', clipId: 'left' },
  });
  expect(presentations[0]?.renderIntervals).toEqual([
    { clipId: 'left', start: 0.9, end: 1 },
    { clipId: 'right', start: 1, end: 1.6 },
  ]);
});

it('stops run joining at ambiguous successors instead of choosing an arbitrary fragment', () => {
  const project = createProject([
    fragment('left', 0, 0),
    fragment('right-a', 1, 1),
    fragment('right-b', 1, 1),
  ]);
  project.actionEvents = [fact('before', 0.9), fact('after', 1.1)];
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences.find(({ eventId }) => eventId === 'before')?.playbackRun?.clipIds).toEqual([
    'left',
  ]);
  expect(resolveVideoProjectActionPresentations(project).every(({ enabled }) => enabled)).toBe(
    true
  );
});

it('preserves continuous run membership at a rate boundary and separates fresh instances', () => {
  const right = { ...fragment('right', 1, 1, 0.5), sourceDuration: 1, playbackRate: 2 };
  const project = createProject([
    fragment('left', 0, 0),
    right,
    { ...fragment('repeat', 1, 4), sourceInstanceId: 'fresh' },
  ]);
  project.actionEvents = [
    fact('before', 0.9),
    fact('after', 1.2),
    {
      ...fact('repeat-fact', 1.2),
      anchor: {
        kind: 'recording-source',
        recordingId: 'rec-asset-video',
        sourceInstanceId: 'fresh',
        sourceEventId: 'after',
        sourceTime: 1.2,
      },
    },
  ];
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences[1]).toMatchObject({ time: 1.1, playbackRun: { clipIds: ['left', 'right'] } });
  expect(occurrences[2]).toMatchObject({ clipId: 'repeat', playbackRun: { clipIds: ['repeat'] } });
  expect(resolveVideoProjectActionPresentations(project).map(({ enabled }) => enabled)).toEqual([
    true,
    false,
    true,
  ]);
});

it('retains one sustained gesture continuation per observed retained run without moving its down anchor', () => {
  const project = createProject([
    fragment('tail', 2, 0),
    fragment('next', 3, 1),
    fragment('repeat', 2, 6, 2),
  ]);
  const held = { ...fact('held', 1), data: { gestureType: 'hold', downTime: 1, upTime: 4 } };
  project.actionEvents = [held, fact('point-only', 1)];
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences.map(({ eventId, clipId, time }) => ({ eventId, clipId, time }))).toEqual([
    { eventId: 'held', clipId: 'tail', time: -1 },
    { eventId: 'held', clipId: 'repeat', time: 5 },
  ]);
  expect(occurrences[0]!.playbackRun?.clipIds).toEqual(['tail', 'next']);
  expect(occurrences.every(({ event }) => event === held)).toBe(true);
  expect(held.anchor).toMatchObject({ sourceTime: 1 });
});

it('does not infer a retained gesture continuation when its observed endpoint is unknown', () => {
  const project = createProject([fragment('tail', 2, 0)]);
  project.actionEvents = [{ ...fact('held', 1), data: { gestureType: 'hold', downTime: 1 } }];
  expect(resolveVideoProjectActionOccurrences(project)).toEqual([]);
  project.actionEvents[0]!.data['lastObservedTime'] = 2.5;
  expect(resolveVideoProjectActionOccurrences(project)).toMatchObject([
    { eventId: 'held', clipId: 'tail', time: -1 },
  ]);
});

it('keeps one source occurrence and its visual phase across a window split and held tail', () => {
  const source = fragment('source', 0, 0, 1.5);
  source.sourceDuration = 0.15;
  source.playbackRate = 0.1;
  const reference = createProject([source]);
  reference.actionEvents = [fact('held-click', 0.12)];
  const expected = resolveVideoCompositionActions(reference, 1.3);
  expect(expected).toHaveLength(1);
  const project = createProject([
    {
      ...source,
      id: 'left',
      duration: 1.1,
      playbackWindow: { offset: 0, extent: 5 / 3, holdAt: 1.3 },
    },
    {
      ...source,
      id: 'right',
      startTime: 1.1,
      duration: 5 / 3 - 1.1,
      playbackWindow: { offset: 1.1, extent: 5 / 3, holdAt: 1.3 },
    },
  ]);
  project.version = 43;
  project.actionEvents = reference.actionEvents;
  const before = structuredClone(project);
  expect(resolveVideoProjectActionOccurrences(project)).toMatchObject([
    { clipId: 'right', time: expect.closeTo(1.2, 12) },
  ]);
  expect(resolveVideoProjectActionOccurrences(project)).toHaveLength(1);
  const held = resolveVideoCompositionActions(project, 1.57);
  expect(held).toHaveLength(1);
  expect(held[0]!.progress).toBeCloseTo(expected[0]!.progress, 12);
  expect(held[0]!.clipId).toBe('right');
  expect(project).toEqual(before);
});

it('reuses cached per-clip projections and skips already-matched runs for anchored result actions', () => {
  const clips = Array.from({ length: 8 }, (_, i) => ({
    ...fragment(`clip-${i}`, i, i, 1),
    sourceInteractionTiming: { time: i, sourceTime: i, rate: 1 },
  }));
  const project = createProject(clips);
  project.version = 57;
  const rawAnchor = Array.from({ length: 32 }, (_, i) => ({
    start: i * 0.25,
    end: i * 0.25 + 0.1,
    offset: i * 0.1,
    rate: 1,
  }));
  let spanReads = 0;
  const countedAnchor = new Proxy(rawAnchor, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) spanReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  project.sourceInteractionDocuments = [
    {
      id: 'doc-anchored',
      binding: { assetId: clips[0]!.assetId, sourceInstanceId: 'instance' },
      cursorMotions: [],
      cursorEnabled: true,
      keyboardEnabled: true,
      mouseEnabled: true,
      timeline: {
        presses: [
          {
            id: 'p-anchored',
            family: 'mouse',
            timeDomain: 'result',
            start: 0,
            end: 8,
            visualAnchor: countedAnchor,
            label: 'Click',
            button: 0,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [],
      },
    },
  ];
  const first = resolveVideoProjectActionOccurrences(project);
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ clipId: 'clip-0', time: 0 });
  const readsAfterFirst = spanReads;
  // Second call on the same immutable project revision hits the per-clip projection cache with zero span reads.
  const second = resolveVideoProjectActionOccurrences(project);
  expect(second).toHaveLength(1);
  expect(spanReads).toBe(readsAfterFirst);
});

it('skips run resolution for inert project-only actions and joins non-monotonic chains', () => {
  const clipCount = 8;
  const rawClips = Array.from({ length: clipCount }, (_, i) => ({
    ...fragment(`chain-${i}`, i, i, 1),
    sourceInteractionTiming: { time: i, sourceTime: i, rate: 1 },
  }));
  // Shuffle input order to prove non-monotonic clip order preserves exact run head and clipIds order.
  const shuffled = [...rawClips.slice(4), ...rawClips.slice(0, 4).reverse()];
  let startTimeReads = 0;
  const proxiedClips = shuffled.map(
    (clip) =>
      new Proxy(clip, {
        get(target, prop, receiver) {
          if (prop === 'startTime') startTimeReads += 1;
          return Reflect.get(target, prop, receiver);
        },
      })
  );

  // Inert: project-anchored-only actions do zero clip startTime reads.
  const inertProject = createProject(proxiedClips);
  inertProject.actionEvents = [
    {
      id: 'proj-only',
      kind: 'CLICK',
      label: 'Project Click',
      data: {},
      point: { x: 0.5, y: 0.5 },
      anchor: { kind: 'project', time: 1.5 },
      capturedDuration: 0,
    },
  ];
  expect(resolveVideoProjectActionOccurrences(inertProject)).toHaveLength(1);
  expect(startTimeReads).toBe(0);

  // Source clock chain: clips in non-monotonic order join into one run.
  const sourceProject = createProject(shuffled);
  sourceProject.actionEvents = [fact('src-click', 0.5)];
  const sourceOccurrences = resolveVideoProjectActionOccurrences(sourceProject);
  expect(sourceOccurrences).toHaveLength(1);
  expect(sourceOccurrences[0]?.playbackRun).toEqual({
    id: 'chain-0',
    clipIds: Array.from({ length: clipCount }, (_, i) => `chain-${i}`),
  });

  // Result clock chain: clips join into one run for an anchored v57 action.
  const resultProject = createProject(shuffled);
  resultProject.version = 57;
  resultProject.sourceInteractionDocuments = [
    {
      id: 'doc-chain',
      binding: { assetId: rawClips[0]!.assetId, sourceInstanceId: 'instance' },
      cursorMotions: [],
      cursorEnabled: true,
      keyboardEnabled: true,
      mouseEnabled: true,
      timeline: {
        presses: [
          {
            id: 'res-click',
            family: 'mouse',
            timeDomain: 'result',
            start: 0.25,
            end: 0.5,
            visualAnchor: [{ start: 0.25, end: 0.5, offset: 0, rate: 1 }],
            label: 'Click',
            button: 0,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [],
      },
    },
  ];
  const resultOccurrences = resolveVideoProjectActionOccurrences(resultProject);
  expect(resultOccurrences).toHaveLength(1);
  expect(resultOccurrences[0]?.playbackRun).toEqual({
    id: 'chain-0',
    clipIds: Array.from({ length: clipCount }, (_, i) => `chain-${i}`),
  });
});

it('preserves epsilon-boundary continuity, track separation, and ambiguous overlap isolation', () => {
  // Seam within continuity epsilon (delta = 8e-7 <= 1e-6).
  const leftEdge = {
    ...fragment('edge-left', 0, 0, 1.000_049_6),
    sourceDuration: 1.000_049_6,
    sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 },
  };
  const rightEdge = {
    ...fragment('edge-right', 1.000_050_4, 1.000_050_4, 1),
    sourceDuration: 1,
    sourceInteractionTiming: { time: 1.000_050_4, sourceTime: 1.000_050_4, rate: 1 },
  };
  // Same seam on a different track must not create false ambiguity for track-0.
  const otherTrack = {
    ...rightEdge,
    id: 'other-track-right',
    trackId: 'video-2',
  };
  const edgeProject = createProject([rightEdge, otherTrack, leftEdge]);
  edgeProject.actionEvents = [fact('edge-src', 0.5)];
  const edgeSource = resolveVideoProjectActionOccurrences(edgeProject);
  expect(edgeSource[0]?.playbackRun).toEqual({
    id: 'edge-left',
    clipIds: ['edge-left', 'edge-right'],
  });

  // Ambiguous overlap in result clock: identical lefts touching identical rights stay isolated.
  const overlapCount = 4;
  const overlapClips = [
    ...Array.from({ length: overlapCount }, (_, i) => ({
      ...fragment(`overlap-left-${i}`, 0, 0, 1),
      sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 },
    })),
    ...Array.from({ length: overlapCount }, (_, i) => ({
      ...fragment(`overlap-right-${i}`, 1, 1, 1),
      sourceInteractionTiming: { time: 1, sourceTime: 1, rate: 1 },
    })),
  ];
  const overlapProject = createProject(overlapClips);
  overlapProject.version = 57;
  overlapProject.sourceInteractionDocuments = [
    {
      id: 'doc-overlap',
      binding: { assetId: overlapClips[0]!.assetId, sourceInstanceId: 'instance' },
      cursorMotions: [],
      cursorEnabled: true,
      keyboardEnabled: true,
      mouseEnabled: true,
      timeline: {
        presses: [
          {
            id: 'overlap-click',
            family: 'mouse',
            timeDomain: 'result',
            start: 0.5,
            end: 0.6,
            visualAnchor: [{ start: 0.5, end: 0.6, offset: 0, rate: 1 }],
            label: 'Click',
            button: 0,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [],
      },
    },
  ];
  const overlapOccurrences = resolveVideoProjectActionOccurrences(overlapProject);
  expect(overlapOccurrences).toHaveLength(overlapCount);
  expect(overlapOccurrences.every((item) => item.playbackRun?.clipIds.length === 1)).toBe(true);
});

it('joins compatible mixed plain/windowed v43 clips bidirectionally within exact tolerances', () => {
  // Exact v43 plain -> windowed repro where plainSourceEnd (1.0000008) != mediaSourceEnd (0.9999992).
  const left = createVideoClip({
    id: 'left',
    sourceInstanceId: 'instance',
    startTime: 0,
    duration: 0.999_999_2,
    sourceStart: 0,
    sourceDuration: 1.000_000_8,
  });
  const right = createVideoClip({
    id: 'right',
    sourceInstanceId: 'instance',
    startTime: 0.999_999_2,
    duration: 1,
    sourceStart: 0.25,
    sourceDuration: 2,
    playbackWindow: { offset: 0.749_999_2 },
  });
  expect(areVideoClipSourceClocksContinuous(left, right)).toBe(true);
  const project = createProject([left, right]);
  project.version = 43;
  project.actionEvents = [fact('mixed-click', 0.5)];
  const occurrences = resolveVideoProjectActionOccurrences(project);
  expect(occurrences).toHaveLength(1);
  expect(occurrences[0]).toMatchObject({
    clipId: 'left',
    playbackRun: { id: 'left', clipIds: ['left', 'right'] },
  });

  // Reverse direction: windowed -> plain within <= 1e-6 tolerance joins; > 1e-6 separates.
  const winLeft = createVideoClip({
    id: 'win-left',
    sourceInstanceId: 'instance',
    startTime: 0,
    duration: 1,
    sourceStart: 0,
    sourceDuration: 2,
    playbackWindow: { offset: 0.25 },
  });
  const plainRightNear = createVideoClip({
    id: 'plain-right-near',
    sourceInstanceId: 'instance',
    startTime: 1 + 9e-7,
    duration: 1,
    sourceStart: 1.25 + 9e-7,
    sourceDuration: 1,
  });
  expect(areVideoClipSourceClocksContinuous(winLeft, plainRightNear)).toBe(true);
  const reverseProject = createProject([plainRightNear, winLeft]);
  reverseProject.version = 43;
  reverseProject.actionEvents = [fact('rev-click', 0.5)];
  const reverseOccurrences = resolveVideoProjectActionOccurrences(reverseProject);
  expect(reverseOccurrences).toHaveLength(1);
  expect(reverseOccurrences[0]?.playbackRun?.clipIds).toEqual(['win-left', 'plain-right-near']);

  const plainRightFar = { ...plainRightNear, id: 'plain-right-far', sourceStart: 1.25 + 1.1e-6 };
  expect(areVideoClipSourceClocksContinuous(winLeft, plainRightFar)).toBe(false);
  const farProject = createProject([winLeft, plainRightFar]);
  farProject.version = 43;
  farProject.actionEvents = [fact('far-click', 0.5)];
  expect(resolveVideoProjectActionOccurrences(farProject)[0]?.playbackRun?.clipIds).toEqual([
    'win-left',
  ]);

  // Mixed plain + windowed ambiguity: plain left touching both a plain right and a windowed right.
  const plainAltRight = createVideoClip({
    id: 'plain-alt-right',
    sourceInstanceId: 'instance',
    startTime: 0.999_999_2,
    duration: 1,
    sourceStart: 1.000_000_8,
    sourceDuration: 1,
  });
  const ambigMixed = createProject([left, right, plainAltRight]);
  ambigMixed.version = 43;
  ambigMixed.actionEvents = [fact('ambig-mixed', 0.5)];
  expect(resolveVideoProjectActionOccurrences(ambigMixed)[0]?.playbackRun?.clipIds).toEqual([
    'left',
  ]);
});

it('matches canonical continuity reference on seeded plain, mixed, windowed, EPS, and duplicate cases', () => {
  const referenceRuns = (clips: readonly VideoProjectVideoClip[], resultClock: boolean) => {
    const touches = (left: VideoProjectVideoClip, right: VideoProjectVideoClip) =>
      left.id !== right.id &&
      left.trackId === right.trackId &&
      left.assetId === right.assetId &&
      Math.abs(left.startTime + left.duration - right.startTime) <= 1e-6 &&
      (resultClock
        ? areVideoClipInteractionClocksContinuous(left, right)
        : areVideoClipSourceClocksContinuous(left, right));
    const successors = new Map(
      clips.map((left) => [left.id, clips.filter((right) => touches(left, right))])
    );
    const predecessors = new Map(
      clips.map((right) => [right.id, clips.filter((left) => touches(left, right))])
    );
    const linkedNext = (clip: VideoProjectVideoClip) => {
      const next = successors.get(clip.id);
      return next?.length === 1 && predecessors.get(next[0]!.id)?.length === 1
        ? next[0]
        : undefined;
    };
    const linkedPrev = (clip: VideoProjectVideoClip) => {
      const prev = predecessors.get(clip.id);
      return prev?.length === 1 && successors.get(prev[0]!.id)?.length === 1 ? prev[0] : undefined;
    };
    const runs = new Map<string, { id: string; clipIds: string[] }>();
    for (const clip of clips) {
      if (runs.has(clip.id)) continue;
      let first = clip;
      const visited = new Set([first.id]);
      let prev = linkedPrev(first);
      while (prev && !visited.has(prev.id)) {
        first = prev;
        visited.add(first.id);
        prev = linkedPrev(first);
      }
      const clipIds: string[] = [];
      let current: VideoProjectVideoClip | undefined = first;
      while (current && !clipIds.includes(current.id)) {
        clipIds.push(current.id);
        current = linkedNext(current);
      }
      const run = { id: first.id, clipIds };
      for (const id of clipIds) runs.set(id, run);
    }
    return runs;
  };

  // Seeded LCG for deterministic representative combinations.
  let seed = 0x57_c0_de;
  const nextRand = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 0x1_0000_0000;
  };

  const scenarios: { name: string; clips: VideoProjectVideoClip[]; resultClock: boolean }[] = [
    {
      name: 'strict-result-eps-boundaries',
      resultClock: true,
      clips: [
        {
          ...fragment('r-base', 0, 0, 1),
          sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 },
        },
        // Exact time = 1e-6 (inclusive -> allowed), clock delta = 0 (< 1e-6), rate delta = 0 (< 1e-6)
        {
          ...fragment('r-time-eq', 1, 1 + 1e-6, 1),
          sourceInteractionTiming: { time: 1, sourceTime: 1, rate: 1 },
        },
        // Exact clock delta = 1e-6 (strict < -> must NOT join)
        {
          ...fragment('r-clock-eq', 2, 2, 1),
          sourceInteractionTiming: { time: 2 + 1e-6, sourceTime: 2, rate: 1 },
        },
        // Exact rate delta = 1e-6 (strict < -> must NOT join)
        {
          ...fragment('r-rate-eq', 3, 3, 1),
          playbackRate: 1 + 1e-6,
          sourceInteractionTiming: { time: 3, sourceTime: 3, rate: 1 },
        },
        // Strictly inside rate & clock epsilon (9e-7 < 1e-6 -> joins)
        {
          ...fragment('r-strict-in-a', 10, 10, 1),
          sourceInteractionTiming: { time: 10, sourceTime: 10, rate: 1 },
        },
        {
          ...fragment('r-strict-in-b', 11, 11 + 1e-6, 1),
          playbackRate: 1 + 9e-7,
          sourceInteractionTiming: { time: 11 + 9e-7, sourceTime: 11, rate: 1 },
        },
      ],
    },
    {
      name: 'negative-and-zero-boundaries-and-duplicates',
      resultClock: false,
      clips: [
        createVideoClip({
          id: 'neg-a',
          sourceInstanceId: 'instance',
          startTime: -2,
          duration: 1,
          sourceStart: -5,
          sourceDuration: 1,
        }),
        createVideoClip({
          id: 'neg-b',
          sourceInstanceId: 'instance',
          startTime: -1,
          duration: 1,
          sourceStart: -4,
          sourceDuration: 1,
        }),
        // Exact duplicates at zero with self-exclusion check
        fragment('dup-left', 0, -0, 1),
        fragment('dup-right-1', 1, 1, 1),
        fragment('dup-right-2', 1, 1, 1),
        fragment('dup-right-3', 1, 1, 1),
        fragment('dup-right-4', 1, 1, 1),
      ],
    },
    {
      name: 'seeded-mixed-plain-windowed',
      resultClock: false,
      clips: Array.from({ length: 24 }, (_, i) => {
        const windowed = i % 3 === 1;
        const jitter = (Math.floor(nextRand() * 5) - 2) * 5e-7;
        const rate = i % 4 === 0 ? 1.5 : 1;
        const startTime = Math.floor(i / 2) + jitter;
        const duration = 1;
        const sourceStart = Math.floor(i / 2) * rate + jitter;
        return createVideoClip({
          id: `mix-${i}`,
          sourceInstanceId: 'instance',
          startTime,
          duration,
          sourceStart,
          sourceDuration: duration * rate + (windowed ? 0.5 : i % 2 === 0 ? 1.6e-6 : 0),
          playbackRate: rate,
          ...(windowed
            ? { playbackWindow: { offset: 0, ...(i % 6 === 1 ? { holdAt: 0.8 } : {}) } }
            : {}),
        });
      }),
    },
  ];

  for (const scenario of scenarios) {
    const expected = referenceRuns(scenario.clips, scenario.resultClock);
    const project = createProject(scenario.clips);
    if (scenario.resultClock) {
      project.version = 57;
      project.sourceInteractionDocuments = [
        {
          id: `doc-${scenario.name}`,
          binding: { assetId: scenario.clips[0]!.assetId, sourceInstanceId: 'instance' },
          cursorMotions: [],
          cursorEnabled: false,
          keyboardEnabled: true,
          mouseEnabled: true,
          timeline: {
            presses: scenario.clips.map((clip, index) => ({
              id: `p-${index}`,
              family: 'mouse' as const,
              timeDomain: 'result' as const,
              start: clip.startTime + 0.1,
              end: clip.startTime + 0.2,
              label: 'Click',
              button: 0,
              x: 0.5,
              y: 0.5,
            })),
            overrides: [],
          },
        },
      ];
    } else {
      project.actionEvents = scenario.clips.map((clip, index) =>
        fact(`e-${scenario.name}-${index}`, clip.sourceStart + 0.1)
      );
    }
    const occurrences = resolveVideoProjectActionOccurrences(project);
    const seen = new Map<string, readonly string[]>();
    for (const occ of occurrences) {
      if (occ.clipId && occ.playbackRun) {
        seen.set(occ.clipId, occ.playbackRun.clipIds);
      }
    }
    expect(seen.size, scenario.name).toBeGreaterThan(0);
    for (const [clipId, actualIds] of seen) {
      expect(actualIds, `${scenario.name}:${clipId}`).toEqual(expected.get(clipId)?.clipIds);
    }
  }
});
