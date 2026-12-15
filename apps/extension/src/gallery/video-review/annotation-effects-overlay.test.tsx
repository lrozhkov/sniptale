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
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import {
  createReviewAnnotationGeometry,
  reviewAnnotationBodyGeometry,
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
function render(binding: ReviewAnnotationEditing) {
  act(() =>
    root.render(
      <ReviewAnnotationOverlay
        binding={binding}
        geometry={geometry}
        size={{ width: 320, height: 100 }}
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
function pointer(node: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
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
