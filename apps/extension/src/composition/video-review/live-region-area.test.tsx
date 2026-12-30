// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, vi, expect } from 'vitest';
import {
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import { cameraSplitPanels } from '../../features/video/project/camera/split';
import { quickEditProjectionCss } from '../../features/video/composition/motion/spatial-geometry';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationSplitScreenTransform,
} from './annotation-effects-geometry';
import type { ReviewAnnotationEditing } from './annotation-effects-overlay';
import { LiveRegionArea, resizeLiveArea } from './live-region-area';
it('moves the sample on its curve independently of the destination and releases handles at the end', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const size = { x: 350, y: 0, width: 640, height: 360 };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
  })!;
  let clip = editRectangleKeys(createReviewRectangle(1, 4, 0, true), [
    { at: 0, property: 'sourceX', value: 0.15 },
  ]);
  const host = document.createElement('div'),
    root = createRoot(host);
  const changeShape: ReviewAnnotationEditing['editor']['changeShape'] = (_, edit) => {
    clip = edit(structuredClone(clip));
    return Promise.resolve(true);
  };
  let source = true;
  const render = (time: number) => {
    const binding = {
      editor: { previewLane: { enabled: true, shapeClips: [clip] }, changeShape },
      liveView: {
        source,
      },
      selectedId: clip.id,
      segments: [],
      time,
    } as unknown as ReviewAnnotationEditing;
    act(() => root.render(<LiveRegionArea binding={binding} geometry={geometry} size={size} />));
  };
  const move = () =>
    act(() => {
      host
        .querySelector('[data-focus-frame]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
  try {
    render(2);
    expect(
      parseFloat(host.querySelector<HTMLElement>('[data-focus-frame]')!.style.left)
    ).toBeCloseTo(15, 5);
    move();
    expect(clip.keys?.sourceX?.[1]?.at).toBe(1);
    expect(clip.x).toBe(0.1);
    render(2);
    source = false;
    render(2);
    move();
    expect(clip.x).toBeGreaterThan(0.1);
    expect(clip.sourceX).toBe(0.15);
    clip = { ...clip, x: -0.1, width: 1.2, sourceHeight: 0.005 };
    render(2);
    move();
    expect(clip.width).toBe(1.2);
    expect(clip.x).toBeCloseTo(-0.09);
    source = true;
    render(2);
    move();
    expect(clip.sourceHeight).toBe(0.005);
    render(4);
    expect(host.childElementCount).toBe(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('resizes a rotated copy in its local axes and keeps the opposite corner fixed', () => {
  const box = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  const plane = { width: 640, height: 360 };
  const after = resizeLiveArea(box, 'se', 36 / 640, 0, plane, 90, false);
  const scaled = resizeLiveArea(box, 'se', 0.15, 0.03, plane, 0, false, 1);
  expect(scaled.width).toBeGreaterThan(box.width);
  expect(scaled.width / scaled.height).toBeCloseTo(1, 9);
  expect(after.width).toBeCloseTo(0.5);
  expect(after.height).toBeCloseTo(0.4);
  expect(after.x).toBeCloseTo(0.25 + 18 / 640);
  expect(after.y).toBeCloseTo(0.3);
  expect(resizeLiveArea(box, 'nw', -0.5, -0.5, plane, 0, true)).toEqual({
    x: 0,
    y: 0,
    width: 0.75,
    height: 0.75,
  });
});

it('stops the dragged corner at the crop inset without moving the opposite one', () => {
  const box = { x: 0.25, y: 0.25, width: 0.25, height: 0.25 };
  const after = resizeLiveArea(box, 'nw', -1, -1, { width: 640, height: 360 }, 0, true, undefined, {
    left: 0.125,
    top: 0.125,
    right: 0.75,
    bottom: 0.75,
  });
  expect(after).toEqual({ x: 0.125, y: 0.125, width: 0.375, height: 0.375 });
});

it('projects and clips placement handles in split screen while leaving overlay/source unchanged', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const size = { width: 640, height: 360 };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  const clip = createReviewRectangle(0, 4, 0, true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const binding = {
    editor: {
      previewLane: { enabled: true, shapeClips: [clip] },
      changeShape: vi.fn(async () => true),
      pending: false,
    },
    liveView: { source: false },
    selectedId: clip.id,
    segments: [],
    time: 1,
    busy: false,
  } as unknown as ReviewAnnotationEditing;
  const shrink = cameraSplitPanels('right', 'shrink').screen;
  const splitTransform = reviewAnnotationSplitScreenTransform(size, shrink)!;
  try {
    act(() =>
      root.render(
        <LiveRegionArea binding={binding} geometry={geometry} size={size} splitScreen={shrink} />
      )
    );
    const clipHost = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.liveRegionSplitClip"]'
    );
    expect(clipHost).not.toBeNull();
    expect(clipHost!.style.clipPath).toContain('inset(');
    const areaHost = host.querySelector<HTMLElement>('[data-live-source="false"]')!;
    const expected = document.createElement('div');
    expected.style.transform = quickEditProjectionCss(splitTransform.matrix);
    expect(expected.style.transform).not.toBe('');
    expect(areaHost.style.transform).toBe(expected.style.transform);

    // Overlay split keeps ordinary untransformed placement.
    act(() =>
      root.render(
        <LiveRegionArea
          binding={binding}
          geometry={geometry}
          size={size}
          splitScreen={cameraSplitPanels('right', 'overlay').screen}
        />
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.liveRegionSplitClip"]')).toBeNull();
    expect(host.querySelector<HTMLElement>('[data-live-source="false"]')!.style.transform).toBe('');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('previews the destination at pointer time, rolls it back on Escape and commits the release once', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const size = { width: 640, height: 360 };
  const geometry = createReviewAnnotationGeometry({
    source: size,
    output: size,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  const clip = createReviewRectangle(0, 3, 0, true);
  const editor = {
    pending: false,
    previewLane: { enabled: true, instances: [], shapeClips: [clip] },
    changeShape: vi.fn(async () => true),
    beginGesture: vi.fn(() => true),
    previewGesture: vi.fn(),
    cancelGesture: vi.fn(),
    commitGesture: vi.fn(async () => true),
  };
  const binding = {
    editor,
    time: 1,
    selectedId: clip.id,
    segments: [],
    liveView: { source: false },
    busy: false,
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  const pointer = (node: Element, type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 70 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => node.dispatchEvent(event));
  };
  try {
    act(() => root.render(<LiveRegionArea binding={binding} geometry={geometry} size={size} />));
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.focusArea"]')!;
    const frame = host.querySelector('[data-focus-frame]')!;
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => new DOMRect(0, 0, size.width, size.height),
    });
    pointer(frame, 'pointerdown', 100);
    pointer(plane, 'pointermove', 132);
    expect(editor.previewGesture).toHaveBeenLastCalledWith(
      expect.objectContaining({
        x: expect.closeTo(clip.x + 0.05, 6),
        sourceX: clip.sourceX,
      })
    );
    expect(editor.commitGesture).not.toHaveBeenCalled();
    act(() => frame.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
    expect(editor.cancelGesture).toHaveBeenCalledOnce();
    pointer(frame, 'pointerdown', 100);
    pointer(plane, 'pointerup', 164);
    expect(editor.previewGesture).toHaveBeenLastCalledWith(
      expect.objectContaining({
        x: expect.closeTo(clip.x + 0.1, 6),
        sourceX: clip.sourceX,
      })
    );
    expect(editor.commitGesture).toHaveBeenCalledOnce();
    expect(editor.cancelGesture).toHaveBeenCalledOnce();
    editor.beginGesture.mockReturnValue(false);
    pointer(frame, 'pointerdown', 100);
    pointer(plane, 'pointermove', 120);
    pointer(plane, 'pointerup', 130);
    expect(editor.commitGesture).toHaveBeenCalledOnce();
    expect(editor.changeShape).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
