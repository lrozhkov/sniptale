// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTimelineHoverGuide, useReviewTimelineHover } from './timeline-hover';
import { useRef } from 'react';

it('updates the pointer marker without rendering the surrounding timeline during a pass', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const preview = vi.fn();
  let renders = 0;
  function Harness() {
    renders++;
    const viewport = useRef<HTMLDivElement>(null);
    const hover = useReviewTimelineHover({
      onPreview: preview,
      busy: false,
      duration: 10,
      gutter: 100,
      width: 1000,
      zoom: 1,
      focusEnabled: false,
      originalEnabled: false,
      sourceRangeTool: false,
      snapRangePreview: false,
      boundaries: undefined,
    });
    return (
      <div data-plane ref={viewport} onPointerMove={hover.move} onPointerLeave={hover.clear}>
        <div data-ui="gallery.videoReview.ruler" />
        <ReviewTimelineHoverGuide
          hoverSource={hover.source}
          viewport={viewport}
          gutter={100}
          width={1000}
        />
      </div>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLDivElement>('[data-plane]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1100, 400));
    Object.defineProperty(plane, 'clientWidth', { value: 1100 });
    const ruler = host.querySelector('[data-ui="gallery.videoReview.ruler"]')!;
    const move = async (x: number) =>
      act(async () =>
        ruler.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x }))
      );
    await move(400);
    const initial = renders;
    for (const x of [450, 500, 525, 490, 600]) {
      await move(x);
      const marker = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.hoverTime"]');
      expect(marker?.style.left).toBe(`${x}px`);
    }
    expect(renders).toBe(initial);
    expect(preview).toHaveBeenLastCalledWith(5);
    const mountedMarker = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.hoverTime"]'
    )!;
    await act(async () =>
      plane.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).toBeNull();
    expect(plane.contains(mountedMarker)).toBe(true);
    expect(mountedMarker.style.visibility).toBe('hidden');
    await move(500);
    expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).toBe(mountedMarker);
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('previews time on ruler, objects and empty lanes but clears for gutter, drag and leave', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host),
    preview = vi.fn();
  function Harness({ busy = false }: { busy?: boolean }) {
    const hover = useReviewTimelineHover({
      onPreview: preview,
      busy,
      duration: 10,
      gutter: 100,
      width: 1000,
      zoom: 1,
      focusEnabled: false,
      originalEnabled: false,
      sourceRangeTool: false,
      snapRangePreview: false,
      boundaries: undefined,
    });
    return (
      <div data-plane onPointerMove={hover.move} onPointerLeave={hover.clear}>
        <div data-ui="gallery.videoReview.ruler" />
        <div data-ui="gallery.videoReview.editBlock">
          <button>speed</button>
        </div>
        <div role="button">annotation</div>
        <div data-ui="gallery.videoReview.webcamTrack" />
        <div data-gap />
      </div>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const plane = host.querySelector<HTMLDivElement>('[data-plane]')!;
    const rect = vi
      .spyOn(plane, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 1100, 400));
    const move = async (target: Element, x: number, buttons = 0) =>
      act(async () => {
        target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, buttons }));
      });
    for (const selector of [
      '[data-ui="gallery.videoReview.ruler"]',
      'button',
      '[role="button"]',
      '[data-ui="gallery.videoReview.webcamTrack"]',
      '[data-gap]',
    ]) {
      await move(host.querySelector(selector)!, 600);
      expect(preview).toHaveBeenLastCalledWith(5);
    }
    await move(plane, 600, 1);
    expect(preview).toHaveBeenLastCalledWith(null);
    await move(plane, 50);
    expect(preview).toHaveBeenLastCalledWith(null);
    await move(plane, 600);
    await act(async () =>
      plane.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
      )
    );
    expect(preview).toHaveBeenLastCalledWith(null);
    await act(async () => root.render(<Harness busy />));
    expect(preview).toHaveBeenLastCalledWith(null);
    await move(plane, 600);
    expect(preview).toHaveBeenLastCalledWith(null);
    rect.mockRestore();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('suppresses redundant clears without active pointer, on option changes, or drags', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host),
    preview = vi.fn();
  function Harness({
    zoom = 1,
    busy = false,
    sourceRangeTool = false,
  }: {
    zoom?: number;
    busy?: boolean;
    sourceRangeTool?: boolean;
  }) {
    const hover = useReviewTimelineHover({
      onPreview: preview,
      busy,
      duration: 10,
      gutter: 100,
      width: 1000,
      zoom,
      focusEnabled: false,
      originalEnabled: false,
      sourceRangeTool,
      snapRangePreview: false,
      boundaries: undefined,
    });
    return (
      <div data-plane onPointerMove={hover.move} onPointerLeave={hover.clear}>
        <div data-ui="gallery.videoReview.ruler" />
        <div data-ui="gallery.videoReview.editBlock">
          <button>cut</button>
        </div>
      </div>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    // No pointer has entered the timeline yet; initial mount and option updates must not emit redundant null clears.
    expect(preview).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness zoom={2} sourceRangeTool />));
    expect(preview).not.toHaveBeenCalled();

    const plane = host.querySelector<HTMLDivElement>('[data-plane]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1100, 400));
    const ruler = host.querySelector('[data-ui="gallery.videoReview.ruler"]')!;
    const block = host.querySelector('[data-ui="gallery.videoReview.editBlock"]')!;
    const move = async (target: Element, x: number, buttons = 0) =>
      act(async () => {
        target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, buttons }));
      });

    // Establish one active hover sample, then clear it once.
    await move(ruler, 600);
    expect(preview).toHaveBeenLastCalledWith(5);
    await act(async () =>
      plane.dispatchEvent(
        new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
      )
    );
    expect(preview).toHaveBeenLastCalledWith(null);
    preview.mockClear();

    // Repeated leaves, gutter moves, active-drag pointermoves, and busy moves while already cleared must be no-ops.
    for (let i = 0; i < 2; i++) {
      await act(async () =>
        plane.dispatchEvent(
          new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
        )
      );
    }
    for (const x of [50, 40, 20]) {
      await move(plane, x);
    }
    for (const [target, x] of [
      [block, 400],
      [block, 450],
      [ruler, 500],
      [ruler, 550],
    ] as const) {
      await move(target, x, 1);
    }
    await act(async () => root.render(<Harness zoom={2} sourceRangeTool busy />));
    await move(ruler, 600);

    expect(preview).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('does not force label geometry during pointer-marker mount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Harness() {
    const viewport = useRef<HTMLDivElement>(null);
    return (
      <div ref={viewport}>
        <ReviewTimelineHoverGuide
          hover={{ time: 2, x: 200, snapped: false, lane: 'ruler' }}
          viewport={viewport}
          gutter={0}
          width={1000}
        />
      </div>
    );
  }
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  const read = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
  try {
    await act(async () => root.render(<Harness />));
    expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).not.toBeNull();
    expect(read).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('clamps a wide label using the asynchronously delivered border box', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let deliver!: ResizeObserverCallback;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        deliver = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  function Harness() {
    const viewport = useRef<HTMLDivElement>(null);
    return (
      <div ref={viewport}>
        <ReviewTimelineHoverGuide
          hover={{ time: 9.95, x: 995, snapped: false, lane: 'seek' }}
          viewport={viewport}
          gutter={0}
          width={1000}
          label="A wider resize duration"
        />
      </div>
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    const label = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.hoverTime"] span'
    )!;
    expect(label.style.transform).toBe('translateX(-65px)');
    const size = { inlineSize: 120, blockSize: 40 };
    await act(async () =>
      deliver(
        [
          {
            target: label,
            contentRect: new DOMRect(0, 0, 120, 40),
            borderBoxSize: [size],
            contentBoxSize: [size],
            devicePixelContentBoxSize: [size],
          },
        ],
        {} as ResizeObserver
      )
    );
    expect(label.style.transform).toBe('translateX(-115px)');
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it(
  'shows the hover guide on the webcam lane like other seek lanes' +
    ' while keeping control, drag, and history semantics',
  async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const preview = vi.fn();
    let sampleRelease!: ReturnType<typeof useReviewTimelineHover>['sampleRelease'];
    function Harness() {
      const viewport = useRef<HTMLDivElement>(null);
      const hover = useReviewTimelineHover({
        viewport,
        onPreview: preview,
        busy: false,
        duration: 10,
        gutter: 100,
        width: 1000,
        zoom: 1,
        focusEnabled: false,
        originalEnabled: false,
        sourceRangeTool: false,
        snapRangePreview: false,
        boundaries: undefined,
      });
      sampleRelease = hover.sampleRelease;
      return (
        <div data-plane ref={viewport} onPointerMove={hover.move} onPointerLeave={hover.clear}>
          <div data-review-track="mouse">
            <div data-mouse-bg />
          </div>
          <div data-ui="gallery.videoReview.webcamTrack">
            <button type="button" data-ui="gallery.videoReview.webcamPosition" />
            <div data-ui="gallery.videoReview.webcamHiddenMarker">
              <button type="button" data-webcam-hidden-body />
            </div>
          </div>
          <div data-ui="gallery.videoReview.historyTrack" />
          <ReviewTimelineHoverGuide
            hoverSource={hover.source}
            viewport={viewport}
            gutter={100}
            width={1000}
          />
        </div>
      );
    }
    try {
      await act(async () => root.render(<Harness />));
      const plane = host.querySelector<HTMLDivElement>('[data-plane]')!;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1100, 400));
      Object.defineProperty(plane, 'clientWidth', { value: 1100 });
      const webcamTrack = host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.webcamTrack"]'
      )!;
      const webcamPosition = host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.webcamPosition"]'
      )!;
      const webcamHidden = host.querySelector<HTMLElement>('[data-webcam-hidden-body]')!;
      const mouseBg = host.querySelector<HTMLElement>('[data-mouse-bg]')!;
      const historyTrack = host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.historyTrack"]'
      )!;
      const move = async (target: Element, x: number, buttons = 0) =>
        act(async () => {
          target.dispatchEvent(
            new MouseEvent('pointermove', { bubbles: true, clientX: x, buttons })
          );
        });
      const guide = () =>
        host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.hoverTime"]');

      await move(mouseBg, 400);
      expect(guide()?.style.left).toBe('400px');
      expect(preview).toHaveBeenLastCalledWith(3);

      await move(webcamTrack, 600);
      expect(guide()?.style.left).toBe('600px');
      expect(preview).toHaveBeenLastCalledWith(5);

      const releaseSample = sampleRelease({
        currentTarget: plane,
        target: webcamTrack,
        clientX: 600,
        clientY: 40,
      } as unknown as Parameters<typeof sampleRelease>[0]);
      expect(releaseSample?.time).toBe(5);
      expect(releaseSample?.hover).toMatchObject({ time: 5, x: 600, lane: 'seek', snapped: false });

      // Webcam markers follow the same control/item semantics as controls on neighboring lanes.
      await move(webcamPosition, 650);
      expect(guide()).toBeNull();
      expect(preview).toHaveBeenLastCalledWith(5.5);

      await move(webcamHidden, 700);
      expect(guide()).toBeNull();
      expect(preview).toHaveBeenLastCalledWith(6);

      // Moving back onto the webcam lane background restores the visible hover guide.
      await move(webcamTrack, 750);
      expect(guide()?.style.left).toBe('750px');
      expect(preview).toHaveBeenLastCalledWith(6.5);

      // Active drag clears both guide and preview; unrelated historyTrack still suppresses the guide.
      await move(webcamTrack, 750, 1);
      expect(guide()).toBeNull();
      expect(preview).toHaveBeenLastCalledWith(null);

      await move(historyTrack, 500);
      expect(guide()).toBeNull();
      expect(preview).toHaveBeenLastCalledWith(4);
    } finally {
      await act(async () => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
);
