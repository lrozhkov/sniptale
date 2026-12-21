import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  evaluateCompositionJoin,
  fitCompositionJoinPortions,
  parseCompositionJoinSettings,
} from '../../project/scene/composition-join';
import type { QuickEditSourceStyleSlice, QuickEditSourceStyleTransition } from './types';

/** Canonical upper bound in result-time seconds for one source-style edge transition. */
export const MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION = 60;

/** Matches `SOURCE_STYLE_EDGE_EPSILON` so touching slices coalesce without float gaps. */
const STYLE_TRANSITION_EDGE_EPSILON = 1e-7;

interface StyleSlice {
  readonly styleId: string;
  readonly start: number;
  readonly end: number;
  readonly style: { enter?: QuickEditSourceStyleTransition; exit?: QuickEditSourceStyleTransition };
}

export type QuickEditSourceStyleTransitionEdge = 'enter' | 'exit';

/** One planned half-open result-time transition window over projected source-style slices. */
interface QuickEditSourceStyleTransitionWindow<T extends StyleSlice = QuickEditSourceStyleSlice> {
  readonly styleId: string;
  readonly edge: QuickEditSourceStyleTransitionEdge;
  readonly start: number;
  readonly end: number;
  readonly duration: number;
  readonly transition: QuickEditSourceStyleTransition;
  /** Outgoing side slice; `null` means the track base appearance. */
  readonly fromSlice: T | null;
  /** Incoming side slice; `null` means the track base appearance. */
  readonly toSlice: T | null;
}

/** Evaluated source-style transition state at one result time. */
export interface QuickEditSourceStyleTransitionEvaluation<
  T extends StyleSlice = QuickEditSourceStyleSlice,
> {
  readonly window: QuickEditSourceStyleTransitionWindow<T>;
  readonly transition: QuickEditSourceStyleTransition;
  /** Outgoing side slice; `null` means the track base appearance. */
  readonly fromSlice: T | null;
  /** Incoming side slice; `null` means the track base appearance. */
  readonly toSlice: T | null;
  /** Eased blend progress in `[0, 1)`. */
  readonly progress: number;
  /** True on the first half of the window (before the fade-black appearance switch). */
  readonly beforeMidpoint: boolean;
  /** Fade-through-color opacity in `[0, 1]`, peaking at `1` at the window midpoint. */
  readonly fadeOpacity: number;
}

interface ContiguousStyleRun<T extends StyleSlice> {
  readonly styleId: string;
  readonly slice: T;
  readonly start: number;
  end: number;
}

const EMPTY_WINDOWS: readonly never[] = Object.freeze([]);

const plannedWindowsBySlices = new WeakMap<
  readonly StyleSlice[],
  readonly QuickEditSourceStyleTransitionWindow<StyleSlice>[]
>();

/**
 * Canonical domain parser for authored source-style Enter/Exit transition settings.
 * Reuses `parseCompositionJoinSettings` for type, color, GL selection, and easing validation.
 */
export function parseQuickEditSourceStyleTransition(
  value: unknown
): QuickEditSourceStyleTransition | null {
  if (!isRecord(value)) return null;
  if ('before' in value || 'after' in value) return null;
  const duration = value['duration'];
  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_QUICK_EDIT_SOURCE_STYLE_TRANSITION_DURATION
  ) {
    return null;
  }
  const type = value['type'];
  if (type === 'dissolve' || type === 'fade-black') {
    if (Object.keys(value).some((key) => key !== 'type' && key !== 'duration' && key !== 'color')) {
      return null;
    }
  }
  const { duration: _duration, ...joinFields } = value;
  const parsed = parseCompositionJoinSettings({
    ...joinFields,
    before: duration,
    after: 0,
  });
  if (!parsed) return null;
  if (parsed.type === 'gl') {
    return {
      type: 'gl',
      duration,
      selection: parsed.selection,
      easing: parsed.easing,
    };
  }
  return {
    type: parsed.type,
    duration,
    ...(parsed.color === undefined ? {} : { color: parsed.color }),
  };
}

function buildContiguousRuns<T extends StyleSlice>(slices: readonly T[]): ContiguousStyleRun<T>[] {
  const runs: ContiguousStyleRun<T>[] = [];
  for (const slice of slices) {
    if (!Number.isFinite(slice.start) || !Number.isFinite(slice.end) || slice.end <= slice.start) {
      continue;
    }
    const previous = runs[runs.length - 1];
    if (
      previous &&
      previous.styleId === slice.styleId &&
      Math.abs(slice.start - previous.end) <= STYLE_TRANSITION_EDGE_EPSILON
    ) {
      if (slice.end > previous.end) previous.end = slice.end;
      continue;
    }
    const start = previous && slice.start < previous.end ? previous.end : slice.start;
    if (slice.end <= start) continue;
    runs.push({
      styleId: slice.styleId,
      slice,
      start,
      end: slice.end,
    });
  }
  return runs;
}

function buildTransitionWindows<T extends StyleSlice>(
  slices: readonly T[]
): readonly QuickEditSourceStyleTransitionWindow<T>[] {
  let hasAnyTransition = false;
  for (const slice of slices) {
    if (slice.style.enter !== undefined || slice.style.exit !== undefined) {
      hasAnyTransition = true;
      break;
    }
  }
  if (!hasAnyTransition) return EMPTY_WINDOWS;

  const runs = buildContiguousRuns(slices);
  if (!runs.length) return EMPTY_WINDOWS;

  const windows: QuickEditSourceStyleTransitionWindow<T>[] = [];
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    const runDuration = run.end - run.start;
    if (runDuration <= 0) continue;

    const enter = run.slice.style.enter;
    const exit = run.slice.style.exit;
    if (!enter && !exit) continue;

    const fitted = fitCompositionJoinPortions(
      enter?.duration ?? 0,
      exit?.duration ?? 0,
      runDuration
    );
    const effectiveEnter = enter ? fitted.outgoing : 0;
    const effectiveExit = exit ? fitted.incoming : 0;

    const prevRun = i > 0 ? runs[i - 1]! : null;
    const nextRun = i + 1 < runs.length ? runs[i + 1]! : null;
    const touchesPrev =
      prevRun !== null && run.start - prevRun.end <= STYLE_TRANSITION_EDGE_EPSILON;
    const touchesNext =
      nextRun !== null && nextRun.start - run.end <= STYLE_TRANSITION_EDGE_EPSILON;

    const enterEnd = run.start + effectiveEnter;
    if (enter && effectiveEnter > 0) {
      const fromSlice = touchesPrev && !prevRun.slice.style.exit ? prevRun.slice : null;
      windows.push(
        Object.freeze({
          styleId: run.styleId,
          edge: 'enter',
          start: run.start,
          end: enterEnd,
          duration: effectiveEnter,
          transition: enter,
          fromSlice,
          toSlice: run.slice,
        })
      );
    }

    if (exit && effectiveExit > 0) {
      const exitStart =
        enter && effectiveEnter + effectiveExit >= runDuration - 1e-12
          ? enterEnd
          : run.end - effectiveExit;
      if (run.end > exitStart) {
        const toSlice = touchesNext && !nextRun.slice.style.enter ? nextRun.slice : null;
        windows.push(
          Object.freeze({
            styleId: run.styleId,
            edge: 'exit',
            start: exitStart,
            end: run.end,
            duration: run.end - exitStart,
            transition: exit,
            fromSlice: run.slice,
            toSlice,
          })
        );
      }
    }
  }

  return windows.length ? Object.freeze(windows) : EMPTY_WINDOWS;
}

/**
 * Plans compact non-overlapping Enter/Exit transition windows across contiguous touching
 * result slices of each source style. Results are cached by immutable `slices` identity.
 */
export function planQuickEditSourceStyleTransitions<T extends StyleSlice>(
  slices: readonly T[]
): readonly QuickEditSourceStyleTransitionWindow<T>[] {
  if (!slices.length) return EMPTY_WINDOWS;
  const cached = plannedWindowsBySlices.get(slices);
  // The key is the same immutable slice collection that supplied every cached endpoint.
  if (cached) return cached as readonly QuickEditSourceStyleTransitionWindow<T>[];
  const planned = buildTransitionWindows(slices);
  plannedWindowsBySlices.set(slices, planned);
  return planned;
}

/** Half-open `[start, end)` lookup for the planned transition window at result time. */
export function resolveQuickEditSourceStyleTransitionWindowAtTime<T extends StyleSlice>(
  slices: readonly T[],
  time: number
): QuickEditSourceStyleTransitionWindow<T> | null {
  if (!Number.isFinite(time) || !slices.length) return null;
  const windows = planQuickEditSourceStyleTransitions(slices);
  if (!windows.length) return null;
  let low = 0;
  let high = windows.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const window = windows[mid]!;
    if (time < window.start) {
      high = mid - 1;
    } else if (time >= window.end) {
      low = mid + 1;
    } else {
      return window;
    }
  }
  return null;
}

/**
 * Resolves and evaluates any active source-style Enter/Exit transition at result time
 * using the canonical `evaluateCompositionJoin` profile.
 */
export function resolveQuickEditSourceStyleTransitionAtTime<T extends StyleSlice>(
  slices: readonly T[],
  time: number
): QuickEditSourceStyleTransitionEvaluation<T> | null {
  const window = resolveQuickEditSourceStyleTransitionWindowAtTime(slices, time);
  if (!window) return null;
  const half = (window.end - window.start) / 2;
  const midpoint = window.start + half;
  const before = midpoint - window.start;
  const after = window.end - midpoint;
  const easing = window.transition.type === 'gl' ? window.transition.easing : 'LINEAR';
  const evaluated = evaluateCompositionJoin(time, midpoint, before, after, easing);
  if (!evaluated) return null;
  return {
    window,
    transition: window.transition,
    fromSlice: window.fromSlice,
    toSlice: window.toSlice,
    progress: evaluated.incoming,
    beforeMidpoint: evaluated.beforeSeam,
    fadeOpacity: evaluated.black,
  };
}
