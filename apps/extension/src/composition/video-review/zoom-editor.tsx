import { createGraphicSelection } from './annotation-effects-editor';
import type { SpeedInterval } from '../../ui/key-speed';
import { useReviewRemoval } from './review-removal';
import { reviewVisualAnchorSourceRange } from '../../features/video/review/visual-anchor';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';

import {
  quickEditFocusConflicts,
  resolveQuickEditActiveFocusRegions,
  quickEditFocusType,
  reviewFocusTrack,
  reviewFocusTypeTrack,
} from '../../features/video/review/advanced/focus-layout';

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type {
  QuickEditAdvancedState,
  QuickEditZoomRegion,
} from '../../features/video/review/advanced/types';
import {
  bindReviewFocus,
  reviewFocusLinkPositions,
  projectReviewFocus,
  placeReviewFocus,
  reviewFocusSourceRange,
} from '../../features/video/review/focus-edits';
import { focusPlacementFromDisplay, projectGraphicFocusRegion } from './graphic-lane-layout';
import type { ReviewTrackProjection } from './track-projection';
import type { ReviewTimeSegment } from '../../features/video/review/timeline';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewCommandContext, ReviewCommandPort } from './command-context';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import {
  availableQuickEditZoomRange,
  createQuickEditZoomRegion,
  spatialFocus,
  copyReviewFocus,
  removeReviewFocusRegions,
  fitQuickEditZoomTransitions,
  insertQuickEditZoomRegion,
  moveQuickEditZoomRegion,
  trimQuickEditZoomRegion,
  updateQuickEditZoomRegion,
  type QuickEditZoomRegionPatch,
} from '../../features/video/review/advanced/zoom';
import {
  authorQuickEditFocusKeyAtPhase,
  canAuthorQuickEditFocusKeyAtPhase,
  createQuickEditFocusKeyAtPhase,
  deleteQuickEditFocusKey,
  moveQuickEditFocusKey,
  recoverUnreachableFocusKey,
  resolveQuickEditFirstFocusKeyPhase,
  resolveQuickEditFocusKeyPresentedTime,
  resolveQuickEditFocusPhaseAtResultTime,
  updateQuickEditFocusKey,
  type QuickEditFocusKeyPatch,
} from '../../features/video/review/advanced/focus-keyframes';
import type { SpatialAxis, SpatialTool } from './spatial-gesture';
import { focusKeyBoundaryKind, resolveFocusKeyMoveBounds } from './keyframe-markers';

type ZoomState = QuickEditAdvancedState['zoom'];

function sourceAnchorPatch(
  range: Pick<QuickEditZoomRegion, 'start' | 'end' | 'timeDomain'>,
  timeMap?: readonly ReviewTimeSegment[]
): Pick<QuickEditZoomRegion, 'sourceAnchor'> {
  if (range.timeDomain === 'result') return {};
  const anchor = timeMap ? reviewFocusSourceRange(range, timeMap) : null;
  return anchor ? { sourceAnchor: anchor } : {};
}

/** A revived placement must fit among active neighbors or it stays dormant. */
function fitsActiveWindow(
  zoom: ZoomState,
  region: QuickEditZoomRegion,
  start: number,
  end: number,
  timeMap?: readonly ReviewTimeSegment[]
) {
  return (
    start < end &&
    !quickEditFocusConflicts(zoom.regions, {
      ...region,
      start,
      end,
      dormant: false,
      ...sourceAnchorPatch({ ...region, start, end }, timeMap),
    })
  );
}

export type ReviewFocusType = 'zoom' | 'spotlight' | 'border' | 'lens' | '3d';

/** Disposable insertion choice does not alter the stored camera. */
export function withReviewFocusType(
  region: QuickEditZoomRegion,
  type: ReviewFocusType
): QuickEditZoomRegion {
  if (
    (type === 'border' && region.border) ||
    (type === 'lens' && region.spotlight?.effect === 'magnify')
  )
    return region;
  const { spotlight, border, effect: _effect, spatialMotion: _motion, ...camera } = region;
  if (type === '3d')
    return spatialFocus({
      ...camera,
      ...(region.spatialMotion ? { spatialMotion: region.spatialMotion } : {}),
    });
  if (camera.perspective?.camera) delete camera.perspective;
  const area = spotlight ?? border;
  return type === 'zoom'
    ? { ...camera, cursorComposition: { ...camera.cursorComposition!, mode: 'off' } }
    : type === 'spotlight' || type === 'lens'
      ? {
          ...camera,
          spotlight: {
            ...createQuickEditSpotlight(type),
            ...(area ? { area: area.area, roundness: area.roundness } : {}),
          },
        }
      : fitQuickEditZoomTransitions({
          ...camera,
          enter: { type: 'ease-in-out', duration: 1 },
          border: {
            ...createQuickEditBorder(),
            ...(area ? { area: area.area, roundness: area.roundness } : {}),
          },
        });
}

/** Bounded region changes; a colliding dormant placement keeps its stored values. */
function placementConflicts(
  zoom: ZoomState,
  next: QuickEditZoomRegion,
  timeMap?: readonly ReviewTimeSegment[]
) {
  if (next.effect === '3d') return false;
  if (!timeMap) return quickEditFocusConflicts(zoom.regions, next);
  const others = projectReviewFocus(
    zoom.regions.filter((item) => item.id !== next.id),
    timeMap
  );
  return projectReviewFocus([next], timeMap).some((part) => quickEditFocusConflicts(others, part));
}

function applyZoomChange(
  timelineDuration: number,
  zoom: ZoomState,
  id: string,
  patch: QuickEditZoomRegionPatch,
  timeMap?: readonly ReviewTimeSegment[]
): ZoomState {
  const originalRegion = zoom.regions.find((region) => region.id === id);
  if (!originalRegion) return zoom;
  if (patch.binding && patch.binding !== (originalRegion.binding ?? 'recording')) {
    const map = timeMap ?? buildReviewTimeMap(timelineDuration, []);
    const placed = bindReviewFocus(originalRegion, patch.binding, map, patch);
    if (!placed || placementConflicts(zoom, placed, map)) return zoom;
    const { binding: _binding, start: _start, end: _end, ...rest } = patch;
    return {
      ...zoom,
      regions: updateQuickEditZoomRegion(
        zoom.regions.map((r) => (r.id === id ? placed : r)),
        id,
        rest
      ),
    };
  }
  // Property edits keep an active source placement; cut-hidden result caches are not neighbors.
  if (!originalRegion.dormant && patch.start === undefined && patch.end === undefined)
    return {
      ...zoom,
      regions: updateQuickEditZoomRegion(zoom.regions, id, patch, (regions) =>
        reviewFocusLinkPositions(regions, timeMap)
      ),
    };
  if (
    (originalRegion.visualAnchor || originalRegion.binding === 'timeline') &&
    timeMap &&
    (patch.start !== undefined || patch.end !== undefined)
  ) {
    const { start, end, ...rest } = patch;
    const slices = projectReviewFocus([originalRegion], timeMap);
    const moved = placeReviewFocus(
      originalRegion,
      {
        start: start ?? slices[0]?.start ?? originalRegion.start,
        end: end ?? slices.at(-1)?.end ?? originalRegion.end,
      },
      timeMap
    );
    if (!moved || placementConflicts(zoom, moved, timeMap)) return zoom;
    const replaced = zoom.regions.map((item) => (item.id === id ? moved : item));
    return { ...zoom, regions: updateQuickEditZoomRegion(replaced, id, rest) };
  }
  let regions = zoom.regions;
  if (patch.start !== undefined) {
    const start = patch.start;
    regions = regions.map((region) => {
      if (region.id !== id) return region;
      const range = trimQuickEditZoomRegion({
        regions,
        id,
        edge: 'start',
        time: start,
        timelineDuration,
      });
      if (!fitsActiveWindow(zoom, region, range.start, region.end, timeMap)) return region;
      return { ...region, start: range.start, dormant: false };
    });
  }
  if (patch.end !== undefined) {
    const end = patch.end;
    regions = regions.map((region) => {
      if (region.id !== id) return region;
      const range = trimQuickEditZoomRegion({
        regions,
        id,
        edge: 'end',
        time: end,
        timelineDuration,
      });
      if (!fitsActiveWindow(zoom, region, region.start, range.end, timeMap)) return region;
      return { ...region, end: range.end, dormant: false };
    });
  }
  if (patch.start !== undefined || patch.end !== undefined) {
    regions = regions.map((region) =>
      region.id === id
        ? fitQuickEditZoomTransitions({ ...region, ...sourceAnchorPatch(region, timeMap) })
        : region
    );
  }
  const { start: _startPatch, end: _endPatch, ...rest } = patch;
  // Any user-authored edit proves result-time intent and revives a dormant
  // placement, unless its stored interval collides with an active neighbor.
  const updated = updateQuickEditZoomRegion(regions, id, rest);
  const revived = updated.find((region) => region.id === id);
  if (!revived) return zoom;
  const intended = {
    ...revived,
    dormant: false,
    ...(originalRegion.dormant ? sourceAnchorPatch(revived, timeMap) : {}),
  };
  if (!fitsActiveWindow(zoom, intended, intended.start, intended.end)) return zoom;
  return {
    ...zoom,
    regions: updated.map((region) => (region.id === id ? intended : region)),
  };
}

function isPinnedFocusBoundary(region: QuickEditZoomRegion, keyId: string): boolean {
  const key = region.keys?.find((item) => item.id === keyId);
  return key !== undefined && focusKeyBoundaryKind(key) !== null;
}

/** Reset effect parameters while preserving its authored interval, kind and link relationship. */
function resetFocusSettings(zoom: ZoomState, id: string, selectedKeyId?: string | null): ZoomState {
  const selected = zoom.regions.find((region) => region.id === id);
  if (!selected) return zoom;
  const defaults = withReviewFocusType(
    createQuickEditZoomRegion({
      id,
      at: selected.start,
      duration: selected.end - selected.start,
      endMax: selected.end,
      ...(selected.sourceAnchor ? { sourceAnchor: selected.sourceAnchor } : {}),
    }),
    quickEditFocusType(selected)
  );
  if (selected.keys?.length || selectedKeyId) {
    if (!selectedKeyId) return zoom;
    const defaultKey = createQuickEditFocusKeyAtPhase(defaults, 0, selectedKeyId);
    if (!defaultKey) return zoom;
    const keyPatch: QuickEditFocusKeyPatch =
      defaultKey.family === 'zoom'
        ? { transform: defaultKey.transform }
        : defaultKey.family === 'spotlight' || defaultKey.family === 'lens'
          ? { spotlight: defaultKey.spotlight }
          : defaultKey.family === 'border'
            ? { border: defaultKey.border }
            : {
                perspective: defaultKey.perspective,
                depthOfField: defaultKey.depthOfField ?? null,
                cursorComposition: defaultKey.cursorComposition ?? null,
              };
    const updated = updateQuickEditFocusKey(selected, selectedKeyId, keyPatch);
    if (!updated) return zoom;
    return {
      ...zoom,
      regions: zoom.regions.map((region) => (region.id === id ? updated : region)),
    };
  }
  const reset = fitQuickEditZoomTransitions({
    ...defaults,
    ...(selected.binding ? { binding: selected.binding } : {}),
    ...(selected.timeDomain ? { timeDomain: selected.timeDomain } : {}),
    ...(selected.visualAnchor ? { visualAnchor: selected.visualAnchor } : {}),
    ...(selected.overlapPolicy ? { overlapPolicy: selected.overlapPolicy } : {}),
    ...(selected.followCursor === undefined ? {} : { followCursor: selected.followCursor }),
    ...(selected.dormant !== undefined ? { dormant: selected.dormant } : {}),
    ...(selected.linkTo ? { linkTo: selected.linkTo } : {}),
  });
  return { ...zoom, regions: zoom.regions.map((region) => (region.id === id ? reset : region)) };
}

/** Spatial gestures admit one captured authored target against the current mutation state. */
function applyZoomChangeAtRevision(
  args: Pick<ZoomEditorArgs, 'timelineDuration' | 'timeMap'>,
  zoom: ZoomState,
  id: string,
  revision: string,
  patch: QuickEditZoomRegionPatch
): ZoomState {
  const region = zoom.regions.find((item) => item.id === id);
  if (
    !zoom.enabled ||
    !region ||
    region.dormant ||
    region.border ||
    region.spotlight ||
    focusRevision(region) !== revision
  )
    return zoom;
  const next = applyZoomChange(args.timelineDuration, zoom, id, patch, args.timeMap);
  return next.regions.every(
    (item, index) => focusRevision(item) === focusRevision(zoom.regions[index])
  )
    ? zoom
    : next;
}

/** Source-intent commits validate current neighbors before projecting the visible result cache. */
function applySourceZoomCommit(
  zoom: ZoomState,
  id: string,
  sourceAnchor: NonNullable<QuickEditZoomRegion['sourceAnchor']>,
  timeMap: readonly ReviewTimeSegment[]
): ZoomState {
  const region = zoom.regions.find((item) => item.id === id);
  const { start, end } = sourceAnchor;
  if (
    !region ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end > (timeMap.at(-1)?.sourceEnd ?? 0)
  )
    return zoom;
  const collision = quickEditFocusConflicts(
    zoom.regions.map((item) => ({
      ...item,
      ...(!item.sourceAnchor ? sourceAnchorPatch(item, timeMap) : {}),
    })),
    {
      ...region,
      sourceAnchor,
      dormant: false,
    }
  );
  if (collision) return zoom;
  const authored = fitQuickEditZoomTransitions({ ...region, sourceAnchor, dormant: false });
  const visible = projectReviewFocus([authored], timeMap);
  const updated = {
    ...authored,
    ...(visible.length ? { start: visible[0]!.start, end: visible.at(-1)!.end } : {}),
  };
  return { ...zoom, regions: zoom.regions.map((item) => (item.id === id ? updated : item)) };
}

/** Drag commits follow the same revival rules as inspector changes. */
function applyZoomCommit(
  timelineDuration: number,
  zoom: ZoomState,
  id: string,
  range: { start: number; end: number },
  edge: 'start' | 'end' | 'move',
  timeMap?: readonly ReviewTimeSegment[]
): ZoomState {
  const region = zoom.regions.find((item) => item.id === id);
  if (!region) return zoom;
  if (edge === 'move') {
    const moved = moveQuickEditZoomRegion({
      regions: zoom.regions,
      id,
      requestedStart: range.start,
      timelineDuration,
    });
    if (!fitsActiveWindow(zoom, region, moved.start, moved.end, timeMap)) return zoom;
    return {
      ...zoom,
      regions: zoom.regions.map((item) =>
        item.id === id
          ? fitQuickEditZoomTransitions({
              ...item,
              ...moved,
              dormant: false,
              ...sourceAnchorPatch(moved, timeMap),
            })
          : item
      ),
    };
  }
  const trimmed = trimQuickEditZoomRegion({
    regions: zoom.regions,
    id,
    edge,
    time: edge === 'start' ? range.start : range.end,
    timelineDuration,
  });
  if (!fitsActiveWindow(zoom, region, trimmed.start, trimmed.end, timeMap)) return zoom;
  return {
    ...zoom,
    regions: zoom.regions.map((item) =>
      item.id === id
        ? fitQuickEditZoomTransitions({
            ...item,
            start: trimmed.start,
            end: trimmed.end,
            dormant: false,
            ...sourceAnchorPatch(trimmed, timeMap),
          })
        : item
    ),
  };
}

type ZoomEditorArgs = {
  commands?: ReviewCommandPort;
  setEnabled?(enabled: boolean): void;
  setZoom(update: (zoom: ZoomState) => ZoomState): void;
  readZoom?(): ZoomState;
  localZoom?(zoom: ZoomState): ZoomState;
  isTrackLocked?(track: 'zoom' | 'annotationEffects'): boolean;
  canStart?(): boolean;
  seekResult?(time: number): void;
  zoom: ZoomState;
  timelineDuration: number;
  timingDisplay?: () => ReviewTrackProjection['display'];
  timeMap?: readonly ReviewTimeSegment[];
  selection?: string | null;
  onSelectionChange?(
    id: string | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  selectedKeyId?: string | null;
  onSelectKey?(
    id: string,
    keyId?: string,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  /** Transient gap-link selection; lives beside the region selection, never persisted. */
  linkSelection?: string | null;
  onLinkSelectionChange?(id: string | null, intent?: ReviewSelectionSeekIntent): void;
};

/** Create or select the region at the playhead without changing hook-owned selection state. */
function addZoomAt(
  args: ZoomEditorArgs,
  at: number,
  timelineDuration: number,
  type: ReviewFocusType
): string | null {
  const part = args.timeMap?.find(
    (segment) => segment.kind !== 'cut' && at >= segment.resultStart && at < segment.resultEnd
  );
  if (args.timeMap && !part) return null;
  const sourceAt = part ? part.sourceStart + (at - part.resultStart) * part.rate : at;
  const sourceRegions = args.timeMap
    ? args.zoom.regions.map((region) => ({
        ...region,
        ...(region.visualAnchor
          ? reviewVisualAnchorSourceRange(region.visualAnchor)
          : (region.sourceAnchor ?? reviewFocusSourceRange(region, args.timeMap!) ?? region)),
      }))
    : args.zoom.regions;
  const range = availableQuickEditZoomRange({
    regions: type === 'zoom' ? sourceRegions : [],
    at: sourceAt,
    timelineDuration: args.timeMap?.at(-1)?.sourceEnd ?? timelineDuration,
  });
  if (!range) {
    return (
      resolveQuickEditActiveFocusRegions(args.zoom.regions).find((region) =>
        projectReviewFocus([region], args.timeMap).some(
          (slice) => at >= slice.start && at < slice.end
        )
      )?.id ?? null
    );
  }
  const region = withReviewFocusType(
    createQuickEditZoomRegion({
      id: `zoom-${crypto.randomUUID()}`,
      at: range.start,
      duration: range.end - range.start,
      endMax: range.end,
    }),
    type
  );
  const authored = args.timeMap ? { ...region, sourceAnchor: range } : region;
  const visible = projectReviewFocus([authored], args.timeMap);
  if (!visible.length) return null;
  const anchored = { ...authored, start: visible[0]!.start, end: visible.at(-1)!.end };
  args.setZoom((zoom) => ({
    ...zoom,
    enabled: reviewFocusTypeTrack(type) === 'zoom' || zoom.enabled,
    regions: insertQuickEditZoomRegion(zoom.regions, anchored),
  }));
  return region.id;
}

/** Copies authored overlay content through the same history/autosave mutation as other edits. */
function duplicateFocus(args: ZoomEditorArgs, id: string): string | null {
  const original = args.zoom.regions.find((item) => item.id === id);
  if (!original || original.dormant) return null;
  const copy = copyReviewFocus(original, `zoom-${crypto.randomUUID()}`, () => crypto.randomUUID());
  args.setZoom((zoom) => ({
    ...zoom,
    regions: insertQuickEditZoomRegion(zoom.regions, copy),
  }));
  return copy.id;
}

type FocusDraft = {
  id: string;
  patch: QuickEditZoomRegionPatch;
  base: string;
  origin?: 'stage-area' | undefined;
} | null;

function createFocusPreview() {
  let draft: FocusDraft = null;
  const listeners = new Set<() => void>();
  return {
    read: () => draft,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    write(value: FocusDraft) {
      if (draft === value) return;
      draft = value;
      for (const listener of listeners) listener();
    },
  };
}

/** React snapshots let local controls interrupt full-scene draft rendering. */
export function useReviewZoomPreview<
  T extends Pick<ReturnType<typeof useReviewZoomEditor>, 'previewChanges' | 'previewRegion'>,
>(zoom: T, surface: 'stage' | 'inspector' = 'stage'): T & { previewing: boolean } {
  const { read, subscribe } = zoom.previewChanges;
  const readSurfaceDraft = useCallback(() => {
    const draft = read();
    return surface === 'inspector' && draft?.origin === 'stage-area' ? null : draft;
  }, [read, surface]);
  const [draft, setDraft] = useState(readSurfaceDraft);
  useLayoutEffect(() => {
    const update = () => setDraft(readSurfaceDraft());
    const unsubscribe = subscribe(update);
    update();
    return unsubscribe;
  }, [readSurfaceDraft, subscribe]);
  return {
    ...zoom,
    previewing: draft !== null,
    previewRegion: (region: QuickEditZoomRegion) => zoom.previewRegion(region, draft),
  };
}

/** One zoom-editing workflow owner: region selection, updates, and the stage focus overlay. */
export function useReviewZoomEditor(args: ZoomEditorArgs) {
  const [previewChanges] = useState(createFocusPreview);
  const [speedGraph] = useState(createGraphicSelection<SpeedInterval>);
  const setDraft = previewChanges.write;
  const [insertionType, setInsertionType] = useState<ReviewFocusType>('zoom');
  const [drawing, setDrawing] = useState(false);
  const [spatialTool, setSpatialTool] = useState<SpatialTool>('tilt');
  const [spatialAxis, setSpatialAxis] = useState<SpatialAxis>('both');
  const [localSelection, setLocalSelection] = useState<string | null>(null);
  const [localKeySelection, setLocalKeySelection] = useState<string | null>(null);
  const selection = args.selection === undefined ? localSelection : args.selection;
  const selectedKeyId = args.selectedKeyId === undefined ? localKeySelection : args.selectedKeyId;
  useEffect(() => {
    setDraft(null);
    setSpatialTool('tilt');
    setSpatialAxis('both');
  }, [selection, setDraft]);
  useEffect(() => {
    setDraft(null);
  }, [selectedKeyId, setDraft]);
  const setSelection = (
    id: string | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (args.selection === undefined) setLocalSelection(id);
    if (args.selectedKeyId === undefined) setLocalKeySelection(null);
    if (intent) args.onSelectionChange?.(id, context, intent);
    else if (context) args.onSelectionChange?.(id, context);
    else args.onSelectionChange?.(id);
  };
  const selectKey = (
    id: string,
    keyId?: string,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    if (args.selection === undefined) setLocalSelection(id);
    if (args.selectedKeyId === undefined) setLocalKeySelection(keyId ?? null);
    if (args.onSelectKey) {
      if (intent) args.onSelectKey(id, keyId, context, intent);
      else args.onSelectKey(id, keyId, context);
    } else setSelection(id, context, intent);
  };
  const [localLinkSelection, setLocalLinkSelection] = useState<string | null>(null);
  const linkSelection = args.linkSelection === undefined ? localLinkSelection : args.linkSelection;
  const setLinkSelection = (id: string | null, intent?: ReviewSelectionSeekIntent) => {
    if (args.linkSelection === undefined) setLocalLinkSelection(id);
    if (intent) args.onLinkSelectionChange?.(id, intent);
    else args.onLinkSelectionChange?.(id);
  };
  const add = (at: number, timelineDuration: number) => {
    const id = addZoomAt(args, at, timelineDuration, insertionType);
    if (id) setSelection(id, undefined, { kind: 'preserve' });
  };
  const requestRemoval = useReviewRemoval();
  const remove = (id: string) =>
    requestRemoval([{ kind: 'zoom', id }], (valid) => {
      if (!valid()) return;
      args.setZoom((zoom) => ({
        ...zoom,
        regions: removeReviewFocusRegions(zoom.regions, new Set([id])),
      }));
      setSelection(
        selection === id ? null : selection,
        undefined,
        selection === id ? undefined : { kind: 'preserve' }
      );
    });
  const resetPosition = (id: string) => {
    setDraft(null);
    const keyId = selection === id ? selectedKeyId : null;
    args.setZoom((zoom) => resetFocusSettings(zoom, id, keyId));
  };
  const change = (id: string, patch: QuickEditZoomRegionPatch) => {
    setDraft(null);
    args.setZoom((zoom) => applyZoomChange(args.timelineDuration, zoom, id, patch, args.timeMap));
  };
  /** Spatial gestures admit their captured authored target inside the latest-state mutation. */
  const changeAtRevision = (id: string, revision: string, patch: QuickEditZoomRegionPatch) => {
    setDraft(null);
    args.setZoom((zoom) => applyZoomChangeAtRevision(args, zoom, id, revision, patch));
  };
  const preview = (id: string, patch: QuickEditZoomRegionPatch | null, origin?: 'stage-area') =>
    setDraft(
      patch
        ? {
            id,
            patch,
            base: focusRevision(args.zoom.regions.find((item) => item.id === id)),
            origin,
          }
        : null
    );
  const previewRegion = (
    region: QuickEditZoomRegion,
    draft = previewChanges.read()
  ): QuickEditZoomRegion => {
    return draft &&
      draft.id === selection &&
      draft.id === region.id &&
      draft.base === focusRevision(region)
      ? updateQuickEditZoomRegion([region], region.id, draft.patch)[0]!
      : region;
  };
  const commitDrag = (
    id: string,
    range: Pick<QuickEditZoomRegion, 'start' | 'end' | 'visualAnchor' | 'timeDomain'>,
    edge: 'start' | 'end' | 'move',
    sourceAnchor?: QuickEditZoomRegion['sourceAnchor']
  ) =>
    args.setZoom((zoom) => {
      if (range.timeDomain === 'result') {
        const current = zoom.regions.find((item) => item.id === id);
        if (
          !current ||
          range.start < 0 ||
          (!range.visualAnchor && range.end > args.timelineDuration) ||
          range.end <= range.start
        )
          return zoom;
        const { sourceAnchor: _anchor, ...base } = current;
        const next = args.timeMap
          ? placeReviewFocus(current, range, args.timeMap)
          : fitQuickEditZoomTransitions({ ...base, ...range });
        if (!next) return zoom;
        if (placementConflicts(zoom, next, args.timeMap)) return zoom;
        return { ...zoom, regions: zoom.regions.map((item) => (item.id === id ? next : item)) };
      }
      return sourceAnchor && args.timeMap
        ? applySourceZoomCommit(zoom, id, sourceAnchor, args.timeMap)
        : applyZoomCommit(args.timelineDuration, zoom, id, range, edge, args.timeMap);
    });
  const commitTiming = (
    region: QuickEditZoomRegion,
    range: Pick<QuickEditZoomRegion, 'start' | 'end'>,
    edge: 'start' | 'end' | 'move'
  ) => {
    // A cut collapses to a point on the result clock. Keep the hidden spans and
    // the untouched edge on the same display clock used by timeline dragging.
    if (
      region.binding !== 'timeline' &&
      args.timingDisplay &&
      args.timeMap?.some((part) => part.kind === 'cut')
    ) {
      const display = args.timingDisplay();
      const current = projectGraphicFocusRegion(region, display);
      const placement = focusPlacementFromDisplay(
        region,
        {
          start: edge === 'end' ? current.start : display.resultToDisplay(range.start),
          end: edge === 'start' ? current.end : display.resultToDisplay(range.end, 'end'),
        },
        display
      );
      return commitDrag(region.id, { ...placement, timeDomain: 'result' }, edge);
    }
    return commitDrag(region.id, { ...range, timeDomain: 'result' }, edge);
  };
  const selected = (zoom: ZoomState): QuickEditZoomRegion | null =>
    zoom.regions.find((item) => item.id === selection) ?? null;
  const focusKeyEditInput = (regionId: string, context?: ReviewCommandContext) => {
    const sourceRegions = context ? context.advanced.zoom.regions : args.zoom.regions;
    const region = sourceRegions.find((item) => item.id === regionId);
    if (!region || region.dormant) return null;
    const timeMap = context
      ? buildReviewTimeMap(context.scope.sourceDuration, context.document.edits)
      : args.timeMap;
    return { region, timeMap };
  };
  const commitFocusKeyAtPhase = (
    regionId: string,
    phase: number,
    context?: ReviewCommandContext,
    requireReachablePhase = true
  ): string | null => {
    const input = focusKeyEditInput(regionId, context);
    if (!input) return null;
    const { region, timeMap } = input;
    if (requireReachablePhase) {
      if (resolveQuickEditFocusKeyPresentedTime(region, phase, timeMap) === null) return null;
    }
    const targetPhase = region.keys?.length
      ? phase
      : resolveQuickEditFirstFocusKeyPhase(region, phase, timeMap);
    if (targetPhase === null) return null;
    const authored = authorQuickEditFocusKeyAtPhase(
      region,
      targetPhase,
      () => crypto.randomUUID(),
      timeMap
    );
    if (!authored) return null;
    args.setZoom((zoom) => ({
      ...zoom,
      regions: zoom.regions.map((item) => (item.id === regionId ? authored.region : item)),
    }));
    selectKey(regionId, authored.keyId, context, { kind: 'preserve' });
    return authored.keyId;
  };
  const commitFocusKeyAtResultTime = (
    regionId: string,
    resultTime: number,
    context?: ReviewCommandContext
  ): string | null => {
    const input = focusKeyEditInput(regionId, context);
    if (!input) return null;
    const { region, timeMap } = input;
    const phase = resolveQuickEditFocusPhaseAtResultTime(region, resultTime, timeMap);
    if (phase === null) return null;
    return commitFocusKeyAtPhase(regionId, phase, context, false);
  };
  const admitFocusKey = (
    run: (accepted: ReviewCommandContext) => string | null,
    supplied?: ReviewCommandContext
  ): string | null => {
    const commands = args.commands;
    if (supplied) {
      if (commands && !commands.isCurrent(supplied, 'temporal')) return null;
      return run(supplied);
    }
    if (!commands) return null;
    const captured = commands.capture();
    if (!captured) return null;
    let created: string | null = null;
    commands.admit(captured, (accepted) => {
      const unchanged = commands.isCurrent(
        accepted,
        'temporal',
        (current) =>
          JSON.stringify(current.advanced.zoom.regions) ===
          JSON.stringify(accepted.advanced.zoom.regions)
      );
      if (unchanged) created = run(accepted);
    });
    return created;
  };
  const addKeyAtPhase = (
    regionId: string,
    phase: number,
    context?: ReviewCommandContext
  ): string | null =>
    args.commands
      ? admitFocusKey((accepted) => commitFocusKeyAtPhase(regionId, phase, accepted), context)
      : commitFocusKeyAtPhase(regionId, phase, context);
  const addKeyAtResultTime = (
    regionId: string,
    resultTime: number,
    context?: ReviewCommandContext
  ): string | null =>
    args.commands
      ? admitFocusKey(
          (accepted) => commitFocusKeyAtResultTime(regionId, resultTime, accepted),
          context
        )
      : commitFocusKeyAtResultTime(regionId, resultTime, context);
  const addKeyAtPlayhead = (): string | null =>
    admitFocusKey((accepted) => {
      if (accepted.selection.kind !== 'zoom' || accepted.position.resultTime === null) return null;
      return commitFocusKeyAtResultTime(
        accepted.selection.id,
        accepted.position.resultTime,
        accepted
      );
    });
  const canAddKeyAtResultTime = (regionId: string | null, resultTime: number | null): boolean => {
    if (!regionId || resultTime === null || !Number.isFinite(resultTime)) return false;
    const region = args.zoom.regions.find((item) => item.id === regionId);
    if (!region || region.dormant) return false;
    const phase = resolveQuickEditFocusPhaseAtResultTime(region, resultTime, args.timeMap);
    if (phase === null) return false;
    const targetPhase = region.keys?.length
      ? phase
      : resolveQuickEditFirstFocusKeyPhase(region, phase, args.timeMap);
    if (targetPhase === null) return false;
    return canAuthorQuickEditFocusKeyAtPhase(region, targetPhase);
  };
  const moveKey = (regionId: string, keyId: string, nextAt: number): number | null => {
    if (args.canStart && !args.canStart()) return null;
    const currentZoom = args.readZoom ? args.readZoom() : args.zoom;
    const region = currentZoom.regions.find((item) => item.id === regionId);
    const keys = region?.keys;
    if (!region || region.dormant || !keys?.length) return null;
    if (args.isTrackLocked?.(reviewFocusTrack(region))) return null;
    const index = keys.findIndex((item) => item.id === keyId);
    const key = index >= 0 ? keys[index] : undefined;
    const bounds = index >= 0 ? resolveFocusKeyMoveBounds(keys, index) : null;
    if (
      !key ||
      !bounds ||
      !Number.isFinite(nextAt) ||
      nextAt < bounds.minAt ||
      nextAt > bounds.maxAt ||
      Math.abs(nextAt - key.at) <= 1e-9
    )
      return null;
    const moved = moveQuickEditFocusKey(region, keyId, nextAt);
    const movedKey = moved?.keys?.find((item) => item.id === keyId);
    if (!moved || !movedKey || Math.abs(movedKey.at - key.at) <= 1e-9) return null;
    const presented = resolveQuickEditFocusKeyPresentedTime(moved, movedKey.at, args.timeMap);
    if (presented === null) return null;
    let ran = false;
    let applied = false;
    let appliedPresented = presented;
    args.setZoom((zoom) => {
      ran = true;
      const current = zoom.regions.find((item) => item.id === regionId);
      const currentKeys = current?.keys;
      if (!current || current.dormant || !currentKeys?.length) return zoom;
      const currentIndex = currentKeys.findIndex((item) => item.id === keyId);
      const currentKey = currentIndex >= 0 ? currentKeys[currentIndex] : undefined;
      const currentBounds =
        currentIndex >= 0 ? resolveFocusKeyMoveBounds(currentKeys, currentIndex) : null;
      if (
        !currentKey ||
        !currentBounds ||
        !Number.isFinite(nextAt) ||
        nextAt < currentBounds.minAt ||
        nextAt > currentBounds.maxAt ||
        Math.abs(nextAt - currentKey.at) <= 1e-9
      )
        return zoom;
      const nextRegion = moveQuickEditFocusKey(current, keyId, nextAt);
      const nextKey = nextRegion?.keys?.find((item) => item.id === keyId);
      if (!nextRegion || !nextKey || Math.abs(nextKey.at - currentKey.at) <= 1e-9) return zoom;
      const nextPresented = resolveQuickEditFocusKeyPresentedTime(
        nextRegion,
        nextKey.at,
        args.timeMap
      );
      if (nextPresented === null) return zoom;
      applied = true;
      appliedPresented = nextPresented;
      return {
        ...zoom,
        regions: zoom.regions.map((item) => (item.id === regionId ? nextRegion : item)),
      };
    });
    if (ran && !applied) return null;
    args.seekResult?.(appliedPresented);
    return appliedPresented;
  };
  const deleteKey = (regionId: string, keyId: string): void => {
    args.setZoom((zoom) => {
      const region = zoom.regions.find((item) => item.id === regionId);
      if (!region) return zoom;
      const updated = deleteQuickEditFocusKey(region, keyId);
      if (!updated) return zoom;
      return {
        ...zoom,
        regions: zoom.regions.map((item) => (item.id === regionId ? updated : item)),
      };
    });
  };
  const updateKeyAnimation = (
    regionId: string,
    keyId: string,
    patch: Pick<QuickEditFocusKeyPatch, 'transition' | 'motionBlur' | 'speed'>
  ): void => {
    if (
      patch.transition === undefined &&
      patch.motionBlur === undefined &&
      patch.speed === undefined
    )
      return;
    args.setZoom((zoom) => {
      const region = zoom.regions.find((item) => item.id === regionId);
      if (!region) return zoom;
      const updated = updateQuickEditFocusKey(region, keyId, patch);
      if (!updated) return zoom;
      return {
        ...zoom,
        regions: zoom.regions.map((item) => (item.id === regionId ? updated : item)),
      };
    });
  };
  const recoverKey = (regionId: string, keyId: string): boolean => {
    const region = args.zoom.regions.find((item) => item.id === regionId);
    if (!region || isPinnedFocusBoundary(region, keyId)) return false;
    const recovered = recoverUnreachableFocusKey(region, keyId, args.timeMap);
    if (!recovered || recovered === region) return false;
    args.setZoom((zoom) => {
      const current = zoom.regions.find((item) => item.id === regionId);
      if (!current || isPinnedFocusBoundary(current, keyId)) return zoom;
      const next = recoverUnreachableFocusKey(current, keyId, args.timeMap);
      if (!next || next === current) return zoom;
      return {
        ...zoom,
        regions: zoom.regions.map((item) => (item.id === regionId ? next : item)),
      };
    });
    selectKey(regionId, keyId);
    return true;
  };
  return {
    speedGraph,
    insertionType,
    setInsertionType,
    drawing,
    setDrawing,
    spatialTool,
    setSpatialTool,
    spatialAxis,
    setSpatialAxis,
    selection,
    setSelection,
    selectedKeyId,
    selectKey,
    addKeyAtPhase,
    addKeyAtResultTime,
    addKeyAtPlayhead,
    canAddKeyAtResultTime,
    moveKey,
    deleteKey,
    updateKeyAnimation,
    recoverKey,
    linkSelection,
    linkTimeMap: args.timeMap,
    setLinkSelection,
    add,
    addRegion: (
      candidate: QuickEditZoomRegion,
      type: ReviewFocusType = insertionType,
      context?: ReviewCommandContext
    ) => {
      const timeMap = context
        ? buildReviewTimeMap(context.scope.sourceDuration, context.document.edits)
        : args.timeMap;
      const regions = context
        ? projectReviewFocus(
            (args.localZoom?.(context.advanced.zoom) ?? context.advanced.zoom).regions,
            timeMap
          )
        : args.zoom.regions;
      const duration = context ? (timeMap?.at(-1)?.resultEnd ?? 0) : args.timelineDuration;
      const region = withReviewFocusType(candidate, type);
      if (
        !(region.start >= 0 && region.end <= duration && region.start < region.end) ||
        quickEditFocusConflicts(regions, {
          ...region,
          ...(region.timeDomain === 'result' ? {} : sourceAnchorPatch(region, timeMap)),
        })
      )
        return null;
      const created = fitQuickEditZoomTransitions({
        ...region,
        id: `zoom-${crypto.randomUUID()}`,
        ...(region.timeDomain === 'result' ? {} : sourceAnchorPatch(region, timeMap)),
      });
      args.setZoom((zoom) => {
        if (context) {
          if (quickEditFocusConflicts(projectReviewFocus(zoom.regions, timeMap), created))
            return zoom;
          return {
            ...zoom,
            enabled: reviewFocusTypeTrack(type) === 'zoom' || zoom.enabled,
            regions: [...zoom.regions, created].sort((left, right) => left.start - right.start),
          };
        }
        return {
          ...zoom,
          enabled: reviewFocusTypeTrack(type) === 'zoom' || zoom.enabled,
          regions: insertQuickEditZoomRegion(zoom.regions, created),
        };
      });
      setSelection(created.id, context, { kind: 'preserve' });
      return created.id;
    },
    duplicate: (id: string) => {
      const copyId = duplicateFocus(args, id);
      if (!copyId) return null;
      setDraft(null);
      setLinkSelection(null);
      setSelection(copyId, undefined, { kind: 'preserve' });
      return copyId;
    },
    remove,
    resetPosition,
    change,
    changeAtRevision,
    revision: focusRevision,
    commitDrag,
    commitTiming,
    selected,
    preview,
    previewRegion,
    previewChanges: { read: previewChanges.read, subscribe: previewChanges.subscribe },
    toggleEnabled: () =>
      args.setEnabled
        ? args.setEnabled(!args.zoom.enabled)
        : args.setZoom((zoom) => ({ ...zoom, enabled: !zoom.enabled })),
  };
}

/** Autosave acknowledgement changes object identity, not the authored focus target. */
function focusRevision(region: QuickEditZoomRegion | undefined): string {
  if (!region) return '';
  const { transform: camera, spotlight: mask, enter, exit } = region;
  return JSON.stringify([
    region.id,
    region.start,
    region.end,
    region.sourceAnchor,
    region.dormant,
    region.overlapPolicy,
    region.motionBlur,
    region.border,
    region.perspective,
    region.depthOfField,
    region.cursorComposition,
    region.spatialMotion,
    region.keys,
    region.linkTo,
    region.linkEasing,
    camera.scale,
    camera.centerX,
    camera.centerY,
    enter.type,
    enter.duration,
    exit.type,
    exit.duration,
    mask && [
      mask.effect,
      mask.strength,
      mask.blur,
      mask.roundness,
      mask.reveal,
      mask.exitReveal,
      mask.area.x,
      mask.area.y,
      mask.area.width,
      mask.area.height,
    ],
  ]);
}
