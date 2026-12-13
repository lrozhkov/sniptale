import { FX_ROW_HEIGHT, type ClipInterval } from '../effect-lanes/clip-intervals';
import { createVideoProjectClipLogicalLaneId } from '../../../../features/video/project/timeline/logical-lanes';
import type { VideoProject } from '../../../../features/video/project/types';
import type { VideoEditorTrackHeightMultiplier } from '../../../persistence/track-panel';
import { TRACK_ROW_HEIGHT } from '../interaction-state/helpers';
import type { TimelineJunctionZone } from './zones/index';
import {
  buildTimelineTrackClipRows,
  getTimelineTrackLogicalLaneMetrics,
  type TimelineLogicalLaneMetrics,
} from './stacking';

export interface TimelineTrackLayout {
  fxInstanceIds: string[];
  fxRows: string[][];
  fxCollapsed: boolean;
  fxHeight: number;
  center: number;
  clipRowHeight: number;
  junctionZones: TimelineJunctionZone[];
  logicalLaneMetrics: ReadonlyMap<string, TimelineLogicalLaneMetrics>;
  logicalRowHeight: number;
  logicalRows: number;
  rowHeight: number;
  top: number;
  trackBaseRowHeight: number;
  trackId: string;
  transitionRowCount: number;
}

export interface TimelineTrackLayoutModel {
  videoFx?: {
    fxInstanceIds: string[];
    fxRows: string[][];
    fxCollapsed: boolean;
    fxHeight: number;
    clipRowHeight: number;
    top: number;
  };
  layoutByTrackId: Map<string, TimelineTrackLayout>;
  layouts: TimelineTrackLayout[];
  totalTrackHeight: number;
}

export function buildTimelineTrackLayoutModel(params: {
  expandedFx?: ReadonlyMap<string, ClipInterval[]> | undefined;
  collapsedFxByTrackId?: Readonly<Record<string, boolean>> | undefined;
  project: VideoProject;
  trackHeightByTrackId: Record<string, VideoEditorTrackHeightMultiplier>;
  tracks: VideoProject['tracks'];
}): TimelineTrackLayoutModel {
  const layouts: TimelineTrackLayout[] = [];
  const layoutByTrackId = new Map<string, TimelineTrackLayout>();
  let top = 0;

  for (const track of params.tracks) {
    const multiplier = params.trackHeightByTrackId[track.id] ?? 1;
    const trackBaseRowHeight = Math.round(TRACK_ROW_HEIGHT * multiplier);
    const logicalLaneMetrics = getTimelineTrackLogicalLaneMetrics({
      clipRows: buildTimelineTrackClipRows(params.project, track.id),
      trackBaseRowHeight,
    });
    const logicalRows = logicalLaneMetrics.size;
    const clipRowHeight = trackBaseRowHeight * logicalRows;
    const logicalRowHeight = trackBaseRowHeight;
    const transitionRowCount = 0;
    const intervals = params.expandedFx?.get(track.id) ?? [];
    const fxInstanceIds = intervals.map((item) => item.id);
    const fxCollapsed = !!params.collapsedFxByTrackId?.[track.id];
    const fxRows = fxCollapsed ? [] : fxInstanceIds.map((id) => [id]);
    const fxHeight = intervals.length ? Math.max(1, fxRows.length) * FX_ROW_HEIGHT : 0;
    const rowHeight = clipRowHeight + fxHeight;
    const layout = {
      fxInstanceIds,
      fxRows,
      fxCollapsed,
      fxHeight,
      center: top + clipRowHeight / 2,
      clipRowHeight,
      junctionZones: [],
      logicalLaneMetrics,
      logicalRowHeight,
      logicalRows,
      rowHeight,
      top,
      trackBaseRowHeight,
      trackId: track.id,
      transitionRowCount,
    };

    layouts.push(layout);
    layoutByTrackId.set(track.id, layout);
    top += rowHeight;
  }

  return {
    layoutByTrackId,
    layouts,
    totalTrackHeight: top,
  };
}

export function resolveTimelineTrackLayoutModel(params: {
  project: VideoProject;
  trackHeightByTrackId: Record<string, VideoEditorTrackHeightMultiplier>;
  trackLayoutModel: TimelineTrackLayoutModel | undefined;
  tracks: VideoProject['tracks'];
}): TimelineTrackLayoutModel {
  return (
    params.trackLayoutModel ??
    buildTimelineTrackLayoutModel({
      project: params.project,
      trackHeightByTrackId: params.trackHeightByTrackId,
      tracks: params.tracks,
    })
  );
}

export function resolveTrackIdFromClientY(params: {
  currentClientY: number;
  layoutModel: TimelineTrackLayoutModel;
  originalClientY: number;
  originalTrackId: string;
}): string | undefined {
  const originalLayout = params.layoutModel.layoutByTrackId.get(params.originalTrackId);
  if (!originalLayout) {
    return params.originalTrackId;
  }

  const pointerCenter = originalLayout.center + params.currentClientY - params.originalClientY;
  return findNearestTrackLayout(params.layoutModel.layouts, pointerCenter)?.trackId;
}

interface TimelineTrackPlacement {
  timelineLaneId: string;
  trackId: string;
}

export function resolveTrackPlacementFromClientY(params: {
  currentClientY: number;
  layoutModel: TimelineTrackLayoutModel;
  originalClientY: number;
  originalTimelineLaneId?: string | null;
  originalTrackId: string;
}): TimelineTrackPlacement | undefined {
  const originalLayout = params.layoutModel.layoutByTrackId.get(params.originalTrackId);
  if (!originalLayout) {
    return {
      timelineLaneId: createVideoProjectClipLogicalLaneId(0),
      trackId: params.originalTrackId,
    };
  }

  const origin =
    originalLayout.logicalLaneMetrics.get(
      params.originalTimelineLaneId ?? createVideoProjectClipLogicalLaneId(0)
    ) ?? originalLayout.logicalLaneMetrics.values().next().value;
  const center = origin
    ? originalLayout.top + origin.clipTop + origin.clipRowHeight / 2
    : originalLayout.center;
  const projectedY = center + params.currentClientY - params.originalClientY;
  const targetLayout =
    findContainingTrackLayout(params.layoutModel.layouts, projectedY) ??
    findNearestTrackLayout(params.layoutModel.layouts, projectedY);
  if (!targetLayout) {
    return undefined;
  }

  const lanes = [...targetLayout.logicalLaneMetrics.values()];
  const target =
    lanes.find((lane) => projectedY < targetLayout.top + lane.rowTop + lane.rowHeight) ??
    lanes.at(-1);
  return {
    timelineLaneId: target?.logicalLaneId ?? createVideoProjectClipLogicalLaneId(0),
    trackId: targetLayout.trackId,
  };
}

function findContainingTrackLayout(
  layouts: TimelineTrackLayout[],
  projectedY: number
): TimelineTrackLayout | undefined {
  return layouts.find(
    (layout) => projectedY >= layout.top && projectedY < layout.top + layout.rowHeight
  );
}

function findNearestTrackLayout(
  layouts: TimelineTrackLayout[],
  pointerCenter: number
): TimelineTrackLayout | undefined {
  return layouts.reduce<TimelineTrackLayout | undefined>((nearestLayout, layout) => {
    if (!nearestLayout) {
      return layout;
    }

    return Math.abs(layout.center - pointerCenter) < Math.abs(nearestLayout.center - pointerCenter)
      ? layout
      : nearestLayout;
  }, undefined);
}
