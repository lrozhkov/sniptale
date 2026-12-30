import type { ReviewEdit } from './types';
import type { QuickEditAudioClip } from './advanced/types';
import { reviewSegmentSourceTime, type ReviewTimeSegment } from './time-segment';
import { SpeedRamp } from './speed-ramp';
import {
  getIndependentReviewAudioPlacement,
  createReviewSegmentDisplayMap,
  reviewSegmentAtResult,
  sourceToReviewResult,
  createReviewDisplayMap,
} from './timeline';
import {
  anchorReviewVisualBounded,
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  moveReviewVisualDisplayRange,
  projectReviewVisualAnchor,
  visualPhaseAt,
  phaseEnd,
  sourceAtPhase,
  reviewVisualAnchorDuration,
  type ReviewVisualPlacement,
} from './visual-anchor';

type Display = ReturnType<typeof createReviewDisplayMap>;
type Placement = NonNullable<QuickEditAudioClip['freezePlacement']>;

const displaySegments = new WeakMap<Display, ReviewTimeSegment[]>();
const audioPlacementDisplays = new WeakMap<readonly ReviewTimeSegment[], Display>();
const independentPlacements = new WeakMap<
  QuickEditAudioClip,
  WeakMap<readonly ReviewTimeSegment[], Placement>
>();
const minimumNativeDuration = 0.001;

/** Adds external-audio coverage without extending any physical recording clock. */
export function withReviewAudioTail(segments: readonly ReviewTimeSegment[], sourceEnd: number) {
  const last = segments.at(-1);
  if (!last || sourceEnd <= last.sourceEnd) return segments;
  return [
    ...segments,
    {
      kind: 'keep' as const,
      sourceStart: last.sourceEnd,
      sourceEnd,
      resultStart: last.resultEnd,
      resultEnd: last.resultEnd + sourceEnd - last.sourceEnd,
      rate: 1,
    },
  ];
}

/** Authoring keeps the independent audio pauses and includes source hidden by Cut. */
export function independentReviewAudioDisplay(segments: readonly ReviewTimeSegment[]) {
  const authoring = getIndependentReviewAudioPlacement(segments)?.authoring().segments;
  if (!authoring) return undefined;
  let display = audioPlacementDisplays.get(authoring);
  if (!display) {
    display = createReviewSegmentDisplayMap(authoring.at(-1)?.sourceEnd ?? 0, authoring);
    audioPlacementDisplays.set(authoring, display);
  }
  return display;
}

/** Restores native phase across opted-out holds before applying the current Cuts. */
export function projectHeldAudioPlacement(
  clip: QuickEditAudioClip,
  placement: Placement,
  segments: readonly ReviewTimeSegment[]
): Placement {
  const clock = getIndependentReviewAudioPlacement(segments);
  if (!clock || !placement.some((span) => span.freezeId && clock.skippedHolds.has(span.freezeId)))
    return placement;
  let projections = independentPlacements.get(clip);
  const cached = projections?.get(segments);
  if (cached) return cached;

  const authoring = clock.authoring();
  const first = placement[0]!;
  const hold = first.freezeId
    ? (authoring.audioHolds.get(first.freezeId) ?? authoring.sceneHolds.get(first.freezeId))
    : undefined;
  const start = hold
    ? hold.resultStart + first.start
    : sourceToReviewResult(first.sourceTime ?? first.start, authoring.segments);
  const end = (start ?? 0) + clip.duration / (clip.tempo ?? 1);
  const tail = placement.at(-1)!;
  const physical = authoring.segments.at(-1);
  const coverage =
    physical && !tail.freezeId && tail.end > physical.sourceEnd
      ? withReviewAudioTail(authoring.segments, physical.sourceEnd + end - physical.resultEnd)
      : authoring.segments;
  const rebuilt =
    start === null
      ? null
      : anchorReviewVisualBounded<ReviewVisualPlacement>(
          { start, end },
          coverage,
          MAX_REVIEW_VISUAL_ANCHOR_SPANS
        )?.item.visualAnchor;
  const projected = rebuilt?.length ? rebuilt : placement;
  if (!projections) {
    projections = new WeakMap();
    independentPlacements.set(clip, projections);
  }
  projections.set(segments, projected);
  return projected;
}

/** Moves an explicit retained clip against the audio authoring clock behind the scene ruler. */
export function editIndependentHeldAudioPlacement(
  args: Omit<Parameters<typeof editHeldAudioPlacement>[0], 'placementDisplay'> & {
    segments: readonly ReviewTimeSegment[];
  }
): QuickEditAudioClip {
  const placement = args.clip.freezePlacement;
  const display = independentReviewAudioDisplay(args.segments);
  if (!placement || !display) return args.clip;
  const result = Math.max(0, args.display.displayToResult(args.target));
  const lanePart = reviewSegmentAtResult(args.segments, result);
  const hold = lanePart?.freezeId
    ? display.parts.find(({ segment }) => segment.freezeId === lanePart.freezeId)
    : undefined;
  const target = lanePart
    ? hold
      ? hold.start + result - lanePart.resultStart
      : display.sourceToDisplay(reviewSegmentSourceTime(lanePart, result))
    : display.duration;
  const clip = {
    ...args.clip,
    freezePlacement: projectHeldAudioPlacement(args.clip, placement, args.segments),
  };
  return editHeldAudioPlacement({ ...args, clip, display, target });
}

/** Includes authoring positions under Cut as well as positions inside retained Freeze intervals. */
export function heldAudioDisplayRange(placement: Placement, display: Display) {
  const anchored = { start: 0, end: 0, visualAnchor: placement };
  return {
    start: displayReviewVisualAnchor(anchored, display),
    end: displayReviewVisualAnchor(anchored, display, reviewVisualAnchorDuration(placement)),
  };
}

/** Resolves the original phase at a display coordinate, including muted source intervals. */
export function heldAudioPhaseAtDisplay(placement: Placement, display: Display, time: number) {
  let axis = displaySegments.get(display);
  if (!axis) {
    // The ruler uses source seconds. Only the captured placement supplies sample phase.
    axis = display.parts.map(({ segment: { ramp: _ramp, ...segment }, start, end }) => ({
      ...segment,
      kind: segment.kind === 'freeze' ? 'freeze' : 'keep',
      rate: segment.kind === 'freeze' ? 0 : 1,
      resultStart: start,
      resultEnd: end,
    }));
    displaySegments.set(display, axis);
  }
  const spans = projectReviewVisualAnchor(placement, axis);
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.end < time) lo = mid + 1;
    else hi = mid;
  }
  const span = spans[lo];
  if (!span) return reviewVisualAnchorDuration(placement);
  return visualPhaseAt(span, Math.max(time, span.start));
}

/** Keep the original audio under cuts when the editor changes the voice speed. */
export function heldVoiceoverDisplay(duration: number, edits: readonly ReviewEdit[]) {
  return createReviewDisplayMap(
    duration,
    edits.filter((edit) => edit.kind !== 'cut')
  );
}

/** Fits the unchanged native extent to a changed video or audio clock from the same start. */
export function refitHeldAudioPlacement(clip: QuickEditAudioClip, display: Display) {
  const placement = clip.freezePlacement;
  if (!placement) return null;
  const phase = clip.duration / (clip.tempo ?? 1);
  const tail = placement.at(-1)!;
  const physical = display.parts.at(-1)?.segment;
  const fitDisplay =
    physical && !tail.freezeId && tail.end > physical.sourceEnd
      ? createReviewSegmentDisplayMap(
          physical.sourceEnd + phase,
          withReviewAudioTail(
            display.parts.map(({ segment }) => segment),
            physical.sourceEnd + phase
          )
        )
      : display;
  const { start } = heldAudioDisplayRange(placement, fitDisplay);
  const moved = moveReviewVisualDisplayRange(fitDisplay, phase, start);
  const end = moved?.start === start ? moved.end : fitDisplay.duration;
  const captured = anchorReviewVisualDisplay({ start, end }, fitDisplay);
  return captured.visualAnchor?.length &&
    captured.visualAnchor.length <= MAX_REVIEW_VISUAL_ANCHOR_SPANS
    ? { ...clip, timelineStart: captured.start, freezePlacement: captured.visualAnchor }
    : null;
}

function slicePhase(placement: Placement, from: number, to: number): Placement {
  return placement.flatMap((span) => {
    const start = Math.max(from, span.offset);
    const end = Math.min(to, phaseEnd(span));
    if (end <= start) return [];
    const first = sourceAtPhase(span, start);
    const last = sourceAtPhase(span, end);
    const motion = span.ramp && SpeedRamp.restore(span.ramp, span.rate, span.start, span.end);
    return [
      {
        ...span,
        start: first,
        end: last,
        ...(motion && { ramp: motion.store(first, last) }),
        offset: start - from,
      },
    ];
  });
}

/** A deliberate move remaps placement. A trim preserves the phase of every untouched span. */
export function editHeldAudioPlacement(args: {
  clip: QuickEditAudioClip;
  display: Display;
  placementDisplay?: Display | undefined;
  edge: 'move' | 'start' | 'end';
  target: number;
  anchor?: 'start' | 'end';
  assetDuration?: number | undefined;
}): QuickEditAudioClip {
  const { clip, display, edge } = args;
  const placementDisplay = args.placementDisplay ?? display;
  const placement = clip.freezePlacement;
  if (!placement) return clip;
  const tempo = clip.tempo ?? 1;
  const phase = clip.duration / tempo;
  const target = Math.max(0, Math.min(display.duration, args.target));
  const range = heldAudioDisplayRange(placement, display);
  if (edge === 'move') {
    const moved = moveReviewVisualDisplayRange(placementDisplay, phase, target, args.anchor);
    if (!moved) return clip;
    const next = anchorReviewVisualDisplay(moved, placementDisplay);
    return next.visualAnchor?.length && next.visualAnchor.length <= MAX_REVIEW_VISUAL_ANCHOR_SPANS
      ? {
          ...clip,
          timelineStart: display.displayToResult(moved.start),
          freezePlacement: next.visualAnchor,
        }
      : clip;
  }
  const start = edge === 'start';
  let next: Placement;
  let duration = clip.duration;
  let sourceOffset = clip.sourceOffset;
  if (start ? target < range.start : target > range.end) {
    const avail = start
      ? sourceOffset
      : (args.assetDuration ?? sourceOffset + duration) - sourceOffset - duration;
    const extra = anchorReviewVisualDisplay(
      start ? { start: target, end: range.start } : { start: range.end, end: target },
      placementDisplay
    ).visualAnchor;
    if (!extra?.length || avail <= 0) return clip;
    const extraPhase = reviewVisualAnchorDuration(extra);
    const added = Math.min(extraPhase, avail / tempo);
    next = start
      ? [
          ...slicePhase(extra, extraPhase - added, extraPhase),
          ...placement.map((span) => ({ ...span, offset: span.offset + added })),
        ]
      : [
          ...placement,
          ...slicePhase(extra, 0, added).map((span) => ({ ...span, offset: span.offset + phase })),
        ];
    if (start) sourceOffset = Math.max(0, sourceOffset - added * tempo);
    duration += added * tempo;
  } else {
    const at = heldAudioPhaseAtDisplay(placement, display, target);
    const from = start ? Math.min(at, Math.max(0, phase - minimumNativeDuration / tempo)) : 0;
    const to = start ? phase : Math.min(phase, Math.max(at, minimumNativeDuration / tempo));
    next = slicePhase(placement, from, to);
    sourceOffset += from * tempo;
    duration = (to - from) * tempo;
  }
  if (!next.length || next.length > MAX_REVIEW_VISUAL_ANCHOR_SPANS) return clip;
  const nextRange = heldAudioDisplayRange(next, display);
  const fadeScale = Math.min(1, duration / (clip.fadeIn + clip.fadeOut || duration));
  return {
    ...clip,
    timelineStart: start ? display.displayToResult(nextRange.start) : clip.timelineStart,
    duration,
    sourceOffset,
    fadeIn: clip.fadeIn * fadeScale,
    fadeOut: clip.fadeOut * fadeScale,
    freezePlacement: next,
  };
}
