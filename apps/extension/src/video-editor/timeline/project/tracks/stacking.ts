import { getTrackClips } from '../../../../features/video/project/timeline';
import {
  DEFAULT_LOGICAL_LANE_ID,
  resolveClipLogicalLaneId,
  type VideoProjectClipLogicalLaneAssignment,
} from '../../../../features/video/project/timeline/logical-lanes';
import type { VideoProject } from '../../../../features/video/project/types';

export const TIMELINE_TEMPLATE_SUB_LANE_HEIGHT = 18;

type TimelineLogicalRowAssignment = VideoProjectClipLogicalLaneAssignment;

export interface TimelineLogicalLaneMetrics {
  clipTop: number;
  clipRowHeight: number;
  logicalLaneId: string;
  rowHeight: number;
  rowIndex: number;
  rowTop: number;
  templateLaneAreaHeight: number;
  transitionBoundaryGutterHeight: number;
}

// Keep legacy identifiers for edits but reserve screen space only for occupied lanes.
export function occupiedTimelineLanes(clips: VideoProject['clips']) {
  return [...new Set(clips.map(resolveClipLogicalLaneId))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true })
  );
}

export function buildTimelineTrackClipRows(
  project: VideoProject,
  trackId: string
): Map<string, TimelineLogicalRowAssignment> {
  const clips = getTrackClips(project, trackId);
  const lanes = occupiedTimelineLanes(clips);
  const indexes = new Map(lanes.map((id, index) => [id, index]));
  return new Map(
    clips.map((clip) => {
      const logicalLaneId = resolveClipLogicalLaneId(clip);
      return [
        clip.id,
        { logicalLaneId, rowCount: lanes.length, rowIndex: indexes.get(logicalLaneId)! },
      ];
    })
  );
}

export function getTimelineTrackLogicalLaneMetrics(params: {
  trackBaseRowHeight: number;
  clipRows: ReadonlyMap<string, TimelineLogicalRowAssignment>;
}): Map<string, TimelineLogicalLaneMetrics> {
  const laneIds: string[] = [];
  for (const row of params.clipRows.values()) laneIds[row.rowIndex] = row.logicalLaneId;
  if (!laneIds.length) laneIds.push(DEFAULT_LOGICAL_LANE_ID);
  const rowHeight = params.trackBaseRowHeight;
  const metrics = new Map<string, TimelineLogicalLaneMetrics>();
  for (const [rowIndex, laneId] of laneIds.entries()) {
    const rowTop = rowIndex * rowHeight;
    metrics.set(laneId, {
      clipRowHeight: rowHeight,
      clipTop: rowTop,
      logicalLaneId: laneId,
      rowHeight,
      rowIndex,
      rowTop,
      templateLaneAreaHeight: 0,
      transitionBoundaryGutterHeight: 0,
    });
  }
  return metrics;
}
