// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import {
  VideoProjectShapeType,
  type VideoProjectClip,
} from '../../../../features/video/project/types';
import type { PreviewStageRootSurfaceProps } from './types';
import { PreviewStageRootSurface } from './root';
import { createPreviewStageCameraReceiptOwner } from '../runtime/presentation';
import { createActionPointPlacementMode } from '../../../project/selection/placement';
import { createPreviewEffectRuntimeFeedbackTestStub } from '../scene/test-support';
import { createVideoPreviewExactFrameCache } from '../../cache/exact-frame-cache';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  root?.unmount();
  container?.remove();
  root = null;
  container = null;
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

function createProps(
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
    cachedVideo: null,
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
    previewCacheBypass: false,
    previewExactFrameCache: createVideoPreviewExactFrameCache(1024),
    previewMode: 'live',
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

function pointerEvent(type: string, clientX: number, clientY: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

function renderRoot(props: PreviewStageRootSurfaceProps) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<PreviewStageRootSurface {...props} />);
  });
  const stage = container.querySelector<HTMLDivElement>('[data-ui="video.preview.stage.root"]');
  vi.spyOn(stage!, 'getBoundingClientRect').mockReturnValue({
    bottom: 200,
    height: 200,
    left: 0,
    right: 400,
    top: 0,
    width: 400,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  return stage!;
}

it('prioritizes active insert tools over existing preview overlays', () => {
  const beginInteraction = vi.fn();
  const props = createProps({
    beginInteraction,
    selectionOverlay: () => (
      <button
        data-ui="video.preview.existing-overlay"
        onPointerDown={(event) => beginInteraction(event, {} as VideoProjectClip, 'move')}
      />
    ),
  });
  const stage = renderRoot(props);
  act(() => stage.focus());
  const overlay = container?.querySelector<HTMLButtonElement>(
    '[data-ui="video.preview.existing-overlay"]'
  );
  expect(overlay).not.toBeNull();

  act(() => {
    overlay?.dispatchEvent(pointerEvent('pointerdown', 200, 100));
    stage.dispatchEvent(pointerEvent('pointerup', 220, 120));
  });

  expect(beginInteraction).not.toHaveBeenCalled();
  expect(props.onAddShapeOverlay).toHaveBeenCalledWith(VideoProjectShapeType.RECTANGLE);
});

it('shows insertion intent on the canvas only while an annotation tool is armed', () => {
  const props = createProps();
  const stage = renderRoot(props);

  expect(stage.className).toContain('cursor-crosshair');

  const idleStage = renderRoot({ ...props, activeInsertKind: null });
  expect(idleStage.className).toContain('cursor-default');
  expect(idleStage.className).not.toContain('cursor-crosshair');
});

it('drops pending video insert sessions when active insert is cleared externally', () => {
  const props = createProps();
  const stage = renderRoot(props);

  act(() => {
    stage.dispatchEvent(pointerEvent('pointerdown', 20, 10));
    stage.dispatchEvent(pointerEvent('pointermove', 220, 110));
  });
  expect(
    container?.querySelector('[data-ui="video-editor.preview.insert-preview"]')
  ).not.toBeNull();

  renderRoot({ ...props, activeInsertKind: null });
  expect(container?.querySelector('[data-ui="video-editor.preview.insert-preview"]')).toBeNull();

  act(() => {
    stage.dispatchEvent(pointerEvent('pointerup', 220, 110));
  });
  expect(props.onAddShapeOverlay).not.toHaveBeenCalled();
  expect(props.onUpdateClipTransform).not.toHaveBeenCalled();
});

it('cancels pending video insert sessions when Escape is pressed', () => {
  const props = createProps();
  const stage = renderRoot(props);

  act(() => {
    stage.dispatchEvent(pointerEvent('pointerdown', 20, 10));
    stage.dispatchEvent(pointerEvent('pointermove', 220, 110));
  });
  expect(
    container?.querySelector('[data-ui="video-editor.preview.insert-preview"]')
  ).not.toBeNull();

  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Escape',
  });
  const preventDefault = vi.spyOn(event, 'preventDefault');
  const stopPropagation = vi.spyOn(event, 'stopPropagation');

  act(() => {
    stage.dispatchEvent(event);
  });

  expect(props.onClearActiveInsertKind).toHaveBeenCalledTimes(1);
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(stopPropagation).toHaveBeenCalledOnce();
  expect(container?.querySelector('[data-ui="video-editor.preview.insert-preview"]')).toBeNull();

  act(() => {
    stage.dispatchEvent(pointerEvent('pointerup', 220, 110));
  });
  expect(props.onAddShapeOverlay).not.toHaveBeenCalled();
  expect(props.onUpdateClipTransform).not.toHaveBeenCalled();
});

it('keeps the media canvas mounted but blocks editing until the paused camera is current', () => {
  const props = createProps({
    cameraInteractionEnabled: false,
    selectionOverlay: () => <button data-ui="test.pending-selection" />,
    targetOverlay: () => <button data-ui="test.pending-target" />,
  });
  const stage = renderRoot(props);
  act(() => stage.focus());
  expect(container!.querySelector('[data-preview-stage-canvas]')).not.toBeNull();
  expect(container!.querySelector('[data-ui="test.pending-selection"]')).toBeNull();
  expect(container!.querySelector('[data-ui="test.pending-target"]')).toBeNull();
  act(() => {
    stage.dispatchEvent(pointerEvent('pointerdown', 20, 10));
    stage.dispatchEvent(pointerEvent('pointermove', 220, 110));
    stage.dispatchEvent(pointerEvent('pointerup', 220, 110));
  });
  expect(props.onAddShapeOverlay).not.toHaveBeenCalled();
  expect(props.beginInteraction).not.toHaveBeenCalled();
  expect(props.onClearActiveInsertKind).not.toHaveBeenCalled();
  renderRoot({ ...props, cameraInteractionEnabled: true });
  act(() => {
    stage.dispatchEvent(pointerEvent('pointerdown', 20, 10));
    stage.dispatchEvent(pointerEvent('pointermove', 220, 110));
    stage.dispatchEvent(pointerEvent('pointerup', 220, 110));
  });
  expect(props.onAddShapeOverlay).toHaveBeenCalledOnce();
});

it('preserves an active insertion when its own editor snapshot changes', () => {
  const props = createProps({ cameraInteractionEnabled: true });
  const stage = renderRoot(props);
  act(() => stage.dispatchEvent(pointerEvent('pointerdown', 20, 10)));
  renderRoot({ ...props, project: { ...props.project, updatedAt: props.project.updatedAt + 1 } });
  act(() => {
    stage.dispatchEvent(pointerEvent('pointermove', 220, 110));
    stage.dispatchEvent(pointerEvent('pointerup', 220, 110));
  });
  expect(props.onAddShapeOverlay).toHaveBeenCalledOnce();
  expect(props.onUpdateClipTransform).toHaveBeenCalledOnce();
});

it('places a point at the latest accepted camera geometry without rerendering the stage', () => {
  const owner = createPreviewStageCameraReceiptOwner();
  const latest = {
    ...createCamera(),
    scale: 2,
    viewportX: 50,
    viewportY: 25,
    viewportWidth: 100,
    viewportHeight: 50,
  };
  const place = (props: PreviewStageRootSurfaceProps) => {
    props.project.actionEvents = [
      {
        id: 'action',
        anchor: { kind: 'project', time: 0 },
        kind: 'CLICK',
        label: 'Click',
        data: {},
        point: null,
      },
    ];
    const stage = renderRoot({
      ...props,
      activeInsertKind: null,
      placementMode: createActionPointPlacementMode('action', null),
    });
    act(() => stage.dispatchEvent(pointerEvent('pointerdown', 40, 20)));
    expect(props.onUpdateActionEventDetails).toHaveBeenCalledOnce();
    return vi.mocked(props.onUpdateActionEventDetails).mock.lastCall;
  };
  const baseline = place(createProps());
  const expected = place(createProps({ camera: latest }));
  expect(expected).not.toEqual(baseline);
  const props = createProps({ isPlaying: true, cameraAccess: owner });
  owner.publish({ project: props.project, camera: latest, time: 1 });
  expect(place(props)).toEqual(expected);
});
