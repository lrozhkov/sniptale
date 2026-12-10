import { createRecordingCursorTrajectoryRenderer } from '../../video-review/cursor-trajectory';
import { createRecordingEventsRenderer } from '../../video-review/recording-events';
import { cursorTrajectoryProjectCoversTime } from '../../../features/video/project/cursor-trajectory/project-window';
import { recordingEventsProjectCoversTime } from '../../../features/video/project/recording-events/project-facts';
import { hasCursorFollowingCameraAt } from '../../../features/video/composition/motion/camera-interval';
import { withoutPreparedProjectCamera } from '../../../features/video/composition/motion/prepared-project-camera';
import { isCameraMotionRegion } from '../../../features/video/project/motion/normalization';
import { VideoMotionFocusMode, type VideoProject } from '../../../features/video/project/types';
import type { PreviewSceneHistoryFailures, PreviewSceneRenderInput } from './types';

type EventWindow = {
  project: VideoProject;
  range: { start: number; end: number };
  failure?: { error: unknown };
};

function coversEventWindow(window: EventWindow, time: number) {
  return window.failure
    ? time >= window.range.start && time <= window.range.end
    : recordingEventsProjectCoversTime(window.project, time);
}

type HistoryVersion = {
  authored: VideoProject;
  camera?: VideoProject;
  fallback?: { project: VideoProject; error: unknown };
  windows: { source: VideoProject; events: EventWindow; facts: VideoProject }[];
};

/** One materializer owns archive facts, reuse, and the render-only live recovery. */
export function createMaterializedRecordingFacts(options: {
  output?: PreviewSceneRenderInput['sceneOutput'];
  allowLiveHistoryFallback?: boolean | undefined;
}) {
  const cursor = createRecordingCursorTrajectoryRenderer();
  const events = createRecordingEventsRenderer();
  const issues = new WeakMap<VideoProject, PreviewSceneHistoryFailures>();
  let history: HistoryVersion | undefined;
  let disposed = false;
  const check = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (disposed) throw new DOMException('Preview preparation was cancelled', 'AbortError');
  };
  const prepareCamera = async (project: VideoProject, signal: AbortSignal) => {
    check(signal);
    if (history?.authored === project && history.camera) return history.camera;
    const prepared = await cursor.prepareCamera(project, options.output, signal);
    check(signal);
    if (history?.authored === project) history.camera = prepared;
    return prepared;
  };
  const cameraSource = async (version: HistoryVersion, time: number, signal: AbortSignal) => {
    const project = version.authored;
    if (!hasCursorFollowingCameraAt(project, time)) return project;
    if (version.fallback) {
      const observed = await cursor.prepare(project, time, undefined, signal);
      check(signal);
      if (cursorTrajectoryProjectCoversTime(observed, time)) throw version.fallback.error;
      return version.fallback.project;
    }
    try {
      return await prepareCamera(project, signal);
    } catch (error) {
      check(signal);
      if (!options.allowLiveHistoryFallback) throw error;
      // A missing archive, unlike an arbitrary preparation failure, permits source-only playback.
      const observed = await cursor.prepare(project, time, undefined, signal);
      check(signal);
      if (cursorTrajectoryProjectCoversTime(observed, time)) throw error;
      const fallback = withoutPreparedProjectCamera({
        ...project,
        motionRegions: (project.motionRegions ?? []).map((region) =>
          isCameraMotionRegion(region) && region.focusMode === VideoMotionFocusMode.CURSOR
            ? { ...region, focusMode: VideoMotionFocusMode.MANUAL }
            : region
        ),
      });
      version.fallback = { project: fallback, error };
      return fallback;
    }
  };
  async function prepareEvents(
    source: VideoProject,
    range: EventWindow['range'],
    signal: AbortSignal
  ): Promise<EventWindow> {
    try {
      const project = await events.prepare(source, range, signal);
      check(signal);
      return { project, range };
    } catch (error) {
      check(signal);
      if (!options.allowLiveHistoryFallback) throw error;
      return { project: source, range, failure: { error } };
    }
  }
  return {
    prepareCamera,
    issue: (facts: VideoProject) => issues.get(facts),
    async prepare(project: VideoProject, time: number, signal: AbortSignal) {
      check(signal);
      if (history?.authored !== project) history = { authored: project, windows: [] };
      const version = history;
      const source = await cameraSource(version, time, signal);
      check(signal);
      const reusable = version.windows.findIndex(
        (window) =>
          window.source === source &&
          coversEventWindow(window.events, time) &&
          cursorTrajectoryProjectCoversTime(window.facts, time)
      );
      if (reusable !== -1) {
        const [window] = version.windows.splice(reusable, 1);
        version.windows.push(window!);
        return window!.facts;
      }
      // Retain adjacent/held endpoint windows, rather than read the archive at every output tick.
      const duration = 2;
      const start = Math.max(0, Math.floor(time / duration) * duration);
      const range = { start, end: Math.max(time, Math.min(project.duration, start + duration)) };
      const retained = version.windows.find(
        (window) => window.source === source && coversEventWindow(window.events, time)
      );
      const eventWindow = retained?.events ?? (await prepareEvents(source, range, signal));
      check(signal);
      const prepared = await cursor.prepare(eventWindow.project, time, undefined, signal);
      check(signal);
      const camera =
        source === version.fallback?.project ? { error: version.fallback.error } : undefined;
      const recording = eventWindow.failure;
      // The failure belongs to this receipt, not to a shared authored project.
      const facts = camera || recording ? { ...prepared } : prepared;
      if (camera || recording)
        issues.set(facts, { ...(camera ? { camera } : {}), ...(recording ? { recording } : {}) });
      version.windows.push({ source, events: eventWindow, facts });
      if (version.windows.length > 2) version.windows.shift();
      return facts;
    },
    dispose() {
      disposed = true;
      history = undefined;
      cursor.clear();
      events.clear();
    },
  };
}
