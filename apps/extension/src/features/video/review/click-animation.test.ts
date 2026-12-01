import { expect, it, vi } from 'vitest';
import { reviewAnchoredCueWindows } from './cue-window';
import type { ReviewTimeSegment } from './time-segment';
import {
  REVIEW_CLICK_DEFAULT,
  patchReviewClicks,
  parseReviewClickAnimations,
} from './advanced/click-animation';
import { scheduleReviewClicks, evaluateReviewClicks } from './click-animation';
import { resolveReviewInteractions } from './interaction-timeline';
import { buildReviewTimeMap } from './timeline';
import { projectReviewTelemetry, type ReviewTelemetryMarker } from './telemetry';
import { createQuickEditAdvancedState, createQuickEditAdvancedContent } from './advanced/defaults';
import { loadQuickEditAdvancedContentState } from './advanced/validation';
import { replayReviewHistory, reviewAdvancedContentBaseline } from './document';
import { resolveQuickEditExportPlan } from './advanced/effective';

const marker: ReviewTelemetryMarker = {
  ref: { kind: 'action', id: 'click' },
  eventType: 'CLICK',
  start: 2.9,
  end: 2.9,
  focusPoint: { x: 0.2, y: 0.4 },
};
const animations = patchReviewClicks([], ['click'], {
  effect: 'ripple',
  before: 0.1,
  after: 1,
  offset: -0.05,
  x: 0.1,
});

it('strictly validates persisted styles, preserves legacy absence and canonical fixed points', () => {
  expect(parseReviewClickAnimations(undefined)).toBeUndefined();
  expect(parseReviewClickAnimations(animations)).toEqual(animations);
  for (const patch of [
    { after: NaN },
    { opacity: 2 },
    { offset: Infinity },
    { pulses: 1.5 },
    { radius: -1 },
    { effect: 'unknown' },
    { color: 'url(bad)' },
  ])
    expect(parseReviewClickAnimations([{ ...animations[0], ...patch }])).toBeNull();
  expect(parseReviewClickAnimations([animations[0], animations[0]])).toBeNull();
  const content = { ...createQuickEditAdvancedContent(), clickAnimations: animations };
  const loaded = loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)));
  expect(loaded).toEqual(content);
  expect(loadQuickEditAdvancedContentState(loaded)).toEqual(content);
  expect(loadQuickEditAdvancedContentState({ ...content, clickAnimations: [{}] })).toBeNull();
});

it('bulk changes preserve individual styles and reset only explicit identities', () => {
  const first = patchReviewClicks([], ['a'], { effect: 'glow', color: '#123456', radius: 80 });
  const both = patchReviewClicks(first, ['a', 'b'], { offset: -0.05 });
  expect(both[0]).toMatchObject({ effect: 'glow', color: '#123456ff', radius: 80, offset: -0.05 });
  expect(both[1]).toMatchObject({ ...REVIEW_CLICK_DEFAULT, id: 'b', offset: -0.05 });
  expect(first[0]!.offset).toBe(0);
  expect(patchReviewClicks(both, ['a'], null)).toEqual([both[1]]);
});

it('keeps result-time phases across speed boundaries and clamps only at cuts', () => {
  const segments = buildReviewTimeMap(8, [
    {
      id: 's',
      kind: 'speed',
      start: 3,
      end: 5,
      requestedStart: 3,
      requestedEnd: 5,
      rate: 2,
      audio: 'speed',
    },
    { id: 'c', kind: 'cut', start: 5, end: 6, requestedStart: 5, requestedEnd: 6 },
  ]);
  const original = structuredClone(marker);
  const cues = scheduleReviewClicks([marker], animations, segments);
  expect(cues[0]).toMatchObject({ anchor: 2.85, start: 2.75, end: 3.85, point: { y: 0.4 } });
  expect(cues[0]!.point.x).toBeCloseTo(0.3);
  expect(evaluateReviewClicks(cues, 3.5)).toHaveLength(1);
  const long = scheduleReviewClicks(
    [marker],
    patchReviewClicks(animations, ['click'], { after: 5 }),
    segments
  );
  expect(long[0]!.end).toBe(4);
  expect(evaluateReviewClicks(long, 4)).toEqual([]);
  expect(scheduleReviewClicks([{ ...marker, start: 5.5 }], animations, segments)).toEqual([]);
  expect(
    scheduleReviewClicks(
      [{ ref: marker.ref, eventType: marker.eventType, start: marker.start, end: marker.end }],
      animations,
      segments
    )
  ).toEqual([]);
  expect(marker).toEqual(original);
});

it('out-of-run offsets do not leak across cut boundaries and repeated pulses have stable phase', () => {
  const map = buildReviewTimeMap(8, [
    { id: 'c', kind: 'cut', start: 3, end: 6, requestedStart: 3, requestedEnd: 6 },
  ]);
  expect(
    scheduleReviewClicks(
      [marker],
      patchReviewClicks(animations, ['click'], { offset: 2, before: 0 }),
      map
    )
  ).toEqual([]);
  const cues = scheduleReviewClicks(
    [marker],
    patchReviewClicks(animations, ['click'], { offset: 0, before: 0, after: 1, pulses: 2 }),
    buildReviewTimeMap(8, [])
  );
  expect(evaluateReviewClicks(cues, 3.05)[0]!.opacity).toBeCloseTo(
    evaluateReviewClicks(cues, 3.55)[0]!.opacity
  );
  expect(evaluateReviewClicks(cues, 2)).toEqual([]);
  expect(evaluateReviewClicks(cues, 4)).toEqual([]);
});

it('semantic double click produces one identity/effect without changing captured telemetry', () => {
  const input = {
    cursorTrack: null,
    signals: [],
    actionEvents: [1, 2].map((count) => ({
      id: `click-${count}`,
      kind: 'CLICK' as const,
      time: 1 + count * 0.1,
      duration: 0,
      point: { x: 30, y: 40 },
      recordingPoint: { x: 0.3, y: 0.4 },
      label: '',
      data: { targetId: 'button', clickCount: count },
      preset: 'NONE' as const,
    })),
  };
  const copy = structuredClone(input);
  const projected = projectReviewTelemetry(input, 8);
  expect(projected.markers).toHaveLength(1);
  expect(projected.markers[0]!.eventType).toBe('DOUBLE_CLICK');
  expect(
    scheduleReviewClicks(
      projected.markers,
      patchReviewClicks([], ['click-1'], { effect: 'ripple' }),
      buildReviewTimeMap(8, [])
    )
  ).toHaveLength(1);
  expect(input).toEqual(copy);
});

it('retains independent rapid same-target clicks in presentation unless double-click metadata proves grouping', () => {
  const actionEvents = [0, 1].map((index) => ({
    id: `press-${index}`,
    kind: 'CLICK' as const,
    time: 1 + index * 0.1,
    duration: 0,
    point: { x: 30, y: 40 },
    recordingPoint: { x: 0.3, y: 0.4 },
    label: '',
    data: { targetId: 'button' },
    preset: 'NONE' as const,
  }));
  const projected = projectReviewTelemetry({ cursorTrack: null, signals: [], actionEvents }, 8);
  expect(projected.markers.map((marker) => marker.ref.id)).toEqual(['press-0', 'press-1']);
});

it('undo/redo and baseline restore click settings; hidden lane suppresses export without losing settings', () => {
  const before = createQuickEditAdvancedContent();
  const after = { ...before, clickAnimations: animations };
  const history = [{ id: 'op', at: 1, target: 'advancedContent' as const, before, after }];
  const source = { duration: 8, width: 640, height: 360, mimeType: 'video/mp4', size: 1 };
  expect(replayReviewHistory(history, 0, source).advancedContent).toEqual(before);
  expect(replayReviewHistory(history, 1, source).advancedContent).toEqual(after);
  const state = { ...createQuickEditAdvancedState(), ...after };
  expect(reviewAdvancedContentBaseline(state)).toEqual(after);
  const document = { edits: [], canvasComments: [] };
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'copy',
  });
  state.ui.mode = 'advanced';
  state.ui.tracks.actions = false;
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'copy',
  });
  state.ui.tracks.actions = true;
  expect(resolveQuickEditExportPlan({ advanced: state, document })).toMatchObject({
    video: 'render',
    reasons: ['click-animations'],
  });
});

it.each(['ripple', 'press', 'glow'] as const)(
  'applies before, after and offset independently for %s in result time',
  (effect) => {
    const map = buildReviewTimeMap(10, [
      {
        id: 'speed',
        kind: 'speed',
        start: 0,
        end: 10,
        requestedStart: 0,
        requestedEnd: 10,
        rate: 2,
        audio: 'speed',
      },
    ]);
    const point = { ...marker, start: 4, end: 4 };
    const settings = patchReviewClicks([], ['click'], {
      effect,
      before: 0.4,
      after: 0.8,
      offset: 0.2,
      x: 0.005,
      y: -0.008,
      color: '#00ff0080',
    });
    const cues = scheduleReviewClicks([point], settings, map);
    expect(cues[0]!.anchor).toBeCloseTo(2.2);
    expect(cues[0]!.start).toBeCloseTo(1.8);
    expect(cues[0]!.end).toBeCloseTo(3);
    expect(evaluateReviewClicks(cues, 1.79)).toEqual([]);
    expect(evaluateReviewClicks(cues, 3.01)).toEqual([]);
    const before = evaluateReviewClicks(cues, 2)[0]!;
    const after = evaluateReviewClicks(cues, 2.6)[0]!;
    expect(before).toMatchObject({
      effect,
      color: '#00ff0080',
      point: { x: 0.20500000000000002, y: 0.392 },
    });
    expect(before.opacity).toBeCloseTo(0.5);
    expect(after.opacity).toBeCloseTo(0.5);
    const earlier = scheduleReviewClicks(
      [point],
      patchReviewClicks(settings, ['click'], { offset: -0.2 }),
      map
    );
    expect(evaluateReviewClicks(earlier, 1.6)[0]!.radius).toBeCloseTo(before.radius);
    expect(evaluateReviewClicks(earlier, 2.2)[0]!.radius).toBeCloseTo(after.radius);
  }
);

it('roundtrips optional lens parameters without rewriting legacy click styles', () => {
  expect(parseReviewClickAnimations(animations)).toEqual(animations);
  expect(parseReviewClickAnimations(animations)![0]).not.toHaveProperty('magnification');
  const lens = patchReviewClicks([], ['click'], {
    effect: 'magnify',
    magnification: 2,
    lensShape: 'rounded',
    lensShadow: 30,
  });
  expect(parseReviewClickAnimations(lens)).toEqual(lens);
  for (const patch of [
    { magnification: NaN },
    { magnification: 0.5 },
    { magnification: 4 },
    { lensShadow: -1 },
    { lensShadow: 101 },
    { lensShape: 'triangle' },
  ])
    expect(parseReviewClickAnimations([{ ...lens[0], ...patch }])).toBeNull();
  const content = { ...createQuickEditAdvancedContent(), clickAnimations: lens };
  expect(loadQuickEditAdvancedContentState(JSON.parse(JSON.stringify(content)))).toEqual(content);
});

it('magnifies once around the click, returns to identity, and ignores decorative pulse count', () => {
  const settings = {
    ...REVIEW_CLICK_DEFAULT,
    effect: 'magnify' as const,
    magnification: 2,
    radius: 80,
    before: 1,
    after: 1,
    pulses: 5,
  };
  const cues = [{ settings, point: { x: 0.5, y: 0.5 }, anchor: 2, start: 1, end: 3 }];
  expect(evaluateReviewClicks(cues, 0.9)).toEqual([]);
  expect(evaluateReviewClicks(cues, 1)[0]!.lens!.scale).toBe(1);
  expect(evaluateReviewClicks(cues, 2)[0]).toMatchObject({ radius: 160, lens: { scale: 2 } });
  expect(evaluateReviewClicks(cues, 2)[0]!.lens!.optics).toBe('flat');
  expect(
    evaluateReviewClicks([{ ...cues[0]!, settings: { ...settings, lensOptics: 'optical' } }], 2)[0]!
      .lens!.optics
  ).toBe('optical');
  expect(
    evaluateReviewClicks(
      [{ ...cues[0]!, settings: { ...settings, lensOptics: 'optical', lensEdgeWidth: 4 } }],
      2
    )[0]!.lens
  ).toMatchObject({ optics: 'optical', edgeWidth: 4 });
  expect(evaluateReviewClicks(cues, 2.5)[0]!.lens!.scale).toBeGreaterThan(1);
  expect(evaluateReviewClicks(cues, 2.999)[0]!.lens!.scale).toBeCloseTo(1, 2);
  expect(evaluateReviewClicks(cues, 3)).toEqual([]);
  // A cut bounds the ramp, without extending the effect across the cut.
  expect(
    evaluateReviewClicks([{ ...cues[0]!, start: 1.5, end: 2.5 }], 2.4999)[0]!.lens!.scale
  ).toBeCloseTo(1, 2);
});

it('keeps an optical click style from turning a recorded drag into a lens', () => {
  const style = {
    ...REVIEW_CLICK_DEFAULT,
    id: 'drag',
    effect: 'magnify' as const,
    lensOptics: 'optical' as const,
    gestureAppearance: 'path' as const,
  };
  const gesture: ReviewTelemetryMarker = {
    ...marker,
    ref: { kind: 'action', id: 'drag' },
    start: 1,
    end: 2,
    gesture: {
      id: 'drag',
      type: 'selection',
      button: 0,
      downTime: 1,
      upTime: 2,
      completion: 'released',
      path: [
        { time: 1, x: 0.2, y: 0.3 },
        { time: 2, x: 0.8, y: 0.7 },
      ],
      gaps: [{ start: 1.7, end: 1.8 }],
    },
  };
  const cues = scheduleReviewClicks([gesture], [style], buildReviewTimeMap(4, []));
  expect(cues).toHaveLength(1);
  expect(evaluateReviewClicks(cues, 1.7)).toEqual([]);
  expect(evaluateReviewClicks(cues, 1.5)[0]).toMatchObject({
    effect: 'press',
    point: { x: 0.5, y: 0.5 },
  });
  expect(evaluateReviewClicks(cues, 1.5)[0]).not.toHaveProperty('lens');
});

it('creates an area on explicit selection and preserves existing batch rectangles', () => {
  const original = patchReviewClicks([], ['existing'], {
    effect: 'press',
    gestureArea: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  });
  const unchanged = patchReviewClicks(original, ['new'], { effect: 'press' });
  expect(unchanged.find((style) => style.id === 'new')).not.toHaveProperty('gestureArea');
  const facts: ReviewTelemetryMarker[] = [
    {
      ...marker,
      ref: { kind: 'action', id: 'new' },
      gesture: {
        id: 'new',
        type: 'selection',
        button: 0,
        downTime: 1,
        upTime: 2,
        completion: 'released',
        path: [
          { time: 1, x: 0.8, y: 0.7 },
          { time: 2, x: 0.2, y: 0.1 },
        ],
      },
    },
  ];
  const source = structuredClone(facts);
  const area = patchReviewClicks(
    unchanged,
    ['existing', 'new'],
    { gestureAppearance: 'area' },
    facts
  );
  expect(facts).toEqual(source);
  expect(area.find((style) => style.id === 'existing')!.gestureArea).toEqual(
    original[0]!.gestureArea
  );
  expect(area.find((style) => style.id === 'new')!.gestureArea).toEqual({
    x: 0.2,
    y: 0.1,
    width: 0.6000000000000001,
    height: 0.6,
  });
});

it('does not invent a central frame without observed geometry', () => {
  expect(patchReviewClicks([], ['missing'], { gestureAppearance: 'area' })[0]).not.toHaveProperty(
    'gestureArea'
  );
});

it('keeps a point-only frame visible within the source bounds', () => {
  const result = patchReviewClicks([], ['click'], { gestureAppearance: 'area' }, [
    { ...marker, focusPoint: { x: 1, y: 1 } },
  ]);
  expect(result[0]!.gestureArea).toEqual({ x: 0.99, y: 0.99, width: 0.01, height: 0.01 });
});

it('projects anchored mouse presses onto retained slices only and omits cut-covered clicks', () => {
  const segments = buildReviewTimeMap(12, [
    { id: 'c', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  const markers = resolveReviewInteractions([], {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 2.2, end: 2.4, offset: 0, rate: 1 }],
        id: 'inside',
        family: 'mouse',
        start: 2.2,
        end: 2.4,
        label: 'Click',
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 4.7, end: 5.6, offset: 0, rate: 1 }],
        id: 'across',
        family: 'mouse',
        start: 4.7,
        end: 5.6,
        label: 'Click',
        button: 0,
        x: 0.4,
        y: 0.4,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8.2, end: 9.0, offset: 0, rate: 1 }],
        id: 'after',
        family: 'mouse',
        start: 8.2,
        end: 9.0,
        label: 'Click',
        button: 2,
        x: 0.7,
        y: 0.6,
      },
    ],
    overrides: [],
  });
  const styles = patchReviewClicks([], ['inside', 'across', 'after'], {
    effect: 'ripple',
    before: 0.1,
    after: 0.5,
    offset: 0,
  });
  const cues = scheduleReviewClicks(markers, styles, segments);
  expect(cues.map((c) => [c.id, Number(c.start.toFixed(3)), Number(c.end.toFixed(3))])).toEqual([
    ['across', 2, 2.2],
    ['after', 5.1, 5.7],
  ]);
});

it('projects a recorded drag in a Freeze on result coordinates without double-mapping after a Cut', () => {
  const freeze = {
    id: 'f1',
    kind: 'freeze' as const,
    start: 3,
    end: 3,
    requestedStart: 3,
    requestedEnd: 3,
    duration: 3,
    frameTime: 2.98,
    frameDuration: 0.04,
  };
  const dragMarker = {
    ref: { kind: 'action' as const, id: 'drag-1' },
    eventType: 'DRAG',
    start: 1,
    end: 1.5,
    focusPoint: { x: 0.2, y: 0.2 },
    gesture: {
      id: 'drag-1',
      type: 'drag' as const,
      downTime: 1,
      upTime: 1.5,
      completion: 'released' as const,
      button: 0,
      path: [
        { time: 1, x: 0.2, y: 0.2 },
        { time: 1.25, x: 0.5, y: 0.4 },
        { time: 1.5, x: 0.8, y: 0.6 },
      ],
      gaps: [{ start: 1.1, end: 1.2 }],
    },
  };
  // Moved to result [4, 4.5] inside Freeze (source 3, length 3), then anchored on a later unrelated Cut [7, 8].
  const segmentsAfterLateCut = buildReviewTimeMap(10, [
    freeze,
    { id: 'c-late', kind: 'cut', start: 7, end: 8, requestedStart: 7, requestedEnd: 8 },
  ]);
  const markers = resolveReviewInteractions([dragMarker], {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'drag-1' },
        timeDomain: 'result',
        start: 4,
        end: 4.5,
        enabled: true,
        sourceRange: { start: 1, end: 1.5 },
        visualAnchor: [{ freezeId: 'f1', sourceTime: 3, start: 1, end: 1.5, offset: 0, rate: 1 }],
      },
    ],
  });
  const styles = patchReviewClicks([], ['drag-1'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  const cues = scheduleReviewClicks(markers, styles, segmentsAfterLateCut);
  expect(cues).toHaveLength(1);
  expect(cues[0]).toMatchObject({
    id: 'drag-1',
    anchor: 4,
    start: 4,
    end: 4.5,
  });
  expect(cues[0]!.gesture?.path.map((p) => Number(p.time.toFixed(3)))).toEqual([4, 4.25, 4.5]);
  expect(cues[0]!.gesture?.gaps).toEqual([{ start: 4.1, end: 4.2 }]);
  expect(evaluateReviewClicks(cues, 4.15)).toEqual([]);
  expect(evaluateReviewClicks(cues, 4.25)[0]?.point).toEqual({ x: 0.5, y: 0.4 });
  expect(evaluateReviewClicks(cues, 7.25)).toEqual([]);

  // Preceding unrelated Cut [0, 1] shifts the Freeze hold by -1s -> drag moves to [3, 3.5].
  const segmentsAfterEarlyCut = buildReviewTimeMap(10, [
    { id: 'c-early', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
    freeze,
  ]);
  const shiftedCues = scheduleReviewClicks(markers, styles, segmentsAfterEarlyCut);
  expect(shiftedCues).toHaveLength(1);
  expect(shiftedCues[0]).toMatchObject({ anchor: 3, start: 3, end: 3.5 });
  expect(shiftedCues[0]!.gesture?.path.map((p) => Number(p.time.toFixed(3)))).toEqual([
    3, 3.25, 3.5,
  ]);
  expect(shiftedCues[0]!.gesture?.gaps).toHaveLength(1);
  expect(shiftedCues[0]!.gesture?.gaps?.[0]!.start).toBeCloseTo(3.1, 6);
  expect(shiftedCues[0]!.gesture?.gaps?.[0]!.end).toBeCloseTo(3.2, 6);
});

it('uses indexed kept-run lookup for anchored cue windows and skips segment scans when disabled', () => {
  const keptCount = 32;
  const segments: ReviewTimeSegment[] = [];
  for (let i = 0; i < keptCount; i += 1) {
    segments.push({
      kind: 'keep',
      sourceStart: i * 2,
      sourceEnd: i * 2 + 1,
      resultStart: i,
      resultEnd: i + 1,
      rate: 1,
    });
    if (i + 1 < keptCount) {
      segments.push({
        kind: 'cut',
        sourceStart: i * 2 + 1,
        sourceEnd: i * 2 + 2,
        resultStart: i + 1,
        resultEnd: i + 1,
        rate: 1,
      });
    }
  }
  const sparseAnchor = [
    { start: 2.1, end: 2.4, offset: 0, rate: 1 },
    { start: 60.1, end: 60.4, offset: 10, rate: 1 },
  ];
  let findIndexCalls = 0;
  const origFindIndex = Array.prototype.findIndex;
  const spy = vi.spyOn(Array.prototype, 'findIndex').mockImplementation(function (
    this: unknown[],
    predicate: (value: unknown, index: number, obj: unknown[]) => unknown,
    thisArg?: unknown
  ) {
    findIndexCalls += 1;
    return origFindIndex.call(this, predicate, thisArg);
  });
  try {
    const windows = reviewAnchoredCueWindows(segments, sparseAnchor, 0, 0, 12);
    expect(windows).toHaveLength(2);
    expect(windows[0]!.start).toBeCloseTo(1.1, 6);
    expect(windows[1]!.start).toBeCloseTo(30.1, 6);
    expect(findIndexCalls).toBe(0);
  } finally {
    spy.mockRestore();
  }

  // Non-monotonic segments fallback still resolves matching windows accurately.
  const nonMonotonicSegments: ReviewTimeSegment[] = [
    { kind: 'keep', sourceStart: 10, sourceEnd: 11, resultStart: 5, resultEnd: 6, rate: 1 },
    { kind: 'cut', sourceStart: 11, sourceEnd: 12, resultStart: 6, resultEnd: 6, rate: 1 },
    { kind: 'keep', sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1 },
  ];
  const nonMonotonicWindows = reviewAnchoredCueWindows(
    nonMonotonicSegments,
    [
      { start: 0.2, end: 0.5, offset: 0, rate: 1 },
      { start: 10.2, end: 10.5, offset: 1, rate: 1 },
    ],
    0,
    0,
    2
  );
  expect(nonMonotonicWindows).toHaveLength(2);

  // Disabled click styles trigger zero segment reads.
  let segmentReads = 0;
  const proxiedSegments = new Proxy(segments, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) segmentReads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const markers = resolveReviewInteractions([], {
    presses: [
      {
        id: 'off-click',
        family: 'mouse',
        timeDomain: 'result',
        start: 2.1,
        end: 60.4,
        visualAnchor: sparseAnchor,
        label: 'Click',
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  });
  expect(
    scheduleReviewClicks(
      markers,
      [{ ...REVIEW_CLICK_DEFAULT, id: 'off-click', effect: 'off' }],
      proxiedSegments
    )
  ).toEqual([]);
  expect(segmentReads).toBe(0);
});

it('slices anchored drag paths and monotonic gaps across contiguous speed boundaries', () => {
  const segments = buildReviewTimeMap(6, [
    {
      id: 'fast',
      kind: 'speed',
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const dragMarker: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'drag-speed' },
    eventType: 'DRAG',
    start: 1,
    end: 4,
    focusPoint: { x: 0.1, y: 0.1 },
    gesture: {
      id: 'drag-speed',
      type: 'drag',
      button: 0,
      downTime: 1,
      upTime: 4,
      completion: 'released',
      path: [
        { time: 1.0, x: 0.1, y: 0.1 },
        { time: 1.5, x: 0.25, y: 0.2 },
        { time: 2.2, x: 0.5, y: 0.4 },
        { time: 2.8, x: 0.7, y: 0.6 },
        { time: 3.5, x: 0.9, y: 0.8 },
        { time: 4.0, x: 1.0, y: 0.9 },
      ],
      gaps: [
        { start: 1.2, end: 1.4 },
        { start: 2.1, end: 2.6 },
        { start: 3.4, end: 3.8 },
      ],
    },
  };
  const markers = resolveReviewInteractions([dragMarker], {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'drag-speed' },
        timeDomain: 'result',
        start: 1,
        end: 4,
        enabled: true,
        sourceRange: { start: 1, end: 4 },
        visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
      },
    ],
  });
  const styles = patchReviewClicks([], ['drag-speed'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  const cues = scheduleReviewClicks(markers, styles, segments);
  expect(cues).toHaveLength(3);
  expect(cues.map((c) => [c.start, c.end])).toEqual([
    [1, 2],
    [2, 2.5],
    [2.5, 3.5],
  ]);
  // Slice 0 [1, 2] carries the first post-boundary point (2.2) for continuity.
  expect(cues[0]!.gesture!.path.map((p) => Number(p.time.toFixed(3)))).toEqual([1, 1.5, 2.2]);
  expect(cues[0]!.gesture!.gaps).toEqual([{ start: 1.2, end: 1.4 }]);
  // Slice 1 [2, 3] at 2x -> result [2, 2.5], carries before (1.5 -> 1.75) and after (3.5 -> 2.75).
  expect(cues[1]!.gesture!.path.map((p) => Number(p.time.toFixed(3)))).toEqual([
    1.75, 2.1, 2.4, 2.75,
  ]);
  expect(
    cues[1]!.gesture!.gaps!.map((g) => ({
      start: Number(g.start.toFixed(6)),
      end: Number(g.end.toFixed(6)),
    }))
  ).toEqual([{ start: 2.05, end: 2.3 }]);
  expect(evaluateReviewClicks(cues, 2.15)).toEqual([]);
  expect(evaluateReviewClicks(cues, 2.4)[0]?.point).toEqual({ x: 0.7, y: 0.6 });
  // Slice 2 [3, 4] -> result [2.5, 3.5], carries before (2.8 -> 2.3).
  expect(cues[2]!.gesture!.path.map((p) => Number(p.time.toFixed(3)))).toEqual([2.3, 3, 3.5]);
  expect(
    cues[2]!.gesture!.gaps!.map((g) => ({
      start: Number(g.start.toFixed(6)),
      end: Number(g.end.toFixed(6)),
    }))
  ).toEqual([{ start: 2.9, end: 3.3 }]);
});

it('handles out-of-order anchored drag paths, nested or out-of-order gaps, and cut-covered drags', () => {
  const segments = buildReviewTimeMap(8, [
    {
      id: 'fast',
      kind: 'speed',
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 2,
      audio: 'speed',
    },
    { id: 'cut', kind: 'cut', start: 5, end: 7, requestedStart: 5, requestedEnd: 7 },
  ]);
  const nonMonotonicDrag: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'drag-unordered' },
    eventType: 'DRAG',
    start: 1,
    end: 4,
    focusPoint: { x: 0.1, y: 0.1 },
    gesture: {
      id: 'drag-unordered',
      type: 'drag',
      button: 0,
      downTime: 1,
      upTime: 4,
      completion: 'released',
      path: [
        { time: 1.0, x: 0.1, y: 0.1 },
        { time: 2.8, x: 0.7, y: 0.6 },
        { time: 1.5, x: 0.25, y: 0.2 },
        { time: 2.2, x: 0.5, y: 0.4 },
        { time: 3.6, x: 0.9, y: 0.8 },
      ],
      gaps: [
        { start: 2.2, end: 2.8 },
        { start: 1.2, end: 1.4 },
      ],
    },
  };
  const nestedGapDrag: ReviewTelemetryMarker = {
    ...nonMonotonicDrag,
    ref: { kind: 'action', id: 'drag-nested-gap' },
    gesture: {
      ...nonMonotonicDrag.gesture!,
      id: 'drag-nested-gap',
      path: [
        { time: 1.0, x: 0.1, y: 0.1 },
        { time: 2.5, x: 0.5, y: 0.5 },
        { time: 3.5, x: 0.9, y: 0.9 },
      ],
      gaps: [
        { start: 2.1, end: 2.9 },
        { start: 2.2, end: 2.6 },
      ],
    },
  };
  const cutCoveredDrag: ReviewTelemetryMarker = {
    ...nonMonotonicDrag,
    ref: { kind: 'action', id: 'drag-cut' },
    start: 5.2,
    end: 6.8,
    gesture: {
      id: 'drag-cut',
      type: 'drag',
      button: 0,
      downTime: 5.2,
      upTime: 6.8,
      completion: 'released',
      path: [{ time: 5.5, x: 0.5, y: 0.5 }],
    },
  };
  const markers = resolveReviewInteractions([nonMonotonicDrag, nestedGapDrag, cutCoveredDrag], {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action', id: 'drag-unordered' },
        timeDomain: 'result',
        start: 1,
        end: 4,
        enabled: true,
        sourceRange: { start: 1, end: 4 },
        visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
      },
      {
        ref: { kind: 'action', id: 'drag-nested-gap' },
        timeDomain: 'result',
        start: 1,
        end: 4,
        enabled: true,
        sourceRange: { start: 1, end: 4 },
        visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
      },
      {
        ref: { kind: 'action', id: 'drag-cut' },
        timeDomain: 'result',
        start: 4,
        end: 4.5,
        enabled: true,
        sourceRange: { start: 5.2, end: 6.8 },
        visualAnchor: [{ start: 5.2, end: 6.8, offset: 0, rate: 1 }],
      },
    ],
  });
  const styles = patchReviewClicks([], ['drag-unordered', 'drag-nested-gap', 'drag-cut'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  const cues = scheduleReviewClicks(markers, styles, segments);
  const unorderedCues = cues.filter((c) => c.id === 'drag-unordered');
  expect(unorderedCues).toHaveLength(3);
  // Slice 0 [1, 2]: inRange [1.0, 1.5] plus first after-point (2.8); gap [1.2, 1.4].
  expect(unorderedCues[0]!.gesture!.path.map((p) => Number(p.time.toFixed(3)))).toEqual([
    1, 1.5, 2.8,
  ]);
  expect(unorderedCues[0]!.gesture!.gaps).toEqual([{ start: 1.2, end: 1.4 }]);
  // Slice 1 [2, 3] at 2x: last before-point (1.5 -> 1.75), inRange [2.8 -> 2.4, 2.2 -> 2.1], after (3.6 -> 2.8).
  expect(unorderedCues[1]!.gesture!.path.map((p) => Number(p.time.toFixed(3)))).toEqual([
    1.75, 2.4, 2.1, 2.8,
  ]);
  expect(
    unorderedCues[1]!.gesture!.gaps!.map((g) => ({
      start: Number(g.start.toFixed(6)),
      end: Number(g.end.toFixed(6)),
    }))
  ).toEqual([{ start: 2.1, end: 2.4 }]);
  // Nested gaps (curr.end < prev.end) fall back to linear scan and retain both overlapping intervals.
  const nestedSlice1 = cues.filter((c) => c.id === 'drag-nested-gap')[1]!;
  expect(
    nestedSlice1.gesture!.gaps!.map((g) => ({
      start: Number(g.start.toFixed(6)),
      end: Number(g.end.toFixed(6)),
    }))
  ).toEqual([
    { start: 2.05, end: 2.45 },
    { start: 2.1, end: 2.3 },
  ]);
  // Cut-covered anchored drag produces no cues.
  expect(cues.filter((c) => c.id === 'drag-cut')).toEqual([]);
});

it('schedules unanchored result-domain and speed-crossing source-domain drags with boundary continuity', () => {
  const segments = buildReviewTimeMap(6, [
    {
      id: 'fast',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const resultDrag: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'drag-result' },
    eventType: 'DRAG',
    timeDomain: 'result',
    start: 1,
    end: 6,
    focusPoint: { x: 0.2, y: 0.2 },
    gesture: {
      id: 'drag-result',
      type: 'drag',
      button: 0,
      downTime: 1,
      upTime: 6,
      completion: 'released',
      path: [
        { time: 1, x: 0.2, y: 0.2 },
        { time: 3, x: 0.6, y: 0.6 },
        { time: 5.5, x: 0.9, y: 0.9 },
      ],
      gaps: [
        { start: 0.2, end: 0.5 },
        { start: 2, end: 2.5 },
        { start: 4.5, end: 6 },
      ],
    },
  };
  const sourceDrag: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'drag-source' },
    eventType: 'DRAG',
    start: 1.5,
    end: 4.5,
    focusPoint: { x: 0.1, y: 0.1 },
    gesture: {
      id: 'drag-source',
      type: 'drag',
      button: 0,
      downTime: 1.5,
      upTime: 4.5,
      completion: 'released',
      path: [
        { time: 1.5, x: 0.1, y: 0.1 },
        { time: 2.5, x: 0.5, y: 0.5 },
        { time: 4.5, x: 0.9, y: 0.9 },
      ],
    },
  };
  const styles = patchReviewClicks([], ['drag-result', 'drag-source'], {
    effect: 'press',
    gestureAppearance: 'path',
  });
  const cues = scheduleReviewClicks([resultDrag, sourceDrag], styles, segments);
  const resultCues = cues.filter((c) => c.id === 'drag-result');
  expect(resultCues).toHaveLength(1);
  // Result end is 5s (2s + 1s + 2s), so cue end and final gap clamp to 5s and out-of-range point is dropped.
  expect(resultCues[0]).toMatchObject({ start: 1, end: 5, anchor: 1 });
  expect(resultCues[0]!.gesture!.path.map((p) => p.time)).toEqual([1, 3]);
  expect(resultCues[0]!.gesture!.gaps).toEqual([
    { start: 2, end: 2.5 },
    { start: 4.5, end: 5 },
  ]);
  const sourceCues = cues.filter((c) => c.id === 'drag-source');
  expect(sourceCues).toHaveLength(3);
  expect(sourceCues[0]!.gesture!.path.map((p) => p.time)).toEqual([1.5, 2.5]);
  expect(sourceCues[1]!.gesture!.path.map((p) => p.time)).toEqual([1.75, 2.25, 3.25]);
  expect(sourceCues[2]!.gesture!.path.map((p) => p.time)).toEqual([1.5, 3.5]);
});
