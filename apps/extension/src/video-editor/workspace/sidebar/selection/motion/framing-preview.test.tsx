// @vitest-environment jsdom
import { createSourceImageFilter } from '../../../../../features/image-filters/contract';
import { applyVideoProjectMutationPatch } from '../../../../../features/video/project/mutation';
import type {
  GpuPreviewOutput,
  GpuPreviewTargetFactory,
} from '../../../../../features/video/composition/canvas/preview-presentation';
import * as inspectorPresentation from '../../../../../features/video/composition/canvas/preview-presentation';

import type { VideoCompositionCameraState } from '../../../../../features/video/composition/types';
import type { MaterializedPreviewFrame } from '../../../../preview/cache/materializer';
import { DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES } from '../../../../../composition/persistence/video-editor-preview-preferences/model';
import { createVideoProjectCursorTrack } from '../../../../../features/video/project/defaults';
import * as previewRevision from '../../../../preview/cache/revision';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../../../../features/video/project/motion/spatial';
import { translate } from '../../../../../platform/i18n';
import { VideoMotionFocusMode } from '../../../../../features/video/project/types';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../../../features/video/project/factories/creation';
import { createVideoProjectMotionRegion } from '../../../../../features/video/project/motion';
import { FramingPreviewSurface, MotionFramingPreview } from './framing-preview';
import { createMotionPanelProps } from './test-support';
import {
  WorkspacePreviewContext,
  RuntimePreviewContext,
} from '../../../../runtime/controller/composition/contexts';

const mocks = vi.hoisted(() => ({ create: vi.fn(), trajectory: vi.fn() }));
vi.mock('../../../../../workflows/video-review/cursor-trajectory', async (load) => ({
  ...(await load<typeof import('../../../../../workflows/video-review/cursor-trajectory')>()),
  createRecordingCursorTrajectoryRenderer: mocks.trajectory,
}));
vi.mock('../../../../preview/cache/materializer', () => ({
  createVideoPreviewFrameMaterializer: mocks.create,
}));
let root: Root;
let host: HTMLDivElement;
const draw = vi.fn();
const pending: {
  time: number;
  resolve: (canvas: HTMLCanvasElement, output?: GpuPreviewOutput) => void;
  factory?: GpuPreviewTargetFactory;
  reject: (error: Error) => void;
  signal: AbortSignal;
  camera: { scale: number; overlayZoomMode?: string };
  dispose: ReturnType<typeof vi.fn>;
}[] = [];
const project = createEmptyVideoProject('Frame', 800, 600);
const region = { ...createVideoProjectMotionRegion(project, 0), scale: 2 };
const assetUrls = {};
const commit = vi.fn();
const commitArea = vi.fn();
const areaRegion = {
  ...region,
  focusMode: VideoMotionFocusMode.MANUAL_AREA,
  focusArea: { x: 200, y: 150, width: 400, height: 300 },
};

beforeEach(() => {
  vi.useFakeTimers();
  pending.length = 0;
  draw.mockClear();
  mocks.create.mockClear();
  mocks.trajectory.mockReturnValue({
    prepare: async (source: typeof project) => source,
    prepareCamera: async (source: typeof project) => source,
    clear: vi.fn(),
  });
  commit.mockClear();
  commitArea.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ drawImage: draw }),
  });
  mocks.create.mockImplementation(() => {
    const dispose = vi.fn();
    const renderFrameWithPresentation = (
      _time: number,
      signal: AbortSignal,
      camera: VideoCompositionCameraState,
      factory?: GpuPreviewTargetFactory
    ) =>
      new Promise<MaterializedPreviewFrame>((resolve, reject) =>
        pending.push({
          time: _time,
          resolve: (canvas, output) =>
            resolve({
              canvas,
              presentation: { camera, time: _time, ...(output ? { output } : {}) },
            }),
          reject,
          signal,
          dispose,
          camera,
          ...(factory ? { factory } : {}),
        })
      );
    return {
      dispose,
      renderFrameWithPresentation,
    };
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const admit = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
const render = async (
  locked = false,
  nextProject = project,
  nextRegion = region,
  nextUrls = assetUrls,
  admitted = true
) => {
  act(() =>
    root.render(
      <fieldset disabled={locked}>
        <FramingPreviewSurface
          project={nextProject}
          region={nextRegion}
          assetUrls={nextUrls}
          onCommit={commit}
          onCommitArea={commitArea}
        />
      </fieldset>
    )
  );
  if (admitted) await admit();
};
const ready = async (index = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(20);
    pending[index]!.resolve(document.createElement('canvas'));
  });
const button = () => host.querySelector<HTMLButtonElement>('[data-video-editor-local-navigation]')!;
const pointer = (type: string, x: number, y: number, target?: Element) =>
  act(() => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    (target ?? button()).dispatchEvent(event);
  });
function setupBounds() {
  button().getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  button().setPointerCapture = vi.fn();
  button().releasePointerCapture = vi.fn();
}

it('renders the framed composition and commits a gesture in its displayed scene coordinates', async () => {
  await render();
  expect(button().disabled).toBe(true);
  await ready();
  setupBounds();
  expect(mocks.create.mock.lastCall?.[0].project.motionRegions).toEqual([]);
  expect(draw).toHaveBeenCalledOnce();
  pointer('pointerdown', 100, 100);
  pointer('pointermove', 150, 110);
  expect(commit).not.toHaveBeenCalled();
  pointer('pointerup', 200, 120);
  expect(commit).toHaveBeenCalledExactlyOnceWith({ x: 600, y: 340 });
});

it('cancels a draft and respects the locked fieldset for pointer and keyboard edits', async () => {
  await render();
  await ready();
  setupBounds();
  pointer('pointerdown', 20, 30);
  pointer('pointercancel', 20, 30);
  pointer('pointerup', 200, 120);
  expect(commit).not.toHaveBeenCalled();
  pointer('pointerdown', 20, 30);
  act(() => button().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  pointer('pointerup', 200, 120);
  expect(commit).not.toHaveBeenCalled();
  act(() =>
    button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(commit).toHaveBeenCalledExactlyOnceWith({ x: 401, y: 300 });
  commit.mockClear();
  await render(true);
  setupBounds();
  pointer('pointerdown', 20, 30);
  pointer('pointerup', 100, 120);
  act(() =>
    button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(commit).not.toHaveBeenCalled();
});

it('disposes stale rendering, ignores its result and offers retry after a current failure', async () => {
  await render();
  const replacement = { ...project, backgroundColor: '#000000' };
  await render(false, replacement);
  expect(pending[0]!.signal.aborted).toBe(true);
  expect(pending[0]!.dispose).not.toHaveBeenCalled();
  await ready(0);
  await admit();
  expect(pending[0]!.dispose).toHaveBeenCalledOnce();
  expect(draw).not.toHaveBeenCalled();
  expect(button().disabled).toBe(true);
  await act(async () => pending[1]!.reject(new Error('decode failed')));
  const retry = host.querySelectorAll('button')[3]!;
  expect(retry).toBeDefined();
  act(() => retry.click());
  await admit();
  expect(pending[1]!.dispose).toHaveBeenCalledOnce();
  await ready(2);
  expect(button().disabled).toBe(false);
});

it('moves the selected area in scene coordinates with one commit and clamps it inside the scene', async () => {
  await render(false, project, areaRegion);
  await ready();
  setupBounds();
  pointer('pointerdown', 150, 100);
  pointer('pointermove', 200, 125);
  expect(commitArea).not.toHaveBeenCalled();
  pointer('pointerup', 200, 125);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 300, y: 200, width: 400, height: 300 });
  expect(commit).not.toHaveBeenCalled();
  commitArea.mockClear();
  pointer('pointerdown', 150, 100);
  pointer('pointerup', 600, 600);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 400, y: 300, width: 400, height: 300 });
});

it('resizes from a corner while retaining the opposite corner and stops at minimum size', async () => {
  await render(false, project, areaRegion);
  await ready();
  setupBounds();
  const corner = host.querySelector('[data-framing-corner="nw"]')!;
  expect((corner as HTMLElement).style.cursor).toBe('nwse-resize');
  pointer('pointerdown', 100, 75, corner);
  pointer('pointermove', 120, 90);
  expect(commitArea).not.toHaveBeenCalled();
  pointer('pointerup', 120, 90);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 240, y: 180, width: 360, height: 270 });
  commitArea.mockClear();
  pointer('pointerdown', 100, 75, corner);
  pointer('pointerup', 800, 600);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 552, y: 402, width: 48, height: 48 });
});

it('cancels area resize and routes keyboard motion to area instead of point focus', async () => {
  await render(false, project, areaRegion);
  await ready();
  setupBounds();
  pointer('pointerdown', 300, 225, host.querySelector('[data-framing-corner="se"]')!);
  pointer('pointermove', 350, 260);
  pointer('pointercancel', 350, 260);
  pointer('pointerup', 350, 260);
  expect(commitArea).not.toHaveBeenCalled();
  act(() =>
    button().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
  );
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 210, y: 150, width: 400, height: 300 });
  expect(commit).not.toHaveBeenCalled();
  commitArea.mockClear();
  await render(true, project, areaRegion);
  pointer('pointerdown', 300, 225, host.querySelector('[data-framing-corner="se"]')!);
  pointer('pointerup', 350, 260);
  expect(commitArea).not.toHaveBeenCalled();
});

it('omits the framing surface without a preview runtime', () => {
  const panel = createMotionPanelProps();
  act(() => root.render(<MotionFramingPreview motionRegion={region} panel={panel} />));
  expect(host.childElementCount).toBe(0);
});

it.each([false, true])(
  'commits the inspector focus mode through the mounted preview, area=%s',
  async (areaMode) => {
    const panel = createMotionPanelProps();
    panel.project = project;
    panel.onClearPlacementMode = vi.fn();
    panel.onUpdateMotionRegion = vi.fn();
    const selected = areaMode ? areaRegion : { ...region, focusPoint: { x: 300, y: 250 } };
    act(() =>
      root.render(
        <RuntimePreviewContext.Provider
          value={{
            assetUrls,
            registerPreviewRuntime: vi.fn(),
            setTimelinePreviewSuspended: vi.fn(),
            setTimelinePreviewViewport: vi.fn(),
            timelinePreviews: {},
          }}
        >
          <MotionFramingPreview motionRegion={selected} panel={panel} />
        </RuntimePreviewContext.Provider>
      )
    );
    await ready();
    act(() =>
      button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(panel.onClearPlacementMode).toHaveBeenCalledOnce();
    expect(panel.onUpdateMotionRegion).toHaveBeenCalledWith(
      region.id,
      areaMode
        ? {
            focusMode: VideoMotionFocusMode.MANUAL_AREA,
            focusArea: { ...areaRegion.focusArea, x: 201 },
          }
        : { focusMode: VideoMotionFocusMode.MANUAL, focusPoint: { x: 301, y: 250 } }
    );
  }
);

it('retains a decoded frame through focus edits and autosave metadata changes', async () => {
  await render(false, project, areaRegion);
  await ready();
  const editedRegion = { ...areaRegion, focusArea: { ...areaRegion.focusArea, x: 250 } };
  await render(
    false,
    { ...project, updatedAt: project.updatedAt + 1, motionRegions: [editedRegion] },
    editedRegion
  );
  expect(button().disabled).toBe(false);
  expect(pending).toHaveLength(1);
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(draw).toHaveBeenCalledOnce();
});

it('does not cancel a pending decode for focus-only changes', async () => {
  await render();
  await render(false, {
    ...project,
    updatedAt: project.updatedAt + 1,
    motionRegions: [{ ...region, scale: 3 }],
  });
  expect(pending).toHaveLength(1);
  expect(pending[0]!.signal.aborted).toBe(false);
  await ready();
  expect(button().disabled).toBe(false);
});

it('refreshes the frame when the sampled zoom time changes', async () => {
  const timedProject = { ...project, duration: 10 };
  await render(false, timedProject, { ...region, startTime: 0, duration: 2 });
  await ready();
  await render(false, timedProject, { ...region, startTime: 4, duration: 2 });
  expect(button().disabled).toBe(true);
  expect(pending).toHaveLength(2);
  await ready(1);
  expect(button().disabled).toBe(false);
});

it('reuses equivalent project snapshots but refreshes changed media URLs', async () => {
  await render();
  await ready();
  await render(false, structuredClone(project), region, {});
  expect(pending).toHaveLength(1);
  expect(button().disabled).toBe(false);
  await render(false, project, region, { source: 'blob:replacement' });
  expect(pending).toHaveLength(2);
  expect(button().disabled).toBe(true);
  await ready(1);
  expect(button().disabled).toBe(false);
});

it('coalesces camera edits during decoding and never presents a superseded composition', async () => {
  await render(false, project, { ...region, scale: 0.5 });
  await render(false, project, { ...region, scale: 0.75 });
  await render(false, project, { ...region, scale: 1 });
  expect(pending).toHaveLength(1);
  expect(mocks.create).toHaveBeenCalledOnce();
  await ready(0);
  expect(draw).not.toHaveBeenCalled();
  await admit();
  expect(pending).toHaveLength(2);
  expect(pending[1]!.camera.scale).toBe(1);
  await ready(1);
  expect(draw).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(false);
});

it.each(['LOCK_OVERLAYS', 'FOLLOW_CAMERA'] as const)(
  'passes %s at 50 percent without shrinking the canvas',
  async (overlayZoomMode) => {
    await render(false, project, { ...region, scale: 0.5, overlayZoomMode });
    await ready();
    expect(pending[0]!.camera).toMatchObject({ scale: 0.5, overlayZoomMode });
    const canvas = host.querySelector('canvas')!;
    expect(canvas.style.width).toBe('100%');
    expect(canvas.style.height).toBe('100%');
    expect(mocks.create).toHaveBeenCalledOnce();
  }
);

it('shows a full-scene navigator and switches to the composed result without another decoder', async () => {
  await render();
  await ready();
  setupBounds();
  expect(pending[0]!.camera.scale).toBe(1);
  const result = host.querySelectorAll('button')[1]!;
  act(() => result.click());
  await admit();
  expect(pending[1]!.camera.scale).toBe(2);
  await ready(1);
  pointer('pointerdown', 100, 100);
  pointer('pointerup', 200, 120);
  expect(commit).not.toHaveBeenCalled();
  expect(mocks.create).toHaveBeenCalledOnce();
});

it('renders the selected spatial key at its source time and angle, not the midpoint', async () => {
  const panel = createMotionPanelProps();
  const selected = {
    ...region,
    effect: '3d' as const,
    duration: 4,
    scale: 1,
    focusMode: VideoMotionFocusMode.MANUAL,
    keys: [0, 0.25, 1].map((at, i) => ({
      family: '3d' as const,
      id: 'key' + i,
      at,
      perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: i === 1 ? 35 : 10 },
    })),
  };
  panel.project = { ...project, duration: 5, motionRegions: [selected] };
  act(() =>
    root.render(
      <RuntimePreviewContext.Provider
        value={{
          assetUrls,
          registerPreviewRuntime: vi.fn(),
          setTimelinePreviewSuspended: vi.fn(),
          setTimelinePreviewViewport: vi.fn(),
          timelinePreviews: {},
        }}
      >
        <MotionFramingPreview motionRegion={selected} panel={panel} keyId="key1" />
      </RuntimePreviewContext.Provider>
    )
  );
  await ready();
  expect(pending.at(-1)).toMatchObject({
    time: 1,
    camera: {
      spatial: {
        rotation: [
          0,
          expect.closeTo(Math.sin((35 * Math.PI) / 360), 12),
          0,
          expect.closeTo(Math.cos((35 * Math.PI) / 360), 12),
        ],
      },
    },
  });
});

it('uses the presented spatial region for the thumbnail without authoring its accepted target', async () => {
  const panel = createMotionPanelProps();
  const selected = panel.selectedMotionRegion!;
  const displayed = {
    ...selected,
    perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 35 },
  };
  panel.project = { ...panel.project, motionRegions: [displayed] };
  panel.onUpdateMotionRegion = vi.fn();
  act(() =>
    root.render(
      <RuntimePreviewContext.Provider
        value={{
          assetUrls,
          registerPreviewRuntime: vi.fn(),
          setTimelinePreviewSuspended: vi.fn(),
          setTimelinePreviewViewport: vi.fn(),
          timelinePreviews: {},
        }}
      >
        <MotionFramingPreview motionRegion={selected} panel={panel} />
      </RuntimePreviewContext.Provider>
    )
  );
  await ready();
  const result = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === translate('videoEditor.sidebar.framingResultView')
  )!;
  act(() => result.click());
  await admit();
  expect(pending.at(-1)!.camera).toMatchObject({
    spatial: {
      perspective: 0.5,
      rotation: [
        0,
        expect.closeTo(Math.sin((35 * Math.PI) / 360), 12),
        0,
        expect.closeTo(Math.cos((35 * Math.PI) / 360), 12),
      ],
    },
  });
  expect(selected.perspective).toBeUndefined();
  expect(panel.onUpdateMotionRegion).not.toHaveBeenCalled();
});

it.each(['available', 'outside', 'missing'] as const)(
  'keeps source-window framing edits safe for target: %s',
  async (target) => {
    const { createVideoProjectFromRecording } =
      await import('../../../../../features/video/project/factories/creation');
    const next = createVideoProjectFromRecording({
      recordingId: 'window',
      filename: 'Window.webm',
      width: 800,
      height: 600,
      duration: 4,
      mimeType: 'video/webm',
      size: 100,
      hasAudio: false,
    });
    const clip = next.clips[0]!;
    if (clip.type !== 'VIDEO') throw new Error('Expected video');
    clip.transform = { x: 200, y: 150, width: 400, height: 300, opacity: 1, rotation: 0 };
    clip.sourceCrop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
    const selected = {
      ...createVideoProjectMotionRegion(next, 0),
      duration: 4,
      scale: 2,
      focusPoint: { x: 300, y: 250 },
      sourceBinding: {
        clipId: target === 'missing' ? 'missing' : clip.id,
        coordinateSpace: 'source-window' as const,
        sourceStart: 0,
        sourceEnd: 4,
        animation: { start: 0, end: 4, duration: 4 },
      },
    };
    next.motionRegions = [selected];
    if (target === 'outside') clip.startTime = 5;
    const before = structuredClone(next);
    await render(false, next, selected);
    await ready();
    setupBounds();
    if (target !== 'available') {
      pointer('pointerdown', 180, 150);
      pointer('pointerup', 190, 150);
      act(() =>
        button().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      );
      expect(commit).not.toHaveBeenCalled();
      expect(commitArea).not.toHaveBeenCalled();
      expect(next).toEqual(before);
      return;
    }
    pointer('pointerdown', 180, 150);
    pointer('pointermove', 190, 150);
    expect(commit).not.toHaveBeenCalled();
    pointer('pointerup', 190, 150);
    expect(commit).toHaveBeenCalledExactlyOnceWith({ x: 332, y: 250 });
    commit.mockClear();
    pointer('pointerdown', 180, 150);
    pointer('pointermove', 200, 170);
    pointer('pointercancel', 200, 170);
    pointer('pointerup', 200, 170);
    expect(commit).not.toHaveBeenCalled();
    expect(next).toEqual(before);
  }
);

it('shows and resizes the actual rotated source-window area without changing the opposite corner', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../../../features/video/project/factories/creation');
  const next = createVideoProjectFromRecording({
    recordingId: 'rotated-area',
    filename: 'Area.webm',
    width: 800,
    height: 600,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
  });
  const clip = next.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.transform = { x: 200, y: 150, width: 400, height: 300, opacity: 1, rotation: 90 };
  const selected = {
    ...createVideoProjectMotionRegion(next, 0),
    duration: 4,
    focusMode: VideoMotionFocusMode.MANUAL_AREA,
    focusArea: { x: 200, y: 150, width: 400, height: 300 },
    sourceBinding: {
      clipId: clip.id,
      coordinateSpace: 'source-window' as const,
      sourceStart: 0,
      sourceEnd: 4,
      animation: { start: 0, end: 4, duration: 4 },
    },
  };
  next.motionRegions = [selected];
  const before = structuredClone(next);
  await render(false, next, selected);
  await ready();
  setupBounds();
  const nw = host.querySelector<HTMLElement>('[data-framing-corner="nw"]')!;
  const se = host.querySelector<HTMLElement>('[data-framing-corner="se"]')!;
  expect(parseFloat(nw.style.left)).toBeCloseTo(59.375, 8);
  expect(parseFloat(nw.style.top)).toBeCloseTo(33.3333333333, 8);
  expect(parseFloat(se.style.left)).toBeCloseTo(40.625, 8);
  expect(parseFloat(se.style.top)).toBeCloseTo(66.6666666667, 8);
  pointer('pointerdown', 162.5, 200, se);
  pointer('pointermove', 150, 225);
  expect(commitArea).not.toHaveBeenCalled();
  pointer('pointerup', 150, 225);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({ x: 200, y: 150, width: 500, height: 350 });
  expect(commit).not.toHaveBeenCalled();
  expect(next).toEqual(before);
});

it('fits every rotated area handle and freezes the overview while a corner follows the pointer', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../../../features/video/project/factories/creation');
  const next = createVideoProjectFromRecording({
    recordingId: 'area-clearance',
    filename: 'Area.webm',
    width: 800,
    height: 600,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
  });
  const clip = next.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.transform = { x: 40, y: 30, width: 720, height: 540, rotation: 30, opacity: 1 };
  const selected = {
    ...createVideoProjectMotionRegion(next, 0),
    duration: 4,
    focusMode: VideoMotionFocusMode.MANUAL_AREA,
    focusArea: { x: 0, y: 0, width: 800, height: 600 },
    sourceBinding: {
      clipId: clip.id,
      coordinateSpace: 'source-window' as const,
      sourceStart: 0,
      sourceEnd: 4,
      animation: { start: 0, end: 4, duration: 4 },
    },
  };
  next.motionRegions = [selected];
  const before = structuredClone(next);
  await render(false, next, selected);
  await ready();
  setupBounds();
  for (const corner of host.querySelectorAll<HTMLElement>('[data-framing-corner]')) {
    expect(parseFloat(corner.style.left)).toBeGreaterThan(2);
    expect(parseFloat(corner.style.left)).toBeLessThan(98);
    expect(parseFloat(corner.style.top)).toBeGreaterThan(2);
    expect(parseFloat(corner.style.top)).toBeLessThan(98);
  }
  const corner = host.querySelector<HTMLElement>('[data-framing-corner="nw"]')!;
  const left = parseFloat(corner.style.left),
    top = parseFloat(corner.style.top);
  pointer('pointerdown', left * 4, top * 3, corner);
  pointer('pointermove', left * 4 + 4, top * 3 + 8);
  await act(async () => {});
  const moved = host.querySelector<HTMLElement>('[data-framing-corner="nw"]')!;
  expect(parseFloat(moved.style.left)).toBeCloseTo(left + 1, 8);
  expect(parseFloat(moved.style.top)).toBeCloseTo(top + 8 / 3, 8);
  expect(commitArea).not.toHaveBeenCalled();
  expect(pending).toHaveLength(1);
  pointer('pointercancel', left * 4 + 4, top * 3 + 8);
  pointer('pointerup', left * 4 + 4, top * 3 + 8);
  expect(commitArea).not.toHaveBeenCalled();
  expect(next).toEqual(before);
});

it('resizes a converted scene area along its retained edges with one commit', async () => {
  const next = createEmptyVideoProject('Converted scene area', 800, 600);
  const axes = { x: { x: Math.sqrt(3) / 2, y: 0.5 }, y: { x: -0.5, y: Math.sqrt(3) / 2 } };
  const area = { x: 300, y: 150, width: 200, height: 160, axes };
  const selected = {
    ...createVideoProjectMotionRegion(next, 0),
    duration: 2,
    focusMode: VideoMotionFocusMode.MANUAL_AREA,
    focusArea: area,
  };
  next.motionRegions = [selected];
  const before = structuredClone(next);
  await render(false, next, selected);
  await ready();
  setupBounds();
  const corner = host.querySelector<HTMLElement>('[data-framing-corner="se"]')!;
  const x = parseFloat(corner.style.left) * 4,
    y = parseFloat(corner.style.top) * 3;
  const dx = (40 * axes.x.x + 20 * axes.y.x) / 2,
    dy = (40 * axes.x.y + 20 * axes.y.y) / 2;
  pointer('pointerdown', x, y, corner);
  pointer('pointermove', x + dx, y + dy);
  expect(commitArea).not.toHaveBeenCalled();
  pointer('pointerup', x + dx, y + dy);
  expect(commitArea).toHaveBeenCalledExactlyOnceWith({
    ...area,
    width: expect.closeTo(240, 8),
    height: expect.closeTo(180, 8),
  });
  expect(next).toEqual(before);
});

it('does not serialize the project identity again for framing camera updates', async () => {
  await render();
  await ready();
  const stringify = vi.spyOn(JSON, 'stringify');
  await render(false, project, { ...region, scale: 3 });
  const wrappedIdentities = stringify.mock.calls.filter(
    ([value]) =>
      Array.isArray(value) && typeof value[0] === 'string' && value[0].includes('"cursorTrack"')
  );
  expect(wrappedIdentities).toHaveLength(0);
  expect(mocks.create).toHaveBeenCalledOnce();
});

it('reuses immutable framing source identity through motion-only project updates', async () => {
  const identity = vi.spyOn(previewRevision, 'createVideoPreviewRenderIdentity');
  await render();
  await ready();
  identity.mockClear();
  for (const scale of [2.1, 2.2, 2.3]) {
    const next = { ...region, scale };
    await render(
      false,
      { ...project, motionRegions: [next], updatedAt: project.updatedAt + 1 },
      next
    );
  }
  expect(identity).not.toHaveBeenCalled();
  expect(mocks.create).toHaveBeenCalledOnce();
  const changed = { ...project, backgroundColor: '#123456' };
  await render(false, changed, region);
  expect(identity).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledTimes(2);
  identity.mockClear();
  await render(false, { ...changed, cursorTrack: createVideoProjectCursorTrack() }, region);
  expect(identity).toHaveBeenCalledOnce();
});

it('admits cursor planning after the urgent control update and coalesces pending drafts', async () => {
  vi.useFakeTimers();
  const planning = await import('../../../../../features/video/composition/motion/project-follow');
  const spy = vi.spyOn(planning, 'resolveProjectCursorCameraPlan');
  const following = { ...region, focusMode: VideoMotionFocusMode.CURSOR };
  await render(false, { ...project, motionRegions: [following] }, following, assetUrls, false);
  expect(spy).not.toHaveBeenCalled();
  expect(pending).toHaveLength(0);
  const latest = { ...following, scale: 3 };
  await render(false, { ...project, motionRegions: [latest] }, latest, assetUrls, false);
  expect(spy).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(spy).toHaveBeenCalledOnce();
  expect(spy.mock.lastCall?.[1]).toBe(latest);
  expect(pending).toHaveLength(1);
  await ready();
  expect(button().disabled).toBe(false);
  vi.useRealTimers();
});

it('cancels cursor preparation before admission when its selected surface unmounts', async () => {
  vi.useFakeTimers();
  const planning = await import('../../../../../features/video/composition/motion/project-follow');
  const spy = vi.spyOn(planning, 'resolveProjectCursorCameraPlan');
  const following = { ...region, focusMode: VideoMotionFocusMode.CURSOR };
  await render(false, { ...project, motionRegions: [following] }, following, assetUrls, false);
  act(() => root.render(null));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(spy).not.toHaveBeenCalled();
  expect(pending).toHaveLength(0);
  vi.useRealTimers();
});

it('keeps manual preview rendering outside the urgent control update', async () => {
  await render(false, project, region, assetUrls, false);
  expect(pending).toHaveLength(0);
  await admit();
  expect(pending).toHaveLength(1);
});

import { createVideoProjectFromRecording } from '../../../../../features/video/project/factories/creation';
import { normalizeVideoProjectCursorSkin } from '../../../../../features/video/project/cursor';
import {
  createCursorTrajectoryBlockPacker,
  decodeCursorTrajectoryBlock,
} from '../../../../../features/video/project/cursor-trajectory/blocks';
import { createRecordingCursorTrajectoryReader } from '../../../../../composition/persistence/recordings/cursor-trajectory/reader';
import type { RecordingCursorTrajectoryHead } from '../../../../../composition/persistence/recordings/cursor-trajectory/contracts';
import type {
  CursorTrajectoryDescriptor,
  CursorTrajectoryRecord,
  CursorTrajectorySegment,
} from '../../../../../features/video/project/cursor-trajectory/types';
import {
  prepareCursorTrajectoryProject,
  type ReadCursorTrajectoryWindow,
} from '../../../../../features/video/project/cursor-trajectory/project-window';
import { resolveVideoCompositionCamera } from '../../../../../features/video/composition/motion';

const identity = { recordingId: 'recording', trajectoryId: 'a'.repeat(32) };
function sample(time: number, visible = true): CursorTrajectoryRecord {
  return {
    kind: 'sample',
    segmentId: 0,
    observationSeq: time,
    activeTimeUs: time,
    xQ8: visible ? 2560 : null,
    yQ8: visible ? 5120 : null,
    observed: visible,
    visible,
    event: 'move',
    button: 'none',
    relatedObservationSeq: null,
    anchors: [],
  };
}
function archiveFixture(records: CursorTrajectoryRecord[] = [sample(1000000), sample(2000000)]) {
  const segment: CursorTrajectorySegment = {
    kind: 'segment',
    segmentId: 0,
    activeTimeUs: 0,
    reason: 'start',
    width: 100,
    height: 100,
    clock: {
      source: 'dom-event-time',
      timestampQuantumUs: null,
      resolutionBoundUs: null,
      mappingUncertaintyUs: null,
    },
  };
  const writer = createCursorTrajectoryBlockPacker(identity.recordingId, identity.trajectoryId);
  const packed = writer.append(segment);
  for (const record of records) packed.push(...writer.append(record));
  packed.push(...writer.finish());
  const descriptor: CursorTrajectoryDescriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: identity.trajectoryId,
    state: 'complete',
    finalized: true,
    ...writer.summary(),
  };
  const head: RecordingCursorTrajectoryHead = {
    ...identity,
    ...writer.summary(),
    sourceRecordingId: identity.recordingId,
    writerGeneration: 'generation',
    revision: 1,
    width: 100,
    height: 100,
    retired: false,
    finalized: true,
    state: 'complete',
    activeSegment: segment,
    lastObservationSeq: null,
    lastSegmentId: 0,
    lastTimeUs: 2000000,
  };
  let initial: CursorTrajectorySegment | null = null;
  const rows = packed.map((block) => {
    const row = {
      ...identity,
      sequence: block.entry.sequence,
      startTimeUs: block.entry.startTimeUs,
      entry: block.entry,
      initialSegment: initial,
      bytes: block.bytes,
    };
    const decoded = decodeCursorTrajectoryBlock(block.bytes, initial);
    if (!decoded) throw new Error('Invalid packed fixture.');
    for (const record of decoded.records) {
      if (record.kind === 'segment') initial = record;
      if (record.kind === 'boundary' || record.kind === 'gap') initial = null;
    }
    return row;
  });
  const readWindow = vi.fn(async (_identity: typeof identity, time: number) => {
    const current = Math.max(
      0,
      rows.findLastIndex((row) => row.startTimeUs <= time)
    );
    return {
      head,
      blocks: rows.slice(Math.max(0, current - 1), current + 2),
      fromTimeUs: rows[current]?.startTimeUs ?? 0,
      toTimeUs: rows[current + 1]?.startTimeUs ?? null,
    };
  });
  const reader = createRecordingCursorTrajectoryReader({ getHead: async () => head, readWindow });
  const read = vi.fn<ReadCursorTrajectoryWindow>((...args) => reader.read(...args));
  const project = createVideoProjectFromRecording({
    recordingId: identity.recordingId,
    filename: 'capture.webm',
    width: 100,
    height: 100,
    duration: 10,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO');
  if (!clip || clip.type !== 'VIDEO') throw new Error('Missing source.');
  clip.sourceInstanceId = 'instance';
  project.cursorTrack = {
    captureMode: 'separate',
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [],
    sourceObservations: [
      { ...identity, sourceInstanceId: 'instance', samples: [], trajectory: descriptor },
    ],
  };
  const region = {
    ...createVideoProjectMotionRegion(project, 0),
    startTime: 0,
    duration: 3,
    sourceBinding: {
      clipId: clip.id,
      coordinateSpace: 'source-window' as const,
      sourceStart: 0,
      sourceEnd: 3,
      animation: { start: 0, end: 3, duration: 3 },
    },
  };
  return { project, clip, region, read, reader, readWindow };
}

it('uses the real archived midpoint for Result geometry without hydrating the authoring project', async () => {
  const archive = archiveFixture();
  const following = { ...archive.region, focusMode: VideoMotionFocusMode.CURSOR, scale: 2 };
  archive.project.motionRegions = [following];
  const before = JSON.stringify(archive.project);
  const prepare = vi.fn((source: typeof project, time: number) =>
    prepareCursorTrajectoryProject(source, time, archive.read)
  );
  const prepareCamera = async (source: typeof project) => {
    const { prepareCameraCursorTrajectoryProject } =
      await import('../../../../../features/video/project/cursor-trajectory/project-window');
    const { compileProjectCameraBundle } =
      await import('../../../../../features/video/composition/motion/project-camera-preparation');
    const { attachPreparedProjectCamera } =
      await import('../../../../../features/video/composition/motion/prepared-project-camera');
    const scratch = await prepareCameraCursorTrajectoryProject(source, archive.read);
    return attachPreparedProjectCamera(source, compileProjectCameraBundle(scratch));
  };
  mocks.trajectory.mockReturnValue({ prepare, prepareCamera, clear: () => archive.reader.clear() });
  await render(false, archive.project, following);
  expect(prepare).toHaveBeenCalledWith(archive.project, 1.5);
  const prepared = await prepareCamera(archive.project);
  const expected = resolveVideoCompositionCamera({
    project: prepared,
    currentTime: 1.5,
    actions: [],
    cursorSample: null,
  });
  const unprepared = resolveVideoCompositionCamera({
    project: archive.project,
    currentTime: 1.5,
    actions: [],
    cursorSample: null,
  });
  expect(expected.focusPoint).not.toEqual(unprepared.focusPoint);
  await admit();
  await ready(pending.length - 1);
  act(() => host.querySelectorAll('button')[1]!.click());
  await admit();
  expect(pending.at(-1)?.camera).toEqual(
    expect.objectContaining({
      viewportX: expected.viewportX,
      viewportY: expected.viewportY,
      viewportWidth: expected.viewportWidth,
      viewportHeight: expected.viewportHeight,
    })
  );
  expect(mocks.create.mock.lastCall?.[0].project).not.toBe(archive.project);
  expect(JSON.stringify(archive.project)).toBe(before);
  expect(archive.project.cursorTrack?.samples).toEqual([]);
  expect(archive.project.cursorTrack?.sourceObservations?.[0]?.samples).toEqual([]);
  expect(commit).not.toHaveBeenCalled();
  expect(commitArea).not.toHaveBeenCalled();
});

it('switches inspector renderers and rejects the obsolete completed frame', async () => {
  const show = async (renderer: 'gpu' | 'legacy') => {
    act(() =>
      root.render(
        <WorkspacePreviewContext.Provider
          value={{
            sourceViewerActive: false,
            setSourceViewerActive: vi.fn(),
            resetPaneHeight: vi.fn(),
            handleVerticalResizeKeyDown: vi.fn(),
            handleStartVerticalResize: vi.fn(),
            paneHeight: null,
            workspaceSplitRef: { current: null },
            preferences: {
              preferences: { ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES, renderer },
              retrySave: vi.fn(),
              saveFailed: false,
              updatePreferences: vi.fn(),
            },
          }}
        >
          <FramingPreviewSurface
            project={project}
            region={region}
            assetUrls={assetUrls}
            onCommit={commit}
            onCommitArea={commitArea}
          />
        </WorkspacePreviewContext.Provider>
      )
    );
    await admit();
  };
  await show('gpu');
  expect(mocks.create.mock.lastCall?.[0].previewRenderer).toBe('gpu');
  await show('legacy');
  expect(mocks.create).toHaveBeenCalledTimes(2);
  expect(mocks.create.mock.lastCall?.[0].previewRenderer).toBe('legacy');
  expect(pending[0]!.signal.aborted).toBe(true);
  await ready(0);
  expect(draw).not.toHaveBeenCalled();
  await ready(1);
  expect(draw).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(false);
  expect(commit).not.toHaveBeenCalled();
  expect(commitArea).not.toHaveBeenCalled();
});

it('publishes inspector GPU outputs without2D copy or main-stage marker contamination', async () => {
  const main = document.createElement('canvas');
  main.setAttribute('data-preview-stage-canvas', '');
  document.body.append(main);
  await render();
  expect(typeof pending[0]!.factory).toBe('function');
  const renderer = {
    allocatedBytes: 0,
    render: vi.fn(),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas: HTMLCanvasElement) => ({
      canvas,
      present: vi.fn(async () => {}),
      dispose: vi.fn(),
    })),
  };
  const target = pending[0]!.factory!({ width: 480, height: 360 }, renderer),
    release = vi.fn(() => target.release());
  await act(async () => pending[0]!.resolve(target.canvas, { canvas: target.canvas, release }));
  expect(draw).not.toHaveBeenCalled();
  expect(button().disabled).toBe(false);
  expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(target.canvas);
  expect(document.querySelectorAll('[data-preview-stage-canvas]')).toHaveLength(1);
  expect(document.querySelector('[data-preview-stage-canvas]')).toBe(main);
  expect(getComputedStyle(target.canvas).pointerEvents).toBe('none');
  expect(release).not.toHaveBeenCalled();
  act(() => root.unmount());
  expect(release).toHaveBeenCalledTimes(1);
  main.remove();
  root = createRoot(host);
});
it('waits for the obsolete GPU transaction and release before admitting the next generation', async () => {
  await render();
  expect(typeof pending[0]!.factory).toBe('function');
  const renderer = {
    allocatedBytes: 0,
    render: vi.fn(),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas: HTMLCanvasElement) => ({
      canvas,
      present: vi.fn(async () => {}),
      dispose: vi.fn(),
    })),
  };
  const old = pending[0]!.factory!({ width: 480, height: 360 }, renderer),
    release = vi.fn(() => old.release());
  await render(false, { ...project, backgroundColor: '#222' });
  expect(pending).toHaveLength(1);
  expect(pending[0]!.signal.aborted).toBe(true);
  await act(async () => pending[0]!.resolve(old.canvas, { canvas: old.canvas, release }));
  expect(release).toHaveBeenCalledTimes(1);
  expect(draw).not.toHaveBeenCalled();
  await admit();
  expect(pending).toHaveLength(2);
  expect(pending[0]!.dispose).toHaveBeenCalledTimes(1);
  await ready(1);
});

function gpuResult(index: number) {
  const renderer = {
    allocatedBytes: 0,
    render: vi.fn(),
    dispose: vi.fn(),
    createSurface: vi.fn((canvas: HTMLCanvasElement) => ({
      canvas,
      present: vi.fn(async () => {}),
      dispose: vi.fn(),
    })),
  };
  const target = pending[index]!.factory!({ width: 480, height: 360 }, renderer);
  const release = vi.fn(() => target.release());
  return { canvas: target.canvas, release };
}
it('retains an accepted GPU front through failed replacement and retry until a new frame commits', async () => {
  await render();
  const first = gpuResult(0);
  await act(async () => pending[0]!.resolve(first.canvas, first));
  await render(false, project, region, { source: 'blob:new' });
  expect(first.release).not.toHaveBeenCalled();
  expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(first.canvas);
  await act(async () => pending[1]!.reject(new Error('replacement')));
  const retry = Array.from(host.querySelectorAll('button')).find((node) =>
    node.textContent?.includes(translate('common.actions.retry'))
  )!;
  act(() => retry.click());
  await admit();
  expect(first.release).not.toHaveBeenCalled();
  const next = gpuResult(2);
  await act(async () => pending[2]!.resolve(next.canvas, next));
  expect(first.release).toHaveBeenCalledTimes(1);
  expect(next.release).not.toHaveBeenCalled();
  expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(next.canvas);
  expect(draw).not.toHaveBeenCalled();
});
it('releases superseded GPU camera results before admitting the latest request', async () => {
  await render(false, project, { ...region, scale: 0.5 });
  const obsolete = gpuResult(0);
  await render(false, project, { ...region, scale: 0.75 });
  await act(async () => pending[0]!.resolve(obsolete.canvas, obsolete));
  expect(obsolete.release).toHaveBeenCalledTimes(1);
  expect(draw).not.toHaveBeenCalled();
  await admit();
  expect(pending).toHaveLength(2);
  const next = gpuResult(1);
  await act(async () => pending[1]!.resolve(next.canvas, next));
  expect(next.release).not.toHaveBeenCalled();
});
it('releases an output rejected by publication without replacing its accepted front', async () => {
  const create = inspectorPresentation.createPreviewPresentationSession;
  let owner: ReturnType<typeof create> | undefined;
  vi.spyOn(inspectorPresentation, 'createPreviewPresentationSession').mockImplementation(
    (options) => {
      owner = create(options);
      return owner;
    }
  );
  await render(false, project, { ...region, scale: 0.5 });
  const first = gpuResult(0);
  await act(async () => pending[0]!.resolve(first.canvas, first));
  vi.spyOn(owner!, 'publish').mockImplementationOnce(() => {
    throw new Error('publication');
  });
  await render(false, project, { ...region, scale: 0.75 });
  const rejected = gpuResult(1);
  await act(async () => pending[1]!.resolve(rejected.canvas, rejected));
  expect(rejected.release).toHaveBeenCalledTimes(1);
  expect(first.release).not.toHaveBeenCalled();
  expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(first.canvas);
});
it('aborts before UI-session disposal and releases a late GPU result after unmount', async () => {
  const create = inspectorPresentation.createPreviewPresentationSession;
  vi.spyOn(inspectorPresentation, 'createPreviewPresentationSession').mockImplementation(
    (options) => {
      const owner = create(options),
        dispose = owner.dispose;
      vi.spyOn(owner, 'dispose').mockImplementation(() => {
        expect(pending[0]!.signal.aborted).toBe(true);
        dispose();
      });
      return owner;
    }
  );
  await render();
  const late = gpuResult(0);
  act(() => root.unmount());
  root = createRoot(host);
  expect(pending[0]!.signal.aborted).toBe(true);
  expect(late.release).not.toHaveBeenCalled();
  await act(async () => pending[0]!.resolve(late.canvas, late));
  expect(late.release).toHaveBeenCalledTimes(1);
  expect(pending[0]!.dispose).toHaveBeenCalledTimes(1);
});

it('copies a CPU fallback before replacing the held GPU front', async () => {
  await render();
  const first = gpuResult(0);
  await act(async () => pending[0]!.resolve(first.canvas, first));
  await render(false, project, region, { source: 'blob:cpu-fallback' });
  draw.mockImplementationOnce(() => {
    expect(first.release).not.toHaveBeenCalled();
    expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(first.canvas);
  });
  await ready(1);
  expect(draw).toHaveBeenCalledTimes(1);
  expect(first.release).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[data-preview-inspector-canvas]')).toBe(host.querySelector('canvas'));
});

it('keeps inspector controls mounted and rejects old-source replay while camera preparation waits', async () => {
  const first = archiveFixture(),
    second = archiveFixture();
  const firstRegion = { ...first.region, focusMode: VideoMotionFocusMode.CURSOR };
  const secondRegion = { ...second.region, focusMode: VideoMotionFocusMode.CURSOR };
  first.project.motionRegions = [firstRegion];
  second.project.motionRegions = [secondRegion];
  const oldCamera = Promise.withResolvers<typeof project>(),
    nextCamera = Promise.withResolvers<typeof project>();
  const prepareCamera = vi
    .fn()
    .mockReturnValueOnce(oldCamera.promise)
    .mockReturnValueOnce(nextCamera.promise);
  const prepare = vi.fn((source: typeof project, time: number) =>
    prepareCursorTrajectoryProject(
      source,
      time,
      source === first.project ? first.read : second.read
    )
  );
  mocks.trajectory.mockReturnValue({ prepare, prepareCamera, clear: vi.fn() });
  await render(false, first.project, firstRegion);
  expect(button()).not.toBeNull();
  expect(button().disabled).toBe(true);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(pending).toHaveLength(0);
  await render(false, second.project, secondRegion);
  expect(prepareCamera.mock.calls[0]![2].aborted).toBe(true);
  const { prepareCameraCursorTrajectoryProject } =
    await import('../../../../../features/video/project/cursor-trajectory/project-window');
  const { compileProjectCameraBundle } =
    await import('../../../../../features/video/composition/motion/project-camera-preparation');
  const { attachPreparedProjectCamera } =
    await import('../../../../../features/video/composition/motion/prepared-project-camera');
  const oldPrepared = attachPreparedProjectCamera(
    first.project,
    compileProjectCameraBundle(
      await prepareCameraCursorTrajectoryProject(first.project, first.read)
    )
  );
  await act(async () => oldCamera.resolve(oldPrepared));
  await admit();
  expect(pending).toHaveLength(0);
  const nextPrepared = attachPreparedProjectCamera(
    second.project,
    compileProjectCameraBundle(
      await prepareCameraCursorTrajectoryProject(second.project, second.read)
    )
  );
  await act(async () => nextCamera.resolve(nextPrepared));
  await admit();
  expect(pending).toHaveLength(1);
  await ready(0);
  expect(button().disabled).toBe(false);
  expect(commit).not.toHaveBeenCalled();
});

it('uses the existing inspector Retry control after camera preparation fails', async () => {
  const archive = archiveFixture();
  const following = { ...archive.region, focusMode: VideoMotionFocusMode.CURSOR };
  archive.project.motionRegions = [following];
  const { prepareCameraCursorTrajectoryProject } =
    await import('../../../../../features/video/project/cursor-trajectory/project-window');
  const { compileProjectCameraBundle } =
    await import('../../../../../features/video/composition/motion/project-camera-preparation');
  const { attachPreparedProjectCamera } =
    await import('../../../../../features/video/composition/motion/prepared-project-camera');
  const cameraProject = attachPreparedProjectCamera(
    archive.project,
    compileProjectCameraBundle(
      await prepareCameraCursorTrajectoryProject(archive.project, archive.read)
    )
  );
  const prepareCamera = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue(cameraProject);
  mocks.trajectory.mockReturnValue({
    prepareCamera,
    prepare: (source: typeof project, time: number) =>
      prepareCursorTrajectoryProject(source, time, archive.read),
    clear: vi.fn(),
  });
  await render(false, archive.project, following);
  expect(pending).toHaveLength(0);
  const retry = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === translate('common.actions.retry')
  );
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  await admit();
  expect(prepareCamera).toHaveBeenCalledTimes(2);
  expect(pending).toHaveLength(1);
  await ready(0);
  expect(button().disabled).toBe(false);
});

it('keeps one source materializer across pending camera edits and discards the obsolete completed pose', async () => {
  const archive = archiveFixture();
  const following = { ...archive.region, focusMode: VideoMotionFocusMode.CURSOR };
  archive.project.motionRegions = [following];
  const { prepareCameraCursorTrajectoryProject } =
    await import('../../../../../features/video/project/cursor-trajectory/project-window');
  const { compileProjectCameraBundle } =
    await import('../../../../../features/video/composition/motion/project-camera-preparation');
  const { attachPreparedProjectCamera } =
    await import('../../../../../features/video/composition/motion/prepared-project-camera');
  const prepared = attachPreparedProjectCamera(
    archive.project,
    compileProjectCameraBundle(
      await prepareCameraCursorTrajectoryProject(archive.project, archive.read)
    )
  );
  const gate = Promise.withResolvers<typeof project>();
  const prepareCamera = vi.fn().mockResolvedValueOnce(prepared).mockReturnValueOnce(gate.promise);
  mocks.trajectory.mockReturnValue({
    prepareCamera,
    prepare: (source: typeof project, time: number) =>
      prepareCursorTrajectoryProject(source, time, archive.read),
    clear: vi.fn(),
  });
  await render(false, archive.project, following);
  await admit();
  expect(pending).toHaveLength(1);
  expect(mocks.create).toHaveBeenCalledOnce();
  const materializer = mocks.create.mock.results[0]!.value;
  const editedRegion = { ...following, scale: 1.7 };
  const editedProject = { ...archive.project, motionRegions: [editedRegion] };
  await render(false, editedProject, editedRegion);
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(materializer.dispose).not.toHaveBeenCalled();
  await ready(0);
  expect(draw).not.toHaveBeenCalled();
  const edited = attachPreparedProjectCamera(
    editedProject,
    compileProjectCameraBundle(
      await prepareCameraCursorTrajectoryProject(editedProject, archive.read)
    )
  );
  await act(async () => gate.resolve(edited));
  await admit();
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(pending).toHaveLength(2);
  await ready(1);
  expect(draw).toHaveBeenCalledOnce();
  expect(button().disabled).toBe(false);
  expect(materializer.dispose).not.toHaveBeenCalled();
});

it('keeps source filters in the Native inspector materializer and replaces it on a filter-only edit', async () => {
  const base = createVideoProjectFromRecording({
    recordingId: 'filtered-inspector',
    filename: 'source.webm',
    width: 800,
    height: 600,
    duration: 3,
    mimeType: 'video/webm',
    size: 1,
    hasAudio: false,
  });
  const color = createSourceImageFilter('color', 'color');
  if (color.kind !== 'color') throw new Error('Expected color');
  color.parameters.brightness = 2;
  const first = applyVideoProjectMutationPatch(base, {
    clips: base.clips.map((clip) =>
      clip.type === 'VIDEO' ? { ...clip, sourceFilters: { version: 1, filters: [color] } } : clip
    ),
  });
  const motion = { ...createVideoProjectMotionRegion(first, 0), scale: 2 };
  await render(false, first, motion);
  await ready();
  expect(mocks.create).toHaveBeenCalledOnce();
  const firstMaterializer = mocks.create.mock.calls[0]![0];
  expect(
    firstMaterializer.project.clips.find(
      (clip: (typeof first.clips)[number]) => clip.type === 'VIDEO'
    ).sourceFilters
  ).toEqual({ version: 1, filters: [color] });
  const next = applyVideoProjectMutationPatch(first, {
    clips: first.clips.map((clip) =>
      clip.type === 'VIDEO'
        ? {
            ...clip,
            sourceFilters: {
              version: 1,
              filters: [{ ...color, parameters: { ...color.parameters, brightness: 0.5 } }],
            },
          }
        : clip
    ),
  });
  await render(false, next, motion);
  await ready(1);
  expect(mocks.create).toHaveBeenCalledTimes(2);
  expect(pending[0]!.dispose).toHaveBeenCalledOnce();
  const nextMaterializer = mocks.create.mock.calls[1]![0];
  expect(
    nextMaterializer.project.clips.find(
      (clip: (typeof next.clips)[number]) => clip.type === 'VIDEO'
    ).sourceFilters.filters[0].parameters.brightness
  ).toBe(0.5);
  expect(
    firstMaterializer.project.clips.find(
      (clip: (typeof first.clips)[number]) => clip.type === 'VIDEO'
    ).sourceFilters.filters[0].parameters.brightness
  ).toBe(2);
  expect(button().disabled).toBe(false);
});
