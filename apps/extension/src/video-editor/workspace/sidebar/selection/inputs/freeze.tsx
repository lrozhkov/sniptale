import { useEffect, useRef, useState } from 'react';
import { getVideoClipSourceTime } from '../../../../../features/video/project/timeline/rate';
import type {
  VideoProject,
  VideoProjectVideoClip,
} from '../../../../../features/video/project/types/model';
import { translate } from '../../../../../platform/i18n';
import { NumericRow } from '../../../../../ui/compact-inspector-controls';
import { readReviewFreezeFrame } from '../../../../../workflows/video-review/freeze-frame';
import { getFreezeCamera } from '../../../../project/operations/freeze-source';
import {
  getCurrentVideoEditorCurrentTime,
  getCurrentVideoEditorProjectSnapshot,
  getCurrentVideoEditorSelectedClipId,
  useVideoEditorPlaybackPort,
  useVideoEditorTimelineEditingPort,
} from '../../../../runtime/controller/store';
import { loadVideoEditorAssetBlob } from '../../../../runtime/session/asset-urls';
import { InspectorActionButton } from '../shared/actions';
import { ToggleField } from '../shared/controls';

export function FreezeControls({
  clip,
  project,
  locked,
}: {
  clip: VideoProjectVideoClip;
  project: VideoProject;
  locked: boolean;
}) {
  const insert = useVideoEditorTimelineEditingPort((port) => port.insertFreeze);
  const playing = useVideoEditorPlaybackPort((port) => port.isPlaying);
  const [duration, setDuration] = useState(2);
  const [shiftAudio, setAudio] = useState(true);
  const [shiftCamera, setCamera] = useState(true);
  const [status, setStatus] = useState<'idle' | 'reading' | 'failed'>('idle');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const disabled = locked || playing || status === 'reading';

  async function freeze() {
    const time = getCurrentVideoEditorCurrentTime();
    if (time < clip.startTime || time >= clip.startTime + clip.duration) {
      setStatus('failed');
      return;
    }
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    setStatus('reading');
    async function read(source: VideoProjectVideoClip) {
      const asset = project.assets.find((item) => item.id === source.assetId);
      const file = asset && (await loadVideoEditorAssetBlob(asset));
      if (!file || !asset?.metadata.duration) throw new Error('Missing freeze source');
      return readReviewFreezeFrame(
        file,
        getVideoClipSourceTime(source, time, project.fps),
        asset.metadata.duration,
        controller.signal
      );
    }
    try {
      const frame = await read(clip);
      controller.signal.throwIfAborted();
      const camera = shiftCamera && getFreezeCamera(project, clip, time);
      const request = {
        ...frame,
        duration,
        time,
        shiftAudio,
        shiftCamera,
        ...(camera ? { camera: await read(camera) } : {}),
      };
      if (controller.signal.aborted) return;
      const applied =
        project === getCurrentVideoEditorProjectSnapshot() &&
        time === getCurrentVideoEditorCurrentTime() &&
        clip.id === getCurrentVideoEditorSelectedClipId() &&
        insert(clip.id, request, project).status === 'updated';
      setStatus(applied ? 'idle' : 'failed');
    } catch {
      if (!controller.signal.aborted) setStatus('failed');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <div className="sniptale-parameter-stack">
      <NumericRow
        appearance="plain"
        className="w-full"
        label={translate('gallery.videoReview.freezeDuration')}
        unit="s"
        value={duration}
        min={0.04}
        max={600}
        step={0.01}
        precision={3}
        disabled={disabled}
        onPreviewValue={setDuration}
        onCommitValue={setDuration}
      />
      {project.tracks.some((track) => track.role === 'CAMERA') && (
        <ToggleField
          label={translate('gallery.videoReview.freezeShiftCamera')}
          checked={shiftCamera}
          onChange={setCamera}
          disabled={disabled}
        />
      )}
      {project.clips.some((item) => item.type === 'AUDIO') && (
        <ToggleField
          label={translate('gallery.videoReview.freezeShiftAudio')}
          checked={shiftAudio}
          onChange={setAudio}
          disabled={disabled}
        />
      )}
      <InspectorActionButton
        type="button"
        className="w-full"
        disabled={disabled}
        onClick={() => void freeze()}
      >
        {translate('gallery.videoReview.freezeFrame')}
      </InspectorActionButton>
      {status === 'failed' && (
        <p role="alert" className="text-xs">
          {translate('videoEditor.sidebar.restoreFreezeFailed')}
        </p>
      )}
    </div>
  );
}
