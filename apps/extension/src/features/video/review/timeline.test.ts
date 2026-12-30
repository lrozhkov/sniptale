import { expect, it } from 'vitest';
import { SpeedRamp, speedRamp } from './speed-ramp';
import {
  buildReviewAudioTimeMap,
  buildReviewCameraTimeMap,
  getIndependentReviewAudioPlacement,
  usesIndependentReviewCameraTime,
  buildReviewTimeMap,
  createReviewDisplayMap,
  createReviewTimeMap,
  mapReviewAnchor,
  reviewSegmentSourceTime,
  sourceToReviewResult,
} from './timeline';

const EPSILON = 1e-9;
const near = (value: number, expected: number) => Math.abs(value - expected) < EPSILON;

it('maps adjacent cuts and acceleration without compressing the source axis', () => {
  const map = buildReviewTimeMap(12, [
    { id: 'c', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 's',
      kind: 'speed',
      start: 4,
      end: 8,
      requestedStart: 4,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ]);
  expect(map.at(-1)?.sourceEnd).toBe(12);
  expect(map.at(-1)?.resultEnd).toBe(8);
  expect(sourceToReviewResult(3, map)).toBeNull();
  expect(sourceToReviewResult(4, map)).toBe(2);
  expect(sourceToReviewResult(6, map)).toBe(3);
  expect(sourceToReviewResult(12, map)).toBe(8);
  expect(mapReviewAnchor({ kind: 'range', start: 1, end: 6 }, map)).toEqual({
    excludedFromResult: false,
    partiallyExcluded: true,
    ranges: [
      { start: 1, end: 2 },
      { start: 2, end: 3 },
    ],
  });
  expect(mapReviewAnchor({ kind: 'point', time: 3 }, map).excludedFromResult).toBe(true);
});

it('rejects overlapping/outside intervals instead of manufacturing a result map', () => {
  const cut = {
    id: 'c',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  expect(() => buildReviewTimeMap(3, [cut])).toThrow();
  expect(() => buildReviewTimeMap(10, [cut, { ...cut, id: 'd', start: 3 }])).toThrow();
});

it('lets a cut temporarily suppress the intersected span of a speed edit', () => {
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 1,
    end: 7,
    requestedStart: 1,
    requestedEnd: 7,
    rate: 2 as const,
    audio: 'mute' as const,
  };
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
  };
  expect(
    buildReviewTimeMap(10, [speed, cut]).map(({ sourceStart, sourceEnd, kind }) => [
      sourceStart,
      sourceEnd,
      kind,
    ])
  ).toEqual([
    [0, 1, 'keep'],
    [1, 3, 'speed'],
    [3, 5, 'cut'],
    [5, 7, 'speed'],
    [7, 10, 'keep'],
  ]);
  expect(buildReviewTimeMap(10, [speed]).at(-1)?.resultEnd).toBe(7);
});

it('exposes one conversion authority for timeline consumers', () => {
  const timeMap = createReviewTimeMap(12, [
    { id: 'c', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    {
      id: 's',
      kind: 'speed',
      start: 4,
      end: 8,
      requestedStart: 4,
      requestedEnd: 8,
      rate: 2,
      audio: 'speed',
    },
  ]);
  expect(timeMap.getDuration()).toBe(8);
  expect(timeMap.sourceToTimeline(0)).toBe(0);
  expect(timeMap.sourceToTimeline(3)).toBeNull();
  expect(timeMap.sourceToTimeline(6)).toBe(3);
  expect(timeMap.sourceToTimeline(12)).toBe(8);
  expect(timeMap.timelineToSource(0)).toBe(0);
  expect(timeMap.timelineToSource(3)).toBe(6);
  expect(timeMap.timelineToSource(8)).toBe(12);
  expect(timeMap.timelineToSource(9)).toBeNull();
  expect(timeMap.timelineToSource(-0.5)).toBeNull();
  expect(timeMap.getSegments().map((part) => part.kind)).toEqual(['keep', 'cut', 'speed', 'keep']);
  for (const segment of timeMap.getSegments()) {
    if (segment.kind === 'cut') continue;
    for (const source of [segment.sourceStart, (segment.sourceStart + segment.sourceEnd) / 2]) {
      const round = timeMap.timelineToSource(timeMap.sourceToTimeline(source)!);
      if (round === null || !near(round, source)) throw new Error(`Round trip failed: ${source}`);
    }
  }
});

it('handles first/last frames, slow motion, and cut adjacent to speed', () => {
  const timeMap = createReviewTimeMap(10, [
    {
      id: 's',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 0.5,
      audio: 'speed',
    },
    { id: 'c', kind: 'cut', start: 4, end: 5, requestedStart: 4, requestedEnd: 5 },
  ]);
  expect(timeMap.getDuration()).toBe(13);
  expect(timeMap.sourceToTimeline(0)).toBe(0);
  expect(timeMap.sourceToTimeline(10)).toBe(13);
  expect(timeMap.sourceToTimeline(2)).toBe(4);
  expect(timeMap.timelineToSource(4)).toBe(2);
  expect(timeMap.timelineToSource(4.5)).toBe(2.25);
  expect(timeMap.timelineToSource(8)).toBe(5);
  expect(timeMap.timelineToSource(13)).toBe(10);
  expect(timeMap.sourceToTimeline(5)).toBe(8);
  expect(timeMap.sourceToTimeline(4.5)).toBeNull();
  for (const segment of timeMap.getSegments()) {
    if (segment.kind === 'cut') continue;
    const round = timeMap.timelineToSource(timeMap.sourceToTimeline(segment.sourceEnd - 1e-12)!);
    if (round === null || !near(round, segment.sourceEnd - 1e-12))
      throw new Error(`Round trip failed near ${segment.sourceEnd}`);
  }
});

it('keeps float boundaries stable across speed-section boundaries', () => {
  const timeMap = createReviewTimeMap(3, [
    {
      id: 'a',
      kind: 'speed',
      start: 1,
      end: 2,
      requestedStart: 1,
      requestedEnd: 2,
      rate: 4,
      audio: 'speed',
    },
    {
      id: 'b',
      kind: 'speed',
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 0.125,
      audio: 'speed',
    },
  ]);
  expect(near(timeMap.getDuration(), 9 + 1 / 4)).toBe(true);
  const boundary = timeMap.sourceToTimeline(2);
  expect(near(boundary!, 5 / 4)).toBe(true);
  expect(near(timeMap.timelineToSource(boundary!)!, 2)).toBe(true);
  expect(near(timeMap.sourceToTimeline(2.5)!, 5 / 4 + 4)).toBe(true);
  expect(near(timeMap.timelineToSource(5 / 4 + 4)!, 2.5)).toBe(true);
  expect(near(timeMap.sourceToTimeline(1)!, 1)).toBe(true);
  expect(near(timeMap.timelineToSource(1)!, 1)).toBe(true);
});

it('inserts source-zero-width held time without changing source observations or later speed', () => {
  const freeze = {
    id: 'freeze-a',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.97,
    frameDuration: 0.04,
  };
  const edits = [
    freeze,
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 6,
      end: 10,
      requestedStart: 6,
      requestedEnd: 10,
      rate: 2 as const,
      audio: 'speed' as const,
    },
  ];
  const original = structuredClone(edits);
  const map = createReviewTimeMap(12, edits);
  expect(map.getDuration()).toBe(12);
  expect(map.getSegments().find((segment) => segment.kind === 'freeze')).toMatchObject({
    sourceStart: 4,
    sourceEnd: 4,
    resultStart: 4,
    resultEnd: 6,
    rate: 0,
    frameTime: 3.97,
    freezeId: 'freeze-a',
  });
  expect(map.timelineToSource(5)).toBe(3.97);
  expect(map.sourceToTimeline(4)).toBe(6);
  expect(map.sourceToTimeline(8)).toBe(9);
  expect(edits).toEqual(original);
  expect(
    createReviewTimeMap(
      12,
      edits.filter((edit) => edit.kind !== 'freeze')
    ).getDuration()
  ).toBe(10);
});

it('holds the actual final frame and temporarily suppresses an insertion under a cut', () => {
  const freeze = {
    id: 'freeze-end',
    kind: 'freeze' as const,
    start: 12,
    end: 12,
    requestedStart: 12,
    requestedEnd: 12,
    duration: 2,
    frameTime: 11.95,
    frameDuration: 0.05,
  };
  const map = createReviewTimeMap(12, [freeze]);
  expect(map.getDuration()).toBe(14);
  expect(map.timelineToSource(13.9)).toBe(11.95);
  expect(map.timelineToSource(14)).toBe(12);
  const inside = {
    ...freeze,
    id: 'inside',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    frameTime: 3.99,
    frameDuration: 0.02,
  };
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 3,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
  };
  expect(createReviewTimeMap(12, [inside, cut]).getDuration()).toBe(10);
  expect(createReviewTimeMap(12, [inside]).getDuration()).toBe(14);
});

it('holds a leading nonzero PTS without inventing a source frame at zero', () => {
  const hold = {
    id: 'first',
    kind: 'freeze' as const,
    start: 0,
    end: 0,
    requestedStart: 0,
    requestedEnd: 0,
    duration: 2,
    frameTime: 0.033,
    frameDuration: 0.04,
  };
  const map = createReviewTimeMap(12, [hold]);
  expect(map.timelineToSource(0)).toBe(0.033);
  expect(map.timelineToSource(1.99)).toBe(0.033);
  expect(map.sourceToTimeline(0)).toBe(2);
  for (const change of [{ frameDuration: 1e308 }, { duration: 0 }, { frameTime: 12 }])
    expect(() => createReviewTimeMap(12, [{ ...hold, ...change }])).toThrow('freeze interval');
});

it('gives inserted time physical width while retaining source coordinates and cut/speed widths', () => {
  const edits = [
    {
      id: 'hold',
      kind: 'freeze' as const,
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 6,
      end: 10,
      requestedStart: 6,
      requestedEnd: 10,
      rate: 2 as const,
      audio: 'speed' as const,
    },
    { id: 'cut', kind: 'cut' as const, start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
  ];
  const before = structuredClone(edits);
  const map = createReviewDisplayMap(12, edits);
  expect(map.duration).toBe(14);
  expect(map.sourceToDisplay(4)).toBe(6);
  expect(map.sourceToDisplay(4, 'end')).toBe(4);
  expect(map.sourceToDisplay(8)).toBe(10);
  expect(map.displayToSource(5)).toBe(4);
  expect(map.displayToResult(5)).toBe(4);
  expect(map.resultToDisplay(4)).toBe(5);
  expect(map.resultToDisplay(8)).toBe(10);
  for (const display of [0, 0.5, 3, 4, 4.5, 5, 6, 8, 10, 13.9, 14])
    expect(map.resultToDisplay(map.displayToResult(display))).toBeCloseTo(display);
  expect(
    createReviewDisplayMap(
      12,
      edits.filter((edit) => edit.kind !== 'freeze')
    ).sourceToDisplay(8)
  ).toBe(8);
  expect(edits).toEqual(before);
});

it('keeps the final cut inside the display after fractional holds', () => {
  const end = 67.48333333333333;
  const cut = {
    kind: 'cut' as const,
    id: 'tail',
    start: 60.72,
    end,
    requestedStart: 60.72,
    requestedEnd: end,
  };
  const holds = [
    [1.52, 2.1],
    [3.69, 6.14],
    [4.88, 4.76],
    [7.22, 3.75],
    [13.67, 6.16],
    [33.68, 5.17],
  ].map(([at = 0, duration = 0]) => ({
    kind: 'freeze' as const,
    id: String(at),
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration,
    frameTime: at,
    frameDuration: 0.04,
  }));
  const cuts = [
    [1.9, 3.32],
    [4.18, 4.45],
    [5.09, 6.76],
    [7.61, 13.36],
    [14.2, 33.3],
    [34.13, 40.34],
    [40.86, 60.19],
  ].map(([start = 0, stop = 0]) => ({
    ...cut,
    id: String(start),
    start,
    end: stop,
    requestedStart: start,
    requestedEnd: stop,
  }));
  const map = createReviewDisplayMap(end, [...cuts, ...holds, cut]);
  expect(map.sourceToDisplay(end, 'end')).toBe(map.duration);
});

it('keeps display bounds when a camera and narration continue through an earlier hold', () => {
  const freeze = (id: string, at: number) => ({
    kind: 'freeze' as const,
    id,
    start: at,
    end: at,
    requestedStart: at,
    requestedEnd: at,
    duration: 1.5,
    frameTime: at,
    frameDuration: 0.04,
  });
  const first = { ...freeze('first', 2), shiftCamera: false, shiftAudio: false };
  const second = freeze('second', 5);
  const cut = {
    kind: 'cut' as const,
    id: 'cut',
    start: 3,
    end: 4,
    requestedStart: 3,
    requestedEnd: 4,
  };
  const edits = [first, cut, second];
  const display = createReviewDisplayMap(10, edits);
  expect(display.sourceToDisplay(0, 'end')).toBe(0);
  expect(display.sourceToDisplay(10)).toBe(13);
  expect(display.sourceToDisplay(10, 'end')).toBe(13);
  expect(display.displayToSource(13)).toBe(10);
  expect(display.displayToResult(13)).toBe(12);
  const scene = buildReviewTimeMap(10, edits);
  const camera = buildReviewCameraTimeMap(10, edits);
  expect(usesIndependentReviewCameraTime(camera)).toBe(true);
  expect(buildReviewCameraTimeMap(10, edits)).toBe(camera);
  const audio = buildReviewAudioTimeMap(10, edits, scene)!;
  expect(buildReviewAudioTimeMap(10, edits)).toBe(audio);
  for (const lane of [camera, audio]) {
    expect(lane.at(-1)?.resultEnd).toBe(10.5);
    expect(lane.find((p) => p.freezeId === 'second')).toMatchObject({
      sourceStart: 6.5,
      resultStart: 5.5,
    });
  }
  const placement = getIndependentReviewAudioPlacement(audio)!;
  expect([...placement.skippedHolds]).toEqual(['first']);
  const authored = placement.authoring();
  expect(placement.authoring()).toBe(authored);
  expect(authored.audioHolds.get('second')?.resultStart).toBe(6.5);
  expect(authored.sceneHolds.get('first')?.resultStart).toBe(2);
  expect(buildReviewAudioTimeMap(10, [second])).toBeUndefined();
  expect(
    buildReviewAudioTimeMap(10, [
      { ...first, start: 3.5, end: 3.5, requestedStart: 3.5, requestedEnd: 3.5, frameTime: 3.5 },
      cut,
    ])
  ).toBeUndefined();
});

const rampShape = {
  sourceStart: 2,
  sourceEnd: 10,
  inSeconds: 0.4,
  outSeconds: 0.8,
  curve: 'smooth',
} as const;
const ramp = SpeedRamp.create(rampShape, { mode: 'speed', rate: 4 });
const rampEdit = {
  id: 'speed',
  kind: 'speed',
  start: 2,
  end: 10,
  requestedStart: 2,
  requestedEnd: 10,
  rate: 4,
  audio: 'speed',
  [speedRamp]: ramp,
} as const;

it('maps speed ramps on the source, result and display clocks while cuts hide only their slice', () => {
  const map = createReviewTimeMap(12, [rampEdit]);
  const display = createReviewDisplayMap(12, [rampEdit]);
  expect(display.duration).toBe(12);
  expect(map.getDuration()).toBeCloseTo(6.45, 12);
  for (const [result, source] of [
    [2, 2],
    [2.2, 2.3125],
    [2.4, 3],
    [3.15, 6],
    [3.65, 8],
    [4.45, 10],
    [4.65, 10.2],
    [6.45, 12],
  ] as const) {
    expect(map.timelineToSource(result)).toBeCloseTo(source, 12);
    expect(map.sourceToTimeline(source)).toBeCloseTo(result, 12);
    expect(display.resultToDisplay(result)).toBeCloseTo(source, 12);
    expect(display.displayToResult(source)).toBeCloseTo(result, 12);
  }
  const cut = {
    kind: 'cut',
    id: 'c',
    start: 3,
    end: 6,
    requestedStart: 3,
    requestedEnd: 6,
  } as const;
  const hidden = createReviewTimeMap(12, [rampEdit, cut]);
  expect(hidden.sourceToTimeline(4)).toBeNull();
  expect(hidden.sourceToTimeline(8)).toBeCloseTo(2.9, 12);
  const anchor = mapReviewAnchor({ kind: 'range', start: 2.3125, end: 8 }, hidden.getSegments());
  expect(anchor.partiallyExcluded).toBe(true);
  expect(anchor.ranges[0]?.start).toBeCloseTo(2.2, 12);
  expect(anchor.ranges[1]?.end).toBeCloseTo(2.9, 12);
});

it('continues a ramp across one skipped hold and pauses independent lanes at the next', () => {
  const freeze = {
    kind: 'freeze',
    id: 'skipped',
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 0.2,
    frameTime: 1.98,
    frameDuration: 0.04,
    shiftCamera: false,
    shiftAudio: false,
  } as const;
  const second = {
    ...freeze,
    id: 'pause',
    start: 8,
    end: 8,
    requestedStart: 8,
    requestedEnd: 8,
    duration: 1,
    frameTime: 7.98,
    shiftCamera: true,
    shiftAudio: true,
  };
  const edits = [rampEdit, freeze, second];
  const scene = createReviewTimeMap(12, edits);
  expect(scene.timelineToSource(2.1)).toBe(1.98);
  expect(scene.timelineToSource(3.9)).toBe(7.98);
  expect(scene.sourceToTimeline(10.2)).toBeCloseTo(5.85, 12);
  for (const lane of [buildReviewCameraTimeMap(12, edits), buildReviewAudioTimeMap(12, edits)!]) {
    const pause = lane.find((part) => part.kind === 'freeze')!;
    expect(pause.resultStart).toBeCloseTo(3.85, 12);
    // 0.2 s into the 0.8 s smooth exit, after the lane has skipped the earlier pause.
    expect(pause.frameTime).toBeCloseTo(8.7671875, 12);
    const resume = lane.find((part) => part.resultStart === pause.resultEnd)!;
    expect(resume.sourceStart).toBe(pause.frameTime);
    expect(reviewSegmentSourceTime(resume, 5.05)).toBeCloseTo(9.375, 12);
    expect(sourceToReviewResult(9.375, lane)).toBeCloseTo(5.05, 12);
    expect(lane.at(-1)?.resultEnd).toBeCloseTo(7.45, 12);
  }
});

it('preserves both locks for slow Review footage and ignores a profile name from plain data', () => {
  for (const [goal, click] of [
    [{ mode: 'duration', duration: 16 }, 18.2],
    [{ mode: 'speed', rate: 0.5 }, 17.6],
  ] as const) {
    const slow = { ...rampEdit, rate: 0.5, [speedRamp]: SpeedRamp.create(rampShape, goal) };
    const map = createReviewTimeMap(12, [slow]);
    const display = createReviewDisplayMap(12, [slow]);
    expect(map.sourceToTimeline(10.2)).toBeCloseTo(click, 12);
    expect(display.resultToDisplay(click)).toBeCloseTo(10.2, 12);
    expect(display.displayToResult(10.2)).toBeCloseTo(click, 12);
    expect(map.getDuration()).toBeCloseTo(click + 1.8, 12);
  }
  const plain = { ...structuredClone(rampEdit), speedRamp: ramp.profile };
  expect(createReviewTimeMap(12, [plain]).getDuration()).toBe(6);
  expect(buildReviewTimeMap(12, [plain])[1]).not.toHaveProperty('ramp');
});
