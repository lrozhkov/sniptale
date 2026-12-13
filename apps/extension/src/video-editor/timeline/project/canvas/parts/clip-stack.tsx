import { ClipEffectRows } from '../../effect-lanes/clip-effects';
import { useMemo } from 'react';
import type { TimelineProjection } from '../../interaction-state/projection';
import { getTrackClips } from '../../../../../features/video/project/timeline';
import { getTrackJunctions } from '../../../../../features/video/project/transition/junctions';
import type { VideoProject } from '../../../../../features/video/project/types';
import type { TimelineClipPreviewMap } from '../../../../contracts/timeline-preview';
import { ProjectTimelineClip } from '../../clip/index';
import type { TimelineTrackLayout } from '../../tracks/layout';
import {
  buildTimelineTrackClipRows,
  getTimelineTrackLogicalLaneMetrics,
  type TimelineLogicalLaneMetrics,
} from '../../tracks/stacking';
import type { DragMode, TimelineEffectDragTarget, TimelineEffectSelection } from '../../types';

export function ProjectTimelineTrackClipStack(props: {
  hideClipNames?: boolean;
  hoveredClipId: string | null;
  pixelsPerSecond: number;
  projection?: TimelineProjection | undefined;
  project: VideoProject;
  selectedClipId: string | null;
  selectedClipIds?: readonly string[];
  selectedEffectSelection: TimelineEffectSelection | null;
  timelinePreviews: TimelineClipPreviewMap;
  trackId: string;
  trackLayout: TimelineTrackLayout | undefined;
  trackLocked: boolean;
  onBeginClipInteraction: (
    event: React.PointerEvent,
    clip: VideoProject['clips'][number],
    mode: DragMode
  ) => void;
  onBeginEffectInteraction: (event: React.PointerEvent, target: TimelineEffectDragTarget) => void;
  onSelectClip: (clipId: string | null, intent?: 'replace' | 'toggle' | 'range') => void;
  onSetHoveredClipId: (clipId: string | null) => void;
}) {
  const { project, trackId, trackLayout } = props;
  const stackLayout = useMemo(
    () => getTrackClipStackLayout({ project, trackId, trackLayout }),
    [project, trackId, trackLayout]
  );

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 right-0"
      style={{ height: props.trackLayout?.clipRowHeight }}
    >
      <ProjectTimelineTrackClipItems {...props} {...stackLayout} />
      {props.trackLayout && (
        <ClipEffectRows
          trackId={props.trackId}
          project={props.project}
          projection={props.projection}
          pixelsPerSecond={props.pixelsPerSecond}
          top={props.trackLayout.clipRowHeight}
          collapsed={props.trackLayout.fxCollapsed}
        />
      )}
    </div>
  );
}

function getTrackClipStackLayout(
  props: Pick<
    Parameters<typeof ProjectTimelineTrackClipStack>[0],
    'project' | 'trackId' | 'trackLayout'
  >
) {
  const clipRows = buildTimelineTrackClipRows(props.project, props.trackId);
  const laneMetrics =
    props.trackLayout?.logicalLaneMetrics ??
    getTimelineTrackLogicalLaneMetrics({
      clipRows,
      trackBaseRowHeight: props.trackLayout?.trackBaseRowHeight ?? 0,
    });
  const clips = getTrackClips(props.project, props.trackId);
  const junctions = clips.length ? getTrackJunctions(props.project) : [];
  return { clipRows, laneMetrics, clips, junctions };
}

function getClipLaneMetrics(
  clipRows: ReturnType<typeof buildTimelineTrackClipRows>,
  laneMetrics: ReadonlyMap<string, TimelineLogicalLaneMetrics>,
  clipId: string
) {
  const row = clipRows.get(clipId);
  return row ? laneMetrics.get(row.logicalLaneId) : undefined;
}

function ProjectTimelineTrackClipItems(
  props: Parameters<typeof ProjectTimelineTrackClipStack>[0] &
    ReturnType<typeof getTrackClipStackLayout>
) {
  const { clips, junctions } = props;
  return clips.map((clip) => {
    const metrics = getClipLaneMetrics(props.clipRows, props.laneMetrics, clip.id);
    return (
      <ProjectTimelineClip
        key={clip.id}
        clip={clip}
        hideClipNames={props.hideClipNames ?? false}
        isHovered={props.hoveredClipId === clip.id}
        isSelected={props.selectedClipId === clip.id || !!props.selectedClipIds?.includes(clip.id)}
        pixelsPerSecond={props.pixelsPerSecond}
        projection={props.projection}
        {...(props.timelinePreviews[clip.id] ? { preview: props.timelinePreviews[clip.id] } : {})}
        project={props.project}
        junctions={junctions}
        trackLocked={props.trackLocked}
        {...resolveClipMetricsProps(metrics)}
        onBeginClipInteraction={props.onBeginClipInteraction}
        onClipHoverChange={props.onSetHoveredClipId}
        onSelectClip={props.onSelectClip}
      />
    );
  });
}

function resolveClipMetricsProps(metrics: TimelineLogicalLaneMetrics | undefined) {
  return metrics
    ? { trackClipRowHeight: metrics.clipRowHeight, trackClipTop: metrics.clipTop }
    : {};
}
