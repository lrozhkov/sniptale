import { reviewVisualAnchorSourceRange } from '../visual-anchor';
import type { QuickEditZoomRegion } from './types';

import { motionFocusFamily, motionVisibilityFamily } from '../../project/motion/focus-keyframes';
export const quickEditFocusType = motionFocusFamily;

/** The motion clock and its keys are shared by camera and graphic effects. */
export function reviewFocusTrack(region: QuickEditZoomRegion) {
  return reviewFocusTypeTrack(quickEditFocusType(region));
}

export function reviewFocusTypeTrack(family: ReturnType<typeof quickEditFocusType>) {
  return motionVisibilityFamily(family) === 'graphics' ? 'annotationEffects' : 'zoom';
}

/** Authored intervals continue reserving source frames when a cut hides them. */
function quickEditFocusInterval(region: QuickEditZoomRegion) {
  if (region.spatialClock || region.phaseClock) return region;
  if (region.visualAnchor) return reviewVisualAnchorSourceRange(region.visualAnchor);
  return region.sourceAnchor ?? region;
}

// A recording anchor has no result interval until projected through the edit map.
// Mixed pairs are checked by hasReviewBindingConflict at document admission.
function differentFocusClocks(a: QuickEditZoomRegion, b: QuickEditZoomRegion) {
  return (
    (a.binding === 'timeline' && !!(b.visualAnchor || b.sourceAnchor)) ||
    (b.binding === 'timeline' && !!(a.visualAnchor || a.sourceAnchor))
  );
}

/** Each focus family resolves its own links; independent overlays can share a camera transition. */
export function resolveQuickEditFocusLink(
  regions: readonly QuickEditZoomRegion[],
  id: string,
  options: { sourceTime?: boolean } = {}
): { source: QuickEditZoomRegion; target: QuickEditZoomRegion } | null {
  const source = regions.find((region) => region.id === id && !region.dormant);
  if (!source?.linkTo || quickEditFocusType(source) === 'border') return null;
  const target = regions.find((region) => region.id === source.linkTo && !region.dormant);
  if (!target || quickEditFocusType(source) !== quickEditFocusType(target)) return null;
  const interval = (region: QuickEditZoomRegion) =>
    options.sourceTime ? quickEditFocusInterval(region) : region;
  if (options.sourceTime && differentFocusClocks(source, target)) return null;
  const a = interval(source);
  const b = interval(target);
  if (b.start <= a.end) return null;
  if (
    regions.some(
      (region) =>
        !region.dormant &&
        (!options.sourceTime || !differentFocusClocks(region, source)) &&
        region.id !== source.id &&
        region.id !== target.id &&
        quickEditFocusType(region) === quickEditFocusType(source) &&
        ((interval(region).start < b.start && interval(region).end > a.end) ||
          (interval(region).end === a.end &&
            quickEditFocusType(region) === quickEditFocusType(source) &&
            region.linkTo === target.id))
    )
  )
    return null;
  return { source, target };
}

/** Camera-only collisions include valid authored link gaps, with half-open boundaries. */
export function quickEditFocusConflicts(
  regions: readonly QuickEditZoomRegion[],
  candidate: QuickEditZoomRegion,
  excludeId = candidate.id
): boolean {
  if (candidate.dormant || candidate.overlapPolicy || quickEditFocusType(candidate) !== 'zoom')
    return false;
  const needsResultClock = (region: QuickEditZoomRegion) =>
    region.timeDomain === 'result' && !region.visualAnchor;
  const resultClock = needsResultClock(candidate) || regions.some(needsResultClock);
  const interval = (region: QuickEditZoomRegion) =>
    resultClock ? region : quickEditFocusInterval(region);
  const a = interval(candidate);
  const others = regions.filter((region) => region.id !== excludeId && !region.overlapPolicy);
  return others.some((region) => {
    if (
      differentFocusClocks(candidate, region) ||
      region.dormant ||
      quickEditFocusType(region) !== 'zoom'
    )
      return false;
    const b = interval(region);
    const link = resolveQuickEditFocusLink(others, region.id, { sourceTime: !resultClock });
    const end = link ? interval(link.target).start : b.end;
    return a.start < end && a.end > b.start;
  });
}

/** Original camera regions take priority; conflicting copies retain their authored data. */
export function resolveQuickEditActiveFocusRegions(
  regions: readonly QuickEditZoomRegion[]
): QuickEditZoomRegion[] {
  const spatial: QuickEditZoomRegion[] = [];
  for (const region of regions) {
    if (region.dormant || region.effect !== '3d') continue;
    const a = quickEditFocusInterval(region);
    if (
      spatial.some((other) => {
        if (differentFocusClocks(region, other)) return false;
        const b = quickEditFocusInterval(other);
        const link = other.linkTo
          ? resolveQuickEditFocusLink(regions, other.id, { sourceTime: true })
          : null;
        return (
          a.start < (link ? quickEditFocusInterval(link.target).start : b.end) && a.end > b.start
        );
      })
    )
      continue;
    spatial.push(region);
  }
  const accepted = regions.filter(
    (region) =>
      !region.dormant &&
      !region.overlapPolicy &&
      (region.effect !== '3d' || spatial.includes(region))
  );
  const ids = new Set(accepted.map((region) => region.id));
  for (const region of regions) {
    if (
      region.dormant ||
      !region.overlapPolicy ||
      (region.effect === '3d' && !spatial.includes(region))
    )
      continue;
    const { overlapPolicy: _policy, ...candidate } = region;
    if (quickEditFocusConflicts(accepted, candidate)) continue;
    accepted.push(candidate);
    ids.add(region.id);
  }
  return regions.filter((region) => !region.dormant && ids.has(region.id));
}

/** Disposable first-fit packing; camera and complete linked chains reserve their spans. */
export function packQuickEditFocusRows(
  regions: readonly QuickEditZoomRegion[]
): Map<string, number> {
  const rows = new Map<string, number>();
  const sorted = regions
    .filter((region) => !region.dormant)
    .toSorted(
      (a, b) =>
        Number(!!a.overlapPolicy) - Number(!!b.overlapPolicy) ||
        quickEditFocusInterval(a).start - quickEditFocusInterval(b).start ||
        a.id.localeCompare(b.id)
    );
  const targets = new Map<string, QuickEditZoomRegion>();
  const incoming = new Set<string>();
  for (const region of sorted) {
    const link = resolveQuickEditFocusLink(sorted, region.id, { sourceTime: true });
    if (link) {
      targets.set(region.id, link.target);
      incoming.add(link.target.id);
    }
  }
  const chains = sorted
    .filter((region) => !incoming.has(region.id))
    .map((first) => {
      const members = [first];
      let last = first;
      while (targets.has(last.id)) {
        last = targets.get(last.id)!;
        members.push(last);
      }
      return {
        members,
        start: quickEditFocusInterval(first).start,
        end: quickEditFocusInterval(last).end,
      };
    });
  const lanes: { start: number; end: number }[][] = [[]];
  const ordered = [
    ...chains.filter((item) => quickEditFocusType(item.members[0]!) === 'zoom'),
    ...chains.filter((item) => quickEditFocusType(item.members[0]!) !== 'zoom'),
  ];
  for (const chain of ordered) {
    let row = lanes.findIndex((lane) =>
      lane.every((span) => chain.start >= span.end || chain.end <= span.start)
    );
    if (row < 0) {
      row = lanes.length;
      lanes.push([]);
    }
    lanes[row]!.push(chain);
    for (const member of chain.members) rows.set(member.id, row);
  }
  return rows;
}
