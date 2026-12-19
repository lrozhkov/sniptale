// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import { quickEditPlaneProjection } from '../../features/video/composition/motion/spatial-geometry';
import {
  DEFAULT_CAMERA_PERSPECTIVE,
  interpolateCameraSpatial,
} from '../../features/video/project/motion/spatial';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  ReviewClickPositionOverlay,
  projectReviewClickStagePoint,
  unprojectReviewClickStagePoint,
  visibleReviewClickHandles,
  type ReviewClickEditing,
  type ReviewClickStageGeometry,
} from './click-position-overlay';

vi.mock('../../platform/i18n', () => ({
  translate: (key: string) => key,
}));

let root: Root;
let host: HTMLDivElement;

function makeCue(overrides: Partial<ReviewClickCue> = {}): ReviewClickCue {
  return {
    id: 'click-1',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' },
    point: { x: 0.25, y: 0.5 },
    anchor: 1.0,
    start: 0.8,
    end: 1.5,
    ...overrides,
  };
}

function mockSvgBounds(svg: SVGSVGElement, width = 800, height = 450) {
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

function pointerEvent(
  type: string,
  init: {
    clientX?: number;
    clientY?: number;
    button?: number;
    pointerId?: number;
    altKey?: boolean;
  } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
    altKey: init.altKey ?? false,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  return event;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

it('round-trips video coordinates through crop, zoom, 3D homography, and split screen and clamps to sourceCrop', () => {
  const output = { width: 800, height: 450 };
  const video = { x: -120, y: -60, width: 1040, height: 585 };
  const sourceCrop = { x: 0.1, y: 0.2, width: 0.6, height: 0.5 };
  const spatial = interpolateCameraSpatial(
    null,
    {
      perspective: {
        ...DEFAULT_CAMERA_PERSPECTIVE,
        enabled: true,
        rotateX: 12,
        rotateY: -15,
        rotateZ: 4,
      },
    },
    1
  );
  const projection = quickEditPlaneProjection(
    { x: 100, y: 50, width: 600, height: 350 },
    { x: 100, y: 50, width: 600, height: 350 },
    spatial
  );
  const splitScreen: CameraScreenPanel = {
    x: 0,
    y: 0,
    width: 0.5,
    height: 1,
    clip: { x: 0, y: 0, width: 0.5, height: 1 },
  };
  const geometry: ReviewClickStageGeometry = {
    output,
    video,
    sourceCrop,
    projection,
    splitScreen,
  };
  const original = { x: 0.35, y: 0.45 };
  const projected = projectReviewClickStagePoint(original, geometry);
  expect(projected).not.toBeNull();
  const roundTripped = unprojectReviewClickStagePoint(projected!, geometry);
  expect(roundTripped).not.toBeNull();
  expect(roundTripped!.x).toBeCloseTo(original.x, 5);
  expect(roundTripped!.y).toBeCloseTo(original.y, 5);

  const outsideStage = projectReviewClickStagePoint({ x: 0, y: 1 }, geometry);
  expect(outsideStage).not.toBeNull();
  const clamped = unprojectReviewClickStagePoint(outsideStage!, geometry);
  expect(clamped).toEqual({ x: 0.1, y: 0.7 });
});

it('filters active point clicks, excludes gestures and invalid points, and deduplicates split slices', () => {
  const cues: ReviewClickCue[] = [
    makeCue({ id: 'a', start: 0.5, end: 1.5, point: { x: 0.2, y: 0.3 } }),
    makeCue({ id: 'a', start: 0.5, end: 1.5, point: { x: 0.2, y: 0.3 } }),
    makeCue({
      id: 'gesture',
      start: 0.5,
      end: 1.5,
      gesture: { path: [{ time: 1, x: 0.5, y: 0.5 }] },
    }),
    makeCue({
      id: 'off',
      start: 0.5,
      end: 1.5,
      settings: { ...REVIEW_CLICK_DEFAULT, effect: 'off' },
    }),
    makeCue({ id: 'outside', start: 2, end: 3 }),
    makeCue({ id: 'nan', start: 0.5, end: 1.5, point: { x: Number.NaN, y: 0.5 } }),
  ];
  expect(visibleReviewClickHandles(cues, 1.0)).toEqual([{ id: 'a', point: { x: 0.2, y: 0.3 } }]);
});

it('selects on click, previews drag with grab cursor, and commits once via beforeAction', async () => {
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const onPreviewPosition = vi.fn();
  const beforeAction = vi.fn((action: () => void) => action());
  const editing: ReviewClickEditing = {
    selectedId: null,
    magnetEnabled: false,
    beforeAction,
    onSelect,
    onMove,
  };
  const cue = makeCue({ id: 'authored-1', point: { x: 0.25, y: 0.5 } });

  await act(async () => {
    root.render(
      <ReviewClickPositionOverlay
        cues={[cue]}
        time={1.0}
        output={{ width: 800, height: 450 }}
        video={{ x: 0, y: 0, width: 800, height: 450 }}
        editing={editing}
        onPreviewPosition={onPreviewPosition}
      />
    );
  });

  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  expect(svg).not.toBeNull();
  mockSvgBounds(svg, 800, 450);
  const capture = vi.fn();
  const release = vi.fn();
  svg.setPointerCapture = capture;
  svg.hasPointerCapture = vi.fn(() => true);
  svg.releasePointerCapture = release;

  const handle = svg.querySelector('[data-click-handle="authored-1"]') as SVGGElement;
  expect(handle.getAttribute('data-selected')).toBe('false');
  expect(handle.classList.contains('cursor-grab')).toBe(true);

  // Simple click selects without mutating geometry.
  await act(async () => {
    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: 200, clientY: 225, pointerId: 3 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 200, clientY: 225, pointerId: 3 }));
  });
  expect(onSelect).toHaveBeenCalledWith('authored-1');
  expect(onPreviewPosition).toHaveBeenCalledWith('authored-1', null);
  expect(onMove).not.toHaveBeenCalled();
  expect(beforeAction).not.toHaveBeenCalled();

  // Drag updates live preview, switches to grabbing, and commits once on pointerup.
  onPreviewPosition.mockClear();
  await act(async () => {
    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: 200, clientY: 225, pointerId: 4 }));
  });
  expect(capture).toHaveBeenCalledWith(4);
  expect(handle.getAttribute('data-dragging')).toBe('true');
  expect(handle.classList.contains('cursor-grabbing')).toBe(true);

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 600, clientY: 360, pointerId: 4 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('authored-1', { x: 0.75, y: 0.8 });

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 600, clientY: 360, pointerId: 4 }));
  });
  expect(release).toHaveBeenCalledWith(4);
  expect(onPreviewPosition).toHaveBeenLastCalledWith('authored-1', null);
  expect(beforeAction).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledWith('authored-1', { x: 0.75, y: 0.8 });
});

it('cancels drag on Escape and pointercancel without committing', async () => {
  const onMove = vi.fn();
  const onPreviewPosition = vi.fn();
  const cue = makeCue({ id: 'recorded-1', point: { x: 0.3, y: 0.4 } });

  await act(async () => {
    root.render(
      <ReviewClickPositionOverlay
        cues={[cue]}
        time={1.0}
        output={{ width: 800, height: 400 }}
        video={{ x: 0, y: 0, width: 800, height: 400 }}
        editing={{ selectedId: 'recorded-1', magnetEnabled: false, onSelect: vi.fn(), onMove }}
        onPreviewPosition={onPreviewPosition}
      />
    );
  });

  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  mockSvgBounds(svg, 800, 400);
  const handle = svg.querySelector('[data-click-handle="recorded-1"]') as SVGGElement;
  expect(handle.getAttribute('data-selected')).toBe('true');

  // Escape cancels drag
  await act(async () => {
    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: 240, clientY: 160, pointerId: 1 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 400, clientY: 200, pointerId: 1 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('recorded-1', { x: 0.5, y: 0.5 });

  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('recorded-1', null);
  expect(handle.getAttribute('data-dragging')).toBe('false');
  expect(onMove).not.toHaveBeenCalled();

  // pointercancel cancels drag
  onPreviewPosition.mockClear();
  await act(async () => {
    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: 240, clientY: 160, pointerId: 2 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 480, clientY: 240, pointerId: 2 }));
    svg.dispatchEvent(pointerEvent('pointercancel', { pointerId: 2 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('recorded-1', null);
  expect(onMove).not.toHaveBeenCalled();
});

it('snaps with Alt inversion, respects disabled state, and ignores outside split clip', async () => {
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const onPreviewPosition = vi.fn();
  const cue = makeCue({ id: 'click-snap', point: { x: 0.25, y: 0.25 } });

  const renderOverlay = async (
    overrides: Partial<ReviewClickEditing> & { splitScreen?: CameraScreenPanel } = {}
  ) => {
    const { splitScreen, ...editingOverrides } = overrides;
    await act(async () => {
      root.render(
        <ReviewClickPositionOverlay
          cues={[cue]}
          time={1.0}
          output={{ width: 800, height: 400 }}
          video={{ x: 0, y: 0, width: 800, height: 400 }}
          splitScreen={splitScreen}
          editing={{
            selectedId: 'click-snap',
            magnetEnabled: true,
            onSelect,
            onMove,
            ...editingOverrides,
          }}
          onPreviewPosition={onPreviewPosition}
        />
      );
    });
  };

  await renderOverlay({ magnetEnabled: true });
  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  mockSvgBounds(svg, 800, 400);
  const handle = svg.querySelector('[data-click-handle="click-snap"]') as SVGGElement;

  // Magnet enabled snaps within 6px of center (400, 200) -> (0.5, 0.5)
  await act(async () => {
    handle.dispatchEvent(pointerEvent('pointerdown', { clientX: 200, clientY: 100, pointerId: 7 }));
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 403, clientY: 202, pointerId: 7 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', { x: 0.5, y: 0.5 });
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(2);

  // Alt temporarily disables magnet without mutating settings
  await act(async () => {
    svg.dispatchEvent(
      pointerEvent('pointermove', { clientX: 403, clientY: 202, pointerId: 7, altKey: true })
    );
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', { x: 403 / 800, y: 202 / 400 });
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointercancel', { pointerId: 7 }));
  });

  // Disabled / locked track allows selection but blocks drag and preview
  onSelect.mockClear();
  onMove.mockClear();
  onPreviewPosition.mockClear();
  await renderOverlay({ disabled: true });
  const lockedHandle = svg.querySelector('[data-click-handle="click-snap"]') as SVGGElement;
  expect(lockedHandle.classList.contains('cursor-grab')).toBe(false);
  await act(async () => {
    lockedHandle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 200, clientY: 100, pointerId: 8 })
    );
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 500, clientY: 200, pointerId: 8 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 500, clientY: 200, pointerId: 8 }));
  });
  expect(onSelect).toHaveBeenCalledWith('click-snap');
  expect(onPreviewPosition).not.toHaveBeenCalled();
  expect(onMove).not.toHaveBeenCalled();

  // Split-screen: pointer outside clipRect (webcam pane x > 400) is not intercepted
  onSelect.mockClear();
  const splitScreen: CameraScreenPanel = {
    x: 0,
    y: 0,
    width: 0.5,
    height: 1,
    clip: { x: 0, y: 0, width: 0.5, height: 1 },
  };
  await renderOverlay({ disabled: false, splitScreen });
  const splitHandle = svg.querySelector('[data-click-handle="click-snap"]') as SVGGElement;
  await act(async () => {
    splitHandle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 500, clientY: 100, pointerId: 9 })
    );
  });
  expect(onSelect).not.toHaveBeenCalled();
});

it('excludes out-of-crop and split-clipped peers from handles and snapping near crop boundaries', async () => {
  const output = { width: 800, height: 450 };
  const video = { x: 0, y: 0, width: 800, height: 450 };
  const sourceCrop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
  const windowClip = { x: 160, y: 90, width: 480, height: 270 };
  const visible = makeCue({ id: 'visible', point: { x: 0.5, y: 0.5 } });
  const offCropPeer = makeCue({ id: 'off-crop-peer', point: { x: 0.195, y: 0.5 } });
  const paddedGeometry: ReviewClickStageGeometry = { output, video, sourceCrop, windowClip };

  expect(visibleReviewClickHandles([visible, offCropPeer], 1.0, paddedGeometry)).toEqual([
    { id: 'visible', point: { x: 0.5, y: 0.5 } },
  ]);

  const onSelect = vi.fn();
  const onMove = vi.fn();
  const onPreviewPosition = vi.fn();
  await act(async () => {
    root.render(
      <ReviewClickPositionOverlay
        cues={[visible, offCropPeer]}
        time={1.0}
        output={output}
        video={video}
        sourceCrop={sourceCrop}
        windowClip={windowClip}
        editing={{ selectedId: 'visible', magnetEnabled: true, onSelect, onMove }}
        onPreviewPosition={onPreviewPosition}
      />
    );
  });

  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  mockSvgBounds(svg, 800, 450);
  expect(svg.querySelector('[data-click-handle="off-crop-peer"]')).toBeNull();
  const handle = svg.querySelector('[data-click-handle="visible"]') as SVGGElement;
  expect(handle).not.toBeNull();

  // Drag near left crop edge (x=160) and into padding (x=150): must snap/clamp to 0.2, never 0.195.
  await act(async () => {
    handle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 400, clientY: 225, pointerId: 10 })
    );
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 162, clientY: 225, pointerId: 10 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('visible', { x: 0.2, y: 0.5 });

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 150, clientY: 225, pointerId: 10 }));
    svg.dispatchEvent(pointerEvent('pointerup', { clientX: 150, clientY: 225, pointerId: 10 }));
  });
  expect(onMove).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledWith('visible', { x: 0.2, y: 0.5 });

  // 3D + shift split-screen: excludes both out-of-crop cues and cues behind the webcam pane.
  const spatial = interpolateCameraSpatial(
    null,
    {
      perspective: {
        ...DEFAULT_CAMERA_PERSPECTIVE,
        enabled: true,
        rotateX: 8,
        rotateY: -10,
        rotateZ: 0,
      },
    },
    1
  );
  const projection = quickEditPlaneProjection(windowClip, windowClip, spatial);
  const shiftSplit: CameraScreenPanel = {
    x: -0.1,
    y: 0,
    width: 1,
    height: 1,
    clip: { x: 0, y: 0, width: 0.5, height: 1 },
  };
  const behindWebcam = makeCue({ id: 'behind-webcam', point: { x: 0.78, y: 0.5 } });
  const visibleLeft = makeCue({ id: 'visible-left', point: { x: 0.4, y: 0.5 } });
  const split3dGeometry: ReviewClickStageGeometry = {
    output,
    video,
    sourceCrop,
    windowClip,
    projection,
    splitScreen: shiftSplit,
  };
  expect(
    visibleReviewClickHandles([visibleLeft, offCropPeer, behindWebcam], 1.0, split3dGeometry)
  ).toEqual([{ id: 'visible-left', point: { x: 0.4, y: 0.5 } }]);

  // Mounted 3D + shift split-screen drag from visible pane behind webcam pane clamps to visible boundary.
  const splitBeforeAction = vi.fn((action: () => void) => action());
  const splitOnMove = vi.fn();
  const splitOnPreview = vi.fn();
  await act(async () => {
    root.render(
      <ReviewClickPositionOverlay
        cues={[visibleLeft, offCropPeer, behindWebcam]}
        time={1.0}
        output={output}
        video={video}
        sourceCrop={sourceCrop}
        windowClip={windowClip}
        projection={projection}
        splitScreen={shiftSplit}
        editing={{
          selectedId: 'visible-left',
          magnetEnabled: true,
          beforeAction: splitBeforeAction,
          onSelect: vi.fn(),
          onMove: splitOnMove,
        }}
        onPreviewPosition={splitOnPreview}
      />
    );
  });

  const splitSvg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  mockSvgBounds(splitSvg, 800, 450);
  expect(splitSvg.querySelector('[data-click-handle="off-crop-peer"]')).toBeNull();
  expect(splitSvg.querySelector('[data-click-handle="behind-webcam"]')).toBeNull();
  const visibleHandle = splitSvg.querySelector('[data-click-handle="visible-left"]') as SVGGElement;
  expect(visibleHandle).not.toBeNull();

  const startStage = projectReviewClickStagePoint(visibleLeft.point, split3dGeometry)!;
  const hiddenStage = projectReviewClickStagePoint(behindWebcam.point, split3dGeometry)!;
  expect(startStage.x).toBeLessThan(400);
  expect(hiddenStage.x).toBeGreaterThan(400);

  await act(async () => {
    visibleHandle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: startStage.x, clientY: startStage.y, pointerId: 11 })
    );
    splitSvg.dispatchEvent(
      pointerEvent('pointermove', { clientX: hiddenStage.x, clientY: hiddenStage.y, pointerId: 11 })
    );
  });
  const previewedPoint = splitOnPreview.mock.lastCall?.[1] as { x: number; y: number } | null;
  expect(previewedPoint).not.toBeNull();
  const previewedStage = projectReviewClickStagePoint(previewedPoint!, split3dGeometry)!;
  expect(previewedStage.x).toBeLessThanOrEqual(400 + 1e-4);
  expect(
    visibleReviewClickHandles([{ ...visibleLeft, point: previewedPoint! }], 1.0, split3dGeometry)
  ).toHaveLength(1);

  await act(async () => {
    splitSvg.dispatchEvent(
      pointerEvent('pointerup', { clientX: hiddenStage.x, clientY: hiddenStage.y, pointerId: 11 })
    );
  });
  expect(splitBeforeAction).toHaveBeenCalledOnce();
  expect(splitOnMove).toHaveBeenCalledOnce();
  const [, committedPoint] = splitOnMove.mock.calls[0] as [string, { x: number; y: number }];
  expect(committedPoint.x).toBeGreaterThan(visibleLeft.point.x);
  expect(committedPoint.x).toBeLessThan(behindWebcam.point.x);
  const committedStage = projectReviewClickStagePoint(committedPoint, split3dGeometry)!;
  expect(committedStage.x).toBeGreaterThanOrEqual(-1e-4);
  expect(committedStage.x).toBeLessThanOrEqual(400 + 1e-4);
  expect(
    visibleReviewClickHandles([{ ...visibleLeft, point: committedPoint }], 1.0, split3dGeometry)
  ).toEqual([{ id: 'visible-left', point: committedPoint }]);
});

it('re-evaluates stationary Alt and final pointerup for both magnet settings after drag intent', async () => {
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const onPreviewPosition = vi.fn();
  const beforeAction = vi.fn((action: () => void) => action());
  const cue = makeCue({ id: 'click-snap', point: { x: 0.25, y: 0.25 } });
  const snappedCenter = { x: 0.5, y: 0.5 };
  const rawDragged = { x: 403 / 800, y: 202 / 400 };

  const renderOverlay = async (magnetEnabled: boolean) => {
    await act(async () => {
      root.render(
        <ReviewClickPositionOverlay
          cues={[cue]}
          time={1.0}
          output={{ width: 800, height: 400 }}
          video={{ x: 0, y: 0, width: 800, height: 400 }}
          editing={{
            selectedId: 'click-snap',
            magnetEnabled,
            beforeAction,
            onSelect,
            onMove,
          }}
          onPreviewPosition={onPreviewPosition}
        />
      );
    });
  };

  // With the magnet enabled, Alt disables snap. Releasing without keyup must restore snap.
  await renderOverlay(true);
  const svg = host.querySelector(
    'svg[data-ui="gallery.videoReview.clickPositionOverlay"]'
  ) as SVGSVGElement;
  mockSvgBounds(svg, 800, 400);
  const handle = svg.querySelector('[data-click-handle="click-snap"]') as SVGGElement;

  await act(async () => {
    handle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 200, clientY: 100, pointerId: 21 })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).not.toHaveBeenCalled();
  expect(beforeAction).not.toHaveBeenCalled();
  expect(onMove).not.toHaveBeenCalled();
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 403, clientY: 202, pointerId: 21 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', snappedCenter);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(2);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', rawDragged);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', snappedCenter);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(2);

  // Hold Alt, then release pointer with altKey=false without a preceding keyup event.
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', rawDragged);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 403, clientY: 202, pointerId: 21, altKey: false })
    );
  });
  expect(beforeAction).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledWith('click-snap', snappedCenter);
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', null);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  // With the magnet disabled, Alt enables snap. Releasing without keyup must restore the raw position.
  onMove.mockClear();
  beforeAction.mockClear();
  onPreviewPosition.mockClear();
  await renderOverlay(false);

  await act(async () => {
    handle.dispatchEvent(
      pointerEvent('pointerdown', { clientX: 200, clientY: 100, pointerId: 22 })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).not.toHaveBeenCalled();
  expect(beforeAction).not.toHaveBeenCalled();
  expect(onMove).not.toHaveBeenCalled();
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    svg.dispatchEvent(pointerEvent('pointermove', { clientX: 403, clientY: 202, pointerId: 22 }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', rawDragged);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', snappedCenter);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(2);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', rawDragged);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);

  // Hold Alt, then release pointer with altKey=false without a preceding keyup event.
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', bubbles: true }));
  });
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', snappedCenter);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(2);

  await act(async () => {
    svg.dispatchEvent(
      pointerEvent('pointerup', { clientX: 403, clientY: 202, pointerId: 22, altKey: false })
    );
  });
  expect(beforeAction).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledOnce();
  expect(onMove).toHaveBeenCalledWith('click-snap', rawDragged);
  expect(onPreviewPosition).toHaveBeenLastCalledWith('click-snap', null);
  expect(svg.querySelectorAll('[data-click-magnet-guide="true"]').length).toBe(0);
});
