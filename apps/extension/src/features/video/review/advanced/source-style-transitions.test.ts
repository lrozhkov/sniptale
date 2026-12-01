import { describe, expect, it } from 'vitest';
import { createGlTransitionSelection, GL_TRANSITIONS } from '../../project/transition/gl-catalog';
import { buildReviewTimeMap, createReviewDisplayMap } from '../timeline';
import type { ReviewSpeedRate } from '../speed';
import type { ReviewEdit } from '../types';
import { anchorReviewVisualDisplay } from '../visual-anchor';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
  SOURCE_STYLE_EDGE_EPSILON,
} from './source-style';
import {
  MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION,
  parseQuickEditSourceStyleTransition,
  planQuickEditSourceStyleTransitions,
  resolveQuickEditSourceStyleTransitionAtTime,
  resolveQuickEditSourceStyleTransitionWindowAtTime,
} from './source-style-transitions';
import type { QuickEditBackgroundSettings, QuickEditSourceStyle } from './types';

const solid = (color: string): QuickEditBackgroundSettings => ({
  enabled: true,
  type: 'solid',
  color,
  layout: { padding: 24, cornerRadius: 12 },
});

const cut = (id: string, start: number, end: number): ReviewEdit => ({
  id,
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});

const speed = (id: string, start: number, end: number, rate: ReviewSpeedRate): ReviewEdit => ({
  id,
  kind: 'speed',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
  rate,
  audio: 'speed',
});

const freeze = (id: string, at: number, duration: number): ReviewEdit => ({
  id,
  kind: 'freeze',
  start: at,
  end: at,
  requestedStart: at,
  requestedEnd: at,
  duration,
  frameTime: Math.max(0, at - 0.05),
  frameDuration: 0.05,
});

describe('parseQuickEditSourceStyleTransition', () => {
  const glSelection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;

  it('parses canonical dissolve, fade-black, and GL transition settings', () => {
    expect(parseQuickEditSourceStyleTransition({ type: 'dissolve', duration: 0.5 })).toEqual({
      type: 'dissolve',
      duration: 0.5,
    });
    expect(
      parseQuickEditSourceStyleTransition({
        type: 'fade-black',
        duration: MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION,
        color: '#112233ff',
      })
    ).toEqual({
      type: 'fade-black',
      duration: 60,
      color: '#112233ff',
    });
    expect(
      parseQuickEditSourceStyleTransition({
        type: 'gl',
        duration: 1.25,
        selection: glSelection,
        easing: 'EASE_IN_OUT',
      })
    ).toEqual({
      type: 'gl',
      duration: 1.25,
      selection: glSelection,
      easing: 'EASE_IN_OUT',
    });
  });

  it('rejects out-of-range durations, unknown keys, join fields, and invalid color/GL settings', () => {
    for (const invalid of [
      null,
      undefined,
      'dissolve',
      { type: 'dissolve', duration: 0 },
      { type: 'dissolve', duration: -1 },
      { type: 'dissolve', duration: 60.001 },
      { type: 'dissolve', duration: Number.NaN },
      { type: 'dissolve', duration: Number.POSITIVE_INFINITY },
      { type: 'dissolve', duration: 1, before: 0.5 },
      { type: 'dissolve', duration: 1, after: 0.5 },
      { type: 'dissolve', duration: 1, unknown: true },
      { type: 'fade-black', duration: 1, color: '#123' },
      { type: 'fade-black', duration: 1, color: '#11223380' },
      { type: 'gl', duration: 1, selection: glSelection, easing: 'EASE_IN' },
      { type: 'gl', duration: 1, selection: glSelection, easing: 'LINEAR', color: '#000000' },
      {
        type: 'gl',
        duration: 1,
        selection: { ...glSelection, name: 'unknown_shader' },
        easing: 'LINEAR',
      },
    ]) {
      expect(parseQuickEditSourceStyleTransition(invalid)).toBeNull();
    }
  });
});

describe('source-style transition planning and evaluation', () => {
  const glSelection = createGlTransitionSelection(GL_TRANSITIONS[0]!.name)!;
  const base = { background: solid('#000000ff') };

  it('returns empty frozen windows when no style has transitions and caches by slices identity', () => {
    const display = createReviewDisplayMap(10, []);
    const style = createQuickEditSourceStyle({
      id: 'plain',
      placement: anchorReviewVisualDisplay({ start: 1, end: 5 }, display),
      appearance: { background: solid('#111111ff') },
    })!;
    const slices = projectQuickEditSourceStyles([style], buildReviewTimeMap(10, []), base);
    const windowsA = planQuickEditSourceStyleTransitions(slices);
    const windowsB = planQuickEditSourceStyleTransitions(slices);
    expect(windowsA).toEqual([]);
    expect(windowsB).toBe(windowsA);
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, 1)).toBeNull();
  });

  it('evaluates dissolve, fade-black midpoint switch, and GL EASE_IN_OUT with half-open bounds', () => {
    const display = createReviewDisplayMap(12, []);
    const styleA = createQuickEditSourceStyle({
      id: 'fade-style',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, display),
      appearance: { background: solid('#224466ff') },
      enter: { type: 'fade-black', duration: 1, color: '#050505ff' },
      exit: {
        type: 'gl',
        duration: 2,
        selection: glSelection,
        easing: 'EASE_IN_OUT',
      },
    })!;
    const slices = projectQuickEditSourceStyles([styleA], buildReviewTimeMap(12, []), base);
    const windows = planQuickEditSourceStyleTransitions(slices);
    expect(windows).toHaveLength(2);
    expect(planQuickEditSourceStyleTransitions(slices)).toBe(windows);

    // Enter window [2, 3): base (null) -> styleA.
    expect(windows[0]).toMatchObject({
      styleId: 'fade-style',
      edge: 'enter',
      start: 2,
      end: 3,
      duration: 1,
      fromSlice: null,
      toSlice: slices[0],
    });
    const enterStart = resolveQuickEditSourceStyleTransitionAtTime(slices, 2)!;
    expect(enterStart.progress).toBeCloseTo(0, 10);
    expect(enterStart.beforeMidpoint).toBe(true);
    expect(enterStart.fadeOpacity).toBeCloseTo(0, 10);

    const enterQuarter = resolveQuickEditSourceStyleTransitionAtTime(slices, 2.25)!;
    expect(enterQuarter.beforeMidpoint).toBe(true);
    expect(enterQuarter.fadeOpacity).toBeCloseTo(0.5, 10);

    const enterMid = resolveQuickEditSourceStyleTransitionAtTime(slices, 2.5)!;
    expect(enterMid.progress).toBeCloseTo(0.5, 10);
    expect(enterMid.beforeMidpoint).toBe(false);
    expect(enterMid.fadeOpacity).toBeCloseTo(1, 10);

    const enterThreeQuarters = resolveQuickEditSourceStyleTransitionAtTime(slices, 2.75)!;
    expect(enterThreeQuarters.beforeMidpoint).toBe(false);
    expect(enterThreeQuarters.fadeOpacity).toBeCloseTo(0.5, 10);

    // Half-open end: at 3.0 enter is finished; steady state until exit at 4.0.
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, 3)).toBeNull();
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, 3.5)).toBeNull();

    // Exit window [4, 6): styleA -> base (null) with GL EASE_IN_OUT.
    expect(windows[1]).toMatchObject({
      styleId: 'fade-style',
      edge: 'exit',
      start: 4,
      end: 6,
      duration: 2,
      fromSlice: slices[0],
      toSlice: null,
    });
    const exitQuarter = resolveQuickEditSourceStyleTransitionAtTime(slices, 4.5)!;
    expect(exitQuarter.progress).toBeCloseTo(0.0625, 10);
    const exitMid = resolveQuickEditSourceStyleTransitionAtTime(slices, 5)!;
    expect(exitMid.progress).toBeCloseTo(0.5, 10);
    const exitThreeQuarters = resolveQuickEditSourceStyleTransitionAtTime(slices, 5.5)!;
    expect(exitThreeQuarters.progress).toBeCloseTo(0.9375, 10);
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, 6)).toBeNull();
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, Number.NaN)).toBeNull();
  });

  it('coalesces speed edits, internal cuts, and inherited freezes without restarting transitions', () => {
    const baseDisplay = createReviewDisplayMap(12, []);
    const spanning = createQuickEditSourceStyle({
      id: 'spanning',
      placement: anchorReviewVisualDisplay({ start: 1, end: 11 }, baseDisplay),
      appearance: { background: solid('#114488ff') },
      enter: { type: 'dissolve', duration: 0.5 },
      exit: { type: 'dissolve', duration: 0.5 },
    })!;

    // Speed, Cut, and Freeze add seams at result times 2, 4, 6, and 8.
    // The Style remains continuous from result time 1 to 10.
    const segments = buildReviewTimeMap(12, [
      speed('s1', 2, 4, 2),
      cut('c1', 5, 7),
      freeze('f1', 9, 2),
    ]);
    const slices = projectQuickEditSourceStyles([spanning], segments, base);
    expect(slices.length).toBeGreaterThan(3);

    const windows = planQuickEditSourceStyleTransitions(slices);
    expect(windows.map(({ edge, start, end }) => ({ edge, start, end }))).toEqual([
      { edge: 'enter', start: 1, end: 1.5 },
      { edge: 'exit', start: 9.5, end: 10 },
    ]);
    // Interior speed seam (2), cut seam (4), and freeze seams (6, 8) have no transitions.
    for (const seam of [2, 3, 4, 6, 8]) {
      expect(resolveQuickEditSourceStyleTransitionWindowAtTime(slices, seam)).toBeNull();
    }
  });

  it('gives explicit freeze-only styles and true output gaps their own edge windows', () => {
    const baseDisplay = createReviewDisplayMap(10, []);
    const freezeEdit = freeze('f1', 4, 2);
    const freezeDisplay = createReviewDisplayMap(10, [freezeEdit]);
    const withFreeze = buildReviewTimeMap(10, [freezeEdit]);

    const spanning = createQuickEditSourceStyle({
      id: 'spanning',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, baseDisplay),
      appearance: { background: solid('#1111ffff') },
      enter: { type: 'dissolve', duration: 0.5 },
      exit: { type: 'dissolve', duration: 0.5 },
    })!;
    const holdOnly = createQuickEditSourceStyle({
      id: 'hold-only',
      placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, freezeDisplay),
      appearance: { background: solid('#ff2222ff') },
      enter: { type: 'dissolve', duration: 0.25 },
      exit: { type: 'dissolve', duration: 0.25 },
    })!;

    // Result runs:
    //   spanning: [2, 4.5) (enter 0.5, exit 0.5)
    //   hold-only: [4.5, 5.5) (enter 0.25, exit 0.25)
    //   spanning: [5.5, 8) (enter 0.5, exit 0.5)
    // Both sides have edges enabled around 4.5 and 5.5 -> each transitions to/from base (null).
    const slices = projectQuickEditSourceStyles([spanning, holdOnly], withFreeze, base);
    const windows = planQuickEditSourceStyleTransitions(slices);
    expect(
      windows.map(({ styleId, edge, start, end, fromSlice, toSlice }) => ({
        styleId,
        edge,
        start,
        end,
        from: fromSlice?.styleId ?? null,
        to: toSlice?.styleId ?? null,
      }))
    ).toEqual([
      { styleId: 'spanning', edge: 'enter', start: 2, end: 2.5, from: null, to: 'spanning' },
      { styleId: 'spanning', edge: 'exit', start: 4, end: 4.5, from: 'spanning', to: null },
      { styleId: 'hold-only', edge: 'enter', start: 4.5, end: 4.75, from: null, to: 'hold-only' },
      { styleId: 'hold-only', edge: 'exit', start: 5.25, end: 5.5, from: 'hold-only', to: null },
      { styleId: 'spanning', edge: 'enter', start: 5.5, end: 6, from: null, to: 'spanning' },
      { styleId: 'spanning', edge: 'exit', start: 7.5, end: 8, from: 'spanning', to: null },
    ]);

    // True output gap: same style has an explicit anchor on [4.5, 5.5) leaving [4, 4.5) and [5.5, 6) unstyled.
    const gapped: QuickEditSourceStyle = {
      id: 'gapped',
      start: 2,
      end: 8,
      visualAnchor: [
        { start: 2, end: 4, offset: 0, rate: 1 },
        { start: 0.5, end: 1.5, offset: 2, rate: 1, freezeId: 'f1', sourceTime: 4 },
        { start: 4, end: 6, offset: 3, rate: 1 },
      ],
      background: solid('#00aa88ff'),
      enter: { type: 'dissolve', duration: 0.2 },
      exit: { type: 'dissolve', duration: 0.2 },
    };
    const gappedSlices = projectQuickEditSourceStyles([gapped], withFreeze, base);
    const gappedWindows = planQuickEditSourceStyleTransitions(gappedSlices);
    expect(gappedWindows.map(({ edge, start, end }) => ({ edge, start, end }))).toEqual([
      { edge: 'enter', start: 2, end: 2.2 },
      { edge: 'exit', start: 3.8, end: 4 },
      { edge: 'enter', start: 4.5, end: 4.7 },
      { edge: 'exit', start: 5.3, end: 5.5 },
      { edge: 'enter', start: 6, end: 6.2 },
      { edge: 'exit', start: 7.8, end: 8 },
    ]);
  });

  it('fits authored Enter/Exit durations proportionally into short visible runs', () => {
    const display = createReviewDisplayMap(10, []);
    // Authored [2, 5) clipped by cut [3, 5) -> visible run [2, 3) (duration 1s).
    const clipped = createQuickEditSourceStyle({
      id: 'short-run',
      placement: anchorReviewVisualDisplay({ start: 2, end: 5 }, display),
      appearance: { background: solid('#335577ff') },
      enter: { type: 'dissolve', duration: 1 },
      exit: { type: 'dissolve', duration: 3 },
    })!;
    const slices = projectQuickEditSourceStyles(
      [clipped],
      buildReviewTimeMap(10, [cut('c', 3, 5)]),
      base
    );
    const windows = planQuickEditSourceStyleTransitions(slices);
    expect(windows).toHaveLength(2);
    // 1:3 ratio fitted into 1.0s -> enter [2, 2.25), exit [2.25, 3).
    expect(windows[0]!.start).toBeCloseTo(2, 10);
    expect(windows[0]!.end).toBeCloseTo(2.25, 10);
    expect(windows[1]!.start).toBe(windows[0]!.end);
    expect(windows[1]!.end).toBeCloseTo(3, 10);
    expect(resolveQuickEditSourceStyleTransitionAtTime(slices, 2.25)?.window.edge).toBe('exit');
  });

  it('handles touching adjacent styles for lone exit, lone enter, dual edges, and sub-epsilon jitter', () => {
    const display = createReviewDisplayMap(10, []);
    const segments = buildReviewTimeMap(10, []);
    const placementA = anchorReviewVisualDisplay({ start: 1, end: 4 }, display);
    const placementB = anchorReviewVisualDisplay({ start: 4, end: 7 }, display);

    // 1. Only A has exit -> blends A -> B.
    const aExitOnly = createQuickEditSourceStyle({
      id: 'a',
      placement: placementA,
      appearance: { background: solid('#111111ff') },
      exit: { type: 'dissolve', duration: 0.5 },
    })!;
    const bPlain = createQuickEditSourceStyle({
      id: 'b',
      placement: placementB,
      appearance: { background: solid('#222222ff') },
    })!;
    const slices1 = projectQuickEditSourceStyles([aExitOnly, bPlain], segments, base);
    const windows1 = planQuickEditSourceStyleTransitions(slices1);
    expect(windows1).toHaveLength(1);
    expect(windows1[0]).toMatchObject({
      styleId: 'a',
      edge: 'exit',
      start: 3.5,
      end: 4,
      fromSlice: slices1[0],
      toSlice: slices1[1],
    });

    // 2. Only B has enter -> blends A -> B.
    const aPlain = createQuickEditSourceStyle({
      id: 'a',
      placement: placementA,
      appearance: { background: solid('#111111ff') },
    })!;
    const bEnterOnly = createQuickEditSourceStyle({
      id: 'b',
      placement: placementB,
      appearance: { background: solid('#222222ff') },
      enter: { type: 'dissolve', duration: 0.5 },
    })!;
    const slices2 = projectQuickEditSourceStyles([aPlain, bEnterOnly], segments, base);
    const windows2 = planQuickEditSourceStyleTransitions(slices2);
    expect(windows2).toHaveLength(1);
    expect(windows2[0]).toMatchObject({
      styleId: 'b',
      edge: 'enter',
      start: 4,
      end: 4.5,
      fromSlice: slices2[0],
      toSlice: slices2[1],
    });

    // 3. Both A has exit and B has enter -> A exits to base (null), B enters from base (null).
    const slices3 = projectQuickEditSourceStyles([aExitOnly, bEnterOnly], segments, base);
    const windows3 = planQuickEditSourceStyleTransitions(slices3);
    expect(windows3).toHaveLength(2);
    expect(windows3[0]).toMatchObject({
      styleId: 'a',
      edge: 'exit',
      start: 3.5,
      end: 4,
      fromSlice: slices3[0],
      toSlice: null,
    });
    expect(windows3[1]).toMatchObject({
      styleId: 'b',
      edge: 'enter',
      start: 4,
      end: 4.5,
      fromSlice: null,
      toSlice: slices3[1],
    });

    // 4. Legal sub-epsilon micro-overlap between A and B produces non-overlapping windows meeting at 4.
    const jitter = SOURCE_STYLE_EDGE_EPSILON / 2;
    const bJittered: QuickEditSourceStyle = {
      ...bEnterOnly,
      start: 4 - jitter,
      visualAnchor: [{ start: 4 - jitter, end: 7, offset: 0, rate: 1 }],
    };
    const slices4 = projectQuickEditSourceStyles([aExitOnly, bJittered], segments, base);
    const windows4 = planQuickEditSourceStyleTransitions(slices4);
    expect(windows4).toHaveLength(2);
    expect(windows4[0]!.end).toBe(4);
    expect(windows4[1]!.start).toBe(4);
    expect(windows4[0]!.toSlice).toBeNull();
    expect(windows4[1]!.fromSlice).toBeNull();
  });

  it('refreshes planned window side appearances when live base edits re-project inheriting styles', () => {
    const display = createReviewDisplayMap(10, []);
    const segments = buildReviewTimeMap(10, []);
    const inheriting = createQuickEditSourceStyle({
      id: 'inh',
      placement: anchorReviewVisualDisplay({ start: 2, end: 6 }, display),
      inherit: { background: true },
      enter: { type: 'dissolve', duration: 0.5 },
    })!;
    const styles = [inheriting];
    const base1 = { background: solid('#101010ff') };
    const base2 = { background: solid('#efefefFF'.toLowerCase()) };

    const slices1 = projectQuickEditSourceStyles(styles, segments, base1);
    const slices2 = projectQuickEditSourceStyles(styles, segments, base2);
    const eval1 = resolveQuickEditSourceStyleTransitionAtTime(slices1, 2.25)!;
    const eval2 = resolveQuickEditSourceStyleTransitionAtTime(slices2, 2.25)!;
    expect(eval1.fromSlice).toBeNull();
    expect(eval1.toSlice?.appearance.background).toBe(base1.background);
    expect(eval2.toSlice?.appearance.background).toBe(base2.background);
  });
});
