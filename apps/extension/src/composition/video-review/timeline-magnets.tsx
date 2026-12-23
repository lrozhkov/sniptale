import {
  createContext,
  useContext,
  useRef,
  useEffect,
  useMemo,
  type ReactNode,
  type PointerEvent,
} from 'react';
import { SNAP_THRESHOLD_PX, snapTimelineTime } from '../../features/video/review/snap';
import type { createReviewDisplayMap } from '../../features/video/review/timeline';

const LANE_PREFERENCE_PX = 3;
// Keep the accepted edge through small reversals, without enlarging initial capture.
export const MAGNET_RELEASE_MARGIN_PX = 4;

export type ReviewTimelineSnapDomain = 'source' | 'display' | 'result';

export type ReviewTimelineDisplayMap = Pick<
  ReturnType<typeof createReviewDisplayMap>,
  'duration' | 'sourceToDisplay' | 'displayToSource' | 'resultToDisplay' | 'displayToResult'
>;

export type ReviewMagnetHighlight = {
  readonly element: HTMLElement;
  readonly displayTime?: number;
  readonly edge: 'start' | 'end' | 'point';
};

type ReviewTimelineSnapMatch = {
  time: number;
  candidate: number | null;
  distance: number;
  target: ReviewMagnetHighlight | null;
};

type ReviewTimelinePointSnapRequest = {
  time: number;
  edge?: 'start' | 'end' | undefined;
  candidates?: readonly number[] | undefined;
  threshold?: number | undefined;
  bounds?: { start: number; end: number } | undefined;
  /** Temporary modifier (Alt) that inverts the shared magnet toggle for this evaluation. */
  bypass?: boolean | undefined;
};

type ReviewTimelineRangeSnapRequest = {
  edge: 'start' | 'end' | 'move';
  start: number;
  end: number;
  candidates?: readonly number[] | undefined;
  threshold?: number | undefined;
  startBounds?: { start: number; end: number } | undefined;
  endBounds?: { start: number; end: number } | undefined;
  skipEnd?: boolean | undefined;
  /** Result time where a movable clip enters the empty workspace at normal speed. */
  extendFrom?: number | undefined;
  /** Temporary modifier (Alt) that inverts the shared magnet toggle for this evaluation. */
  bypass?: boolean | undefined;
};

type ReviewTimelineRangeSnapMatch = ReviewTimelineSnapMatch & {
  edge: 'start' | 'end';
};

export type ReviewTimelineMagnetOptions = {
  /** Explicit coordinate domain for input times, fallback candidates, and returned snapped times. */
  domain: ReviewTimelineSnapDomain;
  /** Optional display-time filter (e.g. consumer rounding or cut-crossing guard). */
  filterDisplay?: ((displayTime: number) => boolean) | undefined;
  /** Optional custom clock overrides when a consumer maps outside the shared display map. */
  clock?: Clock | undefined;
};

export type ReviewTimelineMagnet = {
  /** Match a rigid selection against the same snapshot used for single edges. */
  movingEdges?(
    edges: readonly number[],
    delta: number,
    threshold: number,
    bypass: boolean,
    ignored: ReadonlySet<string>,
    held?: number
  ): { offset: number; time: number; target: ReviewMagnetHighlight }[];

  /** Pure point snap with no DOM highlight side effect. */
  point(request: ReviewTimelinePointSnapRequest): ReviewTimelineSnapMatch;
  /** Pure range snap for active edge(s) only, with no DOM highlight side effect. */
  range(request: ReviewTimelineRangeSnapRequest): ReviewTimelineRangeSnapMatch;
  /** Apply or clear the DOM highlight for the accepted post-clamp match. */
  highlight(target: ReviewMagnetHighlight | null): void;
  /** Re-evaluate the current gesture on modifier, toggle or settling changes. */
  subscribe(listener: (bypass: boolean) => void): () => void;
};

export type ReviewTimelineSnap = (
  time: number,
  candidates: readonly number[],
  threshold: number,
  bounds?: { start: number; end: number }
) => { time: number; candidate: number | null };

type ReviewMagnetTarget = {
  itemId?: string | undefined;
  time: number;
  displayTime?: number;
  y: number;
  priority?: number;
  element?: HTMLElement;
  edge?: 'start' | 'end' | 'point';
};

type RankedTarget = ReviewMagnetTarget & { distance: number };

// Screen-space speed keeps the gesture independent of timeline zoom. Two
// thresholds prevent alternating in and out of snap on small speed changes.
const PASS_SPEED = 100; // CSS pixels per second
const AIM_SPEED = 55;
const SETTLE_MS = 110;
const LANE_SWITCH_MARGIN = 8; // require 4px past the midpoint of two rows

type Snapshot = {
  viewport: Element | null;
  planeTop: number;
  motion: {
    x: number;
    time: number;
    passing: boolean;
    started: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
  guide: HTMLElement | null;
  duration: number;
  targets: readonly ReviewMagnetTarget[];
  y: number;
  pxPerDisplaySec: number | null;
  pointerId: number;
  highlighted?: ReviewMagnetHighlight | undefined;
  bypass: boolean;
};

type Clock = {
  domain?: ReviewTimelineSnapDomain | undefined;
  output?(time: number): number;
  fromDisplay?(time: number): number;
  fromSource?(time: number, edge?: 'start' | 'end'): number;
};

type ModifierListener = (bypass: boolean) => void;

type OwnerState = {
  snapshot: Snapshot | null;
  enabled: boolean;
  display?: ReviewTimelineDisplayMap | undefined;
  listeners: Set<ModifierListener>;
};

const Context = createContext<{ current: OwnerState } | null>(null);

// Only merge arithmetic round-off. Even a subpixel gap can be a real edit.
// Project and check bounds first: a freeze can give one source time two display positions.
function sameInstant(a: number, b: number) {
  return Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
}

function distinctTargets(targets: RankedTarget[], y: number) {
  if (targets.length < 2) return targets;
  targets.sort((a, b) => a.time - b.time || (a.displayTime ?? a.time) - (b.displayTime ?? b.time));
  const result: RankedTarget[] = [];
  for (const item of targets) {
    const previous = result.at(-1);
    if (
      !previous ||
      !sameInstant(previous.time, item.time) ||
      !sameInstant(previous.displayTime ?? previous.time, item.displayTime ?? item.time)
    ) {
      result.push(item);
      continue;
    }
    // Keep an actual lane ahead of a fallback timestamp and preserve lane preference.
    const order =
      (item.priority ?? 0) - (previous.priority ?? 0) ||
      Math.abs(item.y - y) - Math.abs(previous.y - y) ||
      item.y - previous.y ||
      Number(previous.edge === 'start') - Number(item.edge === 'start');
    if (order < 0) result[result.length - 1] = item;
  }
  return result;
}

/** Within the lane-preference tieband of the closest endpoint, prefer the nearest row, then upper row. */
function pickRankedMagnet(
  targets: readonly RankedTarget[],
  threshold: number,
  y: number,
  tieband: number
): RankedTarget | null {
  if (threshold <= 0) return null;
  const eligible = targets.filter((target) => target.distance <= threshold + 1e-9);
  if (!eligible.length) return null;
  const priority = Math.min(...eligible.map((target) => target.priority ?? 0));
  const preferred = eligible.filter((target) => (target.priority ?? 0) === priority);
  const nearest = Math.min(...preferred.map((target) => target.distance));
  const close = preferred.filter((target) => target.distance <= nearest + tieband + 1e-9);
  close.sort((a, b) => {
    const dy = Math.abs(a.y - y) - Math.abs(b.y - y);
    if (Number.isFinite(dy) && Math.abs(dy) > 0.5) return dy;
    if (Number.isFinite(a.y) !== Number.isFinite(b.y)) return Number.isFinite(a.y) ? -1 : 1;
    return a.y - b.y || a.distance - b.distance;
  });
  return close[0]!;
}

export function snapReviewMagnet(
  time: number,
  targets: readonly ReviewMagnetTarget[],
  threshold: number,
  y: number
) {
  const ranked: RankedTarget[] = targets.map((target) => ({
    ...target,
    distance: Math.abs(target.time - time),
  }));
  const target = pickRankedMagnet(
    distinctTargets(ranked, y),
    threshold,
    y,
    threshold * (LANE_PREFERENCE_PX / SNAP_THRESHOLD_PX)
  );
  return target ? { time: target.time, candidate: target.time } : { time, candidate: null };
}

const NON_MAGNET_TARGET_SELECTOR = [
  '[data-review-snap-priority="none"]',
  '[data-review-snap-priority="history"]',
  '[data-ui="cursorFocusPath.timelineKeys"]',
  '[data-ui="gallery.videoReview.historyStrip"]',
  '[data-history-family]',
  '[data-review-track-muted="true"]',
  '[data-enabled="false"]',
].join(',');

/** Recorded interactions, cursor geometry, and disabled lanes/items do not provide timeline magnet targets. */
export function reviewTimelineMagnetPriority(node: HTMLElement): number | null {
  return node.closest(NON_MAGNET_TARGET_SELECTOR) ? null : 0;
}

/** Alt temporarily inverts the shared magnet toggle without mutating persisted state. */
export function isReviewTimelineMagnetActive(enabled: boolean, invertModifier = false): boolean {
  return enabled !== invertModifier;
}

function showTarget(snapshot: Snapshot, target?: ReviewMagnetHighlight | null) {
  const previous = snapshot.highlighted;
  if (previous?.element === target?.element && previous?.edge === target?.edge) return;
  if (previous && previous.element !== target?.element)
    delete previous.element.dataset['reviewMagnetEdge'];
  snapshot.highlighted = target ?? undefined;
  if (target) target.element.dataset['reviewMagnetEdge'] = target.edge;
  const { guide, duration } = snapshot;
  if (!guide) return;
  if (target?.displayTime === undefined || duration <= 0) {
    guide.style.removeProperty('left');
    delete guide.dataset['active'];
    return;
  }
  const ratio = target.displayTime / duration;
  const gutter = 'var(--review-track-gutter, 0px)';
  guide.style.left = `min(100% - 1px, ${gutter} + (100% - ${gutter}) * ${ratio})`;
  const row = snapshot.targets.find((candidate) => candidate.element === target.element);
  if (row) guide.style.setProperty('--snap-row', row.y - snapshot.planeTop + 'px');
  else guide.style.removeProperty('--snap-row');
  guide.dataset['active'] = 'true';
}

function toDisplayTime(
  time: number,
  domain: ReviewTimelineSnapDomain,
  display: ReviewTimelineDisplayMap | undefined,
  edge?: 'start' | 'end'
): number | undefined {
  if (!display) return undefined;
  if (domain === 'display') return time;
  return domain === 'source'
    ? display.sourceToDisplay(time, edge)
    : display.resultToDisplay(time, edge);
}

function mapTargetToConsumerTime(
  target: ReviewMagnetTarget,
  domain: ReviewTimelineSnapDomain,
  display: ReviewTimelineDisplayMap | undefined,
  clock: Clock | undefined
): number {
  const edge = target.edge === 'point' ? undefined : target.edge;
  if (clock) {
    return target.displayTime !== undefined && clock.fromDisplay
      ? clock.fromDisplay(target.displayTime)
      : (clock.fromSource?.(target.time, edge) ?? clock.output?.(target.time) ?? target.time);
  }
  if (domain === 'display') {
    return (
      target.displayTime ?? (display ? display.sourceToDisplay(target.time, edge) : target.time)
    );
  }
  if (domain === 'result') {
    if (!display) return target.time;
    const displayTime = target.displayTime ?? display.sourceToDisplay(target.time, edge);
    return display.displayToResult(displayTime);
  }
  return target.time;
}

function evaluatePointSnap(
  owner: OwnerState | null,
  request: ReviewTimelinePointSnapRequest,
  options: ReviewTimelineMagnetOptions,
  extendFrom?: number
): ReviewTimelineSnapMatch {
  const { time, edge, candidates = [], threshold, bounds, bypass } = request;
  const empty: ReviewTimelineSnapMatch = {
    time,
    candidate: null,
    distance: Infinity,
    target: null,
  };
  const snapshot = owner?.snapshot ?? null;
  const enabled = owner ? owner.enabled : true;
  const invertModifier = bypass ?? snapshot?.bypass ?? false;
  if (snapshot?.motion.passing || !isReviewTimelineMagnetActive(enabled, invertModifier))
    return empty;

  if (!snapshot) {
    const activeThreshold = threshold ?? 0;
    if (activeThreshold <= 0 || !candidates.length) return empty;
    const eligible = bounds
      ? candidates.filter((value) => value >= bounds.start && value <= bounds.end)
      : candidates;
    const fallback = snapTimelineTime(time, eligible, activeThreshold);
    return fallback.candidate === null
      ? empty
      : {
          time: fallback.time,
          candidate: fallback.candidate,
          distance: Math.abs(fallback.time - time),
          target: null,
        };
  }

  const display = owner?.display;
  const { domain } = options;
  // Playback clamps to the last frame. A drag must keep accumulating distance past it.
  const queryDisplay =
    display && domain === 'result' && extendFrom !== undefined && time > extendFrom
      ? display.duration + (time - extendFrom)
      : toDisplayTime(time, domain, display, edge);
  const usePx = snapshot.pxPerDisplaySec !== null && queryDisplay !== undefined;
  const activeThreshold = usePx
    ? threshold !== undefined && threshold <= 0
      ? 0
      : SNAP_THRESHOLD_PX
    : (threshold ?? 0);
  if (activeThreshold <= 0) return empty;
  const tieband = usePx
    ? LANE_PREFERENCE_PX
    : activeThreshold * (LANE_PREFERENCE_PX / SNAP_THRESHOLD_PX);

  const margin = (activeThreshold * MAGNET_RELEASE_MARGIN_PX) / SNAP_THRESHOLD_PX;
  const ranked: RankedTarget[] = [];
  for (const target of snapshot.targets) {
    const mapped = mapTargetToConsumerTime(target, domain, display, options.clock);
    if (!Number.isFinite(mapped)) continue;
    if (bounds && (mapped < bounds.start || mapped > bounds.end)) continue;
    const targetDisplay =
      target.displayTime ??
      (display
        ? display.sourceToDisplay(target.time, target.edge === 'point' ? undefined : target.edge)
        : undefined);
    if (
      options.filterDisplay &&
      targetDisplay !== undefined &&
      !options.filterDisplay(targetDisplay)
    )
      continue;
    const distance =
      usePx && targetDisplay !== undefined
        ? Math.abs(targetDisplay - queryDisplay) * snapshot.pxPerDisplaySec!
        : Math.abs(mapped - time);
    if (distance <= activeThreshold + margin + 1e-9)
      ranked.push({ ...target, time: mapped, distance });
  }

  for (const value of candidates) {
    if (!Number.isFinite(value)) continue;
    if (bounds && (value < bounds.start || value > bounds.end)) continue;
    const candidateDisplay = toDisplayTime(value, domain, display, edge);
    if (
      options.filterDisplay &&
      candidateDisplay !== undefined &&
      !options.filterDisplay(candidateDisplay)
    )
      continue;
    const distance =
      usePx && candidateDisplay !== undefined
        ? Math.abs(candidateDisplay - queryDisplay) * snapshot.pxPerDisplaySec!
        : Math.abs(value - time);
    if (distance <= activeThreshold + margin + 1e-9)
      ranked.push({
        time: value,
        y: Infinity,
        distance,
        ...(candidateDisplay !== undefined && { displayTime: candidateDisplay }),
      });
  }

  const distinct = distinctTargets(ranked, snapshot.y);
  const nearest = pickRankedMagnet(distinct, activeThreshold, snapshot.y, tieband);
  const held =
    snapshot.highlighted &&
    distinct.find(
      (item) =>
        item.element === snapshot.highlighted?.element && item.edge === snapshot.highlighted?.edge
    );
  const preferPointer =
    held &&
    nearest &&
    Math.abs(nearest.y - snapshot.y) + LANE_SWITCH_MARGIN < Math.abs(held.y - snapshot.y);
  const picked =
    held &&
    !preferPointer &&
    held.distance <= activeThreshold + margin &&
    (!nearest || held.distance <= nearest.distance + margin)
      ? held
      : nearest;
  if (!picked) return empty;
  return {
    time: picked.time,
    candidate: picked.time,
    distance: picked.distance,
    target:
      picked.element && picked.edge
        ? {
            element: picked.element,
            edge: picked.edge,
            ...(picked.displayTime !== undefined && { displayTime: picked.displayTime }),
          }
        : null,
  };
}

/** Structure gestures use the same visible video endpoints as the timeline solver. */
export function useVisibleClipEdges() {
  const owner = useContext(Context);
  return () =>
    (owner?.current.snapshot?.targets ?? []).flatMap((target) =>
      target.element?.hasAttribute('data-review-clip-target')
        ? [target.displayTime ?? target.time]
        : []
    );
}

/** Snapshot authored endpoint attributes once per gesture; drag updates do not traverse the scene. */
export function ReviewTimelineMagnets({
  children,
  display,
  sourceTime,
  enabled = true,
}: {
  children: ReactNode;
  display?: ReviewTimelineDisplayMap | undefined;
  sourceTime?: ((display: number) => number) | undefined;
  enabled?: boolean | undefined;
}) {
  const owner = useRef<OwnerState>({
    snapshot: null,
    enabled,
    display,
    listeners: new Set(),
  });
  owner.current.enabled = enabled;
  owner.current.display = display;

  useEffect(() => {
    const snapshot = owner.current.snapshot;
    if (!snapshot) return;
    clearTimeout(snapshot.motion.timer);
    snapshot.motion.passing = false;
    if (!isReviewTimelineMagnetActive(enabled, snapshot.bypass)) {
      showTarget(snapshot, null);
    }
    for (const listener of owner.current.listeners) listener(snapshot.bypass);
  }, [enabled]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const snapshot = owner.current.snapshot;
      if (event.key !== 'Alt' || !snapshot) return;
      const nextBypass = event.type === 'keydown';
      if (snapshot.bypass === nextBypass) return;
      snapshot.bypass = nextBypass;
      clearTimeout(snapshot.motion.timer);
      snapshot.motion.passing = false;
      if (!isReviewTimelineMagnetActive(owner.current.enabled, snapshot.bypass)) {
        showTarget(snapshot, null);
      }
      for (const listener of owner.current.listeners) listener(snapshot.bypass);
    };
    const cancel = () => {
      clearTimeout(owner.current.snapshot?.motion.timer);
      if (owner.current.snapshot) showTarget(owner.current.snapshot, null);
      owner.current.snapshot = null;
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, []);

  const toSource = display?.displayToSource ?? sourceTime;

  const begin = (event: PointerEvent<HTMLDivElement>) => {
    clearTimeout(owner.current.snapshot?.motion.timer);
    if (owner.current.snapshot) showTarget(owner.current.snapshot, null);
    owner.current.snapshot = null;
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    // Ruler clicks and playback-range edges own unsnapped time navigation.
    if (event.target.closest('[data-ui="gallery.videoReview.ruler"],[data-playback-range-edge]'))
      return;
    const plane = event.target.closest<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]');
    if (!plane) return;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    const planeRect = plane.getBoundingClientRect();
    const planeWidth = planeRect.width - gutter;
    const pxPerDisplaySec =
      display && display.duration > 0 && planeWidth > 0 ? planeWidth / display.duration : null;

    const own = event.target.closest(
      '[data-review-removal-key],[data-review-action-key],[data-cursor-focus-key],[data-review-clip-target]'
    );
    const ownRect = own instanceof HTMLElement ? own.getBoundingClientRect() : null;
    const lane =
      !ownRect || (ownRect.width <= 0 && ownRect.height <= 0)
        ? event.target.closest('[data-review-track-row],[data-review-track]')
        : null;
    const laneRect = lane instanceof HTMLElement ? lane.getBoundingClientRect() : null;
    const originY =
      ownRect && (ownRect.width > 0 || ownRect.height > 0)
        ? ownRect.top + ownRect.height / 2
        : laneRect && (laneRect.width > 0 || laneRect.height > 0)
          ? laneRect.top + laneRect.height / 2
          : event.clientY;

    const viewport = plane.closest('[data-ui="gallery.videoReview.timelineViewport"]');
    const readTargets = () => {
      const scroll = viewport?.scrollTop ?? 0;
      const bounds = viewport?.getBoundingClientRect();
      const ruler = plane.querySelector('[data-ui="gallery.videoReview.rulerRow"]');
      const top = ruler?.getBoundingClientRect().bottom ?? bounds?.top ?? 0;
      const targets: ReviewMagnetTarget[] = [];
      const movingGroup = own?.hasAttribute('data-review-clip-group');
      for (const node of plane.querySelectorAll<HTMLElement>('[data-review-snap-start]')) {
        if (own && (node === own || own.contains(node))) continue;
        if (movingGroup && node.hasAttribute('data-review-clip-group')) continue;
        const priority = reviewTimelineMagnetPriority(node);
        if (priority === null) continue;
        const rect = node.getBoundingClientRect();
        // Preserve zero-width vertical point markers while skipping hidden 0x0 targets.
        if (rect.width <= 0 && rect.height <= 0) continue;
        if (
          bounds?.height &&
          (rect.bottom <= (ruler?.contains(node) ? bounds.top : top) ||
            rect.top >= bounds.bottom ||
            rect.right < bounds.left + gutter ||
            rect.left > bounds.right)
        )
          continue;
        if (node.checkVisibility && !node.checkVisibility({ visibilityProperty: true })) continue;
        const y = rect.top + rect.height / 2 + scroll;
        const data = node.dataset;
        const itemId =
          data['audioId'] ??
          data['textId'] ??
          data['reviewSound'] ??
          data['annotationEffectId'] ??
          data['reviewRemovalKey']?.replace(/^[^:]+:/, '') ??
          data['reviewActionKey']?.replace(/^telemetry:[^:]+:/, '');
        const isDisplayDomain = Boolean(node.closest('[data-review-snap-domain="display"]'));
        for (const [index, value] of [
          node.dataset['reviewSnapStart'],
          node.dataset['reviewSnapEnd'],
        ].entries()) {
          if (value === undefined || !value.trim()) continue;
          const valueTime = Number(value);
          if (!Number.isFinite(valueTime) || valueTime < 0) continue;
          const edge: 'start' | 'end' | 'point' =
            node.dataset['reviewSnapStart'] === node.dataset['reviewSnapEnd']
              ? 'point'
              : index === 0
                ? 'start'
                : 'end';
          const x =
            edge === 'end' ? rect.right : edge === 'point' ? rect.left + rect.width / 2 : rect.left;
          if (bounds?.width && (x < bounds.left + gutter - 1 || x > bounds.right + 1)) continue;
          const time = isDisplayDomain && toSource ? toSource(valueTime) : valueTime;
          const displayTime = isDisplayDomain
            ? valueTime
            : display
              ? display.sourceToDisplay(valueTime, edge === 'point' ? undefined : edge)
              : undefined;
          if (Number.isFinite(time) && time >= 0)
            targets.push({
              time,
              ...(displayTime !== undefined && Number.isFinite(displayTime) ? { displayTime } : {}),
              y,
              priority,
              element: node,
              itemId,
              edge,
            });
        }
      }
      return targets;
    };
    // Disabled gestures still track modifiers. Only measure candidates if Alt activates snapping.
    let scroll = viewport?.scrollTop;
    let horizontal = viewport?.scrollLeft;
    let targets = isReviewTimelineMagnetActive(owner.current.enabled, event.altKey)
      ? readTargets()
      : undefined;
    owner.current.snapshot = {
      guide: plane.querySelector<HTMLElement>('[data-review-magnet-guide]'),
      duration: display?.duration ?? 0,
      get targets() {
        if (scroll !== viewport?.scrollTop || horizontal !== viewport?.scrollLeft) {
          scroll = viewport?.scrollTop;
          horizontal = viewport?.scrollLeft;
          targets = undefined;
        }
        targets ??= readTargets();
        return targets;
      },
      viewport,
      planeTop: planeRect.top + (viewport?.scrollTop ?? 0),
      y: originY + (viewport?.scrollTop ?? 0),
      pxPerDisplaySec,
      motion: { x: event.clientX, time: event.timeStamp, passing: false, started: false },
      pointerId: event.pointerId,
      bypass: event.altKey,
    };
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const snapshot = owner.current.snapshot;
    if (!snapshot || snapshot.pointerId !== event.pointerId) return;
    snapshot.bypass = event.altKey;
    snapshot.y = event.clientY + (snapshot.viewport?.scrollTop ?? 0);
    const motion = snapshot.motion;
    clearTimeout(motion.timer);
    // Explicit Alt inversion wins even during a fast pass.
    if (!owner.current.enabled || event.altKey) {
      motion.passing = false;
      motion.x = event.clientX;
      motion.time = event.timeStamp;
      if (!isReviewTimelineMagnetActive(owner.current.enabled, event.altKey))
        showTarget(snapshot, null);
      return;
    }
    const distance = Math.abs(event.clientX - motion.x);
    const elapsed = event.timeStamp - motion.time;
    // Accumulate small samples on high-frequency mice. Do not count a long
    // press before the first movement as part of the travel time.
    if (elapsed >= 32 || distance >= 4) {
      const interval = motion.started ? elapsed : Math.min(elapsed, 40);
      const speed = (1000 * distance) / Math.max(1, interval);
      motion.started = true;
      // Speed gates acquisition only. Once snapped, the release distance
      // controls detachment so a noisy pointer sample cannot drop the guide.
      motion.passing = !snapshot.highlighted && speed >= (motion.passing ? AIM_SPEED : PASS_SPEED);
      motion.x = event.clientX;
      motion.time = event.timeStamp;
    }
    if (!motion.passing) return;
    showTarget(snapshot, null);
    motion.timer = setTimeout(() => {
      if (owner.current.snapshot !== snapshot) return;
      motion.passing = false;
      if (!owner.current.enabled || snapshot.bypass) return;
      for (const listener of owner.current.listeners) listener(false);
    }, SETTLE_MS);
  };

  const end = (event: PointerEvent<HTMLDivElement>) => {
    const snapshot = owner.current.snapshot;
    if (!snapshot || snapshot.pointerId !== event.pointerId) return;
    snapshot.bypass = event.altKey;
    clearTimeout(snapshot.motion.timer);
    // Keep the snapshot through the complete native capture/bubble dispatch.
    setTimeout(() => {
      if (owner.current.snapshot !== snapshot) return;
      showTarget(snapshot, null);
      owner.current.snapshot = null;
    }, 0);
  };

  return (
    <Context value={owner}>
      <div
        className="contents"
        onPointerDownCapture={begin}
        onPointerMoveCapture={move}
        onPointerUpCapture={end}
        onPointerCancelCapture={end}
      >
        {children}
      </div>
    </Context>
  );
}

/** Shared pure timeline magnet contract: evaluate without side effects, then highlight only accepted targets. */
export function useReviewTimelineMagnet(
  options: ReviewTimelineMagnetOptions
): ReviewTimelineMagnet {
  const owner = useContext(Context);
  const latest = useRef(options);
  latest.current = options;

  return useMemo<ReviewTimelineMagnet>(
    () => ({
      movingEdges: (edges, delta, threshold, bypass, ignored, held) => {
        const state = owner?.current;
        const snapshot = state?.snapshot;
        if (
          !state ||
          !snapshot ||
          snapshot.motion.passing ||
          !edges.length ||
          threshold <= 0 ||
          !isReviewTimelineMagnetActive(state.enabled, bypass)
        )
          return [];
        const { domain, clock } = latest.current;
        const margin = (threshold * MAGNET_RELEASE_MARGIN_PX) / SNAP_THRESHOLD_PX;
        const matches: {
          offset: number;
          time: number;
          target: ReviewMagnetHighlight;
          score: number;
          laneDistance: number;
        }[] = [];
        for (const target of snapshot.targets) {
          const { element, edge, displayTime } = target;
          if (!element || !edge) continue;
          if (target.itemId && ignored.has(target.itemId)) continue;
          const time = mapTargetToConsumerTime(target, domain, state.display, clock);
          if (!Number.isFinite(time)) continue;
          const center = time - delta;
          let lo = 0,
            hi = edges.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (edges[mid]! < center - margin - threshold) lo = mid + 1;
            else hi = mid;
          }
          for (let i = lo; i < edges.length && edges[i]! <= center + threshold + margin; i++) {
            const offset = time - edges[i]!;
            const retain =
              held !== undefined &&
              sameInstant(held, offset) &&
              snapshot.highlighted?.element === element &&
              snapshot.highlighted.edge === edge;
            const score = Math.abs(offset - delta) - (retain ? margin : 0);
            if (score > threshold + 1e-9) continue;
            matches.push({
              offset,
              time,
              score,
              laneDistance: Math.abs(target.y - snapshot.y),
              target: { element, edge, ...(displayTime !== undefined && { displayTime }) },
            });
          }
        }
        matches.sort(
          (a, b) => a.score - b.score || a.laneDistance - b.laneDistance || a.time - b.time
        );
        return matches;
      },
      point: (request) => evaluatePointSnap(owner?.current ?? null, request, latest.current),
      range: (request) => {
        if (request.edge === 'start') {
          const match = evaluatePointSnap(
            owner?.current ?? null,
            {
              time: request.start,
              edge: 'start',
              candidates: request.candidates,
              threshold: request.threshold,
              bounds: request.startBounds,
              bypass: request.bypass,
            },
            latest.current
          );
          return { edge: 'start', ...match };
        }
        if (request.edge === 'end') {
          const match = evaluatePointSnap(
            owner?.current ?? null,
            {
              time: request.end,
              edge: 'end',
              candidates: request.candidates,
              threshold: request.threshold,
              bounds: request.endBounds,
              bypass: request.bypass,
            },
            latest.current
          );
          return { edge: 'end', ...match };
        }
        const startMatch = evaluatePointSnap(
          owner?.current ?? null,
          {
            time: request.start,
            edge: 'start',
            candidates: request.candidates,
            threshold: request.threshold,
            bounds: request.startBounds,
            bypass: request.bypass,
          },
          latest.current,
          request.extendFrom
        );
        if (request.skipEnd) return { edge: 'start', ...startMatch };
        const endMatch = evaluatePointSnap(
          owner?.current ?? null,
          {
            time: request.end,
            edge: 'end',
            candidates: request.candidates,
            threshold: request.threshold,
            bounds: request.endBounds,
            bypass: request.bypass,
          },
          latest.current,
          request.extendFrom
        );
        const snapshot = owner?.current.snapshot;
        const previous = snapshot?.highlighted;
        const margin =
          (snapshot?.pxPerDisplaySec ? 1 : (request.threshold ?? 0) / SNAP_THRESHOLD_PX) *
          MAGNET_RELEASE_MARGIN_PX;
        const score = (match: ReviewTimelineSnapMatch) =>
          match.distance -
          (previous &&
          match.target?.element === previous.element &&
          match.target.edge === previous.edge
            ? margin
            : 0);
        if (
          startMatch.candidate !== null &&
          (endMatch.candidate === null ||
            score(startMatch) < score(endMatch) ||
            (score(startMatch) === score(endMatch) && (startMatch.target || !endMatch.target)))
        ) {
          return { edge: 'start', ...startMatch };
        }
        if (endMatch.candidate !== null) return { edge: 'end', ...endMatch };
        return {
          edge: 'start',
          time: request.start,
          candidate: null,
          distance: Infinity,
          target: null,
        };
      },
      highlight: (target) => {
        const state = owner?.current;
        const snapshot = state?.snapshot;
        if (!snapshot) return;
        showTarget(
          snapshot,
          isReviewTimelineMagnetActive(state.enabled, snapshot.bypass) ? target : null
        );
      },
      subscribe: (listener) => {
        if (owner) {
          owner.current.listeners.add(listener);
          return () => {
            owner.current.listeners.delete(listener);
          };
        }
        const onKey = (event: KeyboardEvent) => {
          if (event.key !== 'Alt' || event.repeat) return;
          listener(event.type === 'keydown');
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
        return () => {
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('keyup', onKey, true);
        };
      },
    }),
    [owner]
  );
}

/** Re-evaluates an active timeline drag when magnet eligibility changes. */
export function useReviewTimelineMagnetModifier(
  magnet: ReviewTimelineMagnet,
  onChange: (bypass: boolean) => void
): void {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => magnet.subscribe((bypass) => latest.current(bypass)), [magnet]);
}
