import type { SequenceRange } from '../../features/video/review/montage/model';

import { createContext } from 'react';
import {
  resolveQuickEditFocusLink,
  reviewFocusTrack,
} from '../../features/video/review/advanced/focus-layout';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import {
  anchorReviewVisualDisplay,
  displayReviewVisualAnchor,
  reviewVisualAnchorDuration,
} from '../../features/video/review/visual-anchor';
import type { ReviewTrackProjection } from './track-projection';

type GraphicAnnotationInterval = {
  id: string;
  start: number;
  end: number;
  order: number;
};

export type GraphicFocusPreview = Pick<
  QuickEditZoomRegion,
  'start' | 'end' | 'sourceAnchor' | 'visualAnchor'
> & {
  id: string;
};

type GraphicAnnotationPreview = {
  id: string | null;
  start: number;
  end: number;
};

type GraphicLaneLayout = {
  annotationRows: ReadonlyMap<string, number>;
  focusRows: ReadonlyMap<string, number>;
  count: number;
};

export type GraphicLaneLayoutContextValue = {
  focusRows: ReadonlyMap<string, number>;
  setFocusPreview(preview: GraphicFocusPreview | null): void;
};

/** Shared row geometry for Graphics annotations and graphic Focus regions in one lane. */
export const GraphicLaneLayoutContext = createContext<GraphicLaneLayoutContextValue | null>(null);

/** Hidden source spans must survive a trim whether it came from the lane or the inspector. */
export function focusPlacementFromDisplay(
  region: QuickEditZoomRegion | undefined,
  range: Pick<QuickEditZoomRegion, 'start' | 'end'>,
  display: ReviewTrackProjection['display']
) {
  const crossesCut = display.parts.some(
    ({ segment, start, end }) => segment.kind === 'cut' && range.start < end && range.end > start
  );
  return region?.visualAnchor || crossesCut
    ? anchorReviewVisualDisplay(range, display)
    : { start: display.displayToResult(range.start), end: display.displayToResult(range.end) };
}

/** Project a Focus region onto the shared display clock, matching ReviewZoomTrackPresentation. */
export function projectGraphicFocusRegion(
  item: QuickEditZoomRegion,
  display: ReviewTrackProjection['display'] | undefined
): QuickEditZoomRegion {
  if (!display) return item;
  const { sourceAnchor, visualAnchor, ...region } = item;
  return {
    ...region,
    // A source-anchored range includes a Hold at its start and excludes one at its end.
    start: visualAnchor
      ? displayReviewVisualAnchor(item, display)
      : sourceAnchor && item.timeDomain !== 'result'
        ? display.sourceToDisplay(sourceAnchor.start, 'end')
        : display.resultToDisplay(item.start),
    end: visualAnchor
      ? displayReviewVisualAnchor(item, display, reviewVisualAnchorDuration(visualAnchor))
      : sourceAnchor && item.timeDomain !== 'result'
        ? display.sourceToDisplay(sourceAnchor.end, 'end')
        : display.resultToDisplay(item.end, 'end'),
  };
}

type PackUnit =
  | {
      kind: 'annotation';
      id: string;
      start: number;
      end: number;
      order: number;
      overlapPolicy: boolean;
    }
  | {
      kind: 'focus';
      id: string;
      memberIds: readonly string[];
      start: number;
      end: number;
      order: number;
      overlapPolicy: boolean;
    };

/**
 * First-fit visual packing across Graphics annotations and graphic Focus regions.
 * Linked Focus chains stay on one row and reserve their connecting gap; dormant Focus
 * regions pack by their visible interval without forming or blocking links.
 */
export function packGraphicLaneRows(
  annotations: readonly GraphicAnnotationInterval[],
  focusRegions: readonly QuickEditZoomRegion[],
  previews?: {
    annotation?: GraphicAnnotationPreview | null | undefined;
    focus?: GraphicFocusPreview | null | undefined;
  }
): GraphicLaneLayout {
  const annotationPreview = previews?.annotation;
  const focusPreview = previews?.focus;

  const annotationUnits: PackUnit[] = annotations.map((item) => {
    const active = annotationPreview && annotationPreview.id === item.id;
    return {
      kind: 'annotation',
      id: item.id,
      start: active ? annotationPreview.start : item.start,
      end: active ? annotationPreview.end : item.end,
      order: item.order,
      overlapPolicy: false,
    };
  });

  const graphicFocus = focusRegions
    .filter((region) => reviewFocusTrack(region) === 'annotationEffects')
    .map((region) => {
      const shown =
        focusPreview?.id === region.id
          ? (() => {
              const { sourceAnchor: _anchor, ...previous } = region;
              return { ...previous, ...focusPreview };
            })()
          : region;
      const { sourceAnchor, visualAnchor: _visual, ...rest } = shown;
      return {
        ...rest,
        start: sourceAnchor?.start ?? rest.start,
        end: sourceAnchor?.end ?? rest.end,
      };
    });

  const activeFocus = graphicFocus
    .filter((region) => !region.dormant)
    .toSorted(
      (a, b) =>
        Number(!!a.overlapPolicy) - Number(!!b.overlapPolicy) ||
        a.start - b.start ||
        a.id.localeCompare(b.id)
    );

  const targets = new Map<string, QuickEditZoomRegion>();
  const incoming = new Set<string>();
  for (const region of activeFocus) {
    const link = resolveQuickEditFocusLink(activeFocus, region.id);
    if (link) {
      targets.set(region.id, link.target);
      incoming.add(link.target.id);
    }
  }

  const focusUnits: PackUnit[] = [
    ...activeFocus
      .filter((region) => !incoming.has(region.id))
      .map((first): PackUnit => {
        const memberIds = [first.id];
        const visited = new Set([first.id]);
        let last = first;
        while (targets.has(last.id)) {
          const next = targets.get(last.id)!;
          if (visited.has(next.id)) break;
          visited.add(next.id);
          last = next;
          memberIds.push(last.id);
        }
        return {
          kind: 'focus',
          id: first.id,
          memberIds,
          start: first.start,
          end: last.end,
          order: 0,
          overlapPolicy: Boolean(first.overlapPolicy),
        };
      }),
    ...graphicFocus
      .filter((region) => region.dormant)
      .map((region): PackUnit => ({
        kind: 'focus',
        id: region.id,
        memberIds: [region.id],
        start: region.start,
        end: region.end,
        order: 0,
        overlapPolicy: Boolean(region.overlapPolicy),
      })),
  ];

  const units = [...annotationUnits, ...focusUnits].sort(
    (a, b) =>
      Number(a.overlapPolicy) - Number(b.overlapPolicy) ||
      a.start - b.start ||
      (a.kind === b.kind
        ? (a.kind === 'annotation' ? a.order - b.order : 0) || a.id.localeCompare(b.id)
        : a.kind.localeCompare(b.kind))
  );

  const lanes: { start: number; end: number }[][] = [];
  const annotationRows = new Map<string, number>();
  const focusRows = new Map<string, number>();

  for (const unit of units) {
    let row = lanes.findIndex((lane) =>
      lane.every((span) => unit.start >= span.end || unit.end <= span.start)
    );
    if (row < 0) {
      row = lanes.length;
      lanes.push([]);
    }
    lanes[row]!.push({ start: unit.start, end: unit.end });
    if (unit.kind === 'annotation') annotationRows.set(unit.id, row);
    else for (const memberId of unit.memberIds) focusRows.set(memberId, row);
  }

  return { annotationRows, focusRows, count: lanes.length };
}

export function graphicRowsEqual(
  a: ReadonlyMap<string, number>,
  b: ReadonlyMap<string, number>
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

/** One keyboard stop and one pair of handles, with empty space between surviving pieces. */
export function sequenceRanges(parts: readonly SequenceRange[] | undefined) {
  if (!parts || parts.length < 2) return;
  const runs: SequenceRange[] = [];
  for (const part of parts) {
    const tail = runs.at(-1);
    if (tail && part.start <= tail.end + 1e-7) tail.end = Math.max(tail.end, part.end);
    else runs.push({ start: part.start, end: part.end });
  }
  if (runs.length < 2) return;
  const start = runs[0]!.start;
  const length = runs.at(-1)!.end - start;
  if (!(length > 0)) return;
  const percent = (time: number) => (100 * (time - start)) / length;
  const label = runs.reduce((a, b) => (a.end - a.start >= b.end - b.start ? a : b));
  const path = runs.map((part) => {
    const left = percent(part.start);
    const right = percent(part.end);
    return left + '% 0,' + left + '% 100%,' + right + '% 100%,' + right + '% 0';
  });
  return {
    clipPath: 'polygon(' + path.join(',') + ')',
    label: {
      left: 'min(calc(' + percent(label.start) + '% + 12px),' + percent(label.end) + '%)',
      right: 'calc(' + (100 - percent(label.end)) + '% + 12px)',
    },
    duration: runs.reduce((sum, run) => sum + run.end - run.start, 0),
  };
}
