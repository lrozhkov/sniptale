// @vitest-environment jsdom
import { createQuickEditBorder } from '../../../../features/video/project/scene/focus-appearance';
import { resolveVideoProjectActionOccurrences } from '../../../../features/video/project/action-occurrences';
import { normalizeVideoProjectCursorSkin } from '../../../../features/video/project/cursor';
import { createVideoProjectMotionRegion } from '../../../../features/video/project/motion';
import {
  VideoMotionFocusMode,
  VideoMotionOverlayZoomMode,
} from '../../../../features/video/project/types';
import { expect, it, vi } from 'vitest';
import { act, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import type { PreviewStageRootSurfaceProps } from './types';
import { createPreviewEffectRuntimeFeedbackTestStub } from '../scene/test-support';
import { usePreviewStageCanvasScene } from '../scene/index';
vi.mock('../scene/index', () => ({ usePreviewStageCanvasScene: vi.fn() }));
import { Children, isValidElement, type ReactNode } from 'react';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import {
  createProject,
  createVideoClip,
} from '../../../../features/video/project/timeline/project-meta.test.helpers';
import {
  createEffectHostClip,
  createTextClip,
} from '../../../../features/video/project/factories/overlay-clip';
import { PreviewStageCanvas } from './index';
import { createPreviewStageSelectionOverlay, PreviewStageRoot } from './root';
import { PreviewEffectHandles } from './effect-handles';
import { PreviewStageSelectionOverlay } from './selection-overlay';
import { createPreviewStageCameraReceiptOwner } from '../runtime/presentation';
import { useVideoEditorStore } from '../../../state/store';
it('composes supported body selection and object handles only in editor mode', () => {
  const props: Parameters<typeof createPreviewStageSelectionOverlay>[0] = {
    mode: 'editor',
    project: createEmptyVideoProject('region'),
    currentTime: 1,
    selectedEffectInstanceId: 'fx',
    selectedClip: null,
    selectedClipLocked: false,
    stageRef: { current: null },
    beginInteraction: () => {},
    camera: {
      scale: 1,
      viewportX: 0,
      viewportY: 0,
      viewportWidth: 1920,
      viewportHeight: 1080,
      focusPoint: { x: 960, y: 540 },
      motionBlurAmount: 0,
      regionId: null,
      overlayZoomMode: VideoMotionOverlayZoomMode.LOCK_OVERLAYS,
    },
  };
  props.project.effectInstances = [
    {
      id: 'fx',
      kind: 'standalone',
      target: { kind: 'scene' },
      snapshotId: 'snapshot',
      startTime: 0,
      duration: 4,
      playbackRate: 1,
      controls: {},
      enabled: true,
    },
  ];
  const result = createPreviewStageSelectionOverlay(props);
  expect(isValidElement<{ children: ReactNode }>(result)).toBe(true);
  if (!isValidElement<{ children: ReactNode }>(result)) throw new Error('Missing selection layers');
  expect(
    Children.toArray(result.props.children).map((child) => isValidElement(child) && child.type)
  ).toEqual([PreviewStageSelectionOverlay, PreviewEffectHandles]);
  expect(createPreviewStageSelectionOverlay({ ...props, mode: 'player' })).toBeNull();
});

function createCamera(): PreviewStageRootSurfaceProps['camera'] {
  return {
    focusPoint: { x: 100, y: 50 },
    motionBlurAmount: 0,
    regionId: null,
    scale: 1,
    viewportHeight: 100,
    viewportWidth: 200,
    viewportX: 0,
    viewportY: 0,
  };
}

it.each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
] as const)(
  'uses the mapped recorded action point for playback receipts (point present %s, picking %s)',
  async (hasPoint, picking) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const clip = createVideoClip({
      duration: 1,
      sourceDuration: 1,
      sourceInstanceId: 'recorded-clicks',
    });
    const project = createProject([clip]);
    project.actionEvents = [
      {
        id: 'click',
        kind: 'CLICK',
        label: '',
        data: {},
        anchor: {
          kind: 'recording-source',
          recordingId: 'rec-asset-video',
          sourceInstanceId: 'recorded-clicks',
          sourceEventId: 'source-click',
          sourceTime: 0.3,
        },
        point: hasPoint ? { x: 0.5, y: 0.5 } : null,
      },
    ];
    const occurrence = resolveVideoProjectActionOccurrences(project)[0]!;
    expect(occurrence.clipId).toBe(clip.id);
    const owner = createPreviewStageCameraReceiptOwner();
    const props = rootProps({
      project,
      cameraAccess: owner,
      selectedActionOccurrence: occurrence,
      placementMode: picking
        ? { kind: 'action-point', clipId: clip.id, eventId: occurrence.eventId }
        : null,
      activeInsertKind: null,
      isPlaying: true,
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const commits = vi.fn();
    const publish = (time: number) =>
      act(() => owner.publish({ project, time, camera: { ...props.camera, viewportX: time } }));
    const handle = () => container.querySelector('[data-preview-stage-point-handle]');
    try {
      await act(async () =>
        root.render(
          <Profiler id="action" onRender={commits}>
            <PreviewStageRoot {...props} />
          </Profiler>
        )
      );
      vi.spyOn(props.stageRef.current!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 100)
      );
      publish(0.5);
      expect(Boolean(handle())).toBe(hasPoint);
      commits.mockClear();
      publish(0.6);
      expect(commits).toHaveBeenCalledTimes(hasPoint ? 1 : 0);
      const hint = container.textContent;
      if (picking) expect(hint).toBeTruthy();
      publish(1);
      expect(handle()).toBeNull();
      if (picking) expect(container.textContent).toBe(hint);
      commits.mockClear();
      for (const time of [1.05, 1.1, 1.2]) publish(time);
      expect(commits).not.toHaveBeenCalled();
      publish(0.7);
      expect(Boolean(handle())).toBe(hasPoint);
      expect(commits).toHaveBeenCalledTimes(hasPoint ? 1 : 0);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  }
);

function rootProps(
  overrides: Partial<PreviewStageRootSurfaceProps> = {}
): PreviewStageRootSurfaceProps {
  const project = createEmptyVideoProject('Root insert', 200, 100);
  const stageRef = { current: null as HTMLDivElement | null };

  return {
    activeClips: [],
    activeInsertKind: 'shape',
    assetUrls: {},
    audioBankClips: [],
    audioRefs: { current: {} },
    beginInteraction: vi.fn(),
    camera: createCamera(),
    canvasRef: { current: null },
    currentTime: 0,
    effectRuntimeFeedback: createPreviewEffectRuntimeFeedbackTestStub(),
    mode: 'editor',
    isPlaying: false,
    onAddShapeOverlay: vi.fn(() => 'shape-clip'),
    onAddTextOverlay: vi.fn(() => 'text-clip'),
    onClearActiveInsertKind: vi.fn(),
    onClearPlacementMode: vi.fn(),
    onGuideChange: vi.fn(),
    onSelectClip: vi.fn(),
    onUpdateActionEventDetails: vi.fn(),
    onUpdateAnnotationClipTemplate: vi.fn(),
    onUpdateClipTransform: vi.fn(),
    onUpdateMotionRegion: vi.fn(),
    placementMode: null,
    previewInteractionActive: false,
    previewRasterSize: { height: 100, width: 200 },
    project,
    selectedActionOccurrence: null,
    selectedClipId: null,
    selectedMotionRegion: null,
    selectionOverlay: null,
    stageRef,
    stageSizeStyle: { height: 100, width: 200 },
    targetOverlay: null,
    videoBankClips: [],
    videoRefs: { current: {} },
    ...overrides,
  };
}

it('forwards authored provenance separately from the hydrated scene into the mounted renderer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const props = rootProps({ activeInsertKind: null, mode: 'player' });
  const authored = props.project;
  const hydrated = { ...authored };
  const transformInteraction = { clipId: 'dragged-clip' };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <PreviewStageRoot
          {...props}
          project={hydrated}
          effectPreparationProject={authored}
          transformInteraction={transformInteraction}
        />
      )
    );
    expect(vi.mocked(usePreviewStageCanvasScene).mock.lastCall![0]).toEqual(
      expect.objectContaining({
        project: hydrated,
        effectPreparationProject: authored,
        transformInteraction,
      })
    );
    expect(vi.mocked(usePreviewStageCanvasScene).mock.lastCall![0].project).toBe(hydrated);
    expect(vi.mocked(usePreviewStageCanvasScene).mock.lastCall![0].effectPreparationProject).toBe(
      authored
    );
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  ['editor', 'idle'],
  ['editor', 'clip'],
  ['editor', 'missing-cursor'],
  ['player', 'idle'],
  ['player', 'clip'],
] as const)(
  'updates only visible camera overlays during %s playback (%s)',
  async (mode, selection) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const before = useVideoEditorStore.getState().selection;
    if (selection === 'missing-cursor')
      useVideoEditorStore.setState({ selection: { kind: 'cursor-segment', sampleId: 'cursor' } });
    const visible = mode === 'editor' && selection === 'clip';
    const owner = createPreviewStageCameraReceiptOwner();
    const subscribe = vi.fn(owner.subscribe);
    const selectionOverlay = vi.fn(
      (camera: PreviewStageRootSurfaceProps['camera'], time: number) =>
        visible ? (
          <span data-ui="test.camera">
            {camera.viewportX}:{time}
          </span>
        ) : null
    );
    const props = rootProps({
      activeInsertKind: null,
      mode,
      isPlaying: true,
      selectedClipId: selection === 'clip' ? 'clip' : null,
      cameraAccess: { read: owner.read, subscribe },
      selectionOverlay,
    });
    if (selection === 'clip') {
      const clip = createTextClip(props.project.tracks[0]!.id, 200, 100, 0);
      props.project.clips = [{ ...clip, id: 'clip', duration: 10 }];
    }
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<PreviewStageRoot {...props} />));
      act(() => props.stageRef.current?.focus());
      expect(subscribe).toHaveBeenCalledTimes(visible ? 1 : 0);
      vi.mocked(usePreviewStageCanvasScene).mockClear();
      selectionOverlay.mockClear();
      for (let tick = 1; tick <= 8; tick++) {
        act(() =>
          owner.publish({
            project: props.project,
            camera: { ...props.camera, viewportX: tick },
            time: tick,
          })
        );
      }
      expect(usePreviewStageCanvasScene).not.toHaveBeenCalled();
      expect(selectionOverlay).toHaveBeenCalledTimes(visible ? 8 : 0);
      expect(container.querySelector('[data-ui="test.camera"]')?.textContent).toBe(
        visible ? '8:8' : undefined
      );
    } finally {
      await act(async () => root.unmount());
      useVideoEditorStore.setState({ selection: before });
      container.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('projects a recorded cursor key only while its source is on screen and restores it on seek', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 200, 100));
  const before = useVideoEditorStore.getState().selection;
  const clip = createVideoClip({ duration: 1, sourceDuration: 1, sourceInstanceId: 'first' });
  const project = createProject([
    clip,
    { ...clip, id: 'later', sourceInstanceId: 'second', startTime: 1 },
  ]);
  project.cursorTrack = {
    captureMode: 'separate',
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [
      {
        id: 'recorded',
        visible: true,
        time: 0.3,
        x: 100,
        y: 80,
        recordingPoint: { x: 0.5, y: 0.5 },
        sourceAnchor: {
          kind: 'recording-source',
          recordingId: 'rec-asset-video',
          sourceClipId: clip.id,
          sourceTime: 0.3,
        },
      },
    ],
  };
  useVideoEditorStore.setState({ selection: { kind: 'cursor-segment', sampleId: 'recorded' } });
  const receipts = createPreviewStageCameraReceiptOwner();
  const props = rootProps({
    project,
    cameraAccess: receipts,
    activeInsertKind: null,
    isPlaying: true,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const commits = vi.fn();
  const publish = (time: number) =>
    act(() => receipts.publish({ project, time, camera: props.camera }));
  const key = () => container.querySelector('[data-cursor-focus-key="recorded"]');
  try {
    await act(async () =>
      root.render(
        <Profiler id="cursor" onRender={commits}>
          <PreviewStageRoot {...props} />
        </Profiler>
      )
    );
    publish(0.3);
    expect(key()).toBeTruthy();
    publish(1);
    expect(key()).toBeNull();
    commits.mockClear();
    for (const time of [1.1, 1.2, 1.3]) publish(time);
    expect(commits).not.toHaveBeenCalled();
    publish(0.3);
    expect(key()).toBeTruthy();
    expect(commits).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    useVideoEditorStore.setState({ selection: before });
    bounds.mockRestore();
    container.remove();
    vi.unstubAllGlobals();
  }
});

it('hides an expired clip selection once and restores its handles on re-entry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const owner = createPreviewStageCameraReceiptOwner();
  const props = rootProps({ activeInsertKind: null, isPlaying: true, cameraAccess: owner });
  const clip = createTextClip(props.project.tracks[0]!.id, 200, 100, 1);
  clip.duration = 1;
  props.project.clips = [clip];
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const commits = vi.fn();
  const publish = (time: number) =>
    act(() =>
      owner.publish({
        project: props.project,
        camera: { ...props.camera, viewportX: time * 10 },
        time,
      })
    );
  const selection = () => container.querySelector('[data-preview-selection-state="editable"]');
  try {
    await act(async () =>
      root.render(
        <Profiler id="canvas" onRender={commits}>
          <PreviewStageCanvas
            {...props}
            selectedClipId={clip.id}
            selectedClip={null}
            selectedClipLocked={false}
          />
        </Profiler>
      )
    );
    act(() => props.stageRef.current?.focus());
    publish(1.25);
    expect(selection()).not.toBeNull();
    publish(2);
    expect(selection()).toBeNull();
    commits.mockClear();
    for (const time of [2.03, 2.06, 2.1]) publish(time);
    expect(commits).not.toHaveBeenCalled();
    publish(1.5);
    expect(selection()?.querySelectorAll('[data-preview-selection-handle]')).toHaveLength(4);
    expect(commits).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it('suspends a focused source-attached effect while only its host remains active', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const clip = createVideoClip({ duration: 1, sourceDuration: 1 });
  const project = createProject([clip]);
  const host = createEffectHostClip({
    duration: 3,
    startTime: 0,
    trackId: clip.trackId,
    effectInstanceId: 'callout',
    name: 'Callout',
    projectWidth: project.width,
    projectHeight: project.height,
  });
  host.attachment = {
    kind: 'source',
    assetId: clip.assetId,
    sourceInstanceId: clip.sourceInstanceId ?? clip.id,
  };
  project.clips.push(host);
  project.duration = 3;
  const owner = createPreviewStageCameraReceiptOwner();
  const props = rootProps({
    project,
    cameraAccess: owner,
    activeInsertKind: null,
    isPlaying: true,
  });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const commits = vi.fn();
  const publish = (time: number) =>
    act(() => owner.publish({ project, time, camera: { ...props.camera, viewportX: time } }));
  const shown = () =>
    [...container.querySelectorAll<HTMLElement>('[data-preview-selection-handle]')].filter(
      (el) => el.style.display !== 'none'
    );
  try {
    await act(async () =>
      root.render(
        <Profiler id="attached" onRender={commits}>
          <PreviewStageCanvas
            {...props}
            selectedClipId={host.id}
            selectedClip={host}
            selectedClipLocked={false}
          />
        </Profiler>
      )
    );
    vi.spyOn(props.stageRef.current!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 200, 100)
    );
    act(() => props.stageRef.current!.focus());
    publish(0.5);
    expect(shown()).toHaveLength(4);
    publish(1);
    expect(shown()).toHaveLength(0);
    commits.mockClear();
    for (const time of [1.1, 1.2, 1.3, 1.4]) publish(time);
    expect(commits).not.toHaveBeenCalled();
    publish(0.5);
    expect(shown()).toHaveLength(4);
    expect(commits).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it('updates camera-relative manual handles and stays idle for cursor- and action-following regions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const owner = createPreviewStageCameraReceiptOwner();
  const props = rootProps({ activeInsertKind: null, isPlaying: true, cameraAccess: owner });
  const region = createVideoProjectMotionRegion(props.project, 0);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const commits = vi.fn();
  const select = async (focusMode: VideoMotionFocusMode) => {
    const selectedMotionRegion = { ...region, focusMode };
    await act(async () =>
      root.render(
        <Profiler id="motion overlay" onRender={commits}>
          <PreviewStageRoot {...props} selectedMotionRegion={selectedMotionRegion} />
        </Profiler>
      )
    );
    commits.mockClear();
  };
  const publish = (time: number) =>
    act(() =>
      owner.publish({
        project: props.project,
        camera: { ...props.camera, viewportX: time * 10 },
        time,
      })
    );
  const handle = () => container.querySelector('[data-preview-stage-point-handle]');
  try {
    await select(VideoMotionFocusMode.CURSOR);
    publish(0.5);
    publish(0.6);
    expect(handle()).toBeNull();
    expect(commits).not.toHaveBeenCalled();
    await select(VideoMotionFocusMode.MANUAL);
    expect(handle()).not.toBeNull();
    publish(0.7);
    expect(commits).toHaveBeenCalledOnce();
    await select(VideoMotionFocusMode.ACTION);
    publish(0.8);
    publish(0.9);
    expect(handle()).toBeNull();
    expect(commits).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it.each([VideoMotionFocusMode.MANUAL, VideoMotionFocusMode.MANUAL_AREA])(
  'suspends %s handles outside the selected source window and restores them on re-entry',
  async (focusMode) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const owner = createPreviewStageCameraReceiptOwner();
    const clip = createVideoClip({ duration: 1, sourceDuration: 1 });
    const project = createProject([clip]);
    const props = rootProps({
      project,
      activeInsertKind: null,
      isPlaying: true,
      cameraAccess: owner,
    });
    const region = {
      ...createVideoProjectMotionRegion(project, 0),
      focusMode,
      focusArea: { x: 10, y: 10, width: 40, height: 30 },
      sourceBinding: {
        clipId: clip.id,
        coordinateSpace: 'source-window' as const,
        sourceStart: 0,
        sourceEnd: 1,
        animation: { start: 0, end: 1, duration: 1 },
      },
    };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const commits = vi.fn();
    const publish = (time: number) =>
      act(() => owner.publish({ project, time, camera: { ...props.camera, viewportX: time } }));
    const handle = () =>
      container.querySelector(
        focusMode === VideoMotionFocusMode.MANUAL
          ? '[data-preview-stage-point-handle]'
          : '[data-preview-stage-area-center]'
      );
    try {
      await act(async () =>
        root.render(
          <Profiler id="source window" onRender={commits}>
            <PreviewStageRoot {...props} selectedMotionRegion={region} />
          </Profiler>
        )
      );
      vi.spyOn(props.stageRef.current!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 100)
      );
      publish(0.5);
      expect(handle()).not.toBeNull();
      publish(1);
      expect(handle()).toBeNull();
      commits.mockClear();
      for (const time of [1.03, 1.06, 1.1]) publish(time);
      expect(commits).not.toHaveBeenCalled();
      publish(0.75);
      expect(handle()).not.toBeNull();
      expect(commits).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each([
  ['viewport', true, true, false],
  ['window', false, false, false],
  ['viewport', false, false, true],
] as const)(
  'uses the displayed %s focus target for receipts (source-window %s, visible in gap %s, locked %s)',
  async (target, sourceWindow, visibleInGap, locked) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const clip = createVideoClip({ duration: 1, sourceDuration: 1 });
    const project = createProject([clip]);
    const region = {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 3,
      borderTarget: target,
      border: createQuickEditBorder(),
      sourceBinding: {
        clipId: clip.id,
        sourceStart: 0,
        sourceEnd: 1,
        animation: { start: 0, end: 1, duration: 1 },
        ...(sourceWindow ? { coordinateSpace: 'source-window' as const } : {}),
      },
    };
    project.motionRegions = [region];
    project.utilityLanes = {
      actions: { visible: true, locked: false },
      camera: { visible: true, locked },
    };
    const owner = createPreviewStageCameraReceiptOwner();
    const props = rootProps({
      project,
      selectedMotionRegion: region,
      isPlaying: true,
      activeInsertKind: null,
      cameraAccess: owner,
      onPreviewMotion: vi.fn(),
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const commits = vi.fn();
    const handle = () => container.querySelector('[data-preview-stage-focus-area]');
    const publish = (time: number) =>
      act(() =>
        owner.publish({ project, camera: { ...props.camera, viewportX: time * 10 }, time })
      );
    try {
      await act(async () =>
        root.render(
          <Profiler id="focus" onRender={commits}>
            <PreviewStageRoot {...props} />
          </Profiler>
        )
      );
      vi.spyOn(props.stageRef.current!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 100)
      );
      publish(0.5);
      expect(Boolean(handle())).toBe(!locked);
      publish(1.05);
      expect(Boolean(handle())).toBe(visibleInGap);
      commits.mockClear();
      publish(1.1);
      publish(1.15);
      expect(commits).toHaveBeenCalledTimes(visibleInGap ? 2 : 0);
      publish(0.8);
      expect(Boolean(handle())).toBe(!locked);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each([false, true])(
  'keeps focus capture while awaiting a draft picture and cancels after document replacement (%s)',
  async (replace) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const project = createProject([createVideoClip()]);
    const region = {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 3,
      border: createQuickEditBorder(),
      borderTarget: 'viewport' as const,
    };
    project.motionRegions = [region];
    const commit = vi.fn(),
      preview = vi.fn();
    const props = rootProps({
      project,
      motionProject: project,
      selectedMotionRegion: region,
      currentTime: 1,
      isPlaying: false,
      activeInsertKind: null,
      onPreviewMotion: preview,
      onUpdateMotionRegion: commit,
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const handle = () => container.querySelector('[data-preview-stage-focus-area]');
    const pointer = (target: EventTarget, type: string, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 50, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => target.dispatchEvent(event));
    };
    try {
      await act(async () => root.render(<PreviewStageRoot {...props} />));
      vi.spyOn(props.stageRef.current!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 200, 100)
      );
      await act(async () => root.render(<PreviewStageRoot {...props} cameraInteractionEnabled />));
      const captured = handle()!;
      pointer(captured, 'pointerdown', 100);
      pointer(window, 'pointermove', 110);
      expect(preview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'focus' }));
      await act(async () =>
        root.render(
          <PreviewStageRoot
            {...props}
            project={{ ...project }}
            motionProject={replace ? { ...project } : project}
            cameraInteractionEnabled={false}
          />
        )
      );
      if (!replace) expect(handle()).toBe(captured);
      pointer(window, 'pointerup', 120);
      expect(commit).toHaveBeenCalledTimes(replace ? 0 : 1);
      expect(handle()).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('offers only editable layers under the pointer and dismisses stale choices on the mounted stage', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const props = rootProps({ activeInsertKind: null });
  const track = props.project.tracks[0]!;
  props.project.tracks.push({ ...track, id: 'locked', locked: true });
  const clips = ['back', 'front', 'locked'].map((name) => ({
    ...createTextClip(name === 'locked' ? name : track.id, 200, 100, 0),
    id: name,
    name,
    transform: { x: 40, y: 20, width: 120, height: 60, rotation: 0, opacity: 1 },
  }));
  props.project.clips = clips;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = (overrides: Partial<PreviewStageRootSurfaceProps> = {}) =>
    act(() =>
      root.render(
        <PreviewStageRoot {...props} activeClips={clips} selectedClipId="front" {...overrides} />
      )
    );
  const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  try {
    render();
    const stage = props.stageRef.current!;
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
    const open = (x = 100) => {
      const event = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: 50,
      });
      act(() => {
        stage.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    expect(open(10)).toBe(false);
    expect(open()).toBe(true);
    expect(items()).toHaveLength(2);
    expect(items()[0]?.textContent).toContain('front');
    expect(items()[0]?.getAttribute('aria-checked')).toBe('true');
    expect(items()[1]?.textContent).toContain('back');
    act(() => {
      items()[0]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    expect(document.activeElement).toBe(stage);
    expect(items()).toHaveLength(0);
    open();
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(items()).toHaveLength(0);
    open();
    render({ currentTime: 1 });
    expect(items()).toHaveLength(0);
    expect(props.onSelectClip).not.toHaveBeenCalled();
    open();
    act(() => items()[1]!.click());
    expect(props.onSelectClip).toHaveBeenCalledWith('back');
    expect(items()).toHaveLength(0);
    render({ mode: 'player' });
    expect(open()).toBe(false);
    render({ activeClips: clips.slice(1) });
    expect(open()).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
    if (original) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', original);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
  }
});
