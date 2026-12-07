import type { VideoEditorPlaybackTimeSource } from '../../../contracts/controller-store';
import { observePreviewPlaybackTime } from '../media/sync';
import { useEffect, useMemo, useState } from 'react';
import {
  useRecordingHistoryReadLifetime,
  runRecordingHistoryReads,
} from '../../../runtime/recording-history-reader';
import { createRecordingEventsRenderer } from '../../../../workflows/video-review/recording-events';
import { recordingEventsProjectCoversTime } from '../../../../features/video/project/recording-events/project-facts';
import type { VideoProject } from '../../../../features/video/project/types';
import type { PreviewEffectRuntimeFeedback } from '../types';

type Request = { project: VideoProject; start: number; retryVersion: number };

/** The mounted preview owns one active read and one replaceable seek request. */
export function useRecordingEventsProject(
  project: VideoProject,
  time: number,
  feedback: Pick<PreviewEffectRuntimeFeedback, 'onFailure' | 'onRecovery' | 'retryVersion'>,
  createRenderer = createRecordingEventsRenderer,
  playbackTime?: VideoEditorPlaybackTimeSource
): VideoProject {
  const { onFailure, onRecovery, retryVersion } = feedback;
  const currentTime = playbackTime?.getSnapshot() ?? time;
  const start = Math.floor(Math.max(0, currentTime));
  const owner = useMemo(
    () => ({
      renderer: createRenderer(),
      active: false,
      epoch: 0,
      running: false,
      pending: null as Request | null,
      latest: { project: null as VideoProject | null, time: 0, retryVersion: 0 },
    }),
    [createRenderer]
  );
  const [completed, setCompleted] = useState<{
    source: VideoProject;
    project: VideoProject;
    retryVersion: number;
  } | null>(null);
  owner.latest = { project, time: currentTime, retryVersion };
  useRecordingHistoryReadLifetime(owner);
  useEffect(() => {
    if (!project.actionFeedback?.some((group) => group.events && group.events.totalBlocks > 0))
      return;
    let requested = -1;
    return observePreviewPlaybackTime(playbackTime, start, (at) => {
      if (playbackTime) owner.latest.time = at;
      const windowStart = Math.floor(Math.max(0, at));
      if (requested === windowStart) return;
      requested = windowStart;
      owner.pending = { project, start: windowStart, retryVersion };
      runRecordingHistoryReads(owner, async (request, epoch) => {
        const current = () =>
          owner.active &&
          owner.epoch === epoch &&
          owner.latest.project === request.project &&
          owner.latest.retryVersion === request.retryVersion;
        try {
          const prepared = await owner.renderer.prepare(request.project, {
            start: request.start,
            end: request.start + 2,
          });
          if (current() && recordingEventsProjectCoversTime(prepared, owner.latest.time)) {
            setCompleted({
              source: request.project,
              project: prepared,
              retryVersion: request.retryVersion,
            });
            onRecovery('recording-history');
          }
        } catch (error) {
          if (current()) {
            setCompleted(null);
            onFailure('recording-history', error);
          }
        }
      });
    });
  }, [owner, project, playbackTime, start, retryVersion, onFailure, onRecovery]);
  return completed?.source === project &&
    completed.retryVersion === retryVersion &&
    recordingEventsProjectCoversTime(completed.project, currentTime)
    ? completed.project
    : project;
}
