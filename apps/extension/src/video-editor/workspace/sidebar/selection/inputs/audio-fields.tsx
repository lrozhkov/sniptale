import { getProjectAudioProcessingSelection } from '../../../../../features/video/project/audio-processing';
import { ProjectAudioDurationModeField } from '../shared/duration-mode';
import { ProjectSourceAudioEditor, ProjectAudioProcessingEditor } from './source-audio';
import { ProjectOriginalAudioEditor } from './original-audio';
import { InspectorDetails } from '../shared/details';
import { Link2, Unlink } from 'lucide-react';
import { InspectorActionButton } from '../shared/actions';
import { translate } from '../../../../../platform/i18n';
import {
  areProjectClipsEditable,
  getLinkedClipIds,
  isAudioClip,
  isVideoClip,
} from '../../../../../features/video/project/timeline';
import { getClipGainRange } from '../../../../../features/video/project/timeline/basics';
import type { VideoProjectClip } from '../../../../../features/video/project/types';
import type { WorkspaceSidebarProps } from '../../contracts/props';
import { analyzeBeatWindow } from '../../../../../workflows/video-review/waveform';
import { loadVideoEditorAssetBlob } from '../../../../runtime/session/asset-urls';
import { useVideoEditorPlaybackPort } from '../../../../runtime/controller/store';
import { BeatFields } from '../../../../../ui/audio/beat-fields';
import { getMediaClipSourceTime } from '../../../../../features/video/project/timeline/rate';
import { AudioGainFields } from '../../../../../ui/audio/take-fields';
import { AudioEnvelopeFields, AudioVolumeField } from './audio-controls';

function NativeBeats({
  asset,
  ...props
}: Omit<React.ComponentProps<typeof BeatFields>, 'analyze'> & {
  asset: WorkspaceSidebarProps['project']['assets'][number] | undefined;
}) {
  const playing = useVideoEditorPlaybackPort((port) => port.isPlaying);
  return (
    <BeatFields
      {...props}
      analyze={
        asset && !playing && !props.disabled
          ? async (start, end, signal) => {
              const file = await loadVideoEditorAssetBlob(asset);
              if (!file) throw Error('asset-missing');
              return analyzeBeatWindow(file, start, end, signal);
            }
          : undefined
      }
    />
  );
}

function renderSharedAudioFields(params: {
  asset: WorkspaceSidebarProps['project']['assets'][number] | undefined;
  clip: VideoProjectClip;
  currentTime: number | undefined;
  disabled: boolean;
  onUpdateClipAudioEnvelope: WorkspaceSidebarProps['onUpdateClipAudioEnvelope'];
  onUpdateClipVolume: WorkspaceSidebarProps['onUpdateClipVolume'];
}) {
  const gainRange = getClipGainRange(params.clip);
  const sharedVolumeValue = params.clip.muted
    ? 0
    : Math.abs(gainRange.start - gainRange.end) < 0.0001
      ? gainRange.start
      : Number(((gainRange.start + gainRange.end) / 2).toFixed(2));

  return (
    <>
      <AudioVolumeField
        disabled={params.disabled}
        value={sharedVolumeValue}
        onChange={(value) => params.onUpdateClipVolume(params.clip.id, value)}
      />
      {params.clip.type === 'AUDIO' && (
        <NativeBeats
          asset={params.asset}
          key={JSON.stringify([params.clip.id, params.clip.assetId])}
          markers={params.clip.beatMarkers}
          start={getMediaClipSourceTime(params.clip, params.clip.startTime)}
          end={Math.min(
            params.clip.sourceStart + params.clip.sourceDuration,
            getMediaClipSourceTime(params.clip, params.clip.startTime + params.clip.duration)
          )}
          position={
            params.currentTime !== undefined &&
            params.currentTime >= params.clip.startTime &&
            params.currentTime < params.clip.startTime + params.clip.duration
              ? getMediaClipSourceTime(params.clip, params.currentTime)
              : undefined
          }
          disabled={params.disabled}
          onChange={(beatMarkers) =>
            params.onUpdateClipAudioEnvelope(params.clip.id, { beatMarkers })
          }
        />
      )}
      <InspectorDetails
        preferenceId="audio-fields:videoEditor.sidebar.inspectorEnvelope"
        label={translate('videoEditor.sidebar.inspectorEnvelope')}
      >
        <AudioEnvelopeFields
          disabled={params.disabled}
          endValue={gainRange.end}
          startValue={gainRange.start}
          onChange={(patch) => params.onUpdateClipAudioEnvelope(params.clip.id, patch)}
        />
        {params.clip.type === 'AUDIO' && (
          <AudioGainFields
            key={params.clip.id}
            start={params.clip.sourceStart}
            end={params.clip.sourceStart + params.clip.sourceDuration}
            points={params.clip.gainPoints}
            disabled={params.disabled}
            onChange={(gainPoints) =>
              params.onUpdateClipAudioEnvelope(params.clip.id, { gainPoints })
            }
          />
        )}
      </InspectorDetails>
    </>
  );
}

export function renderAudioFields(
  props: Pick<
    WorkspaceSidebarProps,
    | 'project'
    | 'selectedClip'
    | 'currentTime'
    | 'onUpdateClipMuted'
    | 'onUpdateClipVolume'
    | 'onUpdateClipAudioEnvelope'
    | 'onDetachClipGroup'
  >
) {
  const clip = props.selectedClip;
  if (!clip || (!isAudioClip(clip) && !isVideoClip(clip))) return null;
  const processing = (
    <ProjectAudioProcessingEditor
      key={clip.id}
      project={props.project}
      target={{ kind: 'clip', clipId: clip.id }}
    />
  );
  if (isVideoClip(clip))
    return getProjectAudioProcessingSelection(props.project, { kind: 'clip', clipId: clip.id })
      .clipIds.length
      ? processing
      : null;
  return (
    <>
      <ProjectAudioDurationModeField project={props.project} clip={clip} />
      {renderSharedAudioFields({
        asset: props.project.assets.find((a) => a.id === clip.assetId),
        currentTime: props.currentTime,
        clip,
        disabled: !areProjectClipsEditable(props.project, [clip.id]),
        onUpdateClipAudioEnvelope: props.onUpdateClipAudioEnvelope,
        onUpdateClipVolume: props.onUpdateClipVolume,
      })}
      {processing}
      <InspectorDetails
        preferenceId="audio-fields:source-audio"
        label={translate('videoEditor.sidebar.sourceAudio')}
      >
        <ProjectSourceAudioEditor
          project={props.project}
          source={{
            kind: 'source',
            assetId: clip.assetId,
            sourceInstanceId: clip.sourceInstanceId ?? clip.id,
          }}
        />
      </InspectorDetails>
      {clip.originalAudioMute ? (
        <ProjectOriginalAudioEditor
          key={clip.id}
          project={props.project}
          clip={clip}
          disabled={!areProjectClipsEditable(props.project, [clip.id])}
        />
      ) : null}
    </>
  );
}

export function renderClipLinkFields(
  props: Pick<WorkspaceSidebarProps, 'project' | 'selectedClip' | 'onDetachClipGroup'>
) {
  const clip = props.selectedClip;
  if (!clip || (!isVideoClip(clip) && !isAudioClip(clip))) return null;
  const linkedIds = getLinkedClipIds(props.project, clip.id);
  const companions = props.project.clips.filter(
    (item) => item.id !== clip.id && linkedIds.includes(item.id)
  );
  return (
    <>
      {companions.length > 0 ? (
        <div className="mb-3 border-b border-[var(--sniptale-color-border-subtle)] pb-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px]">
            <Link2 size={14} className="shrink-0" aria-hidden="true" />
            <span
              className="min-w-0 flex-1 break-words"
              title={companions.map((item) => item.name).join(', ')}
            >
              {companions.map((item) => item.name).join(', ')}
            </span>
            <InspectorActionButton
              tone="secondary"
              compact
              title={translate('videoEditor.sidebar.detachButton')}
              disabled={!areProjectClipsEditable(props.project, linkedIds)}
              onClick={() => props.onDetachClipGroup(clip.id)}
            >
              <Unlink size={14} aria-hidden="true" />
              {translate('videoEditor.sidebar.detachButton')}
            </InspectorActionButton>
          </div>
        </div>
      ) : null}
    </>
  );
}
