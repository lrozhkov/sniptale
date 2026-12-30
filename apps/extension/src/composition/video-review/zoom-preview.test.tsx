// @vitest-environment jsdom
import { act, StrictMode, useEffect, type ComponentProps } from 'react';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import * as canvasModule from './zoom-preview-canvas';
import * as raster from './zoom-preview-paint';
import { Path2D } from '@napi-rs/canvas';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as scenePlans from '../../features/video/review/advanced/scene';
import { ReviewZoomPreview } from './zoom-preview';
import { ReviewSpatialToolContext } from './spatial-controls';
import type { ZoomPreviewFrame } from './use-zoom-preview-source';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { QuickEditZoomRegionPatch } from '../../features/video/review/advanced/zoom';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

// Gesture tests need a completed frame; jsdom does not provide a WebGL device.
// Pixel projection is covered by the renderer/browser tests rather than this input fixture.
vi.mock('../../workflows/video-review/spatial-render-session', () => ({
  createReviewSpatialSession: () => ({
    surface(_role: string, width: number, height: number) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return { canvas, context: canvas.getContext('2d')! };
    },
    draw(context: CanvasRenderingContext2D, args: { source: HTMLCanvasElement }) {
      context.drawImage(args.source, 0, 0);
    },
    dispose() {},
  }),
}));

// Interaction cases use the real scheduler with a microtask clock; the preparation
// suite controls the real RAF-to-task clock to prove admission after paint.
vi.mock('../../workflows/video/preview-presentation', async (original) => {
  const actual = await original<typeof import('../../workflows/video/preview-presentation')>();
  return {
    ...actual,
    createReviewPresentationPaintClock: () => {
      let id = 0;
      const active = new Set<number>();
      return {
        requestTick(callback: () => void) {
          const key = ++id;
          active.add(key);
          void Promise.resolve().then(() => {
            if (active.delete(key)) callback();
          });
          return key;
        },
        cancelTick(key: number) {
          active.delete(key);
        },
      };
    },
  };
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Path2D', Path2D);
  defaultLoadFrame.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const background = createQuickEditAdvancedState().background;

const region = (overrides?: Partial<QuickEditZoomRegion>): QuickEditZoomRegion => ({
  id: 'zoom-1',
  start: 2,
  end: 4,
  transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
  ...overrides,
});

const frame: ZoomPreviewFrame = {
  image: document.createElement('canvas'),
  width: 640,
  height: 360,
};

const defaultLoadFrame = vi.fn(async () => frame);

function renderPreview(args: {
  cursorFollowing?: boolean;
  focus?: ComponentProps<typeof ReviewZoomPreview>['focus'];
  playback?: ComponentProps<typeof ReviewZoomPreview>['playback'];
  region?: QuickEditZoomRegion;
  selectedKeyId?: string;
  spatialEdit?: ComponentProps<typeof ReviewZoomPreview>['spatialEdit'];
  sourceTime?: number | null;
  loadFrame?: (sourceTime: number, signal: AbortSignal) => Promise<ZoomPreviewFrame>;
  onInteract?: (time: number) => void;
  onChange?: (patch: QuickEditZoomRegionPatch) => void;
  onPreview?: (patch: QuickEditZoomRegionPatch | null) => void;
}) {
  const onChange = args.onChange ?? vi.fn();
  const loadFrame = args.loadFrame === undefined ? defaultLoadFrame : vi.fn(args.loadFrame);
  act(() => {
    root.render(
      <ReviewZoomPreview
        region={args.region ?? region()}
        {...(args.selectedKeyId === undefined ? {} : { selectedKeyId: args.selectedKeyId })}
        focus={args.focus}
        playback={args.playback}
        cursorFollowing={args.cursorFollowing ?? false}
        {...(args.spatialEdit ? { spatialEdit: args.spatialEdit } : {})}
        background={background}
        source={{ width: 640, height: 360 }}
        sourceTime={args.sourceTime === undefined ? 3 : args.sourceTime}
        loadFrame={loadFrame}
        onInteract={args.onInteract}
        onChange={onChange}
        onPreview={args.onPreview}
      />
    );
  });
  const section = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomPreview"]')!;
  const canvas = () => host.querySelector<HTMLCanvasElement>('canvas')!;
  return { onChange, loadFrame, section, canvas };
}

const pointer = (canvas: HTMLCanvasElement, kind: string, x: number, y = 0) =>
  act(async () => {
    canvas.dispatchEvent(
      new MouseEvent(kind, { bubbles: true, clientX: x, clientY: y, button: 0 })
    );
  });

it.each(['lens', 'zoom', '3d'] as const)(
  'presents the first %s inspector frame after StrictMode remount',
  async (effect) => {
    const selected = region(
      effect === 'lens'
        ? { spotlight: { ...createQuickEditSpotlight(), effect: 'magnify', magnification: 2 } }
        : effect === '3d'
          ? { effect }
          : {}
    );
    await act(async () =>
      root.render(
        <StrictMode>
          <ReviewZoomPreview
            region={selected}
            background={background}
            source={{ width: 640, height: 360 }}
            sourceTime={3}
            loadFrame={defaultLoadFrame}
            onChange={vi.fn()}
          />
        </StrictMode>
      )
    );
    expect(
      host.querySelector('[data-ui="gallery.videoReview.zoomPreview"]')?.getAttribute('data-status')
    ).toBe('ready');
    expect(defaultLoadFrame).toHaveBeenCalled();
    expect(host.querySelector('canvas')).not.toBeNull();
  }
);

it('replaces a failed lens paint with retry and presents the recovered frame', async () => {
  const paint = vi.spyOn(raster, 'paintZoomPreview').mockImplementation(() => {
    throw new Error('device lost');
  });
  const view = renderPreview({
    region: region({
      spotlight: { ...createQuickEditSpotlight(), effect: 'magnify', magnification: 2 },
    }),
  });
  await act(async () => Promise.resolve());
  expect(paint).toHaveBeenCalled();
  expect(view.section().dataset['status']).toBe('failed');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewLoadingOverlay"]')).toBeNull();
  paint.mockRestore();
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  await act(async () => retry.click());
  expect(view.section().dataset['status']).toBe('ready');
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('shows slow frame loading inside the preview without rendering a loading caption', async () => {
  vi.useFakeTimers();
  let finish: (value: ZoomPreviewFrame) => void = () => {};
  renderPreview({
    loadFrame: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const spinner = () => host.querySelector('[data-ui="gallery.videoReview.previewLoadingOverlay"]');
  await act(async () => vi.advanceTimersByTimeAsync(249));
  expect.soft(host.textContent).not.toContain('gallery.videoReview.zoomPreviewLoading');
  expect(spinner()).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(spinner()).not.toBeNull();
  expect(spinner()?.closest('[data-ui="gallery.videoReview.zoomPreview"]')).not.toBeNull();
  await act(async () => finish(frame));
  expect(spinner()).toBeNull();
});

it('keeps fast frame loads free of loading captions and indicators', async () => {
  vi.useFakeTimers();
  const frameRequest = Promise.withResolvers<ZoomPreviewFrame>();
  const view = renderPreview({ loadFrame: () => frameRequest.promise });
  await act(async () => vi.advanceTimersByTimeAsync(120));
  expect(host.textContent).not.toContain('gallery.videoReview.zoomPreviewLoading');
  await act(async () => frameRequest.resolve(frame));
  await act(async () => vi.advanceTimersByTimeAsync(200));
  expect(view.section().dataset['status']).toBe('ready');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewLoadingOverlay"]')).toBeNull();
});

it('loads the mapped source frame once and exposes the Area/Result switch', async () => {
  const view = renderPreview({ sourceTime: 3 });
  await act(async () => Promise.resolve());
  expect(view.loadFrame).toHaveBeenCalledTimes(1);
  expect(view.loadFrame.mock.calls[0]![0]).toBe(3);
  expect(view.section().getAttribute('data-status')).toBe('ready');
  expect(view.section().getAttribute('data-view')).toBe('area');
  const result = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.title === 'gallery.videoReview.zoomPreviewResult'
  )!;
  const mode = view.section().querySelector('[data-ui="gallery.videoReview.previewMode"]')!;
  expect(mode.textContent).toContain('gallery.videoReview.previewSection');
  expect(mode.contains(result)).toBe(true);
  await act(async () => result.click());
  expect(view.section().getAttribute('data-view')).toBe('result');
  expect(view.loadFrame).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  'fixes the selected Zoom point preview to Area (follow: %s)',
  async (cursorFollowing) => {
    const zoom = region();
    zoom.keys = [
      { id: 'start', at: 0, family: 'zoom', transform: zoom.transform },
      { id: 'end', at: 1, family: 'zoom', transform: zoom.transform },
    ];
    const view = renderPreview({
      region: zoom,
      cursorFollowing,
      selectedKeyId: 'start',
      spatialEdit: { region: zoom, revision: 'zoom-start', enabled: true, onCommit: vi.fn() },
    });
    await act(async () => Promise.resolve());
    expect(view.section().getAttribute('data-status')).toBe('ready');
    expect(view.section().getAttribute('data-view')).toBe('area');
    expect(host.querySelector('[title="gallery.videoReview.zoomPreviewResult"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.previewMode"]')).toBeNull();
  }
);

it('publishes live framing without persisting until release', async () => {
  const onChange = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const onPreview = vi.fn();
  const view = renderPreview({ onChange, onPreview });
  await act(async () => Promise.resolve());
  const canvas = view.canvas();
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
  Object.assign(canvas, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await pointer(canvas, 'pointerdown', 120, 67.5);
  // Pointer movement is local until release: cancel never writes a persisted edit.
  expect(onChange).not.toHaveBeenCalled();
  await pointer(canvas, 'pointermove', 9999, -500);
  expect(onChange).not.toHaveBeenCalled();
  expect(onPreview).toHaveBeenLastCalledWith({ centerX: 1, centerY: 0 });
  await pointer(canvas, 'pointerup', 9999);
  expect(onChange).toHaveBeenLastCalledWith({ centerX: 1, centerY: 0 });
});

it('rolls the draft back to its origin on Escape and pointer cancel', async () => {
  const onChange = vi.fn((_patch: QuickEditZoomRegionPatch) => undefined);
  const view = renderPreview({ onChange });
  await act(async () => Promise.resolve());
  const canvas = view.canvas();
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
  Object.assign(canvas, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await pointer(canvas, 'pointerdown', 240, 135);
  await pointer(canvas, 'pointermove', 480, 270);
  expect(onChange).not.toHaveBeenCalled();
  await pointer(canvas, 'pointercancel', 480, 270);
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => {
    canvas.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(onChange).toHaveBeenLastCalledWith({ centerX: 0.51, centerY: 0.5 });
  await act(async () => {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onChange).toHaveBeenLastCalledWith({ centerX: 0.5, centerY: 0.5 });
});

it('rejects a stale frame completion after selecting another region', async () => {
  const signals: AbortSignal[] = [];
  const complete: ((frame: ZoomPreviewFrame) => void)[] = [];
  const painted: (ZoomPreviewFrame | null | undefined)[] = [];
  vi.spyOn(canvasModule, 'ZoomPreviewCanvas').mockImplementation((props) => {
    painted.push(props.frame);
    const ready = props.onPaintReady;
    useEffect(() => {
      ready?.(!!props.frame);
    }, [ready, props.frame]);
    return <canvas />;
  });
  const view = renderPreview({
    sourceTime: 3,
    loadFrame: (_time, signal) => {
      signals.push(signal);
      return new Promise<ZoomPreviewFrame>((resolve) => complete.push(resolve));
    },
  });
  await act(async () => Promise.resolve());
  expect(view.loadFrame).toHaveBeenCalledTimes(1);
  const next = region({ id: 'next-zoom', start: 6, end: 8 });
  await act(async () => {
    root.render(
      <ReviewZoomPreview
        region={next}
        background={background}
        source={{ width: 640, height: 360 }}
        sourceTime={7}
        loadFrame={view.loadFrame}
        onChange={view.onChange}
      />
    );
  });
  expect(signals[0]!.aborted).toBe(true);
  expect(view.loadFrame).toHaveBeenCalledTimes(2);
  expect(view.loadFrame.mock.calls[1]![0]).toBe(7);
  expect(view.section().getAttribute('data-status')).toBe('loading');
  const current = { ...frame, image: document.createElement('canvas') };
  await act(async () => complete[1]!(current));
  expect(painted.at(-1)).toBe(current);
  await act(async () => complete[0]!(frame));
  expect(painted.at(-1)).toBe(current);
  expect(view.section().getAttribute('data-status')).toBe('ready');
});

function unavailableGpu() {
  const requestAdapter = vi.fn(async () => null);
  vi.stubGlobal('navigator', { gpu: { requestAdapter }, userAgent: 'jsdom', language: 'en-US' });
  vi.stubGlobal('VideoFrame', class {});
  return requestAdapter;
}

it.each(['legacy', 'gpu-unavailable'] as const)(
  'reports failures accessibly and retries through the loader (%s)',
  async (backend) => {
    const adapter = backend === 'gpu-unavailable' ? unavailableGpu() : undefined;
    let calls = 0;
    const view = renderPreview({
      loadFrame: async () => {
        calls += 1;
        if (calls === 1) throw new Error('decode failed');
        return frame;
      },
    });
    await act(async () => Promise.resolve());
    expect(view.section().getAttribute('data-status')).toBe('failed');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    if (adapter) expect(adapter).not.toHaveBeenCalled();
    const available = Promise.withResolvers<null>();
    adapter?.mockImplementationOnce(() => available.promise);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.retry"]')!.click()
    );
    if (adapter) {
      expect(view.section().getAttribute('data-status')).toBe('loading');
      await act(async () => available.resolve(null));
    }
    await act(async () => Promise.resolve());
    expect(view.loadFrame).toHaveBeenCalledTimes(2);
    expect(view.section().getAttribute('data-status')).toBe('ready');
  }
);

it.each(['legacy', 'gpu-unavailable'] as const)(
  'skips the load and explains the state when the midpoint has no source frame (%s)',
  async (backend) => {
    if (backend === 'gpu-unavailable') unavailableGpu();
    const view = renderPreview({ sourceTime: null });
    await act(async () => Promise.resolve());
    expect(view.loadFrame).not.toHaveBeenCalled();
    expect(view.section().getAttribute('data-status')).toBe('unavailable');
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'gallery.videoReview.zoomPreviewUnavailable'
    );
  }
);

it('synchronizes framing gestures to the displayed source frame, not unrelated keys', async () => {
  const onInteract = vi.fn();
  const view = renderPreview({ sourceTime: 7.25, onInteract });
  expect(onInteract).not.toHaveBeenCalled();
  await act(async () => Promise.resolve());
  await act(async () =>
    view.canvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(onInteract).toHaveBeenCalledWith(7.25);
  onInteract.mockClear();
  await act(async () =>
    view.canvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  );
  expect(onInteract).not.toHaveBeenCalled();
});

it('drags anywhere inside the following-background Area footprint without click-to-place', async () => {
  const onChange = vi.fn();
  const onPreview = vi.fn();
  await act(async () =>
    root.render(
      <ReviewZoomPreview
        region={region()}
        background={{
          enabled: true,
          type: 'solid',
          color: '#000000ff',
          zoomBehavior: 'follow-video',
          layout: { padding: 100, cornerRadius: 20 },
        }}
        source={{ width: 800, height: 800 }}
        sourceTime={3}
        loadFrame={async () => frame}
        onChange={onChange}
        onPreview={onPreview}
      />
    )
  );
  const canvas = host.querySelector('canvas')!;
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 480));
  Object.assign(canvas, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  // Fitted video is x=60..420; x=132 is source x=.20, inside the drawn .167..833 area.
  await pointer(canvas, 'pointerdown', 132, 240);
  expect(onPreview).toHaveBeenLastCalledWith({ centerX: 0.5, centerY: 0.5 });
  await pointer(canvas, 'pointerup', 132, 240);
  expect(onChange).not.toHaveBeenCalled();
  await pointer(canvas, 'pointerdown', 132, 240);
  await pointer(canvas, 'pointermove', 168, 240);
  await pointer(canvas, 'pointerup', 168, 240);
  expect(onChange).toHaveBeenLastCalledWith({ centerX: 0.6, centerY: 0.5 });
});

it.each(['nw', 'ne', 'sw', 'se'])(
  'resizes Zoom Area from %s using the full canvas coordinate system',
  async (corner) => {
    const onChange = vi.fn();
    const onPreview = vi.fn();
    const view = renderPreview({ onChange, onPreview });
    await act(async () => Promise.resolve());
    const canvas = view.canvas();
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
    Object.assign(canvas, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const area = host.querySelector<HTMLElement>('[data-focus-frame]')!;
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 67.5, 240, 135));
    const grip = area.querySelector<HTMLElement>(`[data-resize="${corner}"]`)!;
    const west = corner.endsWith('w'),
      north = corner.startsWith('n');
    const dispatch = async (target: Element, kind: string, x: number, y: number) =>
      act(async () => {
        const event = new MouseEvent(kind, { bubbles: true, button: 0, clientX: x, clientY: y });
        Object.defineProperty(event, 'pointerId', { value: 7 });
        target.dispatchEvent(event);
      });
    await dispatch(grip, 'pointerdown', west ? 120 : 360, north ? 67.5 : 202.5);
    expect(canvas.setPointerCapture).toHaveBeenCalledWith(7);
    await dispatch(canvas, 'pointermove', west ? 72 : 408, north ? 40.5 : 229.5);
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith(
      expect.objectContaining({ scale: expect.any(Number) })
    );
    await dispatch(canvas, 'pointerup', west ? 72 : 408, north ? 40.5 : 229.5);
    expect(onChange).toHaveBeenCalledTimes(1);
    const patch = onChange.mock.calls[0]![0];
    // Default background has padding: validate actual opposite corner, not an assumed 1/scale crop.
    expect(patch.scale).toBeGreaterThanOrEqual(1);
    expect(patch.scale).toBeLessThan(2);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(area.dataset['controlsVisible']).toBe('true');
  }
);

it.each(['pointercancel', 'lostpointercapture', 'Escape', 'blur'])(
  'rolls back a corner draft on %s and releases capture before later events',
  async (cancellation) => {
    const onChange = vi.fn(),
      onPreview = vi.fn();
    const view = renderPreview({ onChange, onPreview });
    await act(async () => Promise.resolve());
    const canvas = view.canvas();
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
    const release = vi.fn(() =>
      canvas.dispatchEvent(new MouseEvent('lostpointercapture', { bubbles: true }))
    );
    Object.assign(canvas, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: release,
    });
    const area = host.querySelector<HTMLElement>('[data-focus-frame]')!;
    await pointer(
      area.querySelector('[data-resize="se"]')! as HTMLCanvasElement,
      'pointerdown',
      350,
      200
    );
    await pointer(canvas, 'pointermove', 470, 250);
    expect(onPreview).toHaveBeenLastCalledWith(
      expect.objectContaining({ scale: expect.any(Number) })
    );
    await act(async () => {
      if (cancellation === 'Escape')
        canvas.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      else if (cancellation === 'blur') window.dispatchEvent(new Event('blur'));
      else canvas.dispatchEvent(new MouseEvent(cancellation, { bubbles: true }));
    });
    await pointer(canvas, 'pointerup', 470, 250);
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(release).toHaveBeenCalledTimes(1);
  }
);

it('keeps the inspector Zoom area visible before hover and after pointer departure', async () => {
  const view = renderPreview({});
  await act(async () => Promise.resolve());
  const area = () => host.querySelector<HTMLElement>('[data-focus-frame]')!;
  expect(area().getAttribute('data-controls-visible')).toBe('true');
  await pointer(view.canvas(), 'pointermove', 60);
  await pointer(view.canvas(), 'pointerleave', -10);
  expect(area().getAttribute('data-controls-visible')).toBe('true');
  renderPreview({
    region: region({ id: 'zoom-2', transform: { scale: 3, centerX: 0.4, centerY: 0.6 } }),
  });
  await act(async () => Promise.resolve());
  expect(area().getAttribute('data-controls-visible')).toBe('true');
});

it('refreshes the whole Follow Video footprint after scene edits without camera writes', async () => {
  const onChange = vi.fn();
  const loadFrame = vi.fn(async () => frame);
  const selected = region({ transform: { scale: 1.25, centerX: 0.1, centerY: 0.5 } });
  const render = async (
    enabled: boolean,
    zoomBehavior: 'fixed' | 'follow-video',
    padding = 100,
    canvas?: { width: number; height: number }
  ) => {
    await act(async () =>
      root.render(
        <ReviewZoomPreview
          region={selected}
          background={
            enabled
              ? {
                  enabled: true,
                  type: 'solid',
                  color: '#000000ff',
                  zoomBehavior,
                  layout: { padding, cornerRadius: 0 },
                }
              : { enabled: false, zoomBehavior }
          }
          source={{ width: 800, height: 800 }}
          canvas={canvas}
          sourceTime={3}
          loadFrame={loadFrame}
          onChange={onChange}
        />
      )
    );
    return host.querySelector<HTMLElement>('[data-focus-frame]')!;
  };
  let area = await render(true, 'follow-video');
  expect(Number.parseFloat(area.style.left)).toBeCloseTo(2.5);
  expect(Number.parseFloat(area.style.width)).toBeCloseTo(80);
  area = await render(true, 'fixed');
  expect(Number.parseFloat(area.style.left)).toBeCloseTo(12.5);
  expect(Number.parseFloat(area.style.width)).toBeCloseTo(60);
  area = await render(true, 'follow-video', 160);
  expect(Number.parseFloat(area.style.left)).toBeCloseTo(4);
  expect(Number.parseFloat(area.style.width)).toBeCloseTo(80);
  area = await render(true, 'follow-video', 100, { width: 800, height: 400 });
  expect(Number.parseFloat(area.style.left)).toBeCloseTo(7.5);
  expect(Number.parseFloat(area.style.width)).toBeCloseTo(80);
  area = await render(false, 'follow-video');
  expect(Number.parseFloat(area.style.left)).toBeCloseTo(0);
  expect(Number.parseFloat(area.style.width)).toBeCloseTo(80);
  expect(onChange).not.toHaveBeenCalled();
  expect(loadFrame).toHaveBeenCalledTimes(1);
});

it.each(['fixed', 'follow-video'] as const)(
  'keeps the %s framing marker at the rendered center before and during capture',
  async (zoomBehavior) => {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <ReviewZoomPreview
          region={region({ transform: { scale: 1.25, centerX: 0.1, centerY: 0.9 } })}
          background={{
            enabled: true,
            type: 'solid',
            color: '#123456ff',
            zoomBehavior,
            layout: { padding: 100, cornerRadius: 0 },
          }}
          source={{ width: 800, height: 800 }}
          sourceTime={3}
          loadFrame={async () => frame}
          onChange={onChange}
        />
      )
    );
    const canvas = host.querySelector('canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 480));
    Object.assign(canvas, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const marker = host.querySelector<HTMLElement>('.review-focus-center')!;
    expect(Number.parseFloat(marker.style.left)).toBeCloseTo(50);
    expect(Number.parseFloat(marker.style.top)).toBeCloseTo(50);
    const resting = marker.style.cssText;
    await pointer(canvas, 'pointerdown', 204, 276);
    expect(marker.style.cssText).toBe(resting);
    await pointer(canvas, 'pointerup', 204, 276);
    expect(marker.style.cssText).toBe(resting);
    expect(onChange).not.toHaveBeenCalled();
  }
);

const spatialRegion = () =>
  region({
    effect: '3d',
    perspective: { enabled: true, rotateX: 25, rotateY: -30, rotateZ: 12, strength: 0.65 },
    depthOfField: {
      enabled: true,
      mode: 'area',
      x: 0.4,
      y: 0.6,
      width: 0.2,
      softness: 0.05,
      strength: 0.7,
    },
  });
function previewButton(key: string) {
  const button = host.querySelector<HTMLButtonElement>(
    `button[title="gallery.videoReview.${key}"]`
  );
  if (!button) throw new Error(`Missing preview control ${key}`);
  return button;
}

it('keeps manual tool navigation available on an automatic 3D key', async () => {
  const authored = region({
    effect: '3d',
    cursorComposition: { mode: 'left', amount: 0.5, smoothness: 0.6 },
  });
  const onCommit = vi.fn();
  renderPreview({
    region: authored,
    selectedKeyId: 'key',
    spatialEdit: { region: authored, revision: 'selected-key', onCommit },
  });
  await act(async () => Promise.resolve());
  expect(previewButton('spatialToolRotation').disabled).toBe(false);
  await act(async () => previewButton('spatialToolRotation').click());
  expect(previewButton('spatialToolRotation').getAttribute('aria-pressed')).toBe('true');
  expect(onCommit).not.toHaveBeenCalled();
});

it('keeps pose and focus previews interactive on one loaded camera frame', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  const focusTarget = document.createElement('div');
  vi.spyOn(focusTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(420, 160, 356, 200));
  const render = async (target: HTMLDivElement | null, tool: 'tilt' | 'rotation') =>
    act(async () =>
      root.render(
        <ReviewSpatialToolContext.Provider
          value={{
            tool,
            onTool: vi.fn(),
            resetTarget: null,
            contextualToolbar: true,
            focusTarget: target,
          }}
        >
          <ReviewZoomPreview
            region={authored}
            spatialEdit={{ region: authored, revision: 'same-frame', onCommit }}
            background={background}
            source={{ width: 640, height: 360 }}
            sourceTime={3}
            loadFrame={defaultLoadFrame}
            onChange={vi.fn()}
          />
        </ReviewSpatialToolContext.Provider>
      )
    );
  await render(null, 'tilt');
  const pose = host.querySelector('canvas')!;
  host.append(focusTarget);
  const calls = defaultLoadFrame.mock.calls.length;
  await render(focusTarget, 'tilt');
  const focus = focusTarget.querySelector('canvas')!;
  expect(focus).not.toBeNull();
  expect(focus.width).toBe(pose.width);
  expect(focus.height).toBe(pose.height);
  expect(focusTarget.querySelector('[data-tool="focus"]')).not.toBeNull();
  expect(host.querySelector('[data-tool="tilt"]')).not.toBeNull();
  await render(focusTarget, 'rotation');
  expect(host.querySelector('[data-ui="gallery.videoReview.zoomPreview"] canvas')).toBe(pose);
  expect(focusTarget.querySelector('canvas')).toBe(focus);
  expect(onCommit).not.toHaveBeenCalled();
  await act(async () => {
    const center = previewButton('spatialFocusCenter');
    center.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    center.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit.mock.calls[0]?.[0]).toBe('same-frame');
  expect(onCommit.mock.calls[0]?.[1].depthOfField.x).toBeCloseTo(0.41);
  await render(null, 'rotation');
  expect(focusTarget.querySelector('canvas')).toBeNull();
  expect(host.querySelector('canvas')).toBe(pose);
  expect(defaultLoadFrame.mock.calls.length).toBe(calls);
});

it('opens focus controls for a new 3D fragment and preserves stored focus values when switching Off', async () => {
  const authored = region({ effect: '3d' });
  const onCommit = vi.fn();
  renderPreview({ region: authored, spatialEdit: { region: authored, revision: 'new', onCommit } });
  await act(async () => Promise.resolve());
  await act(async () => previewButton('spatialToolFocus').click());
  expect(previewButton('spatialFocusCenter').disabled).toBe(false);
  expect(onCommit).not.toHaveBeenCalled();
  await act(async () => previewButton('depthModeArea').click());
  expect(onCommit.mock.calls[0]?.[1]?.depthOfField).toMatchObject({ enabled: true, mode: 'area' });
  const configured = spatialRegion();
  renderPreview({
    region: configured,
    spatialEdit: { region: configured, revision: 'configured', onCommit },
  });
  await act(async () => Promise.resolve());
  await act(async () => previewButton('depthModeOff').click());
  expect(onCommit).toHaveBeenLastCalledWith('configured', {
    depthOfField: { ...configured.depthOfField, enabled: false },
  });
});

it('keeps spatial navigation read-only, keeps its type boundary, and owns just one decoded frame', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  const onInteract = vi.fn();
  const view = renderPreview({
    region: authored,
    spatialEdit: { region: authored, revision: 'authored', onCommit },
    onInteract,
  });
  await act(async () => Promise.resolve());
  expect(view.section().dataset['view']).toBe('result');
  await act(async () => previewButton('spatialToolTilt').click());
  expect(view.section().dataset['view']).toBe('result');
  expect(view.canvas().tabIndex).toBe(-1);
  expect(host.querySelector('[data-ui="gallery.videoReview.previewMode"]')).toBeNull();
  await act(async () => previewButton('spatialToolRotation').click());
  await act(async () => previewButton('spatialToolFocus').click());
  expect(host.querySelector('[aria-label="gallery.videoReview.spatialToolPosition"]')).toBeNull();
  expect(view.canvas().tabIndex).toBe(-1);
  expect(onInteract).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();
  expect(view.onChange).not.toHaveBeenCalled();
  expect(view.loadFrame).toHaveBeenCalledTimes(1);
});

it.each([
  ['spatialToolPosition', 'spatialResetPosition', { scale: 1.5, centerX: 0.5, centerY: 0.5 }],
  [
    'spatialToolTilt',
    'spatialResetTilt',
    { perspective: { enabled: true, rotateX: 0, rotateY: 0, rotateZ: 12, strength: 0.5 } },
  ],
  [
    'spatialToolRotation',
    'spatialResetRotation',
    { perspective: { enabled: true, rotateX: 25, rotateY: -30, rotateZ: 0, strength: 0.65 } },
  ],
  [
    'spatialToolFocus',
    'spatialResetFocus',
    {
      depthOfField: {
        enabled: false,
        mode: 'depth',
        x: 0.5,
        y: 0.5,
        width: 0.2,
        softness: 0.3,
        strength: 0.5,
      },
    },
  ],
] as const)('scopes %s reset to its authored group', async (tool, reset, patch) => {
  const authored = tool === 'spatialToolPosition' ? region() : spatialRegion();
  const onCommit = vi.fn();
  const view = renderPreview({
    region: authored,
    spatialEdit: { region: authored, revision: 'capture', onCommit },
  });
  await act(async () => Promise.resolve());
  if (tool === 'spatialToolPosition')
    expect(host.querySelector('[aria-label="gallery.videoReview.spatialToolPosition"]')).toBeNull();
  else await act(async () => previewButton(tool).click());
  await act(async () => previewButton(reset).click());
  expect(onCommit).toHaveBeenCalledExactlyOnceWith('capture', patch);
  expect(view.onChange).not.toHaveBeenCalled();
});

it('routes an admitted spatial gesture once without also moving or seeking the Position canvas', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  const onPreview = vi.fn();
  const onInteract = vi.fn();
  const view = renderPreview({
    region: authored,
    spatialEdit: { region: authored, revision: 'capture', onCommit },
    onPreview,
    onInteract,
  });
  await act(async () => Promise.resolve());
  await act(async () => previewButton('spatialToolTilt').click());
  const handle = previewButton('spatialDragTilt');
  const bounds = view.canvas().parentElement!;
  vi.spyOn(bounds, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
  Object.assign(handle, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const send = (type: string, x: number, y: number) =>
    act(async () => {
      handle.dispatchEvent(
        new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })
      );
    });
  await send('pointerdown', 200, 100);
  await send('pointermove', 224, 73);
  await send('pointerup', 248, 73);
  expect(onInteract).toHaveBeenCalledExactlyOnceWith(3);
  expect(onCommit).toHaveBeenCalledExactlyOnceWith('capture', {
    perspective: { ...authored.perspective, rotateX: 34, rotateY: -21 },
  });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(view.onChange).not.toHaveBeenCalled();
  expect(view.loadFrame).toHaveBeenCalledTimes(1);
});

it.each(['canvas', 'region'])(
  'cancels captured spatial coordinates when the %s changes',
  async (change) => {
    const authored = spatialRegion();
    const onPreview = vi.fn();
    const onCommit = vi.fn();
    const loadFrame = vi.fn(async () => frame);
    const render = (width: number, height: number, id = authored.id) => {
      const selected = { ...authored, id };
      return act(async () =>
        root.render(
          <ReviewZoomPreview
            region={selected}
            spatialEdit={{ region: selected, revision: id, onCommit }}
            background={background}
            source={{ width: 640, height: 360 }}
            canvas={{ width, height }}
            sourceTime={3}
            loadFrame={loadFrame}
            onChange={vi.fn()}
            onPreview={onPreview}
          />
        )
      );
    };
    await render(640, 360);
    await act(async () => previewButton('spatialToolFocus').click());
    const center = previewButton('spatialFocusCenter');
    const bounds = host.querySelector('canvas')!.parentElement!;
    vi.spyOn(bounds, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
    const release = vi.fn();
    Object.assign(center, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: release,
    });
    await act(async () =>
      center.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 140 })
      )
    );
    await act(async () =>
      center.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 215, clientY: 140 })
      )
    );
    await render(
      change === 'canvas' ? 360 : 640,
      change === 'canvas' ? 640 : 360,
      change === 'region' ? 'next-region' : authored.id
    );
    expect(release).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(host.querySelector('button[title="gallery.videoReview.spatialFocusCenter"]')).not.toBe(
      center
    );
    if (change === 'canvas')
      expect(host.querySelector('canvas')!.height).toBeGreaterThan(
        host.querySelector('canvas')!.width
      );
    await act(async () =>
      center.dispatchEvent(
        new MouseEvent('pointerup', { bubbles: true, clientX: 215, clientY: 140 })
      )
    );
    expect(onCommit).not.toHaveBeenCalled();
    expect(loadFrame).toHaveBeenCalledTimes(1);
  }
);

it('keeps Area/Result navigation available while following disables manual position dragging', async () => {
  const authored = region();
  const onCommit = vi.fn();
  const view = renderPreview({
    cursorFollowing: true,
    spatialEdit: { region: authored, revision: 'follow', onCommit },
  });
  await act(async () => Promise.resolve());
  expect(previewButton('zoomPreviewResult').disabled).toBe(false);
  const canvas = view.canvas();
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 480, 270));
  await pointer(canvas, 'pointerdown', 20, 20);
  await pointer(canvas, 'pointermove', 80, 80);
  await pointer(canvas, 'pointerup', 80, 80);
  expect(view.onChange).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();
  await act(async () => previewButton('zoomPreviewResult').click());
  expect(view.section().getAttribute('data-view')).toBe('result');
});

it.each(['border', 'spotlight'] as const)(
  'does not prepare a follow-camera plan for a %s edit overlay',
  async (type) => {
    const { createQuickEditBorder, createQuickEditSpotlight } =
      await import('../../features/video/project/scene/focus-appearance');
    vi.spyOn(await import('./border-overlay'), 'ReviewBorderOverlay').mockImplementation(() => (
      <></>
    ));
    vi.spyOn(await import('./spotlight-overlay'), 'ReviewSpotlightOverlay').mockImplementation(
      () => <></>
    );
    const plan = vi.spyOn(scenePlans, 'resolveReviewSceneCameraPlan').mockReturnValue(null);
    const overlay = region({
      [type]: type === 'border' ? createQuickEditBorder() : createQuickEditSpotlight(),
      cursorFocus: {
        path: {
          version: 1,
          mode: 'follow',
          smoothing: 0.5,
          sensitivity: 0.5,
          gapPolicy: 'hold',
          segments: [],
        },
      },
    });
    renderPreview({ region: overlay, focus: { regions: [overlay], time: 3 } });
    await act(async () => Promise.resolve());
    expect(
      host.querySelector(
        '[data-ui="gallery.videoReview.zoomPreview"] > .sniptale-parameter-stack:empty'
      )
    ).toBeNull();
    expect(plan).not.toHaveBeenCalled();
  }
);

it('keeps a published live preview ready when the unrelated paused loader fails', async () => {
  vi.spyOn(canvasModule, 'ZoomPreviewCanvas').mockImplementation((props) => {
    const onPaintReady = props.onPaintReady;
    useEffect(() => {
      onPaintReady?.(true);
    }, [onPaintReady]);
    return <canvas />;
  });
  const video = document.createElement('video');
  const view = renderPreview({
    playback: { video, camera: { scale: 1, centerX: 0.5, centerY: 0.5 } },
    loadFrame: async () => {
      throw new Error('Private paused source failed');
    },
  });
  await act(async () => Promise.resolve());
  expect(view.section().getAttribute('data-playing')).toBe('true');
  expect(view.section().getAttribute('data-status')).toBe('ready');
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it.each([false, true])(
  'resets local view defaults on a new region while retaining navigation (following=%s)',
  async (cursorFollowing) => {
    const loadFrame = vi.fn(async () => frame);
    const view = renderPreview({ cursorFollowing, loadFrame });
    await act(async () => Promise.resolve());
    const area = previewButton('zoomPreviewArea');
    await act(async () =>
      previewButton(cursorFollowing ? 'zoomPreviewArea' : 'zoomPreviewResult').click()
    );
    const next = region({ id: 'zoom-next', start: 6, end: 8 });
    renderPreview({ cursorFollowing, region: next, sourceTime: 7, loadFrame });
    await act(async () => Promise.resolve());
    expect(previewButton('zoomPreviewArea')).toBe(area);
    expect(view.section().dataset['view']).toBe(cursorFollowing ? 'result' : 'area');
  }
);

it('resets local tool and axis for the next region without replacing tool navigation', async () => {
  const loadFrame = vi.fn(async () => frame);
  const authored = spatialRegion();
  const onCommit = vi.fn();
  renderPreview({
    region: authored,
    loadFrame,
    spatialEdit: { region: authored, revision: 'first', onCommit },
  });
  await act(async () => Promise.resolve());
  const tilt = previewButton('spatialToolTilt');
  const axisX = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent === 'X'
  )!;
  await act(async () => axisX.click());
  await act(async () => previewButton('spatialToolFocus').click());
  const next = { ...authored, id: 'spatial-next' };
  renderPreview({
    region: next,
    loadFrame,
    spatialEdit: { region: next, revision: 'next', onCommit },
  });
  await act(async () => Promise.resolve());
  expect(previewButton('spatialToolTilt')).toBe(tilt);
  expect(tilt.getAttribute('aria-pressed')).toBe('true');
  expect(previewButton('spatialAxisBoth').getAttribute('aria-pressed')).toBe('true');
  expect(onCommit).not.toHaveBeenCalled();
});

it('preserves the inspector-owned shared tool when the region changes', async () => {
  const loadFrame = vi.fn(async () => frame);
  const onTool = vi.fn();
  const onCommit = vi.fn();
  const render = (selected: QuickEditZoomRegion) =>
    act(async () =>
      root.render(
        <ReviewSpatialToolContext value={{ tool: 'rotation', onTool, resetTarget: null }}>
          <ReviewZoomPreview
            region={selected}
            spatialEdit={{ region: selected, revision: selected.id, onCommit }}
            background={background}
            source={{ width: 640, height: 360 }}
            sourceTime={3}
            loadFrame={loadFrame}
            onChange={vi.fn()}
          />
        </ReviewSpatialToolContext>
      )
    );
  const first = spatialRegion();
  await render(first);
  const navigation = previewButton('spatialToolRotation');
  await render({ ...first, id: 'shared-next' });
  expect(previewButton('spatialToolRotation')).toBe(navigation);
  expect(navigation.getAttribute('aria-pressed')).toBe('true');
  expect(onTool).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();
});

function attachTiltCapture(svg: SVGSVGElement) {
  let captured = false;
  const setPointerCapture = vi.fn(() => {
    captured = true;
  });
  const hasPointerCapture = vi.fn(() => captured);
  const releasePointerCapture = vi.fn(() => {
    captured = false;
  });
  Object.assign(svg, { setPointerCapture, hasPointerCapture, releasePointerCapture });
  return { setPointerCapture, hasPointerCapture, releasePointerCapture };
}

function sendTiltPointer(
  target: Element,
  type: string,
  init: { button?: number; clientX?: number; clientY?: number; pointerId?: number } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 3 });
  return act(async () => {
    target.dispatchEvent(event);
  });
}

it('unavailable 3D preview uses interactive tilt schematic for drag preview, axis locks, and commit', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  const onPreview = vi.fn();
  const view = renderPreview({
    region: authored,
    sourceTime: null,
    spatialEdit: { region: authored, revision: 'tilt', onCommit },
    onPreview,
  });
  await act(async () => Promise.resolve());
  expect(view.section().dataset['status']).toBe('unavailable');
  expect(host.querySelector('[role="status"]')?.className).toContain('sr-only');
  const svg = host.querySelector<SVGSVGElement>(
    'svg[data-ui="gallery.videoReview.spatialTiltSchematic"]'
  )!;
  expect(svg.getAttribute('role')).toBe('application');
  expect(svg.dataset['drag']).toBe('tilt');
  expect(svg.querySelector('title')?.textContent).toBe('gallery.videoReview.spatialDragTilt');
  const capture = attachTiltCapture(svg);

  await sendTiltPointer(svg, 'pointerdown', { button: 2, clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 110, clientY: 92 });
  await sendTiltPointer(svg, 'pointerup', { clientX: 110, clientY: 92 });
  expect(capture.setPointerCapture).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();

  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointerup', { clientX: 100, clientY: 100 });
  expect(onCommit).not.toHaveBeenCalled();
  expect(onPreview).toHaveBeenLastCalledWith(null);

  onPreview.mockClear();
  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 110, clientY: 92 });
  const previewCalls = onPreview.mock.calls.length;
  expect(onPreview).toHaveBeenLastCalledWith({
    perspective: { ...authored.perspective, enabled: true, rotateX: 33, rotateY: -20 },
  });
  await sendTiltPointer(svg, 'pointermove', { clientX: 110, clientY: 92 });
  expect(onPreview).toHaveBeenCalledTimes(previewCalls);
  expect(onCommit).not.toHaveBeenCalled();
  await sendTiltPointer(svg, 'pointerup', { clientX: 110, clientY: 92 });
  expect(onCommit).toHaveBeenCalledExactlyOnceWith('tilt', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 33, rotateY: -20 },
  });
  expect(onPreview).toHaveBeenLastCalledWith(null);

  const axisButton = (text: string) =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;
  await act(async () => axisButton('X').click());
  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 120, clientY: 90 });
  await sendTiltPointer(svg, 'pointerup', { clientX: 120, clientY: 90 });
  expect(onCommit).toHaveBeenLastCalledWith('tilt', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 35, rotateY: -30 },
  });

  await act(async () => axisButton('Y').click());
  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 115, clientY: 80 });
  await sendTiltPointer(svg, 'pointerup', { clientX: 115, clientY: 80 });
  expect(onCommit).toHaveBeenLastCalledWith('tilt', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 25, rotateY: -15 },
  });
});

it('tilt schematic cancels active drags on Escape, pointer cancel, lost capture, and disable', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  const onPreview = vi.fn();
  renderPreview({
    region: authored,
    sourceTime: null,
    spatialEdit: { region: authored, revision: 'cancel', onCommit },
    onPreview,
  });
  await act(async () => Promise.resolve());
  const svg = host.querySelector<SVGSVGElement>(
    'svg[data-ui="gallery.videoReview.spatialTiltSchematic"]'
  )!;
  attachTiltCapture(svg);

  await sendTiltPointer(svg, 'pointercancel');
  expect(onPreview).not.toHaveBeenCalled();

  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 112, clientY: 90 });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await sendTiltPointer(svg, 'pointerup', { clientX: 112, clientY: 90 });
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onCommit).not.toHaveBeenCalled();

  for (const cancelType of ['pointercancel', 'lostpointercapture'] as const) {
    await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
    await sendTiltPointer(svg, 'pointermove', { clientX: 115, clientY: 95 });
    await sendTiltPointer(svg, cancelType, { clientX: 115, clientY: 95 });
    await sendTiltPointer(svg, 'pointerup', { clientX: 115, clientY: 95 });
    expect(onPreview).toHaveBeenLastCalledWith(null);
    expect(onCommit).not.toHaveBeenCalled();
  }

  await sendTiltPointer(svg, 'pointerdown', { clientX: 100, clientY: 100 });
  await sendTiltPointer(svg, 'pointermove', { clientX: 115, clientY: 95 });
  renderPreview({
    region: authored,
    sourceTime: null,
    spatialEdit: { region: authored, revision: 'cancel', enabled: false, onCommit },
    onPreview,
  });
  await act(async () => Promise.resolve());
  expect(onPreview).toHaveBeenLastCalledWith(null);
  expect(onCommit).not.toHaveBeenCalled();
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('role')).toBeNull();
});

it('tilt schematic handles keyboard arrows, shift step, clamping, and non-interactive fallback', async () => {
  const authored = spatialRegion();
  const onCommit = vi.fn();
  renderPreview({
    region: authored,
    sourceTime: null,
    spatialEdit: { region: authored, revision: 'keys', onCommit },
  });
  await act(async () => Promise.resolve());
  const svg = () =>
    host.querySelector<SVGSVGElement>('svg[data-ui="gallery.videoReview.spatialTiltSchematic"]')!;
  const press = (key: string, shiftKey = false) =>
    act(async () => {
      svg().dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
    });

  await press('ArrowUp');
  expect(onCommit).toHaveBeenLastCalledWith('keys', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 26, rotateY: -30 },
  });
  await press('ArrowDown', true);
  expect(onCommit).toHaveBeenLastCalledWith('keys', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 20, rotateY: -30 },
  });
  await press('ArrowRight');
  expect(onCommit).toHaveBeenLastCalledWith('keys', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 25, rotateY: -29 },
  });
  await press('ArrowLeft', true);
  expect(onCommit).toHaveBeenLastCalledWith('keys', {
    perspective: { ...authored.perspective, enabled: true, rotateX: 25, rotateY: -35 },
  });

  const callsAfterArrows = onCommit.mock.calls.length;
  await press('Tab');
  expect(onCommit).toHaveBeenCalledTimes(callsAfterArrows);

  const axisY = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === 'Y'
  )!;
  await act(async () => axisY.click());
  await press('ArrowUp');
  expect(onCommit).toHaveBeenCalledTimes(callsAfterArrows);

  const clamped = region({
    effect: '3d',
    perspective: { enabled: true, rotateX: 60, rotateY: -60, rotateZ: 0, strength: 0.5 },
  });
  renderPreview({
    region: clamped,
    sourceTime: null,
    spatialEdit: { region: clamped, revision: 'clamped', onCommit },
  });
  await act(async () => Promise.resolve());
  await press('ArrowLeft');
  expect(onCommit).toHaveBeenCalledTimes(callsAfterArrows);

  renderPreview({ region: region({ effect: '3d' }), sourceTime: null });
  await act(async () => Promise.resolve());
  expect(svg().getAttribute('aria-hidden')).toBe('true');
  expect(svg().querySelector('title')).toBeNull();
  expect(host.querySelector('button[title="gallery.videoReview.spatialToolTilt"]')).toBeNull();
  await press('ArrowUp');
  expect(onCommit).toHaveBeenCalledTimes(callsAfterArrows);
});
