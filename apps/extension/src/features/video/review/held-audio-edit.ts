import type { QuickEditAudioClip } from './advanced/types';
import type { ReviewTimeSegment } from './time-segment';
import type { createReviewDisplayMap } from './timeline';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  moveReviewVisualDisplayRange,
  projectReviewVisualAnchor,
  reviewVisualAnchorDuration,
} from './visual-anchor';

type Display = ReturnType<typeof createReviewDisplayMap>;
type Placement = NonNullable<QuickEditAudioClip['freezePlacement']>;

const displaySegments = new WeakMap<Display, ReviewTimeSegment[]>();
const minimumNativeDuration = 0.001;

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
    axis = display.parts.map(({ segment, start, end }) => ({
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
  return span.offset + Math.max(0, time - span.start) * span.rate;
}

/** Fits the unchanged native extent to a changed video or audio clock from the same start. */
export function refitHeldAudioPlacement(clip: QuickEditAudioClip, display: Display) {
  const placement = clip.freezePlacement;
  if (!placement) return null;
  const { start } = heldAudioDisplayRange(placement, display);
  const phase = clip.duration / (clip.tempo ?? 1);
  const moved = moveReviewVisualDisplayRange(display, phase, start);
  const end = moved?.start === start ? moved.end : display.duration;
  const captured = anchorReviewVisualDisplay({ start, end }, display);
  return captured.visualAnchor?.length &&
    captured.visualAnchor.length <= MAX_REVIEW_VISUAL_ANCHOR_SPANS
    ? { ...clip, timelineStart: captured.start, freezePlacement: captured.visualAnchor }
    : null;
}

function slicePhase(placement: Placement, from: number, to: number): Placement {
  return placement.flatMap((span) => {
    const start = Math.max(from, span.offset);
    const end = Math.min(to, span.offset + (span.end - span.start) / span.rate);
    if (end <= start) return [];
    return [
      {
        ...span,
        start: start === span.offset ? span.start : span.start + (start - span.offset) * span.rate,
        end: Math.min(span.end, span.start + (end - span.offset) * span.rate),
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
