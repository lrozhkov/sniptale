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
