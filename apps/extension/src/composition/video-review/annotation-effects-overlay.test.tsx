// @vitest-environment jsdom
import { createLiveTool } from './live-region-edit';
import { readFileSync } from 'node:fs';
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
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import { initializeReviewAnnotationEffectAnchors } from '../../features/video/review/annotation-effects/layout';
import { graphicKinds, type GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';
import {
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
function fixture(name = 'callout', attachment: ReviewAnnotationEffect['attachment'] = 'content') {
  const text = readFileSync(
    name === 'callout'
      ? 'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json'
      : `apps/extension/public/video-effects/animations/${name}.sniptale-animation.json`,
    'utf8'
  );
  const document = readReviewAnnotationEffectDocument(text)!;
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
    snapshotId: 'immutable',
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
    snapshots: [
      {
        id: 'immutable',
        schemaVersion: 'sniptale.animation.v1',
        kind: 'standalone',
        documentId: document.id,
        sha256: '0'.repeat(64),
        retainedByteLength: new TextEncoder().encode(text).length,
        source: text,
        assets: [],
      },
    ],
    segments: [
      { kind: 'keep', sourceStart: 0, sourceEnd: 4, resultStart: 0, resultEnd: 4, rate: 1 },
    ],
    time: 1,
    busy: false,
    onSelect: vi.fn(),
  };
  return { binding, instance, document };
}
function render(binding: ReviewAnnotationEditing, splitScreen?: CameraScreenPanel | null) {
  act(() =>
    root.render(
      <ReviewAnnotationOverlay
        binding={binding}
        geometry={geometry}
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
function pointer(node: Element, type: string, x: number, y: number, altKey = false) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, altKey });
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

it('snaps a pointer move, bypasses with Alt without moving the pointer and cancels without commit', () => {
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
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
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
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  pointer(svg, 'pointerup', 100, 30);
  expect(binding.onSelect).toHaveBeenCalledWith(instance.id);
  expect(binding.editor.previewGesture).not.toHaveBeenCalled();
  expect(
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line')
  ).toHaveLength(0);
});

it('activates Alt snapping when magnet is off, handles toggle flips, and keeps keyboard unsnapped', () => {
  const { binding, instance } = fixture('title', 'viewport');
  instance.transform = { x: 0.295, y: 0.3, width: 0.4, height: 0.2, rotation: 0 };
  binding.magnetEnabled = false;
  const svg = render(binding);
  const body = host.querySelector('[data-annotation-id]')!;
  const patch = () => vi.mocked(binding.editor.previewGesture).mock.lastCall?.[0];
  const guideCount = () =>
    host.querySelectorAll('[data-ui="gallery.videoReview.annotationMagnetGuides"] line').length;

  // Keyboard nudge stays unsnapped even when magnetEnabled is OFF and Alt is held.
  act(() =>
    body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true })
    )
  );
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 1280, 10);
  expect(guideCount()).toBe(0);
  vi.mocked(binding.editor.previewGesture).mockClear();

  // Drag with magnetEnabled=false and no Alt -> unsnapped, no guides.
  pointer(body, 'pointerdown', 100, 30, false);
  pointer(svg, 'pointermove', 101, 30, false);
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  // Press Alt mid-drag -> temporarily inverts OFF -> ON (normal snap + guide), toggle stays false.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(guideCount()).toBeGreaterThan(0);
  expect(binding.magnetEnabled).toBe(false);

  // Release Alt -> immediately returns to OFF and clears guide without mutating toggle.
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);
  expect(binding.magnetEnabled).toBe(false);

  // Press Alt again (ON with guide), then flip global toggle ON while Alt is still held:
  // effective state becomes OFF and immediately clears guide and unsnaps.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(guideCount()).toBeGreaterThan(0);

  render({ ...binding, magnetEnabled: true });
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  // Release Alt while global toggle is ON -> snaps again; flipping global toggle OFF clears guide.
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(guideCount()).toBeGreaterThan(0);

  render({ ...binding, magnetEnabled: false });
  expect(patch()?.transform?.x).toBeCloseTo(0.295 + 1 / 320, 10);
  expect(guideCount()).toBe(0);

  // Subsequent pointermove with altKey=true activates snap, altKey=false clears guide.
  pointer(svg, 'pointermove', 101, 30, true);
  expect(patch()?.transform?.x).toBeCloseTo(0.3, 10);
  expect(guideCount()).toBeGreaterThan(0);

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
    expect(binding.editor.beginGesture).toHaveBeenCalledWith(clip.id);
    expect(binding.editor.commitGesture).toHaveBeenCalledOnce();
    expect(host.querySelector<SVGElement>(`[data-shape-id="${clip.id}"]`)!.style.cursor).toBe(
      'grab'
    );
  }
);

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

it('snaps shape drags with magnetEnabled, supports temporary Alt inversion, and cancels on Escape', () => {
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

  // Hold Alt -> temporarily bypass snapping and clear guides.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(lastPatch()?.x).toBeCloseTo(0.2 + 15 / 320, 8);
  expect(guideCount()).toBe(0);

  // Release Alt -> re-snap.
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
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

it('keeps magnet snapping, Alt bypass, and Escape cancel working in screen CSS pixels during shrink split', () => {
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

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(lastPatch()?.x).toBeCloseTo(0.2 + screenMoveX / (320 * shrink.width), 8);
  expect(splitGuides()).toBe(0);

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(binding.editor.cancelGesture).toHaveBeenCalled();
  expect(binding.editor.commitGesture).not.toHaveBeenCalled();
});
