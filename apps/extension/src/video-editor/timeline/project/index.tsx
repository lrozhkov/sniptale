import { TimelineEffects } from './effect-lanes/clip-effects';
import { useMemo, useState } from 'react';
import { TimelineEffectDraftContext } from './effect-lanes/segment';
import { ProjectTimelineBody } from './body';
import { ProjectTimelineSurface } from './surface';
import type { ProjectTimelineProps } from './types';
import type { useProjectTimelinePanelPrefs } from './panel/prefs';
import { useProjectTimelineState } from './interaction-state/index';

type TimelineInput = ProjectTimelineProps & {
  panelPrefs: ReturnType<typeof useProjectTimelinePanelPrefs>;
};

export function ProjectTimeline(props: TimelineInput) {
  return (
    <TimelineEffects key={props.project.id} {...props}>
      <TimelineContent {...props} />
    </TimelineEffects>
  );
}

function TimelineContent(props: TimelineInput) {
  const { panelPrefs } = props;
  const heights = useMemo(
    () =>
      panelPrefs.prefs.compactRows
        ? Object.fromEntries(
            props.project.tracks.map(({ id }) => [
              id,
              Math.max(0.5, (panelPrefs.prefs.trackHeightByTrackId[id] ?? 1) * 0.75),
            ])
          )
        : panelPrefs.prefs.trackHeightByTrackId,
    [panelPrefs.prefs, props.project.tracks]
  );
  const timelineState = useProjectTimelineState(
    { ...props, collapsedFxByTrackId: panelPrefs.prefs.collapsedFxByTrackId },
    heights
  );

  return (
    <TimelineEffectDraftContext.Provider value={timelineState.effectDragDraft}>
      <ProjectTimelineLayout {...props} {...timelineState} panelPrefs={panelPrefs} />
    </TimelineEffectDraftContext.Provider>
  );
}

function ProjectTimelineLayout(
  props: ProjectTimelineProps &
    ReturnType<typeof useProjectTimelineState> & {
      panelPrefs: ReturnType<typeof useProjectTimelinePanelPrefs>;
    }
) {
  const [emptyHistoryOpen, setEmptyHistoryOpen] = useState(false);
  const { project, panelPrefs } = props;
  const hasHistory =
    project.actionEvents.length > 0 ||
    (project.cursorTrack?.samples.length ?? 0) > 0 ||
    project.cursorTrack?.sourceObservations?.some((group) => group.trajectory?.totalSamples) ||
    project.actionFeedback?.some((group) => group.events?.totalRecords) ||
    project.sourceInteractionDocuments?.some((document) => document.timeline.presses.length > 0) ||
    props.recordingTelemetry.some((entry) =>
      entry.signals.some((signal) => signal.kind === 'typing' || signal.kind === 'cursor-idle')
    );
  const panel = useMemo(
    () =>
      hasHistory
        ? panelPrefs
        : {
            ...panelPrefs,
            prefs: { ...panelPrefs.prefs, collapsedTelemetryLaneVisible: emptyHistoryOpen },
            telemetryLaneVisible: emptyHistoryOpen,
            setCollapsedTelemetryLaneVisible: setEmptyHistoryOpen,
          },
    [emptyHistoryOpen, hasHistory, panelPrefs]
  );
  return (
    <ProjectTimelineSurface {...props} panelPrefs={panel}>
      <ProjectTimelineBody
        {...props}
        cursorLaneVisible={panel.cursorLaneVisible}
        telemetryLaneVisible={panel.telemetryLaneVisible}
        trackPanelPrefs={panel}
      />
    </ProjectTimelineSurface>
  );
}
