import { Link2, Unlink } from 'lucide-react';
import { resolveClipLinkEdit } from '../../../project/operations/clip-links';
import { useVideoEditorTimelineEditingPort } from '../../../runtime/controller/store';
import { InspectorActionButton } from './shared/actions';
import { InspectorNumericHistoryProvider } from './shared/numeric-history';
import { InspectSourceVoiceoverPanel } from './inspection/source-voiceover';
import { EffectPresetEditingProvider } from './effect-instance/editing';
import { InspectorDisclosurePreferences } from '../../../../composition/inspector-disclosures/state';
import { InspectCommentPanel } from './inspection/comment';
import { InspectFxPanel } from './inspection/fx';
import '../../../../ui/compact-inspector-controls/inspector-surface.css';
import './inspector.css';
import { InspectorSelectionFamilyContext } from './grouped-inspector/presentation';
import { InspectorDetails } from './shared/details';
import { translate } from '../../../../platform/i18n';
import { buildClipLabel } from '../../../../features/video/project/timeline';
import { PANEL_META_CLASS_NAME } from './shared/panel';
import { InspectHistorySpanPanel } from './inspection/history-span';
import { VideoEditorSelectionKind } from '../../../contracts/selection';
import type { WorkspaceSidebarSelectionPanelProps } from '../contracts/selection-panel';
import { SelectionEmptyState } from './inspection/helpers';
import { InspectCursorPanel } from './inspection/cursor';
import { InspectActionPanel, InspectTransitionPanel } from './inspection/effects';
import { InspectClipPanel } from './inspection/clip';
import { InspectMotionPanel, InspectMotionConnectionPanel } from './inspection/motion';
import { InspectObjectTrackPanel } from './inspection/object-track';
import { InspectScenePanel } from './inspection/scene';
import { InspectTrackPanel } from './inspection/track';
import { InspectHistoryLanePanel } from './inspection/history-lane';
import { InspectMotionLanePanel } from './inspection/motion-lane';

export function WorkspaceSidebarInspectPanel(props: WorkspaceSidebarSelectionPanelProps) {
  const clipTrack = props.selectedClip
    ? props.project.tracks.find((track) => track.id === props.selectedClip?.trackId)
    : undefined;
  const family =
    props.selection.kind === 'clip'
      ? `clip:${props.selectedClip?.type}:${clipTrack?.role ?? ''}`
      : props.selection.kind === 'track'
        ? `track:${props.selectedTrack?.kind}`
        : props.selection.kind;
  return (
    <InspectorDisclosurePreferences scope={`video:${family}`}>
      <InspectorSelectionFamilyContext.Provider value={family}>
        <div
          data-ui="video-editor.inspector.content"
          className="sniptale-inspector-surface flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div
            data-ui="video-editor.inspector.body"
            className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-3 py-3"
          >
            <InspectorNumericHistoryProvider
              key={JSON.stringify([props.project.id, props.selection])}
            >
              <EffectPresetEditingProvider>
                <SelectionBody {...props} />
              </EffectPresetEditingProvider>
            </InspectorNumericHistoryProvider>
          </div>
        </div>
      </InspectorSelectionFamilyContext.Provider>
    </InspectorDisclosurePreferences>
  );
}

function SelectionBody(props: WorkspaceSidebarSelectionPanelProps) {
  switch (props.selection.kind) {
    case VideoEditorSelectionKind.SOURCE_VOICEOVER:
      return (
        <InspectSourceVoiceoverPanel
          currentTime={props.currentTime}
          project={props.project}
          documentId={props.selection.documentId}
        />
      );
    case VideoEditorSelectionKind.COMMENT:
      return (
        <InspectCommentPanel
          key={JSON.stringify(props.selection)}
          project={props.typingProject ?? props.project}
          selection={props.selection}
        />
      );
    case VideoEditorSelectionKind.EFFECT_INSTANCE:
      return <InspectFxPanel {...props} instanceId={props.selection.effectInstanceId} />;
    case VideoEditorSelectionKind.HISTORY_SPAN:
      return (
        <InspectHistorySpanPanel
          key={JSON.stringify(props.selection)}
          {...props}
          target={props.selection}
        />
      );
    case VideoEditorSelectionKind.HISTORY_LANE:
      return <InspectHistoryLanePanel {...props} />;
    case VideoEditorSelectionKind.MOTION_CONNECTION:
      return <InspectMotionConnectionPanel {...props} />;
    case VideoEditorSelectionKind.MOTION_LANE:
      return <InspectMotionLanePanel {...props} />;
    case VideoEditorSelectionKind.SCENE:
      return <InspectScenePanel {...props} />;
    case VideoEditorSelectionKind.CLIP_GROUP: {
      const ids = props.selection.clipIds;
      const clips = props.project.clips.filter((clip) => ids.includes(clip.id));
      return (
        <section data-ui="video-editor.inspector.clip-group" className="space-y-3">
          <p className={PANEL_META_CLASS_NAME}>
            {translate('videoEditor.sidebar.clipGroup')}: {clips.length}
          </p>
          <SelectionLinks {...props} />
          <InspectorDetails
            preferenceId="inspect:videoEditor.sidebar.inspectorMoreDetails"
            label={translate('videoEditor.sidebar.inspectorMoreDetails')}
          >
            <ul className="space-y-2 text-sm text-[var(--sniptale-color-text-primary)]">
              {clips.map((clip) => (
                <li key={clip.id} className="truncate" title={buildClipLabel(props.project, clip)}>
                  {buildClipLabel(props.project, clip)}
                </li>
              ))}
            </ul>
          </InspectorDetails>
        </section>
      );
    }
    case VideoEditorSelectionKind.CLIP:
      return props.selectedClip ? <InspectClipPanel {...props} /> : <SelectionEmptyState />;
    case VideoEditorSelectionKind.TRACK:
      return props.selectedTrack ? <InspectTrackPanel {...props} /> : <SelectionEmptyState />;
    case VideoEditorSelectionKind.TRANSITION_JUNCTION:
      return props.selectedTransition ? (
        <InspectTransitionPanel {...props} />
      ) : (
        <SelectionEmptyState />
      );
    case VideoEditorSelectionKind.CURSOR_SEGMENT:
      return props.selectedCursorSample ? (
        <InspectCursorPanel {...props} />
      ) : (
        <SelectionEmptyState />
      );
    case VideoEditorSelectionKind.OBJECT_TRACK:
      return props.selectedObjectTrack ? (
        <InspectObjectTrackPanel {...props} />
      ) : (
        <SelectionEmptyState />
      );
    case VideoEditorSelectionKind.ACTION_OCCURRENCE:
      return props.selectedActionOccurrence ? (
        <InspectActionPanel {...props} />
      ) : (
        <SelectionEmptyState />
      );
    case VideoEditorSelectionKind.MOTION_REGION:
      return props.selectedMotionRegion ? (
        <InspectMotionPanel {...props} />
      ) : (
        <SelectionEmptyState />
      );
  }
}

function SelectionLinks({ project, selection }: WorkspaceSidebarSelectionPanelProps) {
  const updateProject = useVideoEditorTimelineEditingPort((port) => port.updateProject);
  const edit = resolveClipLinkEdit(project, selection);
  if (!edit) return null;
  const Icon = edit.detach ? Unlink : Link2;
  const label = translate(
    edit.detach ? 'videoEditor.timeline.unlinkClips' : 'videoEditor.timeline.linkClips'
  );
  return (
    <InspectorActionButton
      compact
      tone="secondary"
      disabled={!edit.enabled}
      title={
        edit.enabled
          ? label.replace('{count}', String(edit.count))
          : translate('videoEditor.timeline.clipLockedTitle')
      }
      onClick={() => updateProject(edit.apply)}
    >
      <Icon aria-hidden="true" size={14} />
      {label.replace('{count}', String(edit.count))}
    </InspectorActionButton>
  );
}
