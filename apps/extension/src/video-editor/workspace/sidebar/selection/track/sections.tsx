import { useAudioPresets } from '../../../../../composition/audio-preset-resources/use-audio-presets';
import { AudioPresetControls } from '../../../../../ui/audio/preset-controls';
import { AudioProcessingFields } from '../../../../../ui/audio/processing-fields';
import { AudioMixModeRow } from '../../../../../ui/audio/take-fields';
import {
  updateProjectTrackProcessing,
  updateProjectTrackAudioMode,
  updateProjectTrackAudioVolume,
} from '../../../../../features/video/project/timeline/track-audio';
import type { VideoProject } from '../../../../../features/video/project/types';
import { useVideoEditorTimelineEditingPort } from '../../../../runtime/controller/store';
import { useAppLocale } from '../../../../../platform/i18n';
import { VideoTrackKind } from '../../../../../features/video/project/types';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { useWorkspaceTrackPresentation } from '../../../surface/track-presentation';
import { translate } from '../../../../../platform/i18n';
import { InspectorActionButton } from '../shared/actions';
import {
  InspectorParameterRow,
  useInspectorLayout,
} from '../../../../../ui/compact-inspector-controls/layout';
import { TextField, NumericRow } from '../../../../../ui/compact-inspector-controls';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';
import { ToggleField } from '../shared/controls';

export function TrackGeneralFields(props: {
  onRenameTrack?: WorkspaceSidebarSelectionPanelProps['onRenameTrack'];
  onToggleTrackLock?: WorkspaceSidebarSelectionPanelProps['onToggleTrackLock'];
  onToggleTrackVisibility?: WorkspaceSidebarSelectionPanelProps['onToggleTrackVisibility'];
  selectedTrack: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedTrack']>;
}) {
  const inspector = useInspectorLayout();
  return (
    <>
      <TextField
        className={
          inspector
            ? undefined
            : '!min-h-9 !bg-transparent !px-0 !py-0 data-[editing=false]:!border-transparent'
        }
        key={`${props.selectedTrack.id}:${props.selectedTrack.name}`}
        defaultValue={props.selectedTrack.name}
        label={translate('videoEditor.sidebar.trackNameLabel')}
        readOnly={!props.onRenameTrack}
        onValueCommit={(name) => props.onRenameTrack?.(props.selectedTrack.id, name)}
      />
      <div className="sniptale-parameter-stack space-y-2">
        {props.selectedTrack.kind !== VideoTrackKind.AUDIO ? (
          <ToggleField
            checked={props.selectedTrack.visible}
            disabled={!props.onToggleTrackVisibility}
            label={translate('videoEditor.sidebar.trackVisibilityLabel')}
            onChange={() => props.onToggleTrackVisibility?.(props.selectedTrack.id)}
          />
        ) : null}
        <ToggleField
          checked={props.selectedTrack.locked}
          disabled={!props.onToggleTrackLock}
          label={translate('videoEditor.sidebar.trackLockLabel')}
          onChange={() => props.onToggleTrackLock?.(props.selectedTrack.id)}
        />
      </div>
    </>
  );
}

export function TrackPanelDeleteButton(props: {
  canDeleteTrack: boolean;
  onDeleteTrack: WorkspaceSidebarSelectionPanelProps['onDeleteTrack'];
  trackId: string;
}) {
  if (!props.canDeleteTrack) {
    return null;
  }

  return (
    <InspectorActionButton
      compact
      tone="danger"
      separated
      disabled={!props.onDeleteTrack}
      onClick={() => props.onDeleteTrack?.(props.trackId)}
      className="mt-3"
    >
      {translate('videoEditor.timeline.deleteTrackTitle')}
    </InspectorActionButton>
  );
}

export function TrackLayoutFields({
  track,
}: {
  track: NonNullable<WorkspaceSidebarSelectionPanelProps['selectedTrack']>;
}) {
  const presentation = useWorkspaceTrackPresentation();
  if (!presentation) return null;
  const { panelPrefs, tracks, onMoveTrack } = presentation;
  const peers = tracks.filter((item) => item.kind === track.kind);
  const position = peers.findIndex(({ id }) => id === track.id);
  const setHeight = (value: number) =>
    panelPrefs.setTrackHeight(track.id, Math.round(value / 0.25) * 0.25);
  return (
    <div
      className="sniptale-parameter-stack space-y-2"
      data-ui="video-editor.inspector.track-layout"
    >
      <InspectorParameterRow label={translate('videoEditor.app.trackOrder')}>
        <div className="flex min-w-0 flex-wrap justify-end gap-1">
          <InspectorActionButton
            compact
            tone="secondary"
            className="!h-8 !min-w-8 !px-1.5"
            disabled={position <= 0}
            onClick={() => onMoveTrack(track.id, 'up')}
          >
            <ArrowUp size={14} aria-hidden="true" />
            <span className="sr-only">{translate('videoEditor.timeline.moveTrackUp')}</span>
          </InspectorActionButton>
          <InspectorActionButton
            compact
            tone="secondary"
            className="!h-8 !min-w-8 !px-1.5"
            disabled={position < 0 || position === peers.length - 1}
            onClick={() => onMoveTrack(track.id, 'down')}
          >
            <ArrowDown size={14} aria-hidden="true" />
            <span className="sr-only">{translate('videoEditor.timeline.moveTrackDown')}</span>
          </InspectorActionButton>
        </div>
      </InspectorParameterRow>
      <>
        <ToggleField
          label={translate('videoEditor.timeline.hideClipNames')}
          checked={panelPrefs.prefs.hiddenClipNamesByTrackId?.[track.id] ?? true}
          onChange={(hidden) => panelPrefs.setClipNamesHidden(track.id, hidden)}
        />
        <NumericRow
          appearance="plain"
          scrub={{ min: 0.5, max: 3 }}
          label={translate('videoEditor.timeline.trackHeight')}
          value={panelPrefs.prefs.trackHeightByTrackId[track.id] ?? 1}
          min={0.5}
          max={3}
          step={0.25}
          precision={2}
          normalizeValue={(value) => Math.round(value / 0.25) * 0.25}
          unit="x"
          onPreviewValue={setHeight}
          onCommitValue={setHeight}
        />
      </>
    </div>
  );
}

/** Track master editing keeps clip gain and visibility under their existing owners. */
export function TrackAudioFields(props: {
  project: VideoProject;
  selectedTrack: VideoProject['tracks'][number];
}) {
  useAppLocale();
  const updateProject = useVideoEditorTimelineEditingPort((port) => port.updateProject);
  const change = (value: number) =>
    updateProject((current) =>
      current === props.project
        ? updateProjectTrackAudioVolume(current, props.selectedTrack.id, value / 100)
        : current
    );
  return (
    <div data-ui="video-editor.inspector.track-audio" className="sniptale-parameter-stack">
      <NumericRow
        appearance="plain"
        label={translate('videoEditor.sidebar.trackVolumeLabel')}
        rangePresentation="field"
        scrub={{ min: 0, max: 200, step: 1 }}
        value={(props.selectedTrack.audioVolume ?? 1) * 100}
        min={0}
        max={200}
        step={1}
        precision={0}
        unit="%"
        disabled={props.selectedTrack.locked}
        onPreviewValue={change}
        onCommitValue={change}
      />
      <AudioMixModeRow
        label={props.selectedTrack.name}
        mode={props.selectedTrack.audioMode ?? 'mix'}
        disabled={props.selectedTrack.locked}
        onChange={(mode) =>
          updateProject((current) =>
            current === props.project
              ? updateProjectTrackAudioMode(current, props.selectedTrack.id, mode)
              : current
          )
        }
      />
    </div>
  );
}

export function TrackProcessingFields({
  project,
  selectedTrack,
}: {
  project: VideoProject;
  selectedTrack: VideoProject['tracks'][number];
}) {
  const updateProject = useVideoEditorTimelineEditingPort((port) => port.updateProject);
  const ownerKey = JSON.stringify([project.id, selectedTrack.id]);
  const presets = useAudioPresets(ownerKey, selectedTrack.audioProcessing);
  const apply = (value: typeof selectedTrack.audioProcessing) =>
    updateProject((current) =>
      current === project ? updateProjectTrackProcessing(current, selectedTrack.id, value) : current
    );
  return (
    <div className="sniptale-parameter-stack">
      <AudioPresetControls
        key={ownerKey}
        {...presets}
        disabled={selectedTrack.locked}
        hasValue={!!selectedTrack.audioProcessing}
        onApply={apply}
      />
      <AudioProcessingFields
        key={ownerKey + '-fields'}
        value={selectedTrack.audioProcessing}
        disabled={selectedTrack.locked}
        createDefaultProcessing={presets.createDefaultProcessing}
        onChange={apply}
      />
    </div>
  );
}
