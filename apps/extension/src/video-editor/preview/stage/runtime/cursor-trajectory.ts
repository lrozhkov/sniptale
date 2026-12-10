import type { VideoEditorPlaybackTimeSource } from '../../../contracts/controller-store';
import { observePreviewPlaybackTime } from '../media/sync';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  useRecordingHistoryReadLifetime,
  runRecordingHistoryReads,
} from '../../../runtime/recording-history-reader';
import { createLogger } from '@sniptale/platform/observability/logger';
import { createRecordingCursorTrajectoryRenderer } from '../../../../workflows/video-review/cursor-trajectory';
import { cursorTrajectoryProjectCoversTime } from '../../../../features/video/project/cursor-trajectory/project-window';
import { hasCursorFollowingCameraAt } from '../../../../features/video/composition/motion/camera-interval';
import { canRenderPreparedCursorFrame } from './cursor-readiness';
import { VideoMotionFocusMode, type VideoProject } from '../../../../features/video/project/types';
import { isCameraMotionRegion } from '../../../../features/video/project/motion/normalization';

import {
  attachPreparedProjectCamera,
  withoutPreparedProjectCamera,
  preparedProjectCamera,
  projectRequiresPreparedCamera,
} from '../../../../features/video/composition/motion/prepared-project-camera';
import type { PreviewEffectRuntimeFeedback } from '../types';

const logger = createLogger({ namespace: 'VideoEditorCursorTrajectory' });
const noClockSubscription = () => () => {};
type Request = { project: VideoProject; time: number };

/** One active read and one replaceable playhead request belong to this mounted preview. */
export function useCursorTrajectoryProject(
  project: VideoProject,
  time: number,
  createRenderer = createRecordingCursorTrajectoryRenderer,
  feedback?: Pick<PreviewEffectRuntimeFeedback, 'onFailure' | 'onRecovery' | 'retryVersion'>,
  playbackTime?: VideoEditorPlaybackTimeSource
): {
  project: VideoProject;
  canRender: (time: number) => boolean;
  cameraFailed: boolean;
  retryCamera: () => void;
} {
  const owner = useMemo(
    () => ({
      renderer: createRenderer(),
      active: false,
      epoch: 0,
      running: false,
      latest: { project: null as VideoProject | null, time: 0 },
      pending: null as Request | null,
      failedProject: null as VideoProject | null,
      prepared: null as { source: VideoProject; project: VideoProject } | null,
    }),
    [createRenderer]
  );
  const [camera, setCamera] = useState<{
    source: VideoProject;
    project: VideoProject | null;
    failed: boolean;
    retry: number;
    feedbackRetry: number;
    error?: unknown;
  } | null>(null);
  const [cameraRetry, setCameraRetry] = useState(0);
  const retryCamera = useCallback(() => setCameraRetry((value) => value + 1), []);
  const retryVersion = feedback?.retryVersion ?? 0;
  const onFailure = feedback?.onFailure;
  const onRecovery = feedback?.onRecovery;
  useEffect(() => {
    const controller = new AbortController();
    setCamera(null);
    void owner.renderer
      .prepareCamera(project, undefined, controller.signal)
      .then((prepared) => {
        if (controller.signal.aborted) return;
        if (projectRequiresPreparedCamera(project) && !preparedProjectCamera(prepared))
          throw new Error('Prepared camera is unavailable.');
        setCamera({
          source: project,
          project: prepared,
          failed: false,
          retry: cameraRetry,
          feedbackRetry: retryVersion,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setCamera({
          source: project,
          project: null,
          failed: true,
          error,
          retry: cameraRetry,
          feedbackRetry: retryVersion,
        });
      });
    return () => controller.abort();
  }, [owner, project, cameraRetry, retryVersion]);
  const currentCamera =
    camera?.source === project &&
    camera.retry === cameraRetry &&
    camera.feedbackRetry === retryVersion
      ? camera
      : null;
  const cameraFailed = useSyncExternalStore(
    currentCamera?.failed && playbackTime ? playbackTime.subscribe : noClockSubscription,
    () =>
      currentCamera?.failed === true &&
      hasCursorFollowingCameraAt(project, playbackTime?.getSnapshot() ?? time)
  );
  useEffect(() => {
    if (currentCamera?.failed && cameraFailed) onFailure?.('camera-history', currentCamera.error);
    else onRecovery?.('camera-history');
  }, [currentCamera, cameraFailed, onFailure, onRecovery]);
  const [completed, setCompleted] = useState<{
    source: VideoProject;
    project: VideoProject;
    unavailable: boolean;
    readFailed: boolean;
  } | null>(null);
  owner.latest = { project, time: playbackTime?.getSnapshot() ?? time };
  useRecordingHistoryReadLifetime(owner);
  useEffect(() => {
    if (!project.cursorTrack?.sourceObservations?.some((group) => group.trajectory)) return;
    return observePreviewPlaybackTime(playbackTime, time, (at) => {
      owner.latest = { project, time: at };
      if (
        playbackTime &&
        owner.prepared?.source === project &&
        cursorTrajectoryProjectCoversTime(owner.prepared.project, at)
      )
        return;
      owner.pending = { project, time: at };
      runRecordingHistoryReads(owner, async (request, epoch) => {
        try {
          if (
            playbackTime &&
            owner.prepared?.source === request.project &&
            cursorTrajectoryProjectCoversTime(owner.prepared.project, request.time)
          )
            return;
          const prepared = await owner.renderer.prepare(request.project, request.time);
          if (
            owner.active &&
            owner.epoch === epoch &&
            owner.latest.project === request.project &&
            (cursorTrajectoryProjectCoversTime(prepared, owner.latest.time) ||
              !cursorTrajectoryProjectCoversTime(prepared, request.time))
          ) {
            owner.failedProject = null;
            owner.prepared = { source: request.project, project: prepared };
            const unavailable = !cursorTrajectoryProjectCoversTime(prepared, request.time);
            setCompleted((previous) =>
              previous?.source === request.project &&
              previous.project === prepared &&
              previous.unavailable === unavailable &&
              !previous.readFailed
                ? previous
                : {
                    source: request.project,
                    project: prepared,
                    unavailable,
                    readFailed: false,
                  }
            );
          }
        } catch {
          if (owner.active && owner.epoch === epoch && owner.latest.project === request.project) {
            if (owner.failedProject !== request.project)
              logger.warn('Cursor trajectory preview is unavailable');
            owner.failedProject = request.project;
            owner.prepared = null;
            setCompleted((previous) =>
              previous?.source === request.project && previous.unavailable && previous.readFailed
                ? previous
                : {
                    source: request.project,
                    project: request.project,
                    unavailable: true,
                    readFailed: true,
                  }
            );
          }
        }
      });
    });
  }, [owner, playbackTime, project, time, retryVersion]);
  const current = completed?.source === project ? completed : null;
  const frameProject = current?.project ?? project;
  const manualFallback = cameraFailed && current?.unavailable === true && !current.readFailed;
  const cameraProject = currentCamera?.project;
  const bundle = cameraProject && preparedProjectCamera(cameraProject);
  const prepared = useMemo(
    () =>
      manualFallback
        ? withoutPreparedProjectCamera({
            ...frameProject,
            motionRegions: (frameProject.motionRegions ?? []).map((region) =>
              isCameraMotionRegion(region) && region.focusMode === VideoMotionFocusMode.CURSOR
                ? { ...region, focusMode: VideoMotionFocusMode.MANUAL }
                : region
            ),
          })
        : bundle && preparedProjectCamera(frameProject) !== bundle
          ? attachPreparedProjectCamera(frameProject, bundle)
          : frameProject,
    [frameProject, bundle, manualFallback]
  );
  const unavailable = current?.unavailable === true;
  return useMemo(
    () => ({
      project: prepared,
      canRender: (at: number) => canRenderPreparedCursorFrame(prepared, at, unavailable),
      cameraFailed,
      retryCamera,
    }),
    [prepared, unavailable, cameraFailed, retryCamera]
  );
}
