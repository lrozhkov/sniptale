import { videoItemOwner } from './montage/links';
import type { ReviewSequence } from './montage/model';
import {
  anchorReviewVisual,
  anchorReviewVisualBounded,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  anchorReviewVisualSource,
} from './visual-anchor';
import {
  projectReviewFocusClock,
  projectReviewVisualRange,
  retimeReviewResultRange,
} from './timeline-placement';
import {
  quickEditFocusType,
  resolveQuickEditActiveFocusRegions,
  resolveQuickEditFocusLink,
} from './advanced/focus-layout';
import { projectSourceFocusPhases } from '../project/motion/source-phase-projection';
import { fitQuickEditZoomTransitions } from './advanced/zoom';
import type { QuickEditZoomRegion } from './advanced/types';
import {
  buildReviewTimeMap,
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type ReviewTimeSegment,
} from './timeline';
import type { ReviewEdit } from './types';

export function reviewFocusSourceRange(
  region: Pick<QuickEditZoomRegion, 'start' | 'end'>,
  segments: readonly ReviewTimeSegment[]
) {
  const visible = segments.filter((part) => part.kind !== 'cut');
  const first = visible.find(
    (part) => region.start >= part.resultStart && region.start < part.resultEnd
  );
  const last = visible.find(
    (part) => region.end > part.resultStart && region.end <= part.resultEnd
  );
  if (!first || !last) return null;
  return {
    start:
      first.kind === 'freeze' ? first.sourceStart : reviewSegmentSourceTime(first, region.start),
    end: last.kind === 'freeze' ? last.sourceStart : reviewSegmentSourceTime(last, region.end),
  };
}

// Compare on the result clock. An authored recording range can be hidden or split by cuts.
export function hasReviewBindingConflict(
  regions: readonly QuickEditZoomRegion[],
  map: readonly ReviewTimeSegment[],
  sequence?: ReviewSequence
) {
  const reserved = regions.filter(
    (r) => !r.dormant && !r.overlapPolicy && ['zoom', '3d'].includes(quickEditFocusType(r))
  );
  if (!reserved.some((r) => r.binding === 'timeline')) return false;
  const visible = reserved.flatMap((region) => {
    if (region.binding === 'timeline') return [region];
    const slices = projectReviewFocus([region], map);
    const first = slices[0],
      last = slices.at(-1);
    return first && last ? [{ ...region, start: first.start, end: last.end }] : [];
  });
  const groups = new Map<string, typeof visible>();
  for (const shot of visible) {
    const family = shot.effect === '3d' ? '3d' : 'zoom';
    const key = family + ':' + (sequence ? videoItemOwner(sequence, 'focus', shot.id) : '');
    const group = groups.get(key) ?? [];
    group.push(shot);
    groups.set(key, group);
  }
  for (const shots of groups.values()) {
    shots.sort((a, b) => a.start - b.start);
    const indices = new Map(shots.map((shot, index) => [shot.id, index]));
    for (const [index, shot] of shots.entries()) {
      if (!shot.linkTo) continue;
      const target = indices.get(shot.linkTo);
      if (target === undefined) continue;
      if (shot.binding === 'timeline' || shots[target]?.binding === 'timeline') {
        if (target !== index + 1 || shots[target]!.start <= shot.end) return true;
      } else if (
        target > index + 1 &&
        shots.slice(index + 1, target).some((r) => r.binding === 'timeline')
      )
        return true;
    }
    let fixed = 0,
      moving = 0;
    for (const shot of shots) {
      if (shot.binding === 'timeline') {
        if (shot.start < Math.max(fixed, moving) - 1e-7) return true;
        fixed = shot.end;
      } else {
        if (shot.start < fixed - 1e-7) return true;
        moving = Math.max(moving, shot.end);
      }
    }
  }
  return false;
}

export function bindReviewFocus(
  region: QuickEditZoomRegion,
  binding: 'timeline' | 'recording',
  segments: readonly ReviewTimeSegment[],
  edges: { start?: number; end?: number } = {}
): QuickEditZoomRegion | null {
  if ((region.binding ?? 'recording') === binding) return region;
  const slices = projectReviewFocus([region], segments);
  const start = edges.start ?? slices[0]?.start;
  const end = edges.end ?? slices.at(-1)?.end;
  if (start === undefined || end === undefined) return null;
  const placed = placeReviewFocus({ ...region, binding }, { start, end }, segments);
  if (!placed || binding === 'timeline') return placed;
  const anchored = anchorReviewVisualBounded(placed, segments, MAX_REVIEW_VISUAL_ANCHOR_SPANS);
  return anchored?.spanCount ? anchored.item : null;
}

/** Move on the result clock. An explicit display drag can include hidden source spans. */
export function placeReviewFocus(
  region: QuickEditZoomRegion,
  range: Pick<QuickEditZoomRegion, 'start' | 'end' | 'visualAnchor'>,
  segments: readonly ReviewTimeSegment[]
): QuickEditZoomRegion | null {
  const { start, end } = range;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    (!range.visualAnchor && end > (segments.at(-1)?.resultEnd ?? 0))
  )
    return null;
  const { sourceAnchor, visualAnchor, dormant: _dormant, ...base } = region;
  const placement = { ...base, start, end, timeDomain: 'result' as const };
  if (region.binding === 'timeline')
    return end <= (segments.at(-1)?.resultEnd ?? 0) ? fitQuickEditZoomTransitions(placement) : null;
  if (range.visualAnchor)
    return fitQuickEditZoomTransitions({ ...placement, visualAnchor: range.visualAnchor });
  if (!sourceAnchor && !visualAnchor) return fitQuickEditZoomTransitions(placement);
  const anchored = anchorReviewVisualBounded(placement, segments, MAX_REVIEW_VISUAL_ANCHOR_SPANS);
  return anchored?.spanCount ? fitQuickEditZoomTransitions(anchored.item) : null;
}

function resultBoundary(time: number, segments: readonly ReviewTimeSegment[], end: boolean) {
  const part = segments.find(
    (segment) =>
      segment.kind !== 'cut' &&
      (end
        ? time > segment.sourceStart && time <= segment.sourceEnd
        : time >= segment.sourceStart && time < segment.sourceEnd)
  );
  return part ? reviewSegmentResultTime(part, time) : null;
}

/** Reanchors surviving focus to the same source frames as one edit history operation. */
export function reconcileReviewFocus(args: {
  regions: readonly QuickEditZoomRegion[];
  duration: number;
  before: readonly ReviewEdit[];
  after: readonly ReviewEdit[];
  edit: ReviewEdit | null;
  preserveUnderCuts?: true;
  preserveVisualAnchors?: true;
}): QuickEditZoomRegion[] {
  const previous = buildReviewTimeMap(args.duration, args.before);
  const next = buildReviewTimeMap(args.duration, args.after);
  if (args.preserveUnderCuts) {
    const frozenSourceMap =
      args.preserveVisualAnchors &&
      args.before.some((edit) => edit.kind === 'freeze') &&
      args.regions.some((region) => region.sourceAnchor && !region.visualAnchor)
        ? buildReviewTimeMap(
            args.duration,
            args.before.filter((edit) => edit.kind !== 'cut')
          )
        : undefined;
    return args.regions.map((region) => {
      if (region.binding === 'timeline' || region.visualAnchor) return region;
      if (args.preserveVisualAnchors) {
        if (region.timeDomain === 'result') return anchorReviewVisual(region, previous);
        if (region.sourceAnchor && frozenSourceMap) {
          const frozenPlacement = projectReviewVisualRange(region.sourceAnchor, frozenSourceMap);
          if (frozenPlacement)
            return anchorReviewVisual({ ...region, ...frozenPlacement }, frozenSourceMap);
        }
        if (region.sourceAnchor) {
          const anchor = region.sourceAnchor;
          return next.some(
            (part) =>
              part.kind === 'cut' && anchor.start < part.sourceEnd && anchor.end > part.sourceStart
          )
            ? { ...region, visualAnchor: anchorReviewVisualSource(anchor) }
            : region;
        }
      }
      if (region.timeDomain === 'result') {
        const range = retimeReviewResultRange(region, previous, next);
        return range.end > range.start ? { ...region, ...range } : { ...region, dormant: true };
      }
      if (region.dormant) return region;
      const anchor = region.sourceAnchor ?? reviewFocusSourceRange(region, previous);
      if (!anchor) return { ...region, dormant: true };
      const visible = projectReviewVisualRange(anchor, next);
      return {
        ...region,
        sourceAnchor: anchor,
        ...(visible ?? {}),
      };
    });
  }
  const cut = args.edit?.kind === 'cut' ? args.edit : null;
  const sourceRanges = new Map(
    args.regions.map((region) => [region.id, reviewFocusSourceRange(region, previous)])
  );
  const intersects = (start: number, end: number) => !!cut && start < cut.end && end > cut.start;
  const regions = args.regions.flatMap((region) => {
    if (region.dormant) return [region];
    const range = sourceRanges.get(region.id);
    if (!range) return [{ ...region, dormant: true }];
    if (intersects(range.start, range.end)) return [];
    const start = resultBoundary(range.start, next, false);
    const end = resultBoundary(range.end, next, true);
    if (start === null || end === null || end <= start) return [];
    return [{ ...region, start, end }];
  });
  const retained = new Set(regions.map((region) => region.id));
  return regions.map((region) => {
    if (!region.linkTo) return region;
    const from = sourceRanges.get(region.id);
    const to = sourceRanges.get(region.linkTo);
    if (retained.has(region.linkTo) && !(from && to && intersects(from.end, to.start)))
      return region;
    const { linkTo: _linkTo, linkEasing: _linkEasing, ...unlinked } = region;
    return unlinked;
  });
}

/** Visible focus spans are derived from retained source geometry; cuts never mutate the authored effect. */
export function projectReviewFocus(
  regions: readonly QuickEditZoomRegion[],
  map?: readonly ReviewTimeSegment[]
): QuickEditZoomRegion[] {
  return projectReviewFocusGroups(regions, map).flatMap(({ slices }) => slices);
}

/** Keeps projected slices together for render and Native link continuity. */
export function reviewFocusLinkPositions(
  regions: readonly QuickEditZoomRegion[],
  map?: readonly ReviewTimeSegment[]
) {
  if (!map) return regions;
  return reviewFocusLinkLayout(regions, (region) => projectReviewFocus([region], map));
}

export function reviewFocusLinkLayout(
  regions: readonly QuickEditZoomRegion[],
  slices: (region: QuickEditZoomRegion, index: number) => readonly QuickEditZoomRegion[] | undefined
) {
  if (!regions.some((r) => r.binding === 'timeline')) return regions;
  return regions.flatMap((region, index) => {
    const parts = slices(region, index);
    if (!parts) return [region];
    const first = parts[0],
      last = parts.at(-1);
    if (!first || !last) return [];
    const { visualAnchor: _visual, sourceAnchor: _source, ...base } = region;
    return [{ ...base, start: first.start, end: last.end }];
  });
}

export function projectReviewFocusGroups(
  regions: readonly QuickEditZoomRegion[],
  map?: readonly ReviewTimeSegment[]
) {
  const active = resolveQuickEditActiveFocusRegions(regions).map((region) =>
    fitQuickEditZoomTransitions(region)
  );
  if (!map) return active.map((region) => ({ region, slices: [region] }));
  const sourceSpans = map.flatMap((part) =>
    part.kind === 'cut'
      ? []
      : [
          {
            sourceStart: part.sourceStart,
            sourceEnd: part.sourceEnd,
            start: part.resultStart,
            end: part.resultEnd,
            rate: part.rate,
          },
        ]
  );
  const inserted = map.some((part) => part.kind === 'freeze');
  const visible = active.map((region) => {
    const projection = projectReviewFocusClock(region, map);
    if (projection) {
      const {
        visualAnchor: _visual,
        sourceAnchor: _anchor,
        linkTo,
        linkEasing,
        ...authored
      } = region;
      const { slices } = projection;
      return slices.map((slice, index) => {
        const clock = {
          offset: slice.offset,
          rate: slice.rate,
          duration: projection.duration,
          ...(slice.motion && { motion: slice.motion }),
          enter: region.enter,
          exit: region.exit,
        };
        return {
          ...authored,
          id: index === 0 ? region.id : `${region.id}:slice:${index}`,
          start: slice.start,
          end: slice.end,
          phaseClock: clock,
          ...(region.effect === '3d' ? { spatialClock: clock } : {}),
          ...(region.border ? { borderClock: clock } : {}),
          ...(index === slices.length - 1 && linkTo ? { linkTo } : {}),
          ...(index === slices.length - 1 && linkTo && linkEasing ? { linkEasing } : {}),
        };
      });
    }
    const anchor = region.timeDomain === 'result' ? undefined : region.sourceAnchor;
    if (!anchor) return [region];
    if (inserted) {
      const range = projectReviewVisualRange(anchor, map);
      if (!range) return [];
      const {
        sourceAnchor: _sourceAnchor,
        phaseClock: _phaseClock,
        spatialClock: _spatialClock,
        ...continuous
      } = region;
      return [{ ...continuous, ...range, timeDomain: 'result' as const }];
    }
    const spans = projectSourceFocusPhases(
      { sourceStart: anchor.start, sourceEnd: anchor.end, enter: region.enter, exit: region.exit },
      sourceSpans,
      {
        splitAtRates:
          inserted || !!region.border || region.effect === '3d' || Boolean(region.keys?.length),
      }
    );
    return spans.map((span, index) => {
      const { linkTo: _linkTo, linkEasing: _linkEasing, ...withoutLink } = region;
      return {
        ...withoutLink,
        ...(region.keys?.length
          ? {
              phaseClock: {
                offset: span.sourceStart - anchor.start,
                rate: span.rate,
                duration: anchor.end - anchor.start,
                enter: region.enter,
                exit: region.exit,
              },
            }
          : {}),
        ...(region.effect === '3d'
          ? {
              spatialClock: {
                offset: span.sourceStart - anchor.start,
                rate: span.rate,
                duration: anchor.end - anchor.start,
              },
            }
          : {}),
        ...(region.border
          ? {
              borderClock: {
                offset: span.sourceStart - anchor.start,
                rate: span.rate,
                duration: anchor.end - anchor.start,
                enter: region.enter,
                exit: region.exit,
              },
            }
          : {}),
        ...(index === spans.length - 1 && region.linkTo
          ? {
              linkTo: region.linkTo,
              ...(region.linkEasing ? { linkEasing: region.linkEasing } : {}),
            }
          : {}),
        id: index === 0 ? region.id : `${region.id}:slice:${index}`,
        start: span.start,
        end: span.end,
        enter: span.enter,
        exit: span.exit,
      };
    });
  });
  const outgoing = new Set<string>();
  const incoming = new Set<string>();
  const visibleIds = new Set(
    active.filter((_region, index) => visible[index]!.length).map(({ id }) => id)
  );
  if (active.some((region) => region.visualAnchor)) {
    const layout = reviewFocusLinkLayout(active, (_, index) => visible[index]);
    for (const region of active) {
      if (!region.linkTo || !visibleIds.has(region.id) || !visibleIds.has(region.linkTo)) continue;
      const link = resolveQuickEditFocusLink(layout, region.id, { sourceTime: true });
      if (!link) continue;
      outgoing.add(region.id);
      incoming.add(link.target.id);
    }
  }
  return active.map((region, index) => {
    const slices = visible[index]!;
    return {
      region,
      slices: slices.map((slice, sliceIndex) => {
        const phaseClock = slice.phaseClock;
        const phased =
          phaseClock && (incoming.has(region.id) || outgoing.has(region.id))
            ? {
                ...slice,
                phaseClock: {
                  ...phaseClock,
                  ...(incoming.has(region.id)
                    ? { enter: { type: 'none' as const, duration: 0 } }
                    : {}),
                  ...(outgoing.has(region.id)
                    ? { exit: { type: 'none' as const, duration: 0 } }
                    : {}),
                },
              }
            : slice;
        if (!phased.linkTo) return phased;
        const targetIndex = active.findIndex((target) => target.id === phased.linkTo);
        const targetSlice = visible[targetIndex]?.[0];
        if (sliceIndex !== slices.length - 1 || !targetSlice) {
          const { linkTo: _linkTo, linkEasing: _linkEasing, ...unlinked } = phased;
          return unlinked;
        }
        return { ...phased, linkTo: targetSlice.id };
      }),
    };
  });
}
