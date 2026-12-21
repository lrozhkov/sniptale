// @vitest-environment jsdom
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  drawReviewSceneBackground,
  drawReviewSceneFrame,
} from '../../workflows/video-review/scene-frame';
import { ReviewWebcamShiftPreview } from './webcam-shift-preview';

const decoder = vi.hoisted(() => ({
  frame: vi.fn(),
  hasFrame: true,
  status: 'ready' as 'ready' | 'loading' | 'unavailable' | 'failed',
}));
vi.mock('../../workflows/video-review/scene-frame', () => ({
  drawReviewSceneBackground: vi.fn(),
  drawReviewSceneFrame: vi.fn(),
}));
vi.mock('./use-zoom-preview-source', () => ({
  useZoomPreviewSource: () => null,
  useZoomPreviewFrame: (_loader: unknown, time: number) => {
    decoder.frame(time);
    return {
      frame: decoder.hasFrame
        ? { image: document.createElement('canvas'), width: 160, height: 90 }
        : null,
      status: decoder.status,
      retry: vi.fn(),
    };
  },
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  decoder.frame.mockClear();
  decoder.hasFrame = true;
  decoder.status = 'ready';
  vi.mocked(drawReviewSceneBackground).mockClear();
  vi.mocked(drawReviewSceneFrame).mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
});

function mockCanvasContext() {
  const clearRect = vi.fn();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
    clearRect,
  } as unknown as CanvasRenderingContext2D);
  return { clearRect };
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function CommitProbe(props: { children: ReactNode; onLayout?: (() => void) | undefined }) {
  useLayoutEffect(() => {
    props.onLayout?.();
  });
  return props.children;
}

function mount(
  overrides: Partial<Parameters<typeof ReviewWebcamShiftPreview>[0]> = {},
  onLayout?: () => void
) {
  const onPan = vi.fn();
  act(() =>
    root.render(
      <CommitProbe onLayout={onLayout}>
        <ReviewWebcamShiftPreview
          file={new File(['video'], 'source.webm')}
          time={1}
          resultTime={1}
          segments={[]}
          playing={false}
          scene={{ width: 160, height: 90 }}
          sourceLayout={{ source: { width: 160, height: 90 }, background: { enabled: false } }}
          side="left"
          framing={{ ratio: '1/4', screenPan: { x: 0, y: 0.7 } }}
          camera={() => <button type="button">Camera frame</button>}
          onPan={onPan}
          {...overrides}
        />
      </CommitProbe>
    )
  );
  const source = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.webcamShiftScreen"]'
  )!;
  const image = source.querySelector('canvas')!;
  source.getBoundingClientRect = () => new DOMRect(50, 30, 220.5, 168.75);
  source.setPointerCapture = vi.fn();
  source.hasPointerCapture = vi.fn(() => true);
  source.releasePointerCapture = vi.fn();
  return { source, image, onPan };
}

function pointer(target: HTMLElement, type: string, clientX: number) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX });
  Object.defineProperties(event, { pointerId: { value: 7 }, isPrimary: { value: true } });
  act(() => target.dispatchEvent(event));
}

it('moves only the source locally, clamps the travel, and commits once on release', () => {
  const { source, image, onPan } = mount();
  const initialLeft = image.style.left;
  const initialTop = image.style.top;
  const camera = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.webcamShiftCamera"]'
  )!;
  expect(camera.style.width).toBe('24.5%');

  pointer(source, 'pointerdown', 120);
  pointer(source, 'pointermove', 230);
  expect(image.style.left).toBe('0%');
  expect(image.style.top).toBe(initialTop);
  expect(camera.style.width).toBe('24.5%');
  expect(onPan).not.toHaveBeenCalled();

  pointer(source, 'pointerup', 230);
  pointer(source, 'pointerup', 230);
  expect(onPan).toHaveBeenCalledExactlyOnceWith('x', 1);
  expect(image.style.left).toBe(initialLeft);
});

it.each(['Escape', 'pointercancel', 'lostpointercapture', 'blur'])(
  'clears a source gesture on %s without applying it',
  (cancel) => {
    const { source, image, onPan } = mount();
    const left = image.style.left;
    pointer(source, 'pointerdown', 120);
    pointer(source, 'pointermove', 142);
    expect(image.style.left).not.toBe(left);

    act(() => {
      if (cancel === 'Escape')
        source.dispatchEvent(new KeyboardEvent('keydown', { key: cancel, bubbles: true }));
      else if (cancel === 'blur') window.dispatchEvent(new Event('blur'));
      else source.dispatchEvent(new Event(cancel, { bubbles: true }));
    });
    pointer(source, 'pointerup', 142);
    expect(onPan).not.toHaveBeenCalled();
    expect(image.style.left).toBe(left);
  }
);

it('commits keyboard motion only on the source pane axis', () => {
  const { source, onPan } = mount();
  act(() => {
    source.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    source.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(onPan).toHaveBeenCalledExactlyOnceWith('x', 0.1);
});

it('paints the configured crop into a bounded raster and passes the held sample to both panes', () => {
  const { clearRect } = mockCanvasContext();
  const camera = vi.fn(() => null);
  mount({
    time: 3.98,
    playing: true,
    camera,
    scene: { width: 3200, height: 1800 },
    sourceLayout: {
      source: { width: 1600, height: 900 },
      background: { enabled: false },
      canvas: { width: 3200, height: 1800, crop: { x: 0.2, y: 0.1, width: 0.5, height: 0.5 } },
    },
  });
  expect(decoder.frame).toHaveBeenLastCalledWith(3.98);
  expect(camera).toHaveBeenLastCalledWith(3.98);
  expect(vi.mocked(drawReviewSceneBackground).mock.lastCall?.[1]).toMatchObject({
    canvas: { width: 640, height: 360 },
    background: { enabled: false },
    currentTime: 1,
  });
  expect(clearRect).toHaveBeenCalledWith(0, 0, 640, 360);
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1]).toMatchObject({
    canvas: { width: 640, height: 360 },
    planeOnly: true,
    layout: {
      visibleVideoRect: { x: 0, y: 0, width: 640, height: 360 },
      videoRect: { x: -256, width: 1280, height: 720 },
    },
  });
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1].layout.videoRect.y).toBeCloseTo(-72);
});

it('fits the source inside the result-time Style padding without changing its media sample', () => {
  const { clearRect } = mockCanvasContext();
  const range = { start: 2, end: 4 };
  const style = createQuickEditSourceStyle({
    id: 'padded-source',
    placement: { ...range, visualAnchor: anchorReviewVisualSource(range) },
    appearance: {
      background: {
        enabled: true,
        type: 'solid',
        color: '#ff2233',
        layout: { padding: 16, cornerRadius: 0 },
      },
    },
  })!;
  const sourceStyles = [style];
  const segments = buildReviewTimeMap(6, []);
  mount({ time: 1, resultTime: 1, sourceStyles, segments });
  expect(vi.mocked(drawReviewSceneBackground).mock.lastCall?.[1]).toMatchObject({
    background: { enabled: false },
    currentTime: 1,
  });
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1]).toMatchObject({
    planeOnly: true,
    background: { enabled: false },
    layout: { videoRect: { width: 160, height: 90 } },
  });
  mount({ time: 1, resultTime: 3, sourceStyles, segments });
  expect(decoder.frame).toHaveBeenLastCalledWith(1);
  expect(vi.mocked(drawReviewSceneBackground).mock.lastCall?.[1]).toMatchObject({
    background: { enabled: true },
    currentTime: 3,
  });
  expect(clearRect).toHaveBeenCalledWith(0, 0, 160, 90);
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1]).toMatchObject({
    planeOnly: true,
    background: { enabled: true },
    layout: { contentRect: { x: 16, y: 16, width: 128, height: 58 } },
  });
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1].layout.videoRect.width).toBeLessThan(
    128
  );
});

it('scales source Style paint geometry once to the bounded inspector canvas', () => {
  const { clearRect } = mockCanvasContext();
  mount({
    scene: { width: 3200, height: 1800 },
    sourceLayout: {
      source: { width: 3200, height: 1800 },
      background: {
        enabled: true,
        type: 'solid',
        color: '#ff2233',
        layout: { padding: 100, cornerRadius: 200, blur: 100 },
      },
    },
  });
  expect(vi.mocked(drawReviewSceneBackground).mock.lastCall?.[1]).toMatchObject({
    canvas: { width: 640, height: 360 },
    layout: { contentRect: { x: 20, y: 20, width: 600, height: 320 } },
    background: { layout: { cornerRadius: 40, blur: 20 } },
  });
  expect(clearRect).toHaveBeenCalledWith(0, 0, 640, 360);
  expect(vi.mocked(drawReviewSceneFrame).mock.lastCall?.[1]).toMatchObject({
    canvas: { width: 640, height: 360 },
    planeOnly: true,
    layout: { contentRect: { x: 20, y: 20, width: 600, height: 320 } },
    background: { layout: { cornerRadius: 40, blur: 20 } },
    sceneScale: 0.2,
  });
});

it('paints the current source before the visible canvas can reach the browser paint', () => {
  mockCanvasContext();
  const observe = vi.fn(() => {
    const background = host.querySelector<HTMLCanvasElement>(
      '[data-ui="gallery.videoReview.webcamShiftBackground"]'
    )!;
    const source = host.querySelector<HTMLCanvasElement>(
      '[data-ui="gallery.videoReview.webcamShiftScreen"] canvas'
    )!;
    return {
      hidden: source.hidden,
      width: source.width,
      backgroundWidth: background.width,
    };
  });
  mount({}, observe);
  mount({ scene: { width: 320, height: 180 }, time: 2, resultTime: 2 }, observe);

  expect(observe.mock.results.map(({ value }) => value)).toEqual([
    { hidden: false, width: 160, backgroundWidth: 160 },
    { hidden: false, width: 320, backgroundWidth: 320 },
  ]);
});

it('paints the background without a decoded frame and exits before mutating the foreground canvas', () => {
  const { clearRect } = mockCanvasContext();
  decoder.hasFrame = false;
  decoder.status = 'loading';
  const { image } = mount({ scene: { width: 1001, height: 500 } });
  const background = host.querySelector<HTMLCanvasElement>(
    '[data-ui="gallery.videoReview.webcamShiftBackground"]'
  )!;

  expect(background.width).toBe(640);
  expect(background.height).toBe(320);
  expect(vi.mocked(drawReviewSceneBackground).mock.lastCall?.[1]).toMatchObject({
    canvas: { width: 640, height: 320 },
    background: { enabled: false },
    currentTime: 1,
  });
  expect(image.hidden).toBe(true);
  expect(image.width).toBe(300);
  expect(image.height).toBe(150);
  expect(clearRect).not.toHaveBeenCalled();
  expect(drawReviewSceneFrame).not.toHaveBeenCalled();
});
