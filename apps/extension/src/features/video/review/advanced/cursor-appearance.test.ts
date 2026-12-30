import { describe, expect, it } from 'vitest';
import { CURSOR_MOTION_SHAPES } from '../../project/cursor-motion';
import { isCursorTrajectoryDescriptor } from '../../project/cursor-trajectory/records';
import {
  VideoCursorAnimationPreset,
  VideoCursorVisualPreset,
  type RecordingActionEvent,
  type VideoProjectCursorSample,
} from '../../project/types';
import { SpeedRamp } from '../speed-ramp';
import { buildReviewTimeMap } from '../timeline';
import { anchorReviewVisual } from '../visual-anchor';
import { projectReviewCursorMotions, withReviewCursorMotionPath } from '../timeline-placement';
import { evaluateReviewCursorFocus } from './cursor-focus-path';
import { attachReviewRecordingWindow } from '../telemetry';
import {
  DEFAULT_QUICK_EDIT_CURSOR_STYLE,
  MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
  MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
  createDefaultQuickEditCursorAppearance,
  evaluateRecordedCursorPosition,
  hasActiveReviewRecordedCursorOverlay,
  hasUsableRecordedCursorTrack,
  isQuickEditCursorMotionAppearanceInherited,
  isQuickEditCursorMotionPathInherited,
  parseQuickEditCursorAppearance,
  parseQuickEditCursorMotionInherit,
  resolveDynamicCursorShape,
  resolveEffectiveQuickEditCursorAppearance,
  resolveReviewCursorFrame,
  resolveReviewCursorHistoryCapability,
  type ReviewCursorRecordedFacts,
} from './cursor-appearance';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from './defaults';
import type { QuickEditCursorAppearance, QuickEditCursorMotion } from './types';

describe('Gallery cursor appearance domain helpers', () => {
  it('computes pure default from usable recorded source without writing defaults to state or baseline', () => {
    expect(createQuickEditAdvancedState()).not.toHaveProperty('cursorAppearance');
    expect(createQuickEditAdvancedContent()).not.toHaveProperty('cursorAppearance');

    const withRecorded = createDefaultQuickEditCursorAppearance(true);
    expect(withRecorded).toEqual({
      mode: 'inherit',
      set: 'apple',
      ...DEFAULT_QUICK_EDIT_CURSOR_STYLE,
    });
    expect(withRecorded).toMatchObject({
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
    });

    const withoutRecorded = createDefaultQuickEditCursorAppearance(false);
    expect(withoutRecorded).toEqual({
      mode: 'fixed',
      set: 'apple',
      ...DEFAULT_QUICK_EDIT_CURSOR_STYLE,
    });

    const explicit: QuickEditCursorAppearance = {
      mode: 'dynamic',
      set: 'apple',
      shape: 'pointer',
      size: 64,
      color: '#112233',
      outline: '#fefefe',
      shadow: false,
    };
    expect(resolveEffectiveQuickEditCursorAppearance(undefined, true)).toEqual(withRecorded);
    expect(resolveEffectiveQuickEditCursorAppearance(undefined, false)).toEqual(withoutRecorded);
    expect(resolveEffectiveQuickEditCursorAppearance(explicit, false)).toBe(explicit);
    expect(resolveEffectiveQuickEditCursorAppearance(explicit, true)).toBe(explicit);
  });

  it('validates bounded primitives and rejects unknown or malformed cursorAppearance fields', () => {
    for (const mode of ['inherit', 'dynamic', 'fixed'] as const) {
      for (const shape of CURSOR_MOTION_SHAPES) {
        const candidate: QuickEditCursorAppearance = {
          mode,
          set: 'apple',
          shape,
          size: MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
          color: '#00aaff',
          outline: '#FFFFFF',
          shadow: true,
        };
        expect(parseQuickEditCursorAppearance(candidate)).toEqual(candidate);
      }
    }

    const valid: QuickEditCursorAppearance = {
      mode: 'fixed',
      set: 'apple',
      shape: 'crosshair',
      size: MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE,
      color: '#123456',
      outline: '#abcdef',
      shadow: false,
    };
    expect(parseQuickEditCursorAppearance(valid)).toEqual(valid);

    const invalidInputs: unknown[] = [
      null,
      undefined,
      'fixed',
      [],
      { ...valid, extra: true },
      {
        mode: 'fixed',
        set: 'apple',
        shape: 'arrow',
        size: 48,
        color: '#000000',
        outline: '#ffffff',
      },
      { ...valid, mode: 'recorded' },
      { ...valid, mode: '' },
      { ...valid, set: 'windows' },
      { ...valid, shape: 'ibeam' },
      { ...valid, size: MIN_QUICK_EDIT_CURSOR_APPEARANCE_SIZE - 0.1 },
      { ...valid, size: MAX_QUICK_EDIT_CURSOR_APPEARANCE_SIZE + 0.1 },
      { ...valid, size: Number.NaN },
      { ...valid, size: Number.POSITIVE_INFINITY },
      { ...valid, size: '48' },
      { ...valid, color: '#000' },
      { ...valid, color: '#000000ff' },
      { ...valid, color: 'black' },
      { ...valid, outline: '#fff' },
      { ...valid, outline: 'white' },
      { ...valid, shadow: 'true' },
      { ...valid, shadow: 1 },
    ];
    for (const invalid of invalidInputs) {
      expect(parseQuickEditCursorAppearance(invalid)).toBeNull();
    }
  });

  it('parses Gallery-only cursor motion inherit flags and treats absence as explicit custom', () => {
    expect(parseQuickEditCursorMotionInherit(undefined)).toBeUndefined();
    expect(parseQuickEditCursorMotionInherit({ appearance: true })).toEqual({ appearance: true });
    expect(parseQuickEditCursorMotionInherit({ path: true })).toEqual({ path: true });
    expect(parseQuickEditCursorMotionInherit({ appearance: true, path: true })).toEqual({
      appearance: true,
      path: true,
    });

    for (const invalid of [
      null,
      true,
      [],
      {},
      { appearance: false },
      { path: false },
      { appearance: true, path: false },
      { appearance: true, extra: true },
      { unknown: true },
    ]) {
      expect(parseQuickEditCursorMotionInherit(invalid)).toBeNull();
    }

    expect(isQuickEditCursorMotionAppearanceInherited({})).toBe(false);
    expect(isQuickEditCursorMotionPathInherited({})).toBe(false);
    expect(isQuickEditCursorMotionAppearanceInherited({ inherit: { appearance: true } })).toBe(
      true
    );
    expect(isQuickEditCursorMotionPathInherited({ inherit: { appearance: true } })).toBe(false);
    expect(isQuickEditCursorMotionAppearanceInherited({ inherit: { path: true } })).toBe(false);
    expect(isQuickEditCursorMotionPathInherited({ inherit: { path: true } })).toBe(true);
  });
});

function cursorSkin() {
  return {
    animationPreset: VideoCursorAnimationPreset.NONE,
    color: '#000000',
    hidden: false,
    preset: VideoCursorVisualPreset.ARROW,
    scale: 1,
    shadow: true,
  };
}

function observedSample(
  id: string,
  time: number,
  x: number,
  y: number,
  captureSegment = 1
): VideoProjectCursorSample {
  return {
    id,
    time,
    x: x * 1000,
    y: y * 500,
    visible: true,
    recordingPoint: { x, y },
    captureSegment,
    observation: 'observed',
    interpolation: 'LINEAR',
  };
}

function hiddenSample(
  id: string,
  time: number,
  observation: VideoProjectCursorSample['observation'] = 'outside',
  captureSegment = 1
): VideoProjectCursorSample {
  return {
    id,
    time,
    x: 0,
    y: 0,
    visible: false,
    recordingPoint: null,
    captureSegment,
    observation,
  };
}

function recordedFacts(
  samples: VideoProjectCursorSample[],
  options: {
    captureMode?: 'separate' | 'embedded-fallback';
    actionEvents?: RecordingActionEvent[];
    cursorTrajectory?: ReviewCursorRecordedFacts['cursorTrajectory'];
    cursorEndSeconds?: number;
  } = {}
): ReviewCursorRecordedFacts {
  const base: ReviewCursorRecordedFacts = {
    cursorTrack: {
      captureMode: options.captureMode ?? 'separate',
      skin: cursorSkin(),
      samples,
    },
    actionEvents: options.actionEvents ?? [],
    signals: [],
    ...(options.cursorTrajectory ? { cursorTrajectory: options.cursorTrajectory } : {}),
  };
  return options.cursorEndSeconds !== undefined
    ? attachReviewRecordingWindow(base, { markers: [], cursorEndSeconds: options.cursorEndSeconds })
    : base;
}

function clickEvent(
  id: string,
  time: number,
  data: RecordingActionEvent['data'],
  options: { duration?: number; x?: number; y?: number } = {}
): RecordingActionEvent {
  return {
    id,
    kind: 'CLICK',
    time,
    duration: options.duration ?? 0.05,
    point: { x: options.x ?? 0.5, y: options.y ?? 0.5 },
    recordingPoint: { x: options.x ?? 0.5, y: options.y ?? 0.5 },
    label: 'Click',
    data,
    preset: 'NONE',
  };
}

function authoredMotion(overrides: Partial<QuickEditCursorMotion> = {}): QuickEditCursorMotion {
  return {
    id: 'clip-1',
    start: 1,
    end: 3,
    timeDomain: 'result',
    enabled: true,
    shape: 'crosshair',
    size: 60,
    color: '#ff0000',
    outline: '#00ff00',
    shadow: false,
    easing: 'linear',
    points: [
      { id: 'p1', at: 0, x: 0.1, y: 0.2 },
      { id: 'p2', at: 1, x: 0.9, y: 0.8 },
    ],
    ...overrides,
  };
}

describe('Gallery cursor appearance capability gating and frame resolution', () => {
  it('classifies none, embedded-fallback, loading, partial, unavailable, and ready history states', () => {
    expect(resolveReviewCursorHistoryCapability(null)).toEqual({
      status: 'none',
      hasRecordedTrack: false,
      embeddedFallback: false,
      canRenderRecordedOverlay: false,
    });
    expect(hasUsableRecordedCursorTrack(null)).toBe(false);

    const embedded = recordedFacts([observedSample('a', 0, 0.2, 0.3)], {
      captureMode: 'embedded-fallback',
      cursorTrajectory: {
        format: 'cursor-trajectory-v1',
        formatVersion: 1,
        algorithm: 'sed-window-v1',
        encoding: 'json-ascii-int-v1',
        trajectoryId: 't1',
        state: 'complete',
        finalized: true,
        totalBlocks: 1,
        totalRecords: 2,
        totalSamples: 1,
        totalBytes: 64,
        streamSha256: 'a'.repeat(64),
      },
    });
    expect(resolveReviewCursorHistoryCapability(embedded)).toEqual({
      status: 'none',
      hasRecordedTrack: false,
      embeddedFallback: true,
      canRenderRecordedOverlay: false,
    });
    expect(
      hasActiveReviewRecordedCursorOverlay(
        {
          mode: 'fixed',
          set: 'apple',
          ...DEFAULT_QUICK_EDIT_CURSOR_STYLE,
        },
        embedded
      )
    ).toBe(false);

    const archived = recordedFacts([], {
      captureMode: 'separate',
      cursorTrajectory: {
        format: 'cursor-trajectory-v1',
        formatVersion: 1,
        algorithm: 'sed-window-v1',
        encoding: 'json-ascii-int-v1',
        trajectoryId: 't2',
        state: 'complete',
        finalized: true,
        totalBlocks: 1,
        totalRecords: 2,
        totalSamples: 10,
        totalBytes: 128,
        streamSha256: 'b'.repeat(64),
      },
    });
    expect(resolveReviewCursorHistoryCapability(archived, { initialLoading: true })).toEqual({
      status: 'loading',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });
    expect(resolveReviewCursorHistoryCapability(archived, { incomplete: true })).toEqual({
      status: 'partial',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });
    expect(resolveReviewCursorHistoryCapability(archived, { failed: true })).toEqual({
      status: 'unavailable',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });

    const inline = recordedFacts([observedSample('s1', 0.5, 0.4, 0.6)]);
    expect(resolveReviewCursorHistoryCapability(inline)).toEqual({
      status: 'ready',
      hasRecordedTrack: true,
      embeddedFallback: false,
      canRenderRecordedOverlay: true,
    });
    expect(
      hasActiveReviewRecordedCursorOverlay(
        { mode: 'inherit', set: 'apple', ...DEFAULT_QUICK_EDIT_CURSOR_STYLE },
        inline
      )
    ).toBe(false);
    expect(
      hasActiveReviewRecordedCursorOverlay(
        { mode: 'dynamic', set: 'apple', ...DEFAULT_QUICK_EDIT_CURSOR_STYLE },
        inline
      )
    ).toBe(true);
  });

  it('gates block-only zero-sample archives off while keeping positive and inline history', () => {
    const gap: NonNullable<ReviewCursorRecordedFacts['cursorTrajectory']> = {
      format: 'cursor-trajectory-v1',
      formatVersion: 1,
      algorithm: 'sed-window-v1',
      encoding: 'json-ascii-int-v1',
      trajectoryId: 'c'.repeat(32),
      state: 'incomplete',
      finalized: true,
      totalBlocks: 1,
      totalRecords: 2,
      totalSamples: 0,
      totalBytes: 64,
      streamSha256: 'c'.repeat(64),
    };
    expect(isCursorTrajectoryDescriptor(gap)).toBe(true);
    const dynamic: QuickEditCursorAppearance = {
      mode: 'dynamic',
      set: 'apple',
      ...DEFAULT_QUICK_EDIT_CURSOR_STYLE,
    };
    const withGap = (samples: VideoProjectCursorSample[], patch: Partial<typeof gap> = {}) =>
      recordedFacts(samples, { cursorTrajectory: { ...gap, ...patch } });
    const gapOnly = withGap([]);
    const positive = withGap([hiddenSample('h2', 0.5)], { totalRecords: 3, totalSamples: 1 });
    const check = resolveReviewCursorHistoryCapability;
    const cap = (status: string, playable: boolean) => ({
      status,
      hasRecordedTrack: playable,
      embeddedFallback: false,
      canRenderRecordedOverlay: playable,
    });
    const off = cap('none', false);
    const partialOff = cap('partial', false);
    const failed = cap('unavailable', false);
    const zero = {
      totalBlocks: 0,
      totalRecords: 0,
      totalBytes: 0,
      streamSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    };
    expect(isCursorTrajectoryDescriptor({ ...gap, ...zero, state: 'unavailable' })).toBe(true);
    expect(check(gapOnly)).toEqual(partialOff);
    expect(check(gapOnly, { incomplete: true })).toEqual(partialOff);
    expect(check(gapOnly, { initialLoading: true })).toEqual(cap('loading', false));
    expect(check(gapOnly, { failed: true })).toEqual(failed);
    expect(check(withGap([hiddenSample('h1', 0.5)]))).toEqual(partialOff);
    expect(check(withGap([], { state: 'complete' }))).toEqual(off);
    expect(check(withGap([], { ...zero, state: 'complete' }))).toEqual(off);
    expect(check(withGap([], { ...zero, state: 'incomplete' }))).toEqual(off);
    expect(check(withGap([], { ...zero, state: 'unavailable' }))).toEqual(failed);
    expect(hasActiveReviewRecordedCursorOverlay(dynamic, gapOnly)).toBe(false);
    expect(
      resolveEffectiveQuickEditCursorAppearance(dynamic, hasUsableRecordedCursorTrack(gapOnly))
    ).toBe(dynamic);
    expect(check(withGap([observedSample('s1', 0.5, 0.4, 0.6)]))).toEqual(cap('partial', true));
    expect(check(positive, { initialLoading: true })).toEqual(cap('loading', true));
    expect(check(positive)).toEqual(cap('partial', true));
    expect(hasActiveReviewRecordedCursorOverlay(dynamic, positive)).toBe(true);
  });

  it('evaluates recorded cursor coordinates without interpolating across gaps, segments, or partial windows', () => {
    const facts = recordedFacts(
      [
        observedSample('s1', 1, 0.2, 0.4, 1),
        observedSample('s2', 2, 0.6, 0.8, 1),
        hiddenSample('gap', 2.5, 'outside', 1),
        observedSample('s3', 3, 0.8, 0.2, 1),
        observedSample('s4', 4, 0.1, 0.1, 2),
      ],
      { cursorEndSeconds: 3.5 }
    );
    expect(evaluateRecordedCursorPosition(facts, 0.5)).toBeNull();
    const interpolated = evaluateRecordedCursorPosition(facts, 1.5);
    expect(interpolated?.x).toBeCloseTo(0.4, 6);
    expect(interpolated?.y).toBeCloseTo(0.6, 6);
    expect(evaluateRecordedCursorPosition(facts, 2.25)).toEqual({ x: 0.6, y: 0.8 });
    expect(evaluateRecordedCursorPosition(facts, 2.5)).toBeNull();
    expect(evaluateRecordedCursorPosition(facts, 2.75)).toBeNull();
    expect(evaluateRecordedCursorPosition(facts, 3)).toEqual({ x: 0.8, y: 0.2 });
    // Segment boundary between s3 (seg 1) and s4 (seg 2) refuses interpolation.
    expect(evaluateRecordedCursorPosition(facts, 3.25)).toBeNull();
    // Beyond partial archive knownEndSeconds refuses extrapolation.
    expect(evaluateRecordedCursorPosition(facts, 3.75)).toBeNull();
  });

  it('maps dynamic shapes deterministically from confirmed pointer holds and bounded target semantics', () => {
    const facts = recordedFacts([observedSample('s1', 0, 0.5, 0.5)], {
      actionEvents: [
        clickEvent(
          'drag',
          1,
          {
            completion: 'released',
            upTime: 1.5,
            recordingUpX: 0.7,
            recordingUpY: 0.5,
            targetKind: 'slider',
            targetSource: 'html',
          },
          { x: 0.5, y: 0.5 }
        ),
        clickEvent('text', 3, { targetTag: 'input', targetType: 'text' }),
        clickEvent('btn', 5, { targetKind: 'button', targetSource: 'html' }),
      ],
    });
    expect(resolveDynamicCursorShape(facts, 0.2)).toBe('arrow');
    expect(resolveDynamicCursorShape(facts, 1.25)).toBe('grab');
    expect(resolveDynamicCursorShape(facts, 3.05)).toBe('text');
    expect(resolveDynamicCursorShape(facts, 3.5)).toBe('arrow');
    expect(resolveDynamicCursorShape(facts, 5.0)).toBe('pointer');
    expect(resolveDynamicCursorShape(facts, 5.5)).toBe('arrow');
  });

  it('recognizes archived short drags from upX/upY and gestureType without false grab on clicks', () => {
    const facts = recordedFacts([observedSample('s1', 0, 0.5, 0.5)], {
      actionEvents: [
        clickEvent(
          'short-drag-moved',
          1,
          { completion: 'released', upTime: 1.1, upX: 0.25, upY: 0.3, gestureType: null },
          { x: 0.2, y: 0.3 }
        ),
        clickEvent(
          'short-drag-classified',
          2,
          { completion: 'released', upTime: 2.08, gestureType: 'drag' },
          { x: 0.4, y: 0.4 }
        ),
        clickEvent(
          'short-click',
          3,
          { completion: 'released', upTime: 3.06, upX: 0.602, upY: 0.601, gestureType: 'click' },
          { x: 0.6, y: 0.6 }
        ),
        clickEvent(
          'raw-pixel-up-ignored',
          4,
          { completion: 'released', upTime: 4.05, upX: 420, upY: 300, gestureType: 'click' },
          { x: 0.5, y: 0.5 }
        ),
      ],
    });
    expect(resolveDynamicCursorShape(facts, 0.95)).toBe('arrow');
    expect(resolveDynamicCursorShape(facts, 1.05)).toBe('grab');
    expect(resolveDynamicCursorShape(facts, 1.15)).toBe('arrow');
    expect(resolveDynamicCursorShape(facts, 2.04)).toBe('grab');
    expect(resolveDynamicCursorShape(facts, 3.03)).toBe('arrow');
    expect(resolveDynamicCursorShape(facts, 4.02)).toBe('arrow');
  });

  it('resolves track modes, independent clip inheritance, fallback shapes, and single-layer precedence', () => {
    const facts = recordedFacts(
      [
        observedSample('s1', 0, 0.2, 0.3),
        observedSample('s2', 2, 0.6, 0.7),
        hiddenSample('gap', 2.5, 'blur'),
        observedSample('s3', 4, 0.8, 0.1),
      ],
      {
        actionEvents: [clickEvent('btn', 1.5, { targetKind: 'button', targetSource: 'html' })],
      }
    );
    const dynamicTrack: QuickEditCursorAppearance = {
      mode: 'dynamic',
      set: 'apple',
      shape: 'crosshair',
      size: 52,
      color: '#112233',
      outline: '#abcdef',
      shadow: false,
    };
    const inheritTrack: QuickEditCursorAppearance = {
      ...dynamicTrack,
      mode: 'inherit',
    };

    // Native baseline inherit mode draws nothing.
    expect(
      resolveReviewCursorFrame({
        cursorAppearance: inheritTrack,
        recordedFacts: facts,
        sourceTime: 1.5,
        resultTime: 1.5,
      })
    ).toBeNull();

    // Non-source interval (intro/outro) draws no recorded cursor.
    expect(
      resolveReviewCursorFrame({
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: undefined,
        resultTime: 1.5,
      })
    ).toBeNull();

    // Dynamic track renders recorded cursor with dynamic shape at source time.
    expect(
      resolveReviewCursorFrame({
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: 1.5,
        resultTime: 1.5,
      })
    ).toEqual({
      x: 0.5,
      y: 0.6,
      style: {
        shape: 'pointer',
        size: 52,
        color: '#112233',
        outline: '#abcdef',
        shadow: false,
      },
      origin: 'recorded',
    });

    // Authored clip inheriting appearance + manual path gets dynamic shape when facts are valid,
    // and safe fixed track shape when recorded facts are absent or in a gap.
    const inheritAppearanceClip = authoredMotion({
      id: 'inherit-app',
      start: 1,
      end: 3,
      inherit: { appearance: true },
    });
    expect(
      resolveReviewCursorFrame({
        cursorMotions: [inheritAppearanceClip],
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: 1.5,
        resultTime: 2,
      })
    ).toEqual({
      x: 0.5,
      y: 0.5,
      style: {
        shape: 'pointer',
        size: 52,
        color: '#112233',
        outline: '#abcdef',
        shadow: false,
      },
      origin: 'authored',
      motionId: 'inherit-app',
    });
    expect(
      resolveReviewCursorFrame({
        cursorMotions: [inheritAppearanceClip],
        cursorAppearance: dynamicTrack,
        recordedFacts: null,
        sourceTime: 1.5,
        resultTime: 2,
      })
    ).toMatchObject({
      x: 0.5,
      y: 0.5,
      style: { shape: 'crosshair', size: 52, color: '#112233' },
      origin: 'authored',
    });

    // Authored clip inheriting path + local style uses recorded coordinates and hides in gaps
    // without falling back to dormant manual points.
    const inheritPathClip = authoredMotion({
      id: 'inherit-path',
      start: 1,
      end: 3,
      inherit: { path: true },
    });
    expect(
      resolveReviewCursorFrame({
        cursorMotions: [inheritPathClip],
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: 1.5,
        resultTime: 2,
      })
    ).toEqual({
      x: 0.5,
      y: 0.6,
      style: {
        shape: 'crosshair',
        size: 60,
        color: '#ff0000',
        outline: '#00ff00',
        shadow: false,
      },
      origin: 'authored',
      motionId: 'inherit-path',
    });
    expect(
      resolveReviewCursorFrame({
        cursorMotions: [inheritPathClip],
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: 2.6,
        resultTime: 2.6,
      })
    ).toBeNull();

    // Legacy authored clip without inherit preserves explicit local style and phaseClock timing.
    const legacyClip = authoredMotion({
      id: 'legacy',
      start: 2,
      end: 3,
      phaseClock: { start: 1, end: 3 },
    });
    expect(
      resolveReviewCursorFrame({
        cursorMotions: [legacyClip],
        cursorAppearance: dynamicTrack,
        recordedFacts: facts,
        sourceTime: 1.5,
        resultTime: 2,
      })
    ).toEqual({
      x: 0.5,
      y: 0.5,
      style: {
        shape: 'crosshair',
        size: 60,
        color: '#ff0000',
        outline: '#00ff00',
        shadow: false,
      },
      origin: 'authored',
      motionId: 'legacy',
    });
  });
});

it('shares the captured cursor easing with camera follow between keys after a ramp changes', () => {
  const motion = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, curve: 'linear', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  );
  const pointer = anchorReviewVisual(authoredMotion({ start: 0, end: 1 }), [
    {
      kind: 'speed',
      rate: 2,
      sourceStart: 0,
      sourceEnd: 3,
      resultStart: 0,
      resultEnd: motion.profile.seconds,
      ramp: motion.window(0, 3),
    },
  ]);
  const cursorMotions = structuredClone(
    projectReviewCursorMotions([pointer], buildReviewTimeMap(3, []))
  );
  const path = withReviewCursorMotionPath(undefined, cursorMotions);
  const frame = resolveReviewCursorFrame({ cursorMotions, resultTime: 0.625, sourceTime: 0.625 });
  expect(frame?.x).toBeCloseTo(0.5, 12);
  expect(evaluateReviewCursorFocus(path!, 0.625)?.x).toBeCloseTo(0.5, 12);
  expect(resolveReviewCursorFrame({ cursorMotions, resultTime: 1.5 })).toBeNull();
});
