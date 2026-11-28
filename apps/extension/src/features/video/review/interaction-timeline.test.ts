import { expect, it } from 'vitest';
import {
  anchorReviewInteractionTimelineBounded,
  parseReviewInteractionTimeline,
  projectReviewInteractionTimeline,
  resolveReviewInteractions,
  reviewInteractionSourceQueries,
  reviewInteractionWorkFitsSegments,
  reviewMarkerVisualAnchor,
} from './interaction-timeline';
import { buildReviewTimeMap } from './timeline';

import type { ReviewAuthoredPress } from './interaction-types';
import type { ReviewTelemetryMarker } from './telemetry';

const press = (id: string, family: 'keyboard' | 'mouse'): ReviewAuthoredPress => ({
  id,
  family,
  start: 2,
  end: 3,
  label: family === 'keyboard' ? 'Cmd+K' : 'Click',
  ...(family === 'keyboard' ? { keys: ['Cmd', 'K'] } : {}),
  button: 0,
  x: 0.25,
  y: 0.75,
});

it('roundtrips authored keyboard and mouse data without changing capture facts', () => {
  const captured: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'captured' },
    eventType: 'CLICK',
    target: 'Captured',
    start: 1,
    end: 1.2,
  };
  const before = structuredClone(captured);
  const raw = { presses: [press('keys', 'keyboard'), press('mouse', 'mouse')], overrides: [] };
  const parsed = parseReviewInteractionTimeline(JSON.parse(JSON.stringify(raw)));
  expect(parsed).toEqual(raw);
  const result = resolveReviewInteractions([captured], parsed!);
  expect(result.map((m) => m.ref.id)).toEqual(['captured', 'keys', 'mouse']);
  expect(result.find((m) => m.ref.id === 'keys')).toMatchObject({
    eventType: 'KEY',
    target: 'Cmd+K',
    audio: { family: 'keyboard' },
  });
  expect(result.find((m) => m.ref.id === 'mouse')).toMatchObject({
    eventType: 'CLICK',
    focusPoint: { x: 0.25, y: 0.75 },
  });
  expect(captured).toEqual(before);
});

it.each([
  { presses: [press('same', 'mouse'), press('same', 'keyboard')], overrides: [] },
  { presses: [{ ...press('bad', 'mouse'), end: 2 }], overrides: [] },
  { presses: [{ ...press('bad', 'mouse'), x: Infinity }], overrides: [] },
  { presses: [{ ...press('bad', 'mouse'), y: -0.1 }], overrides: [] },
  { presses: [{ ...press('bad', 'keyboard'), keys: [''] }], overrides: [] },
  {
    presses: [],
    overrides: [{ ref: { kind: 'unknown', id: 'x' }, start: 0, end: 1, enabled: true }],
  },
])('rejects invalid authored input at admission: %j', (value) => {
  expect(parseReviewInteractionTimeline(value)).toBeNull();
});

it('uses per-lane visibility and the legacy actions fallback independently', () => {
  const timeline = { presses: [press('keys', 'keyboard'), press('mouse', 'mouse')], overrides: [] };
  expect(resolveReviewInteractions([], timeline, { keyboard: false }).map((m) => m.ref.id)).toEqual(
    ['mouse']
  );
  expect(
    resolveReviewInteractions([], timeline, { actions: false, keyboard: true }).map((m) => m.ref.id)
  ).toEqual(['keys']);
  expect(resolveReviewInteractions([], timeline, { actions: false })).toEqual([]);
});

it('retains copied source data once when archived capture facts are unavailable', () => {
  const source = press('retained', 'mouse');
  const timeline = {
    presses: [],
    overrides: [
      { ref: { kind: 'action' as const, id: source.id }, start: 8, end: 9, enabled: true, source },
    ],
  };
  const parsed = parseReviewInteractionTimeline(timeline)!;
  const markers = resolveReviewInteractions([], parsed);
  expect(markers).toHaveLength(1);
  expect(markers[0]).toMatchObject({ start: 8, end: 9, target: 'Click' });
  expect(resolveReviewInteractions(markers, parsed)).toHaveLength(1);
  expect(
    resolveReviewInteractions([], {
      ...parsed,
      overrides: [{ ...parsed.overrides[0]!, enabled: false }],
    })
  ).toEqual([]);
});

it('remaps gesture timing with authored duration and leaves the original unchanged', () => {
  const captured: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'gesture' },
    eventType: 'CLICK',
    target: 'Click',
    start: 2,
    end: 4,
    gesture: {
      id: 'gesture',
      type: 'click',
      button: 0,
      completion: 'complete',
      downTime: 2,
      upTime: 3,
      observedEndTime: 4,
    },
  };
  const result = resolveReviewInteractions([captured], {
    presses: [],
    overrides: [{ ref: captured.ref, start: 10, end: 14, enabled: true }],
  });
  expect(result[0]).toMatchObject({
    start: 10,
    end: 14,
    gesture: { downTime: 10, upTime: 12, observedEndTime: 14 },
  });
  expect(captured.gesture?.upTime).toBe(3);
});

it('retimes decoded legacy keyboard attacks in seconds through the real sound planner', async () => {
  const { encodeRecordingKeyboardRhythm } = await import('../project/keyboard-rhythm');
  const { buildReviewActionAudioPlan, iterateReviewActionAudioCues } =
    await import('./action-audio');
  const { buildReviewTimeMap } = await import('./timeline');
  const original: ReviewTelemetryMarker = {
    ref: { kind: 'signal', id: 'typing' },
    eventType: 'typing',
    start: 1,
    end: 2,
    audio: { family: 'typing' },
    keyboardRhythm: [encodeRecordingKeyboardRhythm('rhythm', [1, 1.5])],
  };
  const before = structuredClone(original);
  for (const [end, expected] of [
    [3, [2, 2.5]],
    [4, [2, 3]],
  ] as const) {
    const markers = resolveReviewInteractions([original], {
      presses: [],
      overrides: [{ ref: original.ref, start: 2, end, enabled: true }],
    });
    const plan = buildReviewActionAudioPlan({
      markers,
      settings: [
        {
          ref: { kind: 'signal', id: 'typing' },
          enabled: true,
          presetId: 'typing-recorded-v2',
          includeRepeats: true,
          volume: 0.5,
          offset: 0,
        },
      ],
      segments: buildReviewTimeMap(6, []),
      applied: true,
    });
    const cues = [...iterateReviewActionAudioCues(plan, { start: 0, end: 6 })].flat();
    expect(cues.map((cue) => cue.start)).toEqual(expected);
  }
  expect(original).toEqual(before);
});

it('retains bounded original lookup ranges and rejects malformed ranges at admission', () => {
  const raw = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'signal', id: 'typing' },
        start: 10,
        end: 11,
        enabled: true,
        sourceRange: { start: 1, end: 2 },
      },
    ],
  };
  expect(parseReviewInteractionTimeline(raw)).toEqual(raw);
  for (const sourceRange of [
    { start: -1, end: 2 },
    { start: 3, end: 2 },
    { start: NaN, end: 2 },
    { start: 1 },
  ])
    expect(
      parseReviewInteractionTimeline({ ...raw, overrides: [{ ...raw.overrides[0], sourceRange }] })
    ).toBeNull();
});

it('maps only the intersecting destination interval back to original archive time', () => {
  const timeline = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'signal' as const, id: 'typing' },
        start: 100,
        end: 120,
        enabled: true,
        sourceRange: { start: 10, end: 20 },
      },
    ],
  };
  expect(reviewInteractionSourceQueries(timeline, { start: 105, end: 110 })).toEqual([
    { ref: timeline.overrides[0]!.ref, range: { start: 12.5, end: 15 } },
  ]);
  expect(reviewInteractionSourceQueries(timeline, { start: 0, end: 10 })).toEqual([]);
  timeline.overrides[0]!.enabled = false;
  expect(reviewInteractionSourceQueries(timeline, { start: 105, end: 110 })).toEqual([]);
  expect(reviewInteractionSourceQueries(undefined, { start: 0, end: 10 })).toEqual([]);
});

it('validates visualAnchor on result-clock presses/overrides and rejects malformed or source-clock', () => {
  const validPress = {
    ...press('k1', 'keyboard'),
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 2, end: 3, offset: 0, rate: 1 }],
  };
  const validOverride = {
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 4, end: 5, offset: 0, rate: 1 }],
    ref: { kind: 'action' as const, id: 'click-1' },
    start: 4,
    end: 5,
    enabled: true,
    sourceRange: { start: 1, end: 2 },
  };
  // Default parser refuses visualAnchor unless explicitly opted in (Montage v54-v56 fence).
  expect(parseReviewInteractionTimeline({ presses: [validPress], overrides: [] })).toBeNull();
  expect(parseReviewInteractionTimeline({ presses: [], overrides: [validOverride] })).toBeNull();
  expect(
    parseReviewInteractionTimeline(
      { presses: [validPress], overrides: [validOverride] },
      { allowVisualAnchors: true }
    )
  ).toEqual({ presses: [validPress], overrides: [validOverride] });
  // Reject visualAnchor without timeDomain: 'result' even when opted in
  expect(
    parseReviewInteractionTimeline(
      {
        presses: [{ ...press('k1', 'keyboard'), visualAnchor: validPress.visualAnchor }],
        overrides: [],
      },
      { allowVisualAnchors: true }
    )
  ).toBeNull();
  expect(
    parseReviewInteractionTimeline(
      {
        presses: [],
        overrides: [
          {
            ref: { kind: 'action', id: 'click-1' },
            start: 4,
            end: 5,
            enabled: true,
            visualAnchor: validOverride.visualAnchor,
          },
        ],
      },
      { allowVisualAnchors: true }
    )
  ).toBeNull();
  // Reject non-canonical (overlapping/backwards) visualAnchor spans
  expect(
    parseReviewInteractionTimeline(
      {
        presses: [
          {
            ...validPress,
            start: 2,
            end: 5,
            visualAnchor: [
              { start: 3, end: 4, offset: 0, rate: 1 },
              { start: 3.5, end: 4.5, offset: 1, rate: 1 },
            ],
          },
        ],
        overrides: [],
      },
      { allowVisualAnchors: true }
    )
  ).toBeNull();
  // Reject visualAnchor on override.source
  expect(
    parseReviewInteractionTimeline(
      {
        presses: [],
        overrides: [{ ...validOverride, ref: { kind: 'action', id: 'k1' }, source: validPress }],
      },
      { allowVisualAnchors: true }
    )
  ).toBeNull();
});

it('bounds projected slices and segment-walk steps over the effective active record set', () => {
  const segments = buildReviewTimeMap(10, [
    { id: 'c1', kind: 'cut', start: 3, end: 5, requestedStart: 3, requestedEnd: 5 },
  ]); // 3 segments total: keep [0,3], cut [3,5], keep [5,10] (2 kept segments)
  const anchoredPress = (id: string, start: number, end: number) => ({
    ...press(id, 'keyboard'),
    timeDomain: 'result' as const,
    start,
    end,
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
  });
  const threeSpanning = {
    presses: [anchoredPress('p1', 0, 10), anchoredPress('p2', 0, 10), anchoredPress('p3', 0, 10)],
    overrides: [],
  };
  // 3 active presses x 2 kept segments = 6 projected slices; 3 x 3 = 9 walk steps.
  expect(
    reviewInteractionWorkFitsSegments(threeSpanning, segments, {
      maxProjectedSlices: 6,
      maxWorkSteps: 9,
    })
  ).toBe(true);
  expect(
    reviewInteractionWorkFitsSegments(threeSpanning, segments, {
      maxProjectedSlices: 5,
      maxWorkSteps: 9,
    })
  ).toBe(false);
  // Zero-emitted-slices walk guard: 4 cut-covered presses x 3 segments = 12 walk steps, 0 slices.
  const fourCutCovered = {
    presses: [
      anchoredPress('c1', 3.1, 3.2),
      anchoredPress('c2', 3.3, 3.4),
      anchoredPress('c3', 3.5, 3.6),
      anchoredPress('c4', 3.7, 3.8),
    ],
    overrides: [],
  };
  expect(
    reviewInteractionWorkFitsSegments(fourCutCovered, segments, {
      maxProjectedSlices: 100,
      maxWorkSteps: 12,
    })
  ).toBe(true);
  expect(
    reviewInteractionWorkFitsSegments(fourCutCovered, segments, {
      maxProjectedSlices: 100,
      maxWorkSteps: 11,
    })
  ).toBe(false);
  // Disabled override excludes superseded press; legacy unanchored timeline always passes.
  expect(
    reviewInteractionWorkFitsSegments(
      {
        presses: threeSpanning.presses,
        overrides: [{ ref: { kind: 'action', id: 'p3' }, start: 0, end: 1, enabled: false }],
      },
      segments,
      { maxProjectedSlices: 4, maxWorkSteps: 6 }
    )
  ).toBe(true);
  expect(
    reviewInteractionWorkFitsSegments(
      { presses: [press('legacy', 'mouse')], overrides: [] },
      segments,
      { maxProjectedSlices: 0, maxWorkSteps: 0 }
    )
  ).toBe(true);
});

it('enforces bounded cut-aware anchor work before allocating anchors and projects retained slices cleanly', () => {
  const segments = buildReviewTimeMap(12, [
    { id: 'c1', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  const timeline = {
    presses: [
      { ...press('inside', 'keyboard'), timeDomain: 'result' as const, start: 2.4, end: 2.6 },
      { ...press('across', 'keyboard'), timeDomain: 'result' as const, start: 4.7, end: 5.6 },
      { ...press('after', 'mouse'), timeDomain: 'result' as const, start: 8.2, end: 9.0 },
    ],
    overrides: [
      {
        timeDomain: 'result' as const,
        ref: { kind: 'action' as const, id: 'click-1' },
        start: 3.4,
        end: 3.6,
        enabled: true,
        sourceRange: { start: 1, end: 1.2 },
      },
    ],
  };
  const before = structuredClone(timeline);
  const identitySegments = buildReviewTimeMap(12, []);
  // Work-step budget exceeded fails atomically before allocating anchors.
  expect(
    anchorReviewInteractionTimelineBounded(timeline, identitySegments, 12, 16_384, 3)
  ).toBeNull();
  // Span budget exceeded fails atomically.
  expect(anchorReviewInteractionTimelineBounded(timeline, identitySegments, 12, 2, 100)).toBeNull();
  expect(timeline).toEqual(before);

  const anchored = anchorReviewInteractionTimelineBounded(timeline, identitySegments, 12)!;
  expect(anchored.presses.every((item) => item.visualAnchor?.length === 1)).toBe(true);
  expect(anchored.overrides[0]!.visualAnchor).toEqual([
    { start: 3.4, end: 3.6, offset: 0, rate: 1 },
  ]);

  // Markers carry visualAnchor via WeakMap without widening ReviewTelemetryMarker wire fields.
  const markers = resolveReviewInteractions([], anchored);
  expect(reviewMarkerVisualAnchor(markers.find((m) => m.ref.id === 'after')!)).toEqual([
    { start: 8.2, end: 9.0, offset: 0, rate: 1 },
  ]);

  // Portable projection omits cut-covered press, keeps lossless source-clock bounds, and disables cut-covered override.
  const projected = projectReviewInteractionTimeline(anchored, segments)!;
  expect(
    projected.presses.map((p) => [p.id, Number(p.start.toFixed(3)), Number(p.end.toFixed(3))])
  ).toEqual([
    ['across', 4.7, 5.6],
    ['after', 8.2, 9],
  ]);
  expect(projected.presses.every((p) => p.timeDomain === undefined)).toBe(true);
  expect(projected.presses.every((p) => p.visualAnchor === undefined)).toBe(true);
  expect(projected.overrides).toMatchObject([
    { ref: { kind: 'action', id: 'click-1' }, enabled: false },
  ]);
  expect(projected.overrides[0]!.visualAnchor).toBeUndefined();

  // Inverse source query uses visualAnchor source bounds.
  expect(reviewInteractionSourceQueries(anchored, { start: 3.4, end: 3.5 })).toEqual([
    { ref: { kind: 'action', id: 'click-1' }, range: { start: 1, end: 1.1 } },
  ]);
});

it('preserves cut-covered authored press identity under override and maps freeze source queries', () => {
  const segments = buildReviewTimeMap(12, [
    { id: 'c1', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
  ]);
  const timeline = {
    presses: [
      {
        ...press('moved-key', 'keyboard'),
        timeDomain: 'result' as const,
        start: 2.4,
        end: 2.6,
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
      },
    ],
    overrides: [
      {
        ref: { kind: 'action' as const, id: 'moved-key' },
        timeDomain: 'result' as const,
        start: 8.2,
        end: 8.4,
        enabled: true,
        visualAnchor: [{ start: 8.2, end: 8.4, offset: 0, rate: 1 }],
      },
    ],
  };
  const projected = projectReviewInteractionTimeline(timeline, segments);
  expect(projected).not.toBeNull();
  expect(projected!.presses).toHaveLength(1);
  expect(projected!.presses[0]).toMatchObject({
    id: 'moved-key',
    label: 'Cmd+K',
    keys: ['Cmd', 'K'],
    start: 8.2,
    end: 8.4,
  });
  expect(projected!.presses[0]!.timeDomain).toBeUndefined();
  expect(projected!.presses[0]!.visualAnchor).toBeUndefined();
  expect(projected!.overrides).toEqual([]);

  // Contiguous offset-0 freeze-hosted anchor emits result-clock; head-cut freeze anchor returns null.
  const freezeSegments = buildReviewTimeMap(12, [
    {
      id: 'f1',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 3,
      frameTime: 2.98,
      frameDuration: 0.04,
    },
  ]);
  const freezePressProjected = projectReviewInteractionTimeline(
    {
      presses: [
        {
          ...press('in-freeze', 'mouse'),
          timeDomain: 'result',
          start: 4,
          end: 4.5,
          visualAnchor: [{ freezeId: 'f1', sourceTime: 3, start: 1, end: 1.5, offset: 0, rate: 1 }],
        },
      ],
      overrides: [],
    },
    freezeSegments
  );
  expect(freezePressProjected?.presses[0]).toMatchObject({
    id: 'in-freeze',
    timeDomain: 'result',
    start: 4,
    end: 4.5,
  });
  // Head-cut freeze anchor (offset > 0) cannot be represented losslessly in v56 -> returns null.
  expect(
    projectReviewInteractionTimeline(
      {
        presses: [
          {
            ...press('head-cut-freeze', 'mouse'),
            timeDomain: 'result',
            start: 4,
            end: 4.5,
            visualAnchor: [
              { freezeId: 'f1', sourceTime: 3, start: 1, end: 1.5, offset: 0.2, rate: 1 },
            ],
          },
        ],
        overrides: [],
      },
      freezeSegments
    )
  ).toBeNull();

  // Freeze-hosted override inverse source query resolves when destination covers span.sourceTime.
  const freezeOverrideTimeline = {
    presses: [],
    overrides: [
      {
        ref: { kind: 'action' as const, id: 'click-freeze' },
        timeDomain: 'result' as const,
        start: 4,
        end: 4.5,
        enabled: true,
        sourceRange: { start: 1, end: 1.5 },
        visualAnchor: [{ freezeId: 'f1', sourceTime: 3, start: 1, end: 1.5, offset: 0, rate: 1 }],
      },
    ],
  };
  expect(reviewInteractionSourceQueries(freezeOverrideTimeline, { start: 3, end: 3 })).toEqual([
    { ref: { kind: 'action', id: 'click-freeze' }, range: { start: 1, end: 1.5 } },
  ]);
});

it(
  'bounds non-monotonic traversal work, cut-segment scan cost, and shared budgets ' +
    'without denying valid sparse timelines',
  () => {
    const timeline = {
      presses: [
        {
          ...press('p-16-spans', 'mouse'),
          timeDomain: 'result' as const,
          start: 0,
          end: 100,
          visualAnchor: Array.from({ length: 16 }, (_, i) => ({
            start: i * 4,
            end: i * 4 + 1,
            offset: i,
            rate: 1,
          })),
        },
      ],
      overrides: [],
    };
    const nonMonotonicSegments = Array.from({ length: 10 }, (_, i) => ({
      sourceStart: i % 2 === 0 ? 70 : 68,
      sourceEnd: i % 2 === 0 ? 71 : 69,
      resultStart: i,
      resultEnd: i + 1,
      kind: 'keep' as const,
      rate: 1,
    }));
    // Tight budget refuses non-monotonic binary-search work (~10 * 5 = 50 steps > 20).
    expect(
      reviewInteractionWorkFitsSegments(timeline, nonMonotonicSegments, {
        maxProjectedSlices: 100,
        maxWorkSteps: 20,
      })
    ).toBe(false);
    // Valid sparse non-monotonic timeline is admitted within a reasonable budget.
    expect(
      reviewInteractionWorkFitsSegments(timeline, nonMonotonicSegments, {
        maxProjectedSlices: 100,
        maxWorkSteps: 80,
      })
    ).toBe(true);
    // Shared mutable budget decrements across calls and refuses once exhausted.
    const budget = { remainingWorkSteps: 80, remainingProjectedSlices: 100 };
    expect(reviewInteractionWorkFitsSegments(timeline, nonMonotonicSegments, { budget })).toBe(
      true
    );
    expect(budget.remainingWorkSteps).toBeLessThan(80);
    expect(reviewInteractionWorkFitsSegments(timeline, nonMonotonicSegments, { budget })).toBe(
      false
    );

    // Gallery cut-time anchoring charges cut-segment scan cost while admitting valid sparse input.
    const unanchored = {
      presses: [{ ...press('p1', 'mouse'), timeDomain: 'result' as const, start: 0.5, end: 1.5 }],
      overrides: [],
    };
    const cutHeavySegments = [
      {
        sourceStart: 0,
        sourceEnd: 2,
        resultStart: 0,
        resultEnd: 2,
        kind: 'keep' as const,
        rate: 1,
      },
      ...Array.from({ length: 10 }, (_, i) => ({
        sourceStart: 2 + i,
        sourceEnd: 3 + i,
        resultStart: 2,
        resultEnd: 2,
        kind: 'cut' as const,
        rate: i % 2 === 0 ? 2 : 1,
      })),
      {
        sourceStart: 12,
        sourceEnd: 14,
        resultStart: 2,
        resultEnd: 4,
        kind: 'keep' as const,
        rate: 1,
      },
    ];
    expect(
      anchorReviewInteractionTimelineBounded(unanchored, cutHeavySegments, 14, 100, 5)
    ).toBeNull();
    expect(
      anchorReviewInteractionTimelineBounded(unanchored, cutHeavySegments, 14, 100, 20)
    ).not.toBeNull();
  }
);

it('matches override references by logical kind and id regardless of object property order', () => {
  const captured: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: 'click-1' },
    eventType: 'CLICK',
    target: 'Click',
    start: 1,
    end: 1.2,
  };
  const reversedClickRef = JSON.parse('{"id":"click-1","kind":"action"}') as {
    kind: 'action';
    id: string;
  };
  const reversedPressRef = JSON.parse('{"id":"press-1","kind":"action"}') as {
    kind: 'action';
    id: string;
  };
  const disabledTimeline = {
    presses: [press('press-1', 'keyboard')],
    overrides: [
      {
        ref: reversedClickRef,
        timeDomain: 'result' as const,
        start: 1,
        end: 1.2,
        enabled: false,
        visualAnchor: [{ start: 1, end: 1.2, offset: 0, rate: 1 }],
      },
      {
        ref: reversedPressRef,
        timeDomain: 'result' as const,
        start: 2,
        end: 3,
        enabled: false,
        visualAnchor: [{ start: 2, end: 3, offset: 0, rate: 1 }],
      },
    ],
  };
  expect(resolveReviewInteractions([captured], disabledTimeline)).toEqual([]);

  const enabledTimeline = {
    presses: [],
    overrides: [
      {
        ref: reversedClickRef,
        start: 4,
        end: 4.5,
        enabled: true,
        source: press('click-1', 'mouse'),
      },
    ],
  };
  const resolved = resolveReviewInteractions([captured], enabledTimeline);
  expect(resolved).toHaveLength(1);
  expect(resolved[0]).toMatchObject({ start: 4, end: 4.5, ref: { kind: 'action', id: 'click-1' } });
});
