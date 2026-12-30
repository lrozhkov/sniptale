// @vitest-environment jsdom
import { ReviewFeedbackHost, ReviewFeedbackProvider } from './feedback';
import { translate } from '../../platform/i18n';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { PreviewGraphics } from './preview-graphics';
import { createGraphicSelection } from './annotation-effects-editor';
import { createLiveTool } from './live-region-edit';
import { createBundledAnimationReader } from '../../features/video/review/annotation-effects/bundled-animation.test-support';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const bodyMeasurementMocks = vi.hoisted(() => ({
  createExecutor: vi.fn(),
  measureBody: vi.fn(),
}));
vi.mock('../../workflows/video/effect-runtime-sandbox', () => ({
  createEffectRuntimeSandboxExecutor: bodyMeasurementMocks.createExecutor,
}));
vi.mock('../../workflows/video-review/annotation-body-bounds', () => ({
  measureReviewAnnotationBody: bodyMeasurementMocks.measureBody,
}));
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import { initializeReviewAnnotationEffectAnchors } from '../../features/video/review/annotation-effects/layout';
import { graphicKinds, type GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import type {
  ReviewAnnotationEffect,
  ReviewShapeClip,
} from '../../features/video/review/annotation-effects/types';
import {
  cameraSplitPanels,
  interpolateCameraScreen,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationBodyGeometry,
  reviewAnnotationSplitScreenTransform,
} from './annotation-effects-geometry';
import {
  ReviewAnnotationOverlay,
  type ReviewAnnotationEditing,
} from './annotation-effects-overlay';

let root: Root;
let host: HTMLDivElement;
const source = { width: 640, height: 360 };
const geometry = createReviewAnnotationGeometry({
  source,
  output: { width: 1280, height: 720 },
  background: { enabled: false },
  camera: { scale: 2, centerX: 0.5, centerY: 0.5 },
})!;
const readAnimation = createBundledAnimationReader();
function fixture(name = 'callout', attachment: ReviewAnnotationEffect['attachment'] = 'content') {
  const { document, snapshot } = readAnimation(name);
  const transform = { x: 0.3, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  const controls = Object.fromEntries(
    document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
  );
  const anchors = initializeReviewAnnotationEffectAnchors(
    document,
    transform,
    controls,
    geometry[attachment]
  );
  const bound = new Set(
    document.objectLayout?.handles?.flatMap((item) => [item.xControl, item.yControl])
  );
  const instance: ReviewAnnotationEffect = {
    id: 'selected',
    snapshotId: snapshot.id,
    start: 0,
    end: 4,
    enabled: false,
    attachment,
    transform,
    controls: Object.fromEntries(Object.entries(controls).filter(([id]) => !bound.has(id))),
    ...(anchors ? { anchors } : {}),
    order: 0,
  };
  const lane = { enabled: false, instances: [instance] };
  const binding: ReviewAnnotationEditing = {
    editor: {
      lane,
      previewLane: lane,
      geometry: { read: () => geometry, subscribe: () => () => undefined },
      gestureId: null,
      placementGestureActive: false,
      setGeometry: vi.fn(),
      pending: false,
      failure: null,
      add: vi.fn(),
      addText: vi.fn(),
      changeShape: vi.fn(),
      splitShape: vi.fn(),
      copyGroup: vi.fn(),
      canvasActive: false,
      selectCanvas: vi.fn(),
      updateCanvas: vi.fn(),
      transfer: vi.fn(),
      reorderLayers: vi.fn(),
      orderShape: vi.fn(),
      liveTool: createLiveTool(),
      solo: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
      layout: createGraphicSelection(),
      selectGraphic: vi.fn(),
      previewBatch: vi.fn(),
      applyBatch: vi.fn(),
      curveSelection: { read: () => null, subscribe: () => () => {}, show: () => () => {} },
      changeText: vi.fn(),
      change: vi.fn(),
      enabled: vi.fn(),
      remove: vi.fn(),
      duplicate: vi.fn(),
      beginGesture: vi.fn(() => true),
      bodyMeasurements: new Map(),
      refreshBodyGeometry: vi.fn(),
      movement: { subscribe: vi.fn(() => () => undefined) },
      previewMovement: vi.fn(() => false),
      previewGesture: vi.fn(),
      cancelGesture: vi.fn(),
      commitGesture: vi.fn(async () => true),
      hasPending: vi.fn(() => false),
      flush: vi.fn(async () => undefined),
      retry: vi.fn(),
    },
    selectedId: instance.id,
    snapshots: [snapshot],
    segments: [
      { kind: 'keep', sourceStart: 0, sourceEnd: 4, resultStart: 0, resultEnd: 4, rate: 1 },
    ],
    time: 1,
    busy: false,
    onSelect: vi.fn(),
  };
  return { binding, instance, document };
}
function render(
  binding: ReviewAnnotationEditing,
  splitScreen?: CameraScreenPanel | null,
  surface = geometry
) {
  act(() =>
    root.render(
      <ReviewAnnotationOverlay
        binding={binding}
        geometry={surface}
        size={{ width: 320, height: 100 }}
        splitScreen={splitScreen}
      />
    )
  );
  const svg = host.querySelector('svg')!;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 320,
    height: 100,
    right: 320,
    bottom: 100,
    toJSON: () => ({}),
  });
  return svg;
}
function pointer(node: Element, type: string, x: number, y: number, ctrlKey = false) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, ctrlKey });
  Object.defineProperty(event, 'pointerId', { value: 7 });
  act(() => node.dispatchEvent(event));
}
function move(
  binding: ReviewAnnotationEditing,
  selector = '[data-annotation-id]',
  dx = 20,
  dy = 20
) {
  const svg = render(binding);
  const target = host.querySelector(selector)!;
  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 100 + dx, 30 + dy);
  pointer(svg, 'pointerup', 100 + dx, 30 + dy);
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('PointerEvent', MouseEvent);
  Object.defineProperties(Element.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: () => true },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
  Reflect.deleteProperty(Element.prototype, 'hasPointerCapture');
  Reflect.deleteProperty(Element.prototype, 'releasePointerCapture');
  Reflect.deleteProperty(document, 'elementsFromPoint');
  vi.restoreAllMocks();
  bodyMeasurementMocks.createExecutor.mockReset();
  bodyMeasurementMocks.measureBody.mockReset();
  vi.unstubAllGlobals();
});

it('moves muted content through the inverse zoom using both actual CSS dimensions, preserving fixed anchors', () => {
  const { binding, instance } = fixture();
  move(binding);
  const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(patch?.transform?.x).toBeCloseTo(instance.transform.x + 20 / 640);
  expect(patch?.transform?.y).toBeCloseTo(instance.transform.y + 36 / 360);
  expect(patch?.anchors).toBeUndefined();
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
  expect(binding.editor.change).not.toHaveBeenCalled();
  expect(host.querySelector('g[clip-path]')).not.toBeNull();
});

it('keeps viewport move independent of camera zoom and window clipping', () => {
  const { binding, instance } = fixture('title', 'viewport');
  move(binding);
  const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(patch?.transform?.x).toBeCloseTo(instance.transform.x + 20 / 320);
  expect(patch?.transform?.y).toBeCloseTo(instance.transform.y + 20 / 100);
  expect(host.querySelector('g[clip-path]')).toBeNull();
});

it('holds completed pointer motion behind note admission and ignores normal capture release', () => {
  const { binding } = fixture();
  let admitted: (() => void) | undefined;
  binding.beforeAction = (action) => {
    admitted = action;
  };
  const svg = render(binding);
  const target = host.querySelector('[data-annotation-id]')!;
  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 120, 50);
  pointer(svg, 'pointerup', 120, 50);
  pointer(svg, 'lostpointercapture', 120, 50);
  expect(binding.editor.beginGesture).not.toHaveBeenCalled();
  expect(binding.editor.previewGesture).not.toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  act(() => admitted?.());
  expect(binding.editor.beginGesture).toHaveBeenCalledOnce();
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
});

it.each(['Escape', 'pointercancel', 'lostpointercapture'])(
  'cancels %s without a history command',
  (reason) => {
    const { binding } = fixture();
    const svg = render(binding);
    pointer(host.querySelector('[data-annotation-id]')!, 'pointerdown', 100, 30);
    pointer(svg, 'pointermove', 110, 35);
    if (reason === 'Escape')
      act(() =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      );
    else pointer(svg, reason, 110, 35);
    pointer(svg, 'pointerup', 110, 35);
    expect(binding.editor.cancelGesture).toHaveBeenCalledOnce();
    expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  }
);

it('cancels held admission on unmount and rejects late completion', () => {
  const { binding } = fixture();
  let admitted: (() => void) | undefined;
  binding.beforeAction = (action) => {
    admitted = action;
  };
  const svg = render(binding);
  pointer(host.querySelector('[data-annotation-id]')!, 'pointerdown', 100, 30);
  pointer(svg, 'pointerup', 110, 35);
  act(() => root.render(null));
  act(() => admitted?.());
  expect(binding.editor.beginGesture).not.toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
});

it('moves only a fixed tip and supports keyboard body, resize and rotation commands', () => {
  const { binding, instance, document } = fixture();
  const id = document.objectLayout!.handles![0]!.id;
  move(binding, `[data-handle="${id}"]`);
  const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(patch?.anchors?.[id]).not.toEqual(instance.anchors?.[id]);
  expect(patch?.transform).toBeUndefined();
  vi.mocked(binding.editor.commitGesture).mockClear();
  const body = host.querySelector('[data-annotation-id]')!;
  act(() => body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.transform?.x).toBeCloseTo(
    instance.transform.x + 1 / source.width
  );
  const resize = host.querySelector('[data-handle="resize"]')!;
  act(() =>
    resize.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  const resized = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.transform;
  if (!resized) throw new Error('Resize gesture did not preview a transform.');
  expect((resized.width * source.width) / (resized.height * source.height)).toBeCloseTo(
    document.animation.w / document.animation.h
  );
  const rotate = host.querySelector('[data-handle="rotate"]')!;
  act(() =>
    rotate.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(
    vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.transform?.rotation
  ).toBeCloseTo(Math.PI / 180);
  expect(binding.editor.commitGesture).toHaveBeenCalledTimes(3);
  expect(reviewAnnotationBodyGeometry(instance, document, geometry)?.handles).toHaveLength(1);
});

it('uses the shared source/result clock, suppresses out-of-interval hits and blocks busy input', () => {
  const { binding } = fixture();
  binding.time = 5;
  render(binding);
  expect(host.querySelector('[data-annotation-id]')).toBeNull();
  binding.time = 1;
  binding.busy = true;
  move(binding);
  expect(binding.editor.beginGesture).not.toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
});

it.each(['resize', 'rotate', 'tip'])(
  'does not preview a changed body or anchor on a stationary %s press',
  (kind) => {
    const { binding, document } = fixture();
    const id = kind === 'tip' ? document.objectLayout!.handles![0]!.id : kind;
    const svg = render(binding);
    const target = host.querySelector(`[data-handle="${id}"]`)!;
    pointer(target, 'pointerdown', 100, 30);
    pointer(svg, 'pointerup', 100, 30);
    expect(binding.editor.previewGesture).not.toHaveBeenCalled();
  }
);

it('snaps a pointer move, bypasses with Control without moving the pointer and cancels without commit', () => {
  const { binding, instance } = fixture('title', 'viewport');
  instance.transform = { x: 0.295, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  binding.magnetEnabled = true;
  const svg = render(binding);
  pointer(host.querySelector('[data-annotation-id]')!, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 101, 30);
  const patch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line').length
  ).toBeGreaterThan(0);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(binding.editor.cancelGesture).toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
});

it('does not snap keyboard nudges and commits a snapped pointer gesture exactly once', () => {
  const { binding, instance } = fixture('title', 'viewport');
  instance.transform = { x: 0.295, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  binding.magnetEnabled = true;
  const svg = render(binding);
  const body = host.querySelector('[data-annotation-id]')!;
  act(() => body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.transform?.x).toBeCloseTo(
    0.295 + 1 / 1280,
    10
  );
  vi.mocked(binding.editor.commitGesture).mockClear();
  pointer(body, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 101, 30);
  pointer(svg, 'pointerup', 101, 30);
  pointer(svg, 'pointerup', 101, 30);
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
  expect(vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.transform?.x).toBeCloseTo(
    0.3,
    10
  );
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
});

it('selects near a magnet without changing placement when the pointer has not moved', () => {
  const { binding, instance } = fixture('title', 'viewport');
  instance.transform = { x: 0.295, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  binding.magnetEnabled = true;
  const svg = render(binding);
  pointer(host.querySelector('[data-annotation-id]')!, 'pointerdown', 100, 30);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' })));
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })));
  pointer(svg, 'pointerup', 100, 30);
  expect(binding.onSelect).toHaveBeenCalledWith(instance.id);
  expect(binding.editor.previewGesture).not.toHaveBeenCalled();
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
});

it('keeps snapping disabled when magnet is off, handles toggle flips, and keeps keyboard unsnapped', () => {
  const { binding, instance } = fixture('title', 'viewport');
  instance.transform = { x: 0.295, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  binding.magnetEnabled = false;
  const svg = render(binding);
  const body = host.querySelector('[data-annotation-id]')!;
  const patch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  const guideCount = () =>
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line').length;

  // Keyboard nudge stays unsnapped even when magnetEnabled is OFF and Control is held.
  act(() =>
    body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true })
    )
  );
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 1280, 10);
  expect(guideCount()).toBe(0);
  vi.mocked(binding.editor.previewGesture).mockClear();

  // Drag with magnetEnabled=false and no Control -> unsnapped, no guides.
  pointer(body, 'pointerdown', 100, 30, false);
  pointer(svg, 'pointermove', 101, 30, false);
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  // The bypass never enables a disabled magnet.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);
  expect(binding.magnetEnabled).toBe(false);

  render({ ...binding, magnetEnabled: true });
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  // Release Control while global toggle is ON -> snaps again; flipping global toggle OFF clears guide.
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(guideCount()).toBeGreaterThan(0);

  render({ ...binding, magnetEnabled: false });
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  pointer(svg, 'pointermove', 101, 30, true);
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  pointer(svg, 'pointermove', 101, 30, false);
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  pointer(svg, 'pointerup', 101, 30, false);
  expect(guideCount()).toBe(0);
});

it('reuses sandbox executor across rapid commits and skips refresh when bounds are unchanged', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('OffscreenCanvas', class {});
  let createdExecutors = 0;
  let disposedExecutors = 0;
  bodyMeasurementMocks.createExecutor.mockImplementation(() => {
    createdExecutors += 1;
    let disposed = false;
    return {
      renderFrame: vi.fn(),
      dispose: vi.fn(() => {
        if (!disposed) {
          disposed = true;
          disposedExecutors += 1;
        }
      }),
    };
  });
  const pending: Array<{
    controls: Record<string, number | string>;
    signal: AbortSignal;
    resolve: (value: { x: number; y: number; width: number; height: number } | null) => void;
  }> = [];
  bodyMeasurementMocks.measureBody.mockImplementation(
    (args: { controls: Record<string, number | string>; signal: AbortSignal }) =>
      new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
        pending.push({ controls: args.controls, signal: args.signal, resolve });
      })
  );

  try {
    const { binding, instance } = fixture();
    const renderWithControls = (controls: Record<string, number | string>) => {
      const next = { ...instance, controls: { ...instance.controls, ...controls } };
      const lane = { enabled: false, instances: [next] };
      render({
        ...binding,
        editor: { ...binding.editor, lane, previewLane: lane },
      });
    };

    renderWithControls({ fontSize: 24, opacity: 100 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const initial = pending.at(-1);
    expect(initial).toBeDefined();
    await act(async () => {
      initial!.resolve({ x: 10, y: 12, width: 120, height: 60 });
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).toHaveBeenCalledTimes(1);

    const executorsBeforeBurst = createdExecutors;
    vi.mocked(binding.editor.refreshBodyGeometry).mockClear();

    for (const fontSize of [25, 26, 27]) {
      renderWithControls({ fontSize, opacity: 100 });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30);
      });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(createdExecutors - executorsBeforeBurst).toBeLessThanOrEqual(1);

    const finalBurst = pending.at(-1);
    expect(finalBurst).toBeDefined();
    expect(finalBurst!.controls['fontSize']).toBe(27);
    expect(finalBurst!.signal.aborted).toBe(false);

    await act(async () => {
      finalBurst!.resolve({ x: 10, y: 12, width: 120, height: 60 });
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).not.toHaveBeenCalled();

    renderWithControls({ fontSize: 32, opacity: 100 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const changed = pending.at(-1);
    expect(changed).toBeDefined();
    expect(changed!.controls['fontSize']).toBe(32);
    const updatedBounds = { x: 18, y: 16, width: 168, height: 84 };
    await act(async () => {
      changed!.resolve(updatedBounds);
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).toHaveBeenCalledTimes(1);
    expect([...binding.editor.bodyMeasurements.values()]).toContainEqual(updatedBounds);

    act(() => root.render(null));
    expect(createdExecutors).toBeGreaterThan(0);
    expect(disposedExecutors).toBe(createdExecutors);
  } finally {
    vi.useRealTimers();
  }
});

it('aborts stale body measurements on newer edits, deselection, and unmount, applying final bounds', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('OffscreenCanvas', class {});
  let createdExecutors = 0;
  let disposedExecutors = 0;
  bodyMeasurementMocks.createExecutor.mockImplementation(() => {
    createdExecutors += 1;
    let disposed = false;
    return {
      renderFrame: vi.fn(),
      dispose: vi.fn(() => {
        if (!disposed) {
          disposed = true;
          disposedExecutors += 1;
        }
      }),
    };
  });
  const pending: Array<{
    controls: Record<string, number | string>;
    signal: AbortSignal;
    resolve: (value: { x: number; y: number; width: number; height: number } | null) => void;
  }> = [];
  bodyMeasurementMocks.measureBody.mockImplementation(
    (args: { controls: Record<string, number | string>; signal: AbortSignal }) =>
      new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
        pending.push({ controls: args.controls, signal: args.signal, resolve });
      })
  );

  try {
    const { binding, instance } = fixture();
    const renderState = (
      controls: Record<string, number | string>,
      selectedId: string | null = instance.id
    ) => {
      const next = { ...instance, controls: { ...instance.controls, ...controls } };
      const lane = { enabled: false, instances: [next] };
      render({
        ...binding,
        selectedId,
        editor: { ...binding.editor, lane, previewLane: lane },
      });
    };

    renderState({ fontSize: 24 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const first = pending.at(-1)!;
    expect(first.controls['fontSize']).toBe(24);
    expect(first.signal.aborted).toBe(false);

    renderState({ fontSize: 30 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(first.signal.aborted).toBe(true);
    const second = pending.at(-1)!;
    expect(second.controls['fontSize']).toBe(30);

    const staleBounds = { x: 99, y: 99, width: 10, height: 10 };
    const finalBounds = { x: 22, y: 14, width: 170, height: 76 };
    await act(async () => {
      first.resolve(staleBounds);
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).not.toHaveBeenCalled();
    expect([...binding.editor.bodyMeasurements.values()]).not.toContainEqual(staleBounds);

    await act(async () => {
      second.resolve(finalBounds);
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).toHaveBeenCalledTimes(1);
    expect([...binding.editor.bodyMeasurements.values()]).toContainEqual(finalBounds);

    vi.mocked(binding.editor.refreshBodyGeometry).mockClear();
    renderState({ fontSize: 34 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const third = pending.at(-1)!;
    expect(third.signal.aborted).toBe(false);
    renderState({ fontSize: 34 }, null);
    expect(third.signal.aborted).toBe(true);
    await act(async () => {
      third.resolve({ x: 40, y: 40, width: 90, height: 40 });
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).not.toHaveBeenCalled();

    renderState({ fontSize: 36 }, instance.id);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const fourth = pending.at(-1)!;
    expect(fourth.signal.aborted).toBe(false);
    act(() => root.render(null));
    expect(fourth.signal.aborted).toBe(true);
    await act(async () => {
      fourth.resolve({ x: 50, y: 50, width: 80, height: 30 });
      await Promise.resolve();
    });
    expect(binding.editor.refreshBodyGeometry).not.toHaveBeenCalled();
    expect(createdExecutors).toBeGreaterThan(0);
    expect(disposedExecutors).toBe(createdExecutors);
  } finally {
    vi.useRealTimers();
  }
});

function shapeFixture(kind: GraphicKind, overrides: Partial<ReviewShapeClip> = {}) {
  const { binding } = fixture('title', 'viewport');
  const clip: ReviewShapeClip = {
    ...switchReviewShape(createReviewRectangle(0, 4, 0), kind),
    ...overrides,
  };
  const lane = { enabled: true, instances: [], shapeClips: [clip] };
  binding.editor = { ...binding.editor, lane, previewLane: lane };
  binding.selectedId = null;
  binding.time = 1;
  return { binding, clip };
}

it.each(graphicKinds)(
  'selects and drags %s shape by its visible body with grab/grabbing cursors and commits once',
  (kind) => {
    const { binding, clip } = shapeFixture(kind, { x: 0.2, y: 0.3 });
    const svg = render(binding);
    const target = host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!;
    expect(target).not.toBeNull();
    expect(target.getAttribute('data-shape-kind')).toBe(kind);
    expect(target.style.cursor).toBe('grab');

    pointer(target, 'pointerdown', 100, 30);
    expect(host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!.style.cursor).toBe(
      'grabbing'
    );
    expect(svg.style.cursor).toBe('grabbing');

    pointer(svg, 'pointermove', 132, 40);
    const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
    expect(patch?.x).toBeCloseTo(0.2 + 32 / 320, 8);
    expect(patch?.y).toBeCloseTo(0.3 + 10 / 100, 8);
    expect(patch?.start).toBe(clip.start);
    expect(patch?.end).toBe(clip.end);

    pointer(svg, 'pointerup', 132, 40);
    expect(binding.onSelect).toHaveBeenCalledWith(clip.id);
    expect(binding.editor.beginGesture).toHaveBeenCalledWith(
      clip.id,
      'placement',
      expect.any(Function)
    );
    expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
    expect(host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!.style.cursor).toBe(
      'grab'
    );
  }
);

it('projects privacy handles and applies one inverse camera transform per gesture', () => {
  const { binding, clip } = shapeFixture('rectangle', {
    ...createReviewPrivacy(0, 4, 0, 'cover'),
    x: 0.375,
    y: 0.375,
    width: 0.25,
    height: 0.25,
  });
  binding.selectedId = clip.id;
  const svg = render(binding);
  const target = host.querySelector<SVGPolygonElement>('[data-shape-id]')!;
  expect(target.getAttribute('aria-label')).toBe(translate('gallery.videoReview.privacyCover'));
  expect(target.getAttribute('points')).toBe('320,180 960,180 960,540 320,540');
  expect(target.parentElement?.hasAttribute('clip-path')).toBe(true);
  const preview = vi.mocked(binding.editor.previewGesture);
  const patch = () => preview.mock.lastCall![0];
  pointer(target, 'pointerdown', 160, 50);
  pointer(svg, 'pointerup', 192, 60);
  expect(patch().x).toBeCloseTo(0.425, 10);
  expect(patch().y).toBeCloseTo(0.425, 10);
  expect(patch().privacy).toEqual(clip.privacy);
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();

  pointer(host.querySelector('[data-handle="resize-2"]')!, 'pointerdown', 240, 75);
  pointer(svg, 'pointermove', 272, 85);
  expect(patch().x).toBe(clip.x);
  expect(patch().y).toBe(clip.y);
  expect(patch().width).toBeCloseTo(0.3, 10);
  expect(patch().height).toBeCloseTo(0.3, 10);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(binding.editor.cancelGesture).toHaveBeenCalledOnce();
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();

  pointer(host.querySelector('[data-handle="rotate"]')!, 'pointerdown', 220, 50);
  pointer(svg, 'pointerup', 160, 80);
  expect(patch().rotation).toBeCloseTo(90, 8);
  act(() =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(patch().x).toBeCloseTo(clip.x + 1 / 2560, 10);
  expect(binding.editor.commitGesture).toHaveBeenCalledTimes(3);
});

it('clips privacy hits to the visible crop and keeps foreground graphics selectable', () => {
  const { binding, clip } = shapeFixture('rectangle', createReviewPrivacy(0, 4, 3, 'blur'));
  const cover = createReviewPrivacy(0, 4, 2, 'cover');
  const normal = createReviewRectangle(0, 4, 1);
  const lane = { enabled: true, instances: [], shapeClips: [normal, cover, clip] };
  binding.editor = { ...binding.editor, lane, previewLane: lane };
  const svg = render(binding, undefined, {
    ...geometry,
    clip: { ...geometry.clip, crop: { x: 100, y: 50, width: 650, height: 370 } },
  });
  const targets = [...svg.querySelectorAll('[data-shape-id]')];
  expect(targets.map((target) => target.getAttribute('data-shape-id'))).toEqual([
    clip.id,
    cover.id,
    normal.id,
  ]);
  expect(targets[0]!.getAttribute('aria-label')).toBe(translate('gallery.videoReview.privacyBlur'));
  for (const target of targets.slice(0, 2))
    expect(target.parentElement?.getAttribute('clip-path')).toContain('-crop)');
});

it('uses comfortable non-scaling hit targets for thin lines and arrows without a full-box rect', () => {
  const lineCase = shapeFixture('line', { strokeWidth: 1 });
  render(lineCase.binding);
  const lineGroup = host.querySelector(`[data-shape-id="${lineCase.clip.id}"]`)!;
  const lineShaft = lineGroup.querySelector('line[data-shape-hit="shaft"]')!;
  expect(lineGroup.querySelector('rect')).toBeNull();
  expect(Number(lineShaft.getAttribute('stroke-width'))).toBeGreaterThanOrEqual(14);
  expect(lineShaft.getAttribute('vector-effect')).toBe('non-scaling-stroke');

  const arrowCase = shapeFixture('arrow', { strokeWidth: 1 });
  render(arrowCase.binding);
  const arrowGroup = host.querySelector(`[data-shape-id="${arrowCase.clip.id}"]`)!;
  const arrowShaft = arrowGroup.querySelector('line[data-shape-hit="shaft"]')!;
  const arrowHead = arrowGroup.querySelector('polygon[data-shape-hit="head"]')!;
  expect(arrowGroup.querySelector('rect')).toBeNull();
  expect(Number(arrowShaft.getAttribute('stroke-width'))).toBeGreaterThanOrEqual(14);
  expect(arrowHead).not.toBeNull();
});

it('selects a shape on click or sub-threshold jitter without changing geometry or committing', () => {
  const { binding, clip } = shapeFixture('ellipse');
  const svg = render(binding);
  const target = host.querySelector(`[data-shape-id="${clip.id}"]`)!;

  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 101, 31);
  pointer(svg, 'pointerup', 101, 31);

  expect(binding.onSelect).toHaveBeenCalledWith(clip.id);
  expect(binding.editor.previewGesture).not.toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  expect(binding.editor.cancelGesture).toHaveBeenCalledOnce();
});

it('snaps shape drags with magnetEnabled, supports temporary Control bypass, and cancels on Escape', () => {
  const { binding, clip } = shapeFixture('rectangle', {
    x: 0.2,
    y: 0.2,
    width: 0.5,
    height: 0.25,
  });
  binding.magnetEnabled = true;
  const svg = render(binding);
  const target = host.querySelector(`[data-shape-id="${clip.id}"]`)!;
  const lastPatch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  const guideCount = () =>
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line').length;

  // Move x near 0.25 (centered horizontally: x + width/2 = 0.5). 0.047 * 320 ≈ 15px.
  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 115, 30);
  expect(lastPatch()?.x).toBeCloseTo(0.25, 8);
  expect(guideCount()).toBeGreaterThan(0);

  // Hold Control -> temporarily bypass snapping and clear guides.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' })));
  expect(lastPatch()?.x).toBeCloseTo(0.2 + 15 / 320, 8);
  expect(guideCount()).toBe(0);

  // Release Control -> re-snap.
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })));
  expect(lastPatch()?.x).toBeCloseTo(0.25, 8);
  expect(guideCount()).toBeGreaterThan(0);

  // Escape cancels drag without commit.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(binding.editor.cancelGesture).toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  expect(guideCount()).toBe(0);
});

it('updates keyframes on key and inserts between keys when dragging a keyframed shape', () => {
  const base = createReviewRectangle(1, 5, 0);
  const keyed = editRectangleKeys(base, [
    { property: 'x', at: 0, value: 0.1 },
    { property: 'x', at: 2, value: 0.5 },
  ]);
  const { binding } = shapeFixture('rectangle', keyed);
  // Playhead at result time 2 -> clip-local elapsed = 1 (between keys 0 and 2, interpolated x = 0.3).
  binding.time = 2;
  const svg = render(binding);
  const target = host.querySelector(`[data-shape-id="${keyed.id}"]`)!;

  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 132, 40);
  const between = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(between?.keys?.x).toHaveLength(3);
  expect(between?.keys?.x?.[1]?.at).toBe(1);
  expect(between?.keys?.x?.[1]?.value).toBeCloseTo(0.3 + 32 / 320, 8);
  expect(between?.y).toBeCloseTo(keyed.y + 10 / 100, 8);
  pointer(svg, 'pointerup', 132, 40);

  // Playhead at result time 3 -> clip-local elapsed = 2 (exact existing key).
  vi.mocked(binding.editor.previewGesture).mockClear();
  binding.time = 3;
  render(binding);
  const targetAtKey = host.querySelector(`[data-shape-id="${keyed.id}"]`)!;
  pointer(targetAtKey, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 116, 30);
  const onKey = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  expect(onKey?.keys?.x).toHaveLength(2);
  expect(onKey?.keys?.x?.[1]?.at).toBe(2);
  expect(onKey?.keys?.x?.[1]?.value).toBeCloseTo(0.5 + 16 / 320, 8);
  pointer(svg, 'pointerup', 116, 30);
});

it('omits hit targets for full-frame, out-of-interval, disabled, or active live-region source modes', () => {
  const { binding, clip } = shapeFixture('rectangle', { fullFrame: true });
  render(binding);
  expect(host.querySelector(`[data-shape-id="${clip.id}"]`)).toBeNull();

  // Disabling fullFrame restores a draggable hit target.
  const unlocked = { ...clip, fullFrame: false };
  binding.editor = {
    ...binding.editor,
    lane: { enabled: true, instances: [], shapeClips: [unlocked] },
    previewLane: { enabled: true, instances: [], shapeClips: [unlocked] },
  };
  render(binding);
  expect(host.querySelector(`[data-shape-id="${clip.id}"]`)).not.toBeNull();

  // Out of clip interval suppresses hit target.
  binding.time = 5;
  render(binding);
  expect(host.querySelector(`[data-shape-id="${clip.id}"]`)).toBeNull();

  // Active live-region source picker hides shape hit targets so source picking is unobstructed.
  binding.time = 1;
  binding.liveView = { source: true };
  render(binding);
  expect(host.querySelector(`[data-shape-id="${clip.id}"]`)).toBeNull();
});

it.each(graphicKinds)(
  'projects %s hit targets in split panes, unprojects drag deltas, and blocks webcam hits',
  (kind) => {
    const shrink = cameraSplitPanels('right', 'shrink').screen;
    const shift = cameraSplitPanels('right', 'shift', {
      ratio: '1/2',
      screenPan: { x: 0.2, y: 0 },
    }).screen;
    const interpolated = interpolateCameraScreen(shrink, shift, 0.5);

    for (const split of [shrink, shift, interpolated]) {
      const { binding, clip } = shapeFixture(kind, { x: 0.2, y: 0.3 });
      const svg = render(binding, split);
      const expected = reviewAnnotationSplitScreenTransform(geometry.viewport, split)!;
      const pane = host.querySelector('[data-ui="gallery.videoReview.annotationSplitPane"]');
      const group = host.querySelector('[data-ui="gallery.videoReview.annotationSplitTransform"]');
      expect(pane?.getAttribute('clip-path')).toMatch(/^url\(#.+-split\)$/);
      expect(group?.getAttribute('transform')).toBe(expected.svgTransform);
      const clipRect = host.querySelector('clipPath[id$="-split"] rect')!;
      expect(Number(clipRect.getAttribute('x'))).toBeCloseTo(expected.clipRect.x, 6);
      expect(Number(clipRect.getAttribute('y'))).toBeCloseTo(expected.clipRect.y, 6);
      expect(Number(clipRect.getAttribute('width'))).toBeCloseTo(expected.clipRect.width, 6);
      expect(Number(clipRect.getAttribute('height'))).toBeCloseTo(expected.clipRect.height, 6);

      const target = host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!;

      // Pointer inside the webcam pane (right half, outside screen clip) must not start a drag or select.
      pointer(target, 'pointerdown', 280, 50);
      pointer(svg, 'pointermove', 300, 60);
      pointer(svg, 'pointerup', 300, 60);
      expect(binding.onSelect).not.toHaveBeenCalled();
      expect(binding.editor.beginGesture).not.toHaveBeenCalled();
      expect(binding.editor.previewGesture).not.toHaveBeenCalled();
      expect(binding.editor.commitGesture).not.toHaveBeenCalled();

      // Drag inside the screen pane maps screen delta back through the split inverse into canonical video space.
      const startX = (expected.clipRect.x / geometry.viewport.width) * 320 + 40;
      const startY = (expected.clipRect.y / geometry.viewport.height) * 100 + 20;
      pointer(target, 'pointerdown', startX, startY);
      pointer(svg, 'pointermove', startX + 32, startY + 10);
      const patch = vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
      expect(patch?.x).toBeCloseTo(0.2 + 32 / (320 * split.width), 8);
      expect(patch?.y).toBeCloseTo(0.3 + 10 / (100 * split.height), 8);
      expect(patch?.start).toBe(clip.start);
      expect(patch?.end).toBe(clip.end);
      pointer(svg, 'pointerup', startX + 32, startY + 10);
      expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
    }
  }
);

it('keeps overlay split untransformed and preserves thin connector hit targets under shrink split', () => {
  const overlaySplit = cameraSplitPanels('right', 'overlay').screen;
  const { binding, clip } = shapeFixture('rectangle', { x: 0.2, y: 0.3 });
  const svg = render(binding, overlaySplit);
  expect(host.querySelector('[data-ui="gallery.videoReview.annotationSplitPane"]')).toBeNull();
  const target = host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!;
  pointer(target, 'pointerdown', 100, 30);
  pointer(svg, 'pointermove', 132, 40);
  expect(vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0]?.x).toBeCloseTo(
    0.2 + 32 / 320,
    8
  );
  pointer(svg, 'pointerup', 132, 40);

  const shrink = cameraSplitPanels('right', 'shrink').screen;
  const thinArrow = shapeFixture('arrow', { strokeWidth: 1, x: 0.2, y: 0.3 });
  const arrowSvg = render(thinArrow.binding, shrink);
  const arrowGroup = host.querySelector(`[data-shape-id="${thinArrow.clip.id}"]`)!;
  const arrowShaft = arrowGroup.querySelector('line[data-shape-hit="shaft"]')!;
  const arrowHead = arrowGroup.querySelector('polygon[data-shape-hit="head"]')!;
  expect(arrowGroup.querySelector('rect')).toBeNull();
  expect(Number(arrowShaft.getAttribute('stroke-width'))).toBeGreaterThanOrEqual(14);
  expect(arrowShaft.getAttribute('vector-effect')).toBe('non-scaling-stroke');
  expect(arrowHead).not.toBeNull();

  // Dragging the thin arrow inside the shrunk pane still maps delta through the split inverse.
  pointer(arrowShaft, 'pointerdown', 40, 50);
  pointer(arrowSvg, 'pointermove', 40 + 16, 50 + 5);
  const arrowPatch = vi.mocked(thinArrow.binding.editor.previewGesture).mock.lastCall?.[0];
  expect(arrowPatch?.x).toBeCloseTo(0.2 + 16 / (320 * shrink.width), 8);
  expect(arrowPatch?.y).toBeCloseTo(0.3 + 5 / (100 * shrink.height), 8);
  pointer(arrowSvg, 'pointerup', 40 + 16, 50 + 5);
  expect(thinArrow.binding.editor.commitGesture).toHaveBeenCalledOnce();
});

it('keeps magnet snapping, Control bypass, and Escape cancel working in screen CSS pixels during shrink split', () => {
  const shrink = cameraSplitPanels('right', 'shrink').screen;
  const { binding, clip } = shapeFixture('rectangle', {
    x: 0.2,
    y: 0.2,
    width: 0.5,
    height: 0.25,
  });
  binding.magnetEnabled = true;
  const svg = render(binding, shrink);
  const target = host.querySelector(`[data-shape-id="${clip.id}"]`)!;
  const lastPatch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  const splitGuides = () => {
    const transform = host.querySelector(
      '[data-ui="gallery.videoReview.annotationSplitTransform"]'
    );
    return transform
      ? transform.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
          .length
      : 0;
  };

  // 0.047 canonical delta corresponds to 0.047 * 320 * shrink.width ≈ 7.37 CSS px on the shrunk pane.
  const screenMoveX = 0.047 * 320 * shrink.width;
  pointer(target, 'pointerdown', 40, 50);
  pointer(svg, 'pointermove', 40 + screenMoveX, 50);
  expect(lastPatch()?.x).toBeCloseTo(0.25, 8);
  expect(splitGuides()).toBeGreaterThan(0);

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' })));
  expect(lastPatch()?.x).toBeCloseTo(0.2 + screenMoveX / (320 * shrink.width), 8);
  expect(splitGuides()).toBe(0);

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(binding.editor.cancelGesture).toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
});

function renderMixedSelection() {
  const { binding, instance } = fixture('callout', 'viewport');
  instance.enabled = true;
  const shape = createReviewRectangle(0, 4, 1);
  const lane = { enabled: true, instances: [instance], shapeClips: [shape] };
  binding.editor.lane = lane;
  binding.editor.previewLane = lane;
  host.dataset['ui'] = 'gallery.videoReview.stage';
  const size = { width: 320, height: 180 };
  const frame = new DOMRect(0, 0, size.width, size.height);
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(frame);
  const redraw = () =>
    root.render(
      <ReviewFeedbackProvider>
        {' '}
        <div className="contents">
          <PreviewGraphics
            binding={binding}
            geometry={geometry}
            activeHand={false}
            size={size}
            time={1}
          />
        </div>
        <ReviewFeedbackHost />
      </ReviewFeedbackProvider>
    );
  act(redraw);
  const svg = host.querySelector('svg')!;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(frame);
  const hit = host.querySelector('[data-shape-id]')!;
  vi.spyOn(hit, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 40, 40));
  vi.spyOn(host.querySelector('[data-annotation-id]')!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(90, 40, 50, 45)
  );
  const node = host.querySelector('[data-ui="gallery.videoReview.graphicSelection"]')!;
  act(() =>
    node.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true })
    )
  );
  expect(binding.editor.layout.read()?.ids).toEqual([instance.id, shape.id]);
  return { binding, node, hit, lane, instance, shape, redraw };
}

it('moves a mixed selection once in output pixels and discards a lost drag', () => {
  const { binding, node, hit, lane, instance, shape } = renderMixedSelection();
  act(() =>
    node.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
  );
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
  const next = vi.mocked(binding.editor.applyBatch).mock.calls[0]![1];
  expect(next.instances[0]!.transform.x).toBeCloseTo(instance.transform.x + 10 / 1280, 10);
  const [id, tip] = Object.entries(instance.anchors!)[0]!;
  expect(next.instances[0]!.anchors![id]!.x).toBeCloseTo(tip.x + 10 / 1280, 10);
  expect(next.shapeClips![0]!.x).toBeCloseTo(shape.x + 10 / 1280, 10);
  pointer(hit, 'pointerdown', 30, 30);
  pointer(node, 'pointermove', 80, 70);
  expect(binding.editor.previewBatch).toHaveBeenLastCalledWith(
    lane,
    expect.objectContaining({ enabled: true })
  );
  pointer(node, 'lostpointercapture', 80, 70);
  pointer(node, 'pointerup', 80, 70);
  expect(binding.editor.previewBatch).toHaveBeenLastCalledWith();
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
});

it('checks the release coordinate even when no pointermove was delivered and commits once', () => {
  const { binding, node, hit, shape } = renderMixedSelection();
  pointer(hit, 'pointerdown', 55, 60);
  pointer(node, 'pointerup', 75, 64);
  expect(binding.editor.previewBatch).toHaveBeenCalledOnce();
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
  const next = vi.mocked(binding.editor.applyBatch).mock.calls[0]![1];
  expect(next.shapeClips![0]!.x).toBeCloseTo(shape.x + 20 / 320, 8);
  expect(next).toBe(vi.mocked(binding.editor.previewBatch).mock.calls[0]![1]);
});

it('cancels the shared handles and applies a numeric rotation only on commit', () => {
  const { binding, node } = renderMixedSelection();
  const control = host.querySelector('[data-graphic-grip="rotate"]')!;
  expect(host.querySelectorAll('[data-graphic-grip]')).toHaveLength(5);
  const original = host.querySelector('[data-graphic-frame]')!.getAttribute('points');
  pointer(control, 'pointerdown', 210, 54);
  pointer(node, 'pointermove', 220, 66);
  expect(host.querySelector('[data-graphic-frame]')!.getAttribute('points')).not.toBe(original);
  pointer(node, 'lostpointercapture', 220, 66);
  expect(host.querySelector('[data-graphic-frame]')!.getAttribute('points')).toBe(original);
  const layout = binding.editor.layout.read()!;
  act(() => layout.change({ rotation: 15 }, 'preview'));
  act(() => layout.change({}, 'cancel'));
  expect(binding.editor.applyBatch).not.toHaveBeenCalled();
  act(() => layout.change({ rotation: 15 }, 'commit'));
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
  const next = vi.mocked(binding.editor.applyBatch).mock.calls[0]![1];
  expect(next.shapeClips![0]!.rotation).toBeCloseTo(15, 7);
  expect(next.instances[0]!.transform.rotation).toBeCloseTo(Math.PI / 12, 7);
});

it('enters and leaves a persisted group without changing the document and ungroups in one command', () => {
  const { binding, node, shape, instance, redraw } = renderMixedSelection();
  const key = (key: string, command = false, shiftKey = false) =>
    act(() =>
      node.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          code: command ? 'KeyG' : key,
          bubbles: true,
          ctrlKey: command,
          shiftKey,
        })
      )
    );
  key('g', true);
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
  const grouped = vi.mocked(binding.editor.applyBatch).mock.calls[0]![1];
  expect(grouped.graphicGroups?.[0]?.members).toEqual([instance.id, shape.id]);
  binding.editor.lane = grouped;
  binding.editor.previewLane = grouped;
  act(redraw);
  const read = binding.editor.layout.read;
  expect(read()?.units).toBe(1);
  expect(read()?.visible).toBe(2);
  key('Enter');
  expect(read()?.ids).toEqual([instance.id]);
  expect(read()?.inside?.id).toBe(grouped.graphicGroups![0]!.id);
  key('Escape');
  expect(read()?.ids).toEqual([instance.id, shape.id]);
  expect(binding.editor.applyBatch).toHaveBeenCalledOnce();
  key('G', true, true);
  expect(binding.editor.applyBatch).toHaveBeenCalledTimes(2);
  const ungrouped = vi.mocked(binding.editor.applyBatch).mock.calls[1]![1];
  expect(ungrouped.graphicGroups).toBeUndefined();
  expect(ungrouped.shapeClips).toBe(grouped.shapeClips);
  expect(ungrouped.instances).toBe(grouped.instances);
});

function sendGraphicPointer(
  target: Element,
  type: string,
  x: number,
  y: number,
  keys: MouseEventInit = {}
) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, ...keys });
  Object.defineProperty(event, 'pointerId', { value: 7 });
  act(() => target.dispatchEvent(event));
}

function editMixedSelection() {
  const scene = renderMixedSelection();
  const { binding, node, redraw } = scene;
  const { editor } = binding;
  const writes = vi.mocked(editor.applyBatch);
  vi.mocked(editor.selectGraphic).mockImplementation((id) => {
    binding.selectedId = id ?? null;
    redraw();
  });
  writes.mockImplementation((before, after, accepted) => {
    expect(before).toBe(editor.lane);
    editor.lane = after;
    editor.previewLane = after;
    accepted();
    redraw();
  });
  const press = (key: string, keys: KeyboardEventInit = {}, target = node, type = 'keydown') => {
    act(() => target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, ...keys })));
  };
  return { ...scene, editor, writes, press, read: editor.layout.read };
}

it('marquees across graphics in either direction and cancels axis-constrained movement with Escape', () => {
  const { press, node, read, editor, writes, hit, instance, shape } = editMixedSelection();
  press('Escape');
  expect(read()).toBeNull();
  pointer(hit, 'pointermove', 150, 90);
  expect(node.children.length).toBeGreaterThan(0);
  pointer(host, 'pointerleave', 1, 1);
  expect(node.children).toHaveLength(0);
  for (const [from, to] of [
    [0, 320],
    [320, 0],
  ] as const) {
    pointer(host, 'pointerdown', from, 0);
    pointer(node, 'pointermove', to, 180);
    expect(host.querySelector('[data-graphic-frame]')).toBeNull();
    pointer(node, 'pointerup', to, 180);
    expect(read()?.ids).toEqual([instance.id, shape.id]);
    expect(host.querySelector('[data-graphic-frame]')).not.toBeNull();
  }
  const position = () => vi.mocked(editor.previewBatch).mock.lastCall?.[1]?.shapeClips?.[0];
  pointer(hit, 'pointerdown', 120, 70);
  pointer(node, 'pointermove', 121, 71);
  expect(editor.previewBatch).not.toHaveBeenCalled();
  sendGraphicPointer(node, 'pointermove', 126, 96, { shiftKey: true });
  expect(position()?.x).toBeCloseTo(shape.x);
  expect(position()?.y).toBeCloseTo(shape.y + 26 / 180);
  press('Shift', {}, node, 'keyup');
  expect(position()?.x).toBeCloseTo(shape.x + 6 / 320);
  sendGraphicPointer(node, 'pointermove', 148, 79, { shiftKey: true });
  expect(position()?.y).toBeCloseTo(shape.y);
  press('Escape');
  pointer(node, 'pointerup', 148, 79);
  expect(editor.previewBatch).toHaveBeenLastCalledWith();
  expect(writes).not.toHaveBeenCalled();
  expect(read()?.units).toBe(2);
});

it('selects only the copies after an Alt drag and repeats the last offset with the duplicate shortcut', () => {
  const { press, hit, node, editor, lane, shape, instance, read, writes } = editMixedSelection();
  sendGraphicPointer(hit, 'pointerdown', 105, 70, { altKey: true });
  pointer(node, 'pointermove', 114, 75);
  const draft = vi.mocked(editor.previewBatch).mock.lastCall?.[1];
  expect(draft?.instances).toHaveLength(2);
  const copy = draft!.shapeClips![1]!;
  expect(copy.id).not.toBe(shape.id);
  pointer(node, 'pointermove', 121, 78);
  pointer(node, 'pointerup', 121, 78);
  expect(writes).toHaveBeenCalledOnce();
  const moved = editor.lane!.shapeClips![1]!;
  expect(moved.id).toBe(copy.id);
  expect(moved.x).toBeCloseTo(shape.x + 16 / 320);
  expect(read()?.ids).toEqual([draft!.instances[1]!.id, copy.id]);
  expect(lane.instances).toEqual([instance]);
  press('d', { ctrlKey: true, code: 'KeyD' });
  expect(editor.lane!.shapeClips).toHaveLength(3);
  const repeated = editor.lane!.shapeClips![2]!;
  expect(repeated.x).toBeCloseTo(shape.x + 32 / 320);
  expect(repeated.y).toBeCloseTo(shape.y + 16 / 180);
  expect(read()?.ids).toContain(repeated.id);
  press('Delete');
  expect(writes).toHaveBeenCalledTimes(3);
  expect(writes.mock.lastCall?.[3]).toContain(repeated.id);
  expect(editor.lane!.shapeClips?.map((item) => item.id)).toEqual([shape.id, copy.id]);
  expect(read()).toBeNull();
});

it('commits common grip key steps, restores the original pose on refusal and cancels on seek', () => {
  const { press, read, writes, editor, binding, redraw } = editMixedSelection();
  const grip = (name: string) => host.querySelector('[data-graphic-grip="' + name + '"]')!;
  const points = () => host.querySelector('[data-graphic-frame]')?.getAttribute('points');
  const start = points();
  press('ArrowUp', { shiftKey: true }, grip('rotate'));
  expect(read()?.pose?.rotation).toBeCloseTo(10);
  expect(points()).not.toBe(start);
  press('ArrowLeft', {}, grip('1'));
  expect(read()?.pose?.scale).toBeCloseTo(0.99);
  const changed = points();
  act(() => read()!.change({ scale: 0.99 }, 'commit'));
  expect(writes).toHaveBeenCalledTimes(2);
  act(() => read()!.change({ scale: 0 }, 'commit'));
  expect(host.querySelector('.sniptale-toast-warning[role="status"]')?.textContent).toBe(
    translate('gallery.videoReview.graphicTransformLimit')
  );
  expect(writes).toHaveBeenCalledTimes(2);
  writes.mockImplementationOnce((_before, _after, _accepted, _ids, refused) => refused?.());
  press('ArrowDown', {}, grip('rotate'));
  expect(read()?.pose?.rotation).toBeCloseTo(10);
  expect(points()).toBe(changed);
  act(() => read()!.change({ rotation: 40 }, 'preview'));
  expect(points()).not.toBe(changed);
  binding.time = 2;
  act(redraw);
  expect(editor.previewBatch).toHaveBeenLastCalledWith();
  expect(points()).toBe(changed);
  expect(writes).toHaveBeenCalledTimes(3);
});

it('cancels a held pose when the playhead changes and ignores its late release', () => {
  const { binding, node, editor, writes, hit, redraw } = editMixedSelection();
  pointer(hit, 'pointerdown', 100, 70);
  pointer(node, 'pointermove', 112, 78);
  binding.time = 2;
  act(redraw);
  expect(editor.previewBatch).toHaveBeenLastCalledWith();
  pointer(node, 'pointerup', 116, 88);
  expect(writes).not.toHaveBeenCalled();
  pointer(hit, 'pointerdown', 100, 70);
  pointer(node, 'pointermove', 121, 90);
  pointer(node, 'pointerup', 100, 70);
  expect(writes).not.toHaveBeenCalled();
  pointer(hit, 'pointerdown', 100, 70);
  pointer(node, 'pointermove', 100000, 90000);
  expect(host.querySelector('.sniptale-toast-warning[role="status"]')?.textContent).toBe(
    translate('gallery.videoReview.graphicTransformLimit')
  );
  pointer(node, 'pointercancel', 100000, 90000);
  expect(writes).not.toHaveBeenCalled();
});

function visibleStack(elements: Element[]) {
  // jsdom has no layout or hit testing. Keep the actual SVG elements and the browser paint order.
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: () => elements,
  });
}

it('opens the overlap menu, picks a lower layer and enters a group at the double-clicked member', () => {
  const { hit, node, read, press, editor, writes, instance, shape } = editMixedSelection();
  const effect = host.querySelector('[data-annotation-id]')!;
  visibleStack([host, hit, hit, effect]);
  const open = () => sendGraphicPointer(hit, 'contextmenu', 300, 160);
  const items = () => [...node.querySelectorAll('button')];
  open();
  expect(items()).toHaveLength(3);
  press('Escape');
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(node);
  open();
  act(() => items()[2]!.click());
  expect(read()?.ids).toEqual([instance.id]);
  expect(writes).not.toHaveBeenCalled();
  open();
  expect(read()?.ids).toEqual([shape.id]);
  press('Escape');
  press('a', { code: 'KeyA', metaKey: true });
  open();
  act(() => items()[0]!.click());
  const group = editor.lane!.graphicGroups![0]!;
  expect(read()?.group).toEqual(group);
  sendGraphicPointer(hit, 'dblclick', 110, 82);
  expect(read()?.inside).toEqual(group);
  expect(read()?.ids).toEqual([shape.id]);
  act(() => items()[0]!.click());
  expect(read()?.group).toEqual(group);
  expect(writes).toHaveBeenCalledOnce();
  open();
  act(() => items()[0]!.click());
  expect(editor.lane!.graphicGroups).toBeUndefined();
  expect(read()?.units).toBe(2);
});

it('cancels inline typing and commits a changed title once without invoking a graphic shortcut', () => {
  const { editor, lane, redraw, read, press, writes } = editMixedSelection();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const scheduled: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    scheduled.push(callback)
  );
  const title = createReviewAnnotationTextClip('title', 'Original', 0, 4, 2);
  editor.lane = { ...lane, textClips: [title] };
  editor.previewLane = editor.lane;
  act(redraw);
  const text = host.querySelector('[data-graphic-text]')!;
  visibleStack([text]);
  sendGraphicPointer(text, 'dblclick', 130, 85);
  const field = () => host.querySelector('textarea')!;
  expect(field().value).toBe('Original');
  field().value = 'Discard';
  press('Escape', { isComposing: true }, field());
  expect(field().value).toBe('Discard');
  press('Escape', {}, field());
  expect(field()).toBeNull();
  act(() => scheduled.splice(0).forEach((callback) => callback(0)));
  expect(document.activeElement).toBe(
    host.querySelector('[data-ui="gallery.videoReview.graphicSelection"]')
  );
  expect(read()?.ids).toEqual([title.id]);
  expect(writes).not.toHaveBeenCalled();
  press('Enter');
  field().value = 'Edited';
  press('Enter', { metaKey: true }, field());
  expect(field()).toBeNull();
  expect(writes).toHaveBeenCalledOnce();
  expect(editor.lane?.textClips?.[0]?.text).toBe('Edited');
  expect(editor.lane?.shapeClips).toBe(lane.shapeClips);
});

it('selects a focused body before destructive shortcuts and supports layout, stacking and keyboard motion', () => {
  const { hit, shape, instance, press, writes, read, editor } = editMixedSelection();
  press('Escape');
  press('Delete', {}, hit);
  expect(read()?.ids).toEqual([shape.id]);
  expect(writes).not.toHaveBeenCalled();
  act(() => read()!.run('back'));
  expect(editor.lane!.shapeClips![0]!.order).toBeLessThan(editor.lane!.instances[0]!.order);
  act(() => read()!.run('front'));
  expect(editor.lane!.shapeClips![0]!.order).toBeGreaterThan(editor.lane!.instances[0]!.order);
  const effect = host.querySelector('[data-annotation-id]')!;
  press(' ', {}, effect);
  expect(read()?.ids).toEqual([instance.id]);
  press('ArrowUp');
  expect(editor.lane!.instances[0]!.transform.y).toBeCloseTo(instance.transform.y - 1 / 720, 8);
  sendGraphicPointer(hit, 'pointerdown', 130, 90, { shiftKey: true });
  pointer(hit, 'pointerup', 130, 90);
  expect(read()?.units).toBe(2);
  act(() => read()!.run('left', true));
  expect(writes).toHaveBeenCalledTimes(4);
  expect(editor.lane!.shapeClips![0]!.x).toBeCloseTo(0, 8);
  press('g', { ctrlKey: true, code: 'KeyG' });
  expect(read()?.group).toBeDefined();
  press('g', { ctrlKey: true, code: 'KeyG', repeat: true });
  expect(writes).toHaveBeenCalledTimes(5);
  press('d', { metaKey: true, code: 'KeyD' });
  expect(editor.lane?.graphicGroups).toHaveLength(2);
  expect(read()?.group?.id).not.toBe(editor.lane!.graphicGroups![0]!.id);
});

it.each(graphicKinds)('previews %s rotation and resize at the handle before release', (kind) => {
  const { binding, clip } = shapeFixture(kind, { x: 0.25, y: 0.2, width: 0.5, height: 0.6 });
  binding.selectedId = clip.id;
  const svg = render(binding);
  const preview = vi.mocked(binding.editor.previewGesture);
  const grips = kind === 'line' || kind === 'arrow' ? [5, 7] : [2, 5];
  for (const grip of grips) {
    const handle = host.querySelector('[data-handle="resize-' + grip + '"]')!;
    pointer(handle, 'pointerdown', 210, 50);
    pointer(svg, 'pointermove', 226, 58);
    expect(preview.mock.lastCall?.[0].width).not.toBe(clip.width);
    expect(preview.mock.lastCall?.[0].kind).toBe(clip.kind);
    expect(binding.editor.commitGesture).not.toHaveBeenCalled();
    pointer(svg, 'pointercancel', 226, 58);
    preview.mockClear();
  }
  expect(binding.editor.cancelGesture).toHaveBeenCalledTimes(grips.length);
  pointer(host.querySelector('[data-handle="rotate"]')!, 'pointerdown', 220, 50);
  pointer(svg, 'pointermove', 160, 80);
  expect(preview.mock.lastCall?.[0].rotation).toBeCloseTo(90);
  pointer(svg, 'pointermove', 160, 20);
  expect(preview.mock.lastCall?.[0].rotation).toBeCloseTo(-90);
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  pointer(svg, 'pointerup', 160, 20);
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
});

it('previews effect scale, angle and the fixed tip separately before capture loss', () => {
  const { binding, document } = fixture('callout', 'viewport');
  const svg = render(binding);
  const tip = document.objectLayout!.handles![0]!.id;
  for (const handle of ['resize', 'rotate', tip]) {
    const preview = vi.mocked(binding.editor.previewGesture);
    preview.mockClear();
    pointer(host.querySelector('[data-handle="' + handle + '"]')!, 'pointerdown', 180, 51);
    pointer(svg, 'pointermove', 212, 74);
    const patch = preview.mock.lastCall?.[0];
    if (handle === tip) expect(patch?.anchors?.[tip]).toBeDefined();
    else expect(patch?.transform).toBeDefined();
    pointer(svg, 'lostpointercapture', 212, 74);
    expect(binding.editor.commitGesture).not.toHaveBeenCalled();
  }
  expect(binding.editor.cancelGesture).toHaveBeenCalledTimes(3);
});

it('uses the release point for individual grips even when the last move was not delivered', () => {
  const shape = shapeFixture('rectangle', { x: 0.25, y: 0.2, width: 0.5, height: 0.6 });
  shape.binding.selectedId = shape.clip.id;
  const svg = render(shape.binding);
  pointer(host.querySelector('[data-handle="rotate"]')!, 'pointerdown', 210, 50);
  pointer(svg, 'pointerup', 160, 80);
  expect(vi.mocked(shape.binding.editor.previewGesture).mock.lastCall?.[0].rotation).toBeCloseTo(
    90
  );
  expect(shape.binding.editor.commitGesture).toHaveBeenCalledOnce();
  const { binding, instance } = fixture('title', 'viewport');
  const overlay = render(binding);
  pointer(host.querySelector('[data-annotation-id]')!, 'pointerdown', 100, 30);
  pointer(overlay, 'pointermove', 120, 30);
  pointer(overlay, 'pointerup', 140, 30);
  expect(vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0].transform?.x).toBeCloseTo(
    instance.transform.x + 40 / 320
  );
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
});

it('restores a callout tip at its exact starting point without a history command', () => {
  const { binding, document, instance } = fixture('callout', 'viewport');
  const svg = render(binding);
  const tip = document.objectLayout!.handles![0]!.id;
  const patch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  pointer(host.querySelector('[data-handle="' + tip + '"]')!, 'pointerdown', 180, 51);
  pointer(svg, 'pointermove', 212, 74);
  expect(patch()?.anchors?.[tip]).not.toEqual(instance.anchors?.[tip]);
  pointer(svg, 'pointermove', 180, 51);
  expect(patch()?.anchors).toEqual(instance.anchors);
  pointer(svg, 'pointermove', 205, 62);
  expect(patch()?.anchors?.[tip]).not.toEqual(instance.anchors?.[tip]);
  pointer(svg, 'pointerup', 180, 51);
  expect(binding.editor.cancelGesture).toHaveBeenCalledOnce();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
});

it('updates rotation snapping when the modifier changes at a stationary handle', () => {
  const { binding, clip } = shapeFixture('rectangle', { x: 0.25, y: 0.2, width: 0.5, height: 0.6 });
  binding.selectedId = clip.id;
  const svg = render(binding);
  const angle = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0].rotation;
  pointer(host.querySelector('[data-handle="rotate"]')!, 'pointerdown', 210, 50);
  pointer(svg, 'pointermove', 200, 70);
  const free = (Math.atan2(144, 160) * 180) / Math.PI;
  expect(angle()).toBeCloseTo(45);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', metaKey: true })));
  expect(angle()).toBeCloseTo(free);
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' })));
  expect(angle()).toBeCloseTo(45);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true })));
  expect(angle()).toBeCloseTo(free);
  pointer(svg, 'pointerup', 200, 70, true);
  expect(angle()).toBeCloseTo(free);
  expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
});
