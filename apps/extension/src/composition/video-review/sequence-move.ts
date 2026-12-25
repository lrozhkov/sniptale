import { indexSequenceOwners, projectBinding } from '../../features/video/review/montage/anchors';
import { clipEnd, spanSegments } from '../../features/video/review/montage/clock';
import type { FollowerItem } from '../../features/video/review/montage/clip-followers';
import type {
  ReviewSequence,
  SequenceTrack,
  SequenceClip,
} from '../../features/video/review/montage/model';
import type { QuickEditAdvancedContent } from '../../features/video/review/advanced/types';

type Member = { track: SequenceTrack; clip: SequenceClip };
export function movingGeometry(
  members: readonly Member[],
  links: readonly FollowerItem[],
  content: QuickEditAdvancedContent | undefined,
  solo: boolean
) {
  const times = new Set<number>();
  const ignored = new Set<string>();
  const find = indexSequenceOwners(content);
  for (const { clip } of members) {
    times.add(clip.start);
    times.add(clipEnd(clip));
    if (!clip.bindings?.length) continue;
    const segments = spanSegments(clip);
    for (const binding of clip.bindings) {
      if (binding.time !== 'material' || (solo && binding.kind !== 'caption')) continue;
      const item = find(binding);
      if (!item || item.dormant) continue;
      ignored.add(binding.itemId);
      for (const slice of projectBinding(binding, item, clip, segments).slices) {
        times.add(slice.start);
        times.add(slice.end);
      }
    }
  }
  for (const item of links) {
    if (solo && !item.occurrence) continue;
    times.add(item.start);
    times.add(item.end);
    ignored.add(item.itemId);
  }
  const edges = [...times].sort((a, b) => a - b);
  return { edges, ignored, minimum: -Math.max(0, edges[0] ?? 0), solo };
}

export type Landing = { trackId: string; start: number; end: number };
export function landingRows(
  sequence: ReviewSequence,
  members: readonly Member[],
  from: SequenceTrack,
  to: SequenceTrack
) {
  const distance =
    sequence.tracks.findIndex((t) => t.id === to.id) -
    sequence.tracks.findIndex((t) => t.id === from.id);
  const rows: { track: SequenceTrack; clip: SequenceClip }[] = [];
  for (const member of members) {
    const track =
      sequence.tracks[sequence.tracks.findIndex((t) => t.id === member.track.id) + distance];
    if (!track || track.locked) return [];
    rows.push({ track, clip: member.clip });
  }
  return rows;
}

// Every occupied span excludes an open interval of offsets. Touching endpoints
// are possible exact fits, so never merge intervals that merely touch.
export function freeBoundaries(rows: readonly Member[], copy: boolean) {
  const lifted = new Set(copy ? [] : rows.map((r) => r.clip.id));
  const blocked: { start: number; end: number }[] = [];
  for (const { track, clip } of rows) {
    const end = clipEnd(clip);
    for (const other of track.clips) {
      if (lifted.has(other.id) || other.cut?.mode === 'ripple') continue;
      blocked.push({ start: other.start - end, end: clipEnd(other) - clip.start });
    }
  }
  blocked.sort((a, b) => a.start - b.start);
  const merged: typeof blocked = [];
  for (const span of blocked) {
    const previous = merged.at(-1);
    const tolerance =
      8 * Number.EPSILON * Math.max(1, Math.abs(span.start), Math.abs(previous?.end ?? 0));
    if (previous && span.start < previous.end - tolerance)
      previous.end = Math.max(previous.end, span.end);
    else merged.push({ ...span });
  }
  return merged.flatMap((span) => [span.start, span.end]);
}

/** Walk out from the pointer. The planner still decides whether an endpoint fits. */
export function* nearestOffsets(boundaries: readonly number[], wanted: number, minimum: number) {
  let lo = 0,
    hi = boundaries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (boundaries[mid]! < wanted) lo = mid + 1;
    else hi = mid;
  }
  let left = lo - 1,
    right = lo;
  let floor = true;
  while (floor || right < boundaries.length) {
    const earlier = floor ? Math.max(minimum, boundaries[left] ?? minimum) : -Infinity;
    const later = boundaries[right] ?? Infinity;
    if (later - wanted <= wanted - earlier) {
      right++;
      if (later >= minimum) yield later;
    } else {
      left--;
      if (earlier === minimum) floor = false;
      yield earlier;
    }
  }
}
