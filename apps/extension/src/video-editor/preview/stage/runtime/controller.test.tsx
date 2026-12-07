// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createProject,
  createVideoClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import { createVideoEditorProjectTestStore } from '../../../project/state/test-store.test-support';
import { useVideoEditorPlayback } from '../../../runtime/session/playback';
import { createVideoProjectFromMultiSourceRecording } from '../../../../features/video/project/factories/multi-source-recording';
import { createStageRectSpy, dispatchPointerMove } from './interactions.test-support';
import { usePreviewStageRuntime } from './controller';
import { usePreviewStageTransientTransform } from './transform-preview';
import * as recordingEvents from './recording-events';
import { usePreviewStagePresentationTime } from './presentation';
import { usePreviewStageCanvasRender } from '../scene/render';
import type { PreviewSceneRenderJob } from '../scene/render-scheduler';
import type { PreviewStageProps } from './view-types';
import type { VideoProject } from '../../../../features/video/project/types';

const scheduler = vi.hoisted(() => ({
  enqueue: vi.fn<(job: PreviewSceneRenderJob) => () => void>(() => () => undefined),
}));
vi.mock('../scene/render-scheduler', () => ({
  createPreviewSceneRenderScheduler: () => ({ enqueue: scheduler.enqueue, dispose: vi.fn() }),
}));
const images = {};
const videoFrameState = { canRender: true, version: 0 };
let latest: ReturnType<typeof usePreviewStageRuntime>;
let root: Root;
let container: HTMLDivElement;

function Harness(props: PreviewStageProps & { direct?: boolean }) {
  const runtime = usePreviewStageRuntime(props);
  latest = runtime;
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  usePreviewStageCanvasRender({
    canvasRef,
    onCameraPresented: runtime.render.onCameraPresented,
    canRenderCursorFrame: runtime.render.canRenderCursorFrame,
    ...(props.direct
      ? {
          registerPlaybackRequest: runtime.render.registerPlaybackRequest,
          renderGenerationRef: runtime.render.renderGenerationRef,
        }
      : {}),
    stageRef: runtime.surface.stageRef,
    activeClips: runtime.surface.activeClips,
    assetUrls: props.assetUrls,
    currentTime: runtime.render.currentTime,
    effectRuntimeFeedback: runtime.render.effectRuntimeFeedback,
    imageBank: images,
    isPlaying: props.isPlaying,
    previewMode: props.previewMode,
    previewRasterSize: runtime.previewRasterSize,
    project: runtime.render.project,
    effectPreparationProject: runtime.render.effectPreparationProject,
    transformInteraction: runtime.render.transformInteraction,
    resizeVersion: 0,
    videoFrameState,
    videoRefs: runtime.media.videoRefs,
  });
  return (
    <div ref={runtime.surface.stageRef}>
      <canvas ref={canvasRef} />
      <button
        data-test="begin-gesture"
        onPointerDown={(event) => {
          const clip = props.selectedClipId
            ? runtime.surface.activeClips.find(({ id }) => id === props.selectedClipId)
            : runtime.surface.activeClips[0];
          if (clip) runtime.surface.beginInteraction(event, clip, 'move');
        }}
      />
    </div>
  );
}

function props(): PreviewStageProps {
  const noop = () => undefined;
  return {
    project: createProject([createVideoClip({ id: 'video', duration: 5, sourceDuration: 5 })]),
    assetUrls: {},
    currentTime: 1,
    isPlaying: false,
    grid: { enabled: false, color: '#ffffff', size: 10, magnetEnabled: false, snapEnabled: false },
    playbackRange: null,
    previewMode: 'live',
    previewPreferencesSaveFailed: false,
    previewRasterPreset: '360p',
    previewZoom: 'fit',
    placementMode: null,
    selectedClipId: null,
    selectedActionOccurrence: null,
    selectedMotionRegion: null,
    activeInsertKind: null,
    onAddActionEvent: noop,
    onAddMotionRegion: noop,
    onClearActiveInsertKind: noop,
    onClearPlacementMode: noop,
    onSelectClip: noop,
    onSelectScene: noop,
    onUpdateAnnotationClipTemplate: noop,
    onUpdateActionEventDetails: noop,
    onUpdateClipTransform: noop,
    onUpdateMotionRegion: noop,
    onAddTrack: noop,
    onAddTextOverlay: () => null,
    onAddShapeOverlay: () => null,
    onEnableCursorTrack: noop,
    onImport: { audio: noop, image: noop, video: noop },
    registerPreviewRuntime: noop,
    onSeek: noop,
    onPausePlayback: () => 1,
    onPreviewModeChange: noop,
    onPreviewPreferencesRetry: noop,
    onPreviewRasterPresetChange: noop,
    onPreviewZoomChange: noop,
    onTogglePlay: noop,
  };
}
async function render(input: React.ComponentProps<typeof Harness>) {
  await act(async () => root.render(<Harness {...input} />));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  scheduler.enqueue.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('does not enqueue another paused frame for an autosave revision after a visual edit', async () => {
  const input = props();
  await render(input);
  const changed = { ...input, project: { ...input.project, backgroundColor: '#00ff00' } };
  scheduler.enqueue.mockClear();
  await render(changed);
  expect(scheduler.enqueue).toHaveBeenCalledOnce();
  const settled = latest;
  scheduler.enqueue.mockClear();
  await render({
    ...changed,
    project: { ...changed.project, updatedAt: changed.project.updatedAt + 1 },
  });
  expect(scheduler.enqueue).not.toHaveBeenCalled();
  expect(latest.render.project).toBe(settled.render.project);
  expect(latest.previewRasterSize).toBe(settled.previewRasterSize);
  expect(latest.surface.activeClips).toBe(settled.surface.activeClips);
  expect(latest.media.videoBankClips).toBe(settled.media.videoBankClips);
});

it('continues to render visual, source, project identity and seek changes', async () => {
  let input = props();
  await render(input);
  expect(input.project.assets.length).toBeGreaterThan(0);
  const updates: Partial<PreviewStageProps>[] = [
    { project: { ...input.project, backgroundColor: '#00ff00' } },
    {
      project: {
        ...input.project,
        assets: input.project.assets.map((asset) => ({
          ...asset,
          source: { kind: 'recording' as const, recordingId: 'changed' },
        })),
      },
    },
    { project: { ...input.project, id: 'replacement-project' } },
    { assetUrls: { 'asset-video': 'blob:replacement' } },
    { currentTime: 2 },
  ];
  for (const update of updates) {
    input = { ...input, ...update };
    scheduler.enqueue.mockClear();
    await render(input);
    expect(scheduler.enqueue).toHaveBeenCalledOnce();
    expect(scheduler.enqueue.mock.lastCall![0].project.id).toBe(input.project.id);
    expect(scheduler.enqueue.mock.lastCall![0].currentTime).toBe(input.currentTime);
    expect(scheduler.enqueue.mock.lastCall![0].project.assets).toBe(input.project.assets);
  }
});

it('invalidates when an optional render property is removed', async () => {
  const input = props();
  const withoutWatermark: VideoProject = { ...input.project, watermarkEnabled: false };
  await render({ ...input, project: withoutWatermark });
  scheduler.enqueue.mockClear();
  await render(input);
  expect(scheduler.enqueue).toHaveBeenCalledOnce();
});

it('does not prepare the composition camera while rendering inspector project changes', async () => {
  const composition = await import('../../../../features/video/composition/timeline/frame');
  const spy = vi.spyOn(composition, 'resolveVideoCompositionFrame');
  const input = props();
  await render(input);
  await render({ ...input, project: { ...input.project, backgroundColor: '#123456' } });
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});

it('uses the accepted scene camera for overlays without enqueueing another frame', async () => {
  await render(props());
  const job = scheduler.enqueue.mock.lastCall![0];
  const camera = {
    viewportX: 30,
    viewportY: 20,
    viewportWidth: 100,
    viewportHeight: 80,
    focusPoint: { x: 80, y: 60 },
    scale: 2,
    regionId: 'accepted',
    motionBlurAmount: 0,
  };
  scheduler.enqueue.mockClear();
  act(() => job.onCameraPresented?.(camera, job.currentTime));
  expect(latest.surface.camera).toBe(camera);
  expect(scheduler.enqueue).not.toHaveBeenCalled();
});

it('blocks a paused seek gesture until the same project and destination time are presented', async () => {
  const surface = await import('./surface-state');
  const begin = vi.fn();
  const factory = vi.spyOn(surface, 'createPreviewStageInteraction').mockReturnValue(begin);
  const input = props();
  try {
    await render(input);
    const first = scheduler.enqueue.mock.lastCall![0];
    const camera = { ...latest.surface.camera, viewportX: 30 };
    act(() => first.onCameraPresented?.(camera, first.currentTime));
    await render({ ...input, currentTime: 2 });
    const destination = scheduler.enqueue.mock.lastCall![0];
    act(() =>
      container
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    );
    expect(begin).not.toHaveBeenCalled();
    act(() => first.onCameraPresented?.(camera, first.currentTime));
    act(() =>
      container
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    );
    expect(begin).not.toHaveBeenCalled();
    act(() => destination.onCameraPresented?.(camera, destination.currentTime));
    act(() =>
      container
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    );
    expect(begin).toHaveBeenCalledOnce();
  } finally {
    factory.mockRestore();
  }
});

it('loads destination clips while a paused camera receipt is pending', async () => {
  const input = props();
  input.project = createProject([
    createVideoClip({ id: 'origin', startTime: 0, duration: 1, sourceDuration: 1 }),
    createVideoClip({ id: 'destination', startTime: 2, duration: 2, sourceDuration: 2 }),
  ]);
  input.currentTime = 0.5;
  await render(input);
  const first = scheduler.enqueue.mock.lastCall![0];
  act(() => first.onCameraPresented?.(latest.surface.camera, first.currentTime));
  await render({ ...input, currentTime: 2.5 });
  expect(latest.surface.cameraInteractionEnabled).toBe(false);
  expect(latest.surface.activeClips.map((clip) => clip.id)).toEqual(['destination']);
  expect(latest.media.videoBankClips.map((clip) => clip.id)).toContain('destination');
  expect(scheduler.enqueue.mock.lastCall![0].currentTime).toBe(2.5);
});

it('keeps playback handoff and its active frozen gesture usable while rendering catches up', async () => {
  const surface = await import('./surface-state');
  const begin = vi.fn();
  const factory = vi
    .spyOn(surface, 'createPreviewStageInteraction')
    .mockImplementation((options) => (event, clip, mode) => {
      begin(event, clip, mode);
      options.gestureHooks?.onActivate?.(clip.id);
      options.gestureHooks?.onCacheBypassChange?.(true);
      options.gestureHooks?.onPreviewTransform?.(clip.id, { ...clip.transform, x: 30 });
    });
  const input = props();
  input.onPausePlayback = vi.fn(() => 2);
  try {
    await render(input);
    const initialSourceRuntime = latest.media.sourceRuntime;
    const first = scheduler.enqueue.mock.lastCall![0];
    act(() => first.onCameraPresented?.(latest.surface.camera, first.currentTime));
    await render({ ...input, isPlaying: true, currentTime: 2 });
    expect(latest.surface.cameraInteractionEnabled).toBe(true);
    act(() =>
      container
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    );
    expect(begin).toHaveBeenCalledOnce();
    expect(input.onPausePlayback).toHaveBeenCalledOnce();
    await render({ ...input, isPlaying: false, currentTime: 2 });
    expect(latest.cache.bypass).toBe(true);
    expect(latest.media.sourceRuntime).toBe(initialSourceRuntime);
    expect(latest.surface.cameraInteractionEnabled).toBe(true);
    const hooks = factory.mock.lastCall![0].gestureHooks!;
    act(() => {
      hooks.onRestore?.('video');
      hooks.onSettle?.('cancel');
      hooks.onCacheBypassChange?.(false);
    });
    expect(latest.cache.bypass).toBe(false);
    expect(latest.surface.cameraInteractionEnabled).toBe(false);
    const completed = scheduler.enqueue.mock.lastCall![0];
    act(() => completed.onCameraPresented?.(latest.surface.camera, completed.currentTime));
    expect(latest.surface.cameraInteractionEnabled).toBe(true);
  } finally {
    factory.mockRestore();
  }
});

it('borrows playback requests without a React time commit and restores the unregistered clock path', async () => {
  let presentation: ReturnType<typeof usePreviewStagePresentationTime>;
  let renders = 0;
  function PresentationHarness({ time = 0 }: { time?: number }) {
    renders++;
    presentation = usePreviewStagePresentationTime({
      currentTime: time,
      isPlaying: true,
      projectId: 'p',
    });
    return null;
  }
  await act(async () => {
    root.render(<PresentationHarness />);
  });
  const first = vi.fn();
  const second = vi.fn();
  const releaseFirst = presentation!.registerPlaybackRequest(first);
  const before = renders;
  act(() => presentation!.present(1));
  expect(first).toHaveBeenCalledExactlyOnceWith(1);
  expect(renders).toBe(before);
  const releaseSecond = presentation!.registerPlaybackRequest(second);
  releaseFirst();
  act(() => presentation!.present(2));
  expect(second).toHaveBeenCalledExactlyOnceWith(2);
  await act(async () => {
    root.render(<PresentationHarness time={2} />);
  });
  expect(presentation!.currentTime).toBe(2);
  releaseSecond();
  act(() => presentation!.present(3));
  expect(presentation!.currentTime).toBe(3);
});

it('routes the actual playback runtime directly to the existing scene scheduler', async () => {
  const input = { ...props(), project: createProject([]), isPlaying: true };
  const holder: { runtime: Parameters<PreviewStageProps['registerPreviewRuntime']>[0] } = {
    runtime: null,
  };
  input.registerPreviewRuntime = (runtime) => {
    holder.runtime = runtime;
  };
  await act(async () => {
    root.render(<Harness {...input} direct />);
  });
  expect(holder.runtime).not.toBeNull();
  scheduler.enqueue.mockClear();
  act(() => holder.runtime?.present(1.5));
  expect(scheduler.enqueue).toHaveBeenCalledOnce();
  expect(scheduler.enqueue.mock.lastCall![0].currentTime).toBe(1.5);
  expect(latest.render.currentTime).toBe(input.currentTime);
  await act(async () => {
    root.render(<Harness {...input} currentTime={1.5} direct />);
  });
  expect(scheduler.enqueue).toHaveBeenCalledOnce();
});

it('compiles camera inputs before event-window adaptation and preserves the bundle through FPS clones', async () => {
  const cursorOwner = await import('../../../../workflows/video-review/cursor-trajectory');
  const eventsOwner = await import('../../../../workflows/video-review/recording-events');
  const { attachRecordingEventGroups } =
    await import('../../../../features/video/project/recording-events/project-facts');
  const {
    attachPreparedProjectCamera,
    preparedProjectCamera,
    projectCameraInputSignature,
    projectCameraOutputKey,
  } = await import('../../../../features/video/composition/motion/prepared-project-camera');
  const { normalizeVideoProjectCursorSkin } =
    await import('../../../../features/video/project/cursor');
  const { createVideoProjectMotionRegion } =
    await import('../../../../features/video/project/motion');
  const input = props();
  const clip = input.project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Missing source.');
  clip.sourceInstanceId = 'instance';
  input.project.cursorTrack = {
    captureMode: 'separate',
    skin: normalizeVideoProjectCursorSkin({ hidden: true }),
    samples: [],
    sourceObservations: [
      {
        recordingId: 'source',
        sourceInstanceId: 'instance',
        samples: [],
        trajectory: {
          format: 'cursor-trajectory-v1',
          formatVersion: 1,
          algorithm: 'sed-window-v1',
          encoding: 'json-ascii-int-v1',
          trajectoryId: 'a'.repeat(32),
          state: 'complete',
          finalized: true,
          totalBlocks: 1,
          totalRecords: 0,
          totalSamples: 0,
          totalBytes: 0,
          streamSha256: 'b'.repeat(64),
        },
      },
    ],
  };
  input.project.motionRegions = [
    {
      ...createVideoProjectMotionRegion(input.project, 0),
      startTime: 0,
      duration: 5,
      focusMode: 'CURSOR',
    },
  ];
  const descriptor = {
    format: 'recording-events-v1' as const,
    formatVersion: 1 as const,
    algorithm: 'lossless-v1' as const,
    encoding: 'json-utf8-v1' as const,
    eventStreamId: 'c'.repeat(32),
    state: 'complete' as const,
    finalized: true,
    totalBlocks: 1,
    totalRecords: 0,
    totalBytes: 0,
    streamSha256: 'd'.repeat(64),
  };
  input.project.actionFeedback = [
    {
      recordingId: 'source',
      sourceInstanceId: 'instance',
      events: descriptor,
      settings: [],
      signals: [],
    },
  ];
  const bundle = {
    signature: projectCameraInputSignature(input.project),
    output: projectCameraOutputKey(input.project),
    cameras: [],
    orientations: [],
    conflicts: [],
  };
  const camera = vi.fn(async (source: VideoProject) => attachPreparedProjectCamera(source, bundle));
  const cursorSpy = vi
    .spyOn(cursorOwner, 'createRecordingCursorTrajectoryRenderer')
    .mockReturnValue({
      prepareCamera: camera,
      prepare: vi.fn(async (source: VideoProject) => source),
      clear: vi.fn(),
    });
  const events = vi.fn(async (source: VideoProject, range: { start: number; end: number }) =>
    attachRecordingEventGroups(source, range, [
      {
        recordingId: 'source',
        sourceInstanceId: 'instance',
        eventStreamId: descriptor.eventStreamId,
        descriptor,
        writerGeneration: 'generation',
        actions: [],
        signals: [],
        cadence: new Map(),
      },
    ])
  );
  const eventsSpy = vi
    .spyOn(eventsOwner, 'createRecordingEventsRenderer')
    .mockReturnValue({ prepare: events, clear: vi.fn() });
  try {
    await render(input);
    expect(camera).toHaveBeenCalledOnce();
    expect(camera).toHaveBeenCalledWith(input.project, undefined, expect.any(AbortSignal));
    expect(preparedProjectCamera(latest.render.project)).toBe(bundle);
    expect(events.mock.calls.some(([source]) => preparedProjectCamera(source) === bundle)).toBe(
      true
    );
    await render({ ...input, currentTime: 2.25 });
    expect(camera).toHaveBeenCalledOnce();
    expect(preparedProjectCamera(latest.render.project)).toBe(bundle);
    expect(latest.render.project.fps).toBe(30);
  } finally {
    cursorSpy.mockRestore();
    eventsSpy.mockRestore();
  }
});

it('forwards stable authored provenance with the latest hydrated project and effective preview cadence', async () => {
  const base = props();
  const input = { ...base, project: { ...base.project, fps: 60 }, previewFrameRate: '30' as const };
  let revision = 0;
  let source: VideoProject | undefined;
  let hydrated: VideoProject;
  let capturedRevision = -1;
  vi.spyOn(recordingEvents, 'useRecordingEventsProject').mockImplementation((project) => {
    if (source !== project || capturedRevision !== revision) {
      source = project;
      capturedRevision = revision;
      hydrated = { ...project };
    }
    return hydrated;
  });
  await render(input);
  const authored = latest.render.effectPreparationProject;
  const first = latest.render.project;
  expect(authored).toBe(input.project);
  expect(scheduler.enqueue.mock.lastCall![0].effectPreparationProject).toBe(authored);
  expect(first.fps).toBe(30);
  revision++;
  await render({ ...input });
  expect(latest.render.project).not.toBe(first);
  expect(latest.render.project.fps).toBe(30);
  expect(latest.render.effectPreparationProject).toBe(authored);
  expect(scheduler.enqueue.mock.lastCall![0].project).toBe(latest.render.project);
  expect(scheduler.enqueue.mock.lastCall![0].effectPreparationProject).toBe(authored);
  const edited = { ...input, project: { ...input.project, backgroundColor: '#123456' } };
  await render(edited);
  expect(latest.render.effectPreparationProject).toBe(edited.project);
});

it('owns one transform cohort until the gesture settles or the authored project changes', async () => {
  let project = createProject([createVideoClip()]);
  let transient: ReturnType<typeof usePreviewStageTransientTransform>;
  function TransformHarness() {
    transient = usePreviewStageTransientTransform(project, { currentTime: 2.5, pause: () => 2.5 });
    return null;
  }
  await act(async () => root.render(<TransformHarness />));
  expect(transient!.transformInteraction).toBeUndefined();
  const clip = project.clips[0]!;
  await act(async () => {
    transient!.gestureHooks.onActivate?.(clip.id);
    transient!.gestureHooks.onCacheBypassChange?.(true);
    transient!.gestureHooks.onPreviewTransform?.(clip.id, { ...clip.transform, x: 10 });
  });
  const first = transient!.transformInteraction;
  expect(first).toEqual({ clipId: clip.id, project });
  await act(async () => {
    transient!.gestureHooks.onPreviewTransform?.(clip.id, { ...clip.transform, x: 20 });
  });
  expect(transient!.transformInteraction).toBe(first);
  expect(transient!.previewProject.clips[0]!.transform.x).toBe(20);
  project = { ...project, backgroundColor: '#ffffff' };
  await act(async () => root.render(<TransformHarness />));
  expect(transient!.transformInteraction).not.toBe(first);
  await act(async () => {
    transient!.gestureHooks.onCacheBypassChange?.(false);
    transient!.gestureHooks.onSettle?.('cancel');
  });
  expect(transient!.transformInteraction).toBeUndefined();
  expect(transient!.previewProject).toBe(project);
});

it('cancels the previous ordinary request before admitting its replacement', async () => {
  const original = scheduler.enqueue.getMockImplementation()!;
  const events: string[] = [];
  scheduler.enqueue.mockImplementation(() => {
    events.push('enqueue');
    return () => {
      events.push('cleanup');
    };
  });
  try {
    const input = props();
    await render(input);
    events.length = 0;
    await render({ ...input, currentTime: 2 });
    expect(events.slice(0, 2)).toEqual(['cleanup', 'enqueue']);
  } finally {
    scheduler.enqueue.mockImplementation(original);
  }
});

it('does not commit the mounted stage for every accepted playing camera receipt', async () => {
  const onCommit = vi.fn();
  const input = { ...props(), isPlaying: true, direct: true };
  await act(async () =>
    root.render(
      <React.Profiler id="native-stage" onRender={onCommit}>
        <Harness {...input} />
      </React.Profiler>
    )
  );
  const onCameraPresented = latest.render.onCameraPresented;
  const camera = { ...latest.surface.camera, viewportX: 10 };
  act(() => onCameraPresented(camera, 1));
  expect(latest.surface.cameraInteractionEnabled).toBe(true);
  onCommit.mockClear();
  scheduler.enqueue.mockClear();
  for (let tick = 1; tick <= 12; tick++) {
    act(() => onCameraPresented({ ...camera, viewportX: 10 + tick }, 1 + tick / 30));
  }
  expect(onCommit).not.toHaveBeenCalled();
  expect(scheduler.enqueue).not.toHaveBeenCalled();
});

it('starts a playing gesture with the latest accepted camera and time without a controller commit', async () => {
  const surface = await import('./surface-state');
  const begin = vi.fn();
  const factory = vi.spyOn(surface, 'createPreviewStageInteraction').mockReturnValue(begin);
  try {
    await render({ ...props(), isPlaying: true, direct: true });
    const onCameraPresented = latest.render.onCameraPresented;
    const first = { ...latest.surface.camera, viewportX: 10 };
    act(() => onCameraPresented(first, 1));
    const newest = { ...first, viewportX: 40 };
    act(() => onCameraPresented(newest, 2));
    expect(latest.surface.cameraAccess.read()).toMatchObject({ camera: newest, time: 2 });
    act(() =>
      container
        .querySelector('[data-test="begin-gesture"]')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    );
    expect(begin).toHaveBeenCalledOnce();
    expect(factory).toHaveBeenCalledWith(
      expect.objectContaining({ camera: newest, currentTime: 2 })
    );
  } finally {
    factory.mockRestore();
  }
});

it('freezes the displayed webcam position across a playing drag, transient preview and project commit', async () => {
  const media = { width: 640, height: 360, duration: 5, size: 1024, mimeType: 'video/webm' };
  const project = createVideoProjectFromMultiSourceRecording({
    name: 'Two camera positions',
    videos: [{ ...media, recordingId: 'screen', filename: 'screen.webm' }],
    webcamVideo: { ...media, recordingId: 'cam', filename: 'cam.webm' },
  });
  const camera = project.clips.find(
    (clip) =>
      clip.type === 'VIDEO' &&
      project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA')
  );
  if (camera?.type !== 'VIDEO') throw new Error('Expected the authored webcam');
  camera.transform = { ...camera.transform, x: 30, y: 30, width: 160, height: 90 };
  const second = {
    id: 'right',
    sourceTime: 1,
    fitMode: camera.fitMode,
    transform: { ...camera.transform, x: 400 },
    transition: { kind: 'instant' as const, duration: 0 },
  };
  camera.cameraPositions = [second];
  const displayedTime = 29 / 30,
    transportTime = 31 / 30;
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(project);
  store.getState().setCurrentTime(transportTime);
  const handlers = { ...store.getState(), setPlaying: vi.fn() };
  const input = {
    ...props(),
    project: store.getState().project!,
    selectedClipId: camera.id,
    isPlaying: true,
    currentTime: transportTime,
    direct: true,
  };
  function Editor() {
    const transport = useVideoEditorPlayback(
      input.project,
      {
        currentTime: transportTime,
        isPlaying: true,
        playbackRange: null,
        selection: store.getState().selection,
        placementMode: null,
        projectHistoryTransactionActive: false,
        shortcutsEnabled: false,
        selectedClipId: camera!.id,
        selectedActionOccurrence: null,
        selectedMotionRegion: null,
      },
      handlers
    );
    return (
      <Harness
        {...input}
        onPausePlayback={transport.pausePlayback}
        onUpdateClipTransform={store.getState().updateClipTransform}
      />
    );
  }
  await act(async () => root.render(<Editor />));
  const stage = latest.surface.stageRef.current!;
  createStageRectSpy(stage, project.width, project.height);
  act(() => latest.render.onCameraPresented(latest.surface.camera, displayedTime));
  act(() =>
    container
      .querySelector('[data-test="begin-gesture"]')!
      .dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 40, clientY: 40 })
      )
  );
  act(() => dispatchPointerMove(64, 40));
  expect(store.getState().currentTime).toBe(displayedTime);
  expect(latest.render.currentTime).toBe(displayedTime);
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(latest.render.project.clips.find((c) => c.id === camera.id)).toMatchObject({
    transform: { x: 54 },
    cameraPositions: [second],
  });
  act(() => store.getState().setCurrentTime(transportTime));
  act(() => window.dispatchEvent(new MouseEvent('pointerup', { clientX: 64, clientY: 40 })));
  const saved = store.getState().project!.clips.find((c) => c.id === camera.id);
  expect(saved).toMatchObject({ transform: { x: 54 }, cameraPositions: [second] });
  expect(store.getState().currentTime).toBe(transportTime);
});
