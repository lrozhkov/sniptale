// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, Suspense, startTransition, useRef, useState } from 'react';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { createReviewPlaybackPresentationClock } from './playback-presentation-clock.test-support';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewAnchor, ReviewAnnotation } from '../../features/video/review/types';
import { ReviewTimelineHoverGuide } from './timeline-hover';
import { ReviewTimeline } from './timeline';
import {
  SequenceControlsContext,
  useReviewSequenceControls,
  type Controls,
} from './sequence-controls';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { sameSequenceLayout, useSequenceLayout, useRangeRevision } from './use-sequence';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ProjectStructure } from '../../features/video/review/montage/structure';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { markerWrites, structureKeys, useReviewEditorShortcuts } from './use-review-shortcuts';
import { StructureProvider, useStructure } from './project-structure';
import { TaskRailContext, ReviewCommentMarkers } from './timeline-comment-markers';
import {
  ReviewFeedbackProvider,
  ReviewFeedbackHost,
  ReviewIssue,
  useReviewToast,
} from './feedback';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { StructurePointRail, StructureStrip, StructureTools } from './structure-strip';
import { MarkerForm } from './structure-panel';
import { ReviewTimelinePointerCaptureContext } from './use-review-selection';
import * as i18n from '../../platform/i18n';
import {
  timelineDragScroll,
  useTimelineDragScroll,
  useReviewTimelineNavigation,
  useReviewTimelineGeometry,
} from './timeline-geometry';
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const environment = {
  host: null as HTMLDivElement | null,
  root: null as Root | null,
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  environment.host = document.createElement('div');
  environment.root = createRoot(environment.host);
});

afterEach(async () => {
  await act(async () => environment.root!.unmount());
  vi.unstubAllGlobals();
});

it('keeps manual seconds per pixel across edits and resets scrolling on fit', () => {
  let navigation!: ReturnType<typeof useReviewTimelineNavigation>;
  function Harness({ duration }: { duration: number }) {
    const viewport = useRef<HTMLDivElement>(null);
    navigation = useReviewTimelineNavigation(
      { extended: true, duration, time: 5, playing: false, onSeek: vi.fn() },
      { viewport, gutter: 0, width: 704 }
    );
    return <div ref={viewport} />;
  }
  act(() => environment.root!.render(<Harness duration={10} />));
  const viewport = environment.host!.firstElementChild!;
  act(() => navigation.onZoom(2));
  expect(viewport.scrollLeft).toBe(304);
  act(() => environment.root!.render(<Harness duration={15} />));
  expect(navigation.zoom).toBe(3);
  expect(viewport.scrollLeft).toBe(304);
  act(() => navigation.onZoom(1));
  expect(viewport.scrollLeft).toBe(0);
  act(() => environment.root!.render(<Harness duration={20} />));
  expect(navigation.zoom).toBe(1);
});

it('extends the workspace at a stationary edge and restores it on cancellation', () => {
  const viewport = document.createElement('div');
  const workspace = document.createElement('div');
  workspace.setAttribute('data-review-workspace', '');
  Object.defineProperty(workspace, 'offsetWidth', { value: 800 });
  viewport.append(workspace);
  document.body.append(viewport);
  const scroll = timelineDragScroll(workspace, 800)!;
  let step!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    step = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const refresh = vi.fn();
  function Harness() {
    useTimelineDragScroll(scroll, refresh);
    return null;
  }
  try {
    act(() => environment.root!.render(<Harness />));
    const now = performance.now();
    act(() => step(now + 50));
    act(() => step(now + 100));
    expect(scroll.offset()).toBe(64);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(workspace.style.getPropertyValue('--review-extension')).toBe('232px');
    scroll.clientX = 400;
    act(() => step(now + 150));
    expect(scroll.offset()).toBe(64);
    act(() => environment.root!.render(null));
    expect(viewport.scrollLeft).toBe(0);
    expect(workspace.style.getPropertyValue('--review-extension')).toBe('');
  } finally {
    viewport.remove();
  }
});

function renderTimeline(overrides: Partial<Parameters<typeof ReviewTimeline>[0]> = {}) {
  const props: Parameters<typeof ReviewTimeline>[0] = {
    duration: 4,
    time: 2,
    playing: false,
    selection: { kind: 'point', time: 2 },
    annotations: [],
    markers: [],
    onSeek: vi.fn(),
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    onMarker: vi.fn(),
    onComment: vi.fn(),
    ...overrides,
  };
  act(() => environment.root!.render(<ReviewTimeline {...props} />));
  return { props, host: environment.host! };
}

type PlaneEvent = { type: string; x: number; button?: number };

it('keeps independent event rows and the timeline height budget across empty archive windows', () => {
  const { host } = renderTimeline({
    sourceId: 'recording-a',
    cursorArchiveAvailable: true,
    markers: [{ ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 1, end: 1 }],
  });
  const timeline = host.querySelector('[data-ui="gallery.videoReview.timeline"]')!;
  const budget = timeline.className;
  const height = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.historyStrip"]')!
    .style.height;
  renderTimeline({ sourceId: 'recording-a', cursorArchiveAvailable: true });
  expect(timeline.className).toBe(budget);
  expect(host.querySelector('[data-ui="gallery.videoReview.historyTrack"]')).toBeNull();
  expect(host.querySelector('[data-review-track="mouse"]')).not.toBeNull();
  expect(host.querySelector('[data-review-track="keyboard"]')).not.toBeNull();
  expect(
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.historyStrip"]')!.style.height
  ).toBe(height);
  expect(host.querySelectorAll('[data-history-family]')).toHaveLength(2);
  expect(host.querySelector('[data-history-family="cursor"]')).toBeNull();
  renderTimeline({ sourceId: 'recording-b', cursorArchiveAvailable: false });
  expect(host.querySelector('[data-ui="gallery.videoReview.historyTrack"]')).toBeNull();
});

it('shows hundredths in playback time with correct minute rollover', () => {
  const { host } = renderTimeline({ time: 59.999, duration: 72.345 });
  expect(host.querySelector('[data-toolbar-transport]')?.textContent).toContain(
    '1:00.00 / 1:12.35'
  );
});

it('keeps the transport icon-only and stable while its accessible Play/Pause action changes', () => {
  const { host, props } = renderTimeline();
  const play = host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.play"]')!;
  expect(play.title).toBe('gallery.videoReview.play');
  expect(play.textContent).toBe('');
  expect(play.querySelector('svg.lucide-play')).not.toBeNull();
  expect(play.getAttribute('data-review-toolbar-button')).toBeNull();
  act(() => play.click());
  expect(props.onPlay).toHaveBeenCalledOnce();
  renderTimeline({ playing: true });
  const pause = host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.pause"]')!;
  expect(pause.title).toBe('gallery.videoReview.pause');
  expect(pause.textContent).toBe('');
  expect(pause.querySelectorAll('svg rect')).toHaveLength(2);
  expect(pause.className).toBe(play.className);
});

it('navigates to kept source endpoints without changing selection or playback and reveals them when zoomed', () => {
  const selection: ReviewAnchor = { kind: 'range', start: 3, end: 5 };
  const edits = [
    { id: 'head', kind: 'cut' as const, start: 0, end: 2, requestedStart: 0, requestedEnd: 2 },
    { id: 'tail', kind: 'cut' as const, start: 8, end: 10, requestedStart: 8, requestedEnd: 10 },
  ];
  const { host, props } = renderTimeline({
    duration: 10,
    time: 2,
    edits,
    selection,
  });
  const start = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.timelineStart"]'
  )!;
  const end = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.timelineEnd"]'
  )!;
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  expect(start.disabled).toBe(true);
  expect(end.disabled).toBe(false);
  expect(end.title).toBe('gallery.videoReview.timelineEnd');
  changeZoom(host, '50');
  act(() => end.click());
  expect(props.onSeek).toHaveBeenCalledExactlyOnceWith(8, false);
  expect(viewport.scrollLeft).toBeGreaterThan(0);
  expect(props.onSelect).not.toHaveBeenCalled();
  expect(props.onPlay).not.toHaveBeenCalled();
  renderTimeline({ duration: 10, time: 8, edits, selection });
  expect(end.disabled).toBe(true);
  act(() => start.click());
  expect(viewport.scrollLeft).toBe(0);
});

function planeWithMetrics(host: HTMLDivElement) {
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 400, 80)
  );
  Object.assign(plane, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
  });
  return plane;
}

function dispatchPlane(plane: HTMLElement, events: PlaneEvent[]) {
  for (const event of events) {
    const target =
      event.type === 'pointerdown' && plane.dataset['ui'] === 'gallery.videoReview.timePlane'
        ? (plane.querySelector('[data-ui="gallery.videoReview.sourceLane"]') ?? plane)
        : plane;
    act(() =>
      target.dispatchEvent(
        new MouseEvent(event.type, {
          bubbles: true,
          button: event.button ?? 0,
          clientX: event.x,
        })
      )
    );
  }
}

function hoverAt(target: Element, x: number) {
  act(() => target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x })));
}

it('clears hover feedback on pointer leave and leaves disabled seeking neutral', () => {
  const { host } = renderTimeline({ busy: true });
  const plane = planeWithMetrics(host);
  hoverAt(host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!, 100);
  expect(plane.style.cursor).toBe('default');
  expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).toBeNull();
  act(() => plane.dispatchEvent(new MouseEvent('pointerleave', { bubbles: true })));
  expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).toBeNull();
});

it('keeps a usable ruler width while track labels and viewport are temporarily unmeasurable', () => {
  let measure = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        measure = () => callback([], this as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const { host } = renderTimeline();
  host.querySelector('[data-track-label]')?.remove();
  host.querySelector('[data-track-controls]')?.remove();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(0);
  act(() => measure());
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  expect(plane.style.getPropertyValue('--review-track-gutter')).toBe('0px');
  expect(plane.querySelector('[data-ui="gallery.videoReview.ruler"]')).not.toBeNull();
});

it('does not observe geometry before the viewport mounts', () => {
  function DetachedGeometry() {
    useReviewTimelineGeometry();
    return null;
  }
  act(() => environment.root!.render(<DetachedGeometry />));
  expect(environment.host!.childElementCount).toBe(0);
});

it('follows live playback without parent renders and leaves user scrolling in control', () => {
  const clock = createReviewPlaybackPresentationClock(() => true);
  let playing = false,
    renders = 0,
    now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 101));
  let navigation!: ReturnType<typeof useReviewTimelineNavigation>;
  function Harness() {
    renders++;
    const viewport = useRef<HTMLDivElement>(null);
    navigation = useReviewTimelineNavigation(
      {
        duration: 10,
        time: 0,
        playing,
        onSeek: vi.fn(),
      },
      { viewport, gutter: 0, width: 800 }
    );
    return <div ref={viewport} />;
  }
  const render = () =>
    act(() =>
      environment.root!.render(
        <ReviewPlaybackPresentationClockContext value={clock}>
          <Harness />
        </ReviewPlaybackPresentationClockContext>
      )
    );
  render();
  act(() => navigation.onZoom(2));
  playing = true;
  render();
  const node = environment.host!.firstElementChild as HTMLDivElement;
  const before = renders;
  act(() => clock.publish(6));
  expect(node.scrollLeft).toBe(800);
  expect(renders).toBe(before);
  node.scrollLeft = 200;
  act(() => navigation.follow.onScroll());
  act(() => clock.publish(8));
  expect(node.scrollLeft).toBe(200);
  expect(renders).toBe(before);
});

it('keeps source traversal visible after a freeze when a removed span has no result position', () => {
  const clock = createReviewPlaybackPresentationClock(() => true);
  clock.publish(2.5);
  const { props } = renderTimeline({
    duration: 4,
    time: 2.5,
    playing: true,
    edits: [
      {
        id: 'freeze',
        kind: 'freeze',
        start: 1,
        end: 1,
        requestedStart: 1,
        requestedEnd: 1,
        duration: 2,
        frameTime: 0.98,
        frameDuration: 0.04,
      },
      { id: 'cut', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
    ],
  });
  const renderClock = (value: typeof clock & { readResult?(): number | null }) =>
    act(() =>
      environment.root!.render(
        <ReviewPlaybackPresentationClockContext value={value}>
          <ReviewTimeline {...props} />
        </ReviewPlaybackPresentationClockContext>
      )
    );
  const left = () =>
    environment.host!.querySelector<HTMLElement>('[data-ui="gallery.videoReview.playhead"]')!.style
      .transform;
  renderClock(clock);
  const sourcePosition = left();
  expect(Number.parseFloat(sourcePosition.slice('translateX('.length))).toBeGreaterThan(0);
  renderClock({ ...clock, readResult: () => null });
  expect(left()).toBe(sourcePosition);
});

it('previews the boundary that basic cut drawing will select', () => {
  const { host } = renderTimeline({
    sourceRangeTool: true,
    snapRangePreview: true,
    boundaries: [0, 1, 2, 3, 4],
  });
  const plane = planeWithMetrics(host);
  hoverAt(host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!, 137);
  const guide = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.hoverTime"]')!;
  expect(guide.dataset['snapped']).toBe('true');
  expect(guide.textContent).toBe('1.0');
  expect(guide.style.left).toBe(
    `${100 + Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'))}px`
  );
});

it('keeps original time coordinates through zoom and preserves separate comment navigation', () => {
  const annotation = { id: 'a', text: 'Comment', anchor: { kind: 'point' as const, time: 2 } };
  const marker = {
    ref: { kind: 'action' as const, id: 'click' },
    eventType: 'CLICK',
    start: 1,
    end: 1.1,
  };
  const { host, props } = renderTimeline({ annotations: [annotation], markers: [marker] });
  expect(host.querySelector('[aria-label="gallery.videoReview.point"]')).toBeNull();
  expect(host.querySelector('input[type="number"]')).toBeNull();
  changeZoom(host, '25');
  expect(
    host.querySelector('[aria-label="gallery.videoReview.position"]')?.getAttribute('aria-valuemax')
  ).toBe('4');
  const plane = planeWithMetrics(host);
  dispatchPlane(plane, [{ type: 'pointerdown', x: 300 }]);
  expect(props.onSeek).toHaveBeenCalledWith(3);
  expect(props.onSelect).toHaveBeenCalledWith({ kind: 'point', time: 3 });
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[title="gallery.videoReview.eventClick · 1.0–1.1"]')!
      .click()
  );
  expect(props.onMarker).toHaveBeenCalledWith(marker);
  act(() => host.querySelector<HTMLButtonElement>('[title="Comment"]')!.click());
  expect(props.onComment).toHaveBeenCalledWith(annotation);
});

it('commits a range from a drag and restores the previous state through Escape', () => {
  const onRangeCommit = vi.fn();
  const selection: ReviewAnchor = { kind: 'range', start: 1, end: 3 };
  const { host, props } = renderTimeline({ selection, onRangeCommit, sourceRangeTool: true });
  const plane = planeWithMetrics(host);
  dispatchPlane(plane, [
    { type: 'pointerdown', x: 100 },
    { type: 'pointermove', x: 150 },
    { type: 'pointermove', x: 250 },
    { type: 'pointerup', x: 250 },
  ]);
  expect(props.onSelect).toHaveBeenCalledWith({ kind: 'range', start: 1, end: 2.5 });
  expect(onRangeCommit).toHaveBeenCalledWith({ kind: 'range', start: 1, end: 2.5 });
  dispatchPlane(plane, [
    { type: 'pointerdown', x: 100 },
    { type: 'pointermove', x: 300 },
  ]);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(props.onSeek).toHaveBeenCalledWith(2, false);
  expect(props.onSelect).toHaveBeenCalledWith(selection);
});

it('ignores pointer traffic without a drag and secondary buttons', () => {
  const { host, props } = renderTimeline();
  const plane = planeWithMetrics(host);
  dispatchPlane(plane, [
    { type: 'pointermove', x: 300 },
    { type: 'pointerdown', x: 300, button: 2 },
    { type: 'pointermove', x: 350 },
  ]);
  expect(props.onSeek).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
  dispatchPlane(plane, [
    { type: 'pointerdown', x: 300 },
    { type: 'pointercancel', x: 300 },
    { type: 'pointerup', x: 300 },
  ]);
  expect(props.onSeek).toHaveBeenCalledTimes(2);
  expect(props.onSeek).toHaveBeenLastCalledWith(2, false);
});

it('exposes transport, continuous zoom and fit without a volume control', () => {
  const edits = [
    { id: 'c', kind: 'cut' as const, start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
  ];
  const { host, props } = renderTimeline({ edits });
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.play"]')!.click()
  );
  expect(props.onPlay).toHaveBeenCalled();
  expect(
    host.querySelector('output[title="gallery.videoReview.resultDuration"]')?.textContent
  ).toBe('→ 3.0');
  expect(host.querySelector('[aria-label="gallery.videoReview.volume"]')).toBeNull();
  expect(
    host
      .querySelector<HTMLElement>('[aria-label="videoEditor.timeline.zoom"]')!
      .style.getPropertyValue('--sniptale-color-accent')
  ).toBe('var(--sniptale-color-text-dim)');
  changeZoom(host, '25');
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.fit"]')!.click()
  );
  expect(
    host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!.value
  ).toBe('0');
});

it('marks the selected source edit while preserving neutral surfaces', () => {
  const edits = [
    { id: 'cut', kind: 'cut' as const, start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 2 as const,
      audio: 'mute' as const,
    },
  ];
  const { host } = renderTimeline({
    edits,
    selectedEditId: 'speed',
    selection: { kind: 'range', start: 2, end: 3 },
  });
  const blocks = host.querySelectorAll<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]');
  expect(blocks[0]!.querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
  expect(blocks[1]!.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
  expect(blocks[0]!.classList.contains('review-timeline-item-selected')).toBe(false);
  expect(blocks[1]!.classList.contains('review-timeline-item-selected')).toBe(true);
  expect(blocks[0]!.classList.contains('review-timeline-item-cut')).toBe(true);
  expect(blocks[1]!.classList.contains('review-timeline-item-speed')).toBe(true);
  expect(host.querySelector('[data-ui="gallery.videoReview.sourceRange"]')).toBeNull();
});

it('renders ruler labels at the unit chosen for the current scale', () => {
  const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  try {
    const { host } = renderTimeline();
    const ruler = host.querySelector('[data-ui="gallery.videoReview.ruler"]')!;
    expect(ruler.querySelectorAll('span').length).toBeGreaterThan(0);
    expect([...ruler.querySelectorAll('span')].map((node) => node.textContent)).toEqual([
      '0.0',
      '0.5',
      '1.0',
      '1.5',
      '2.0',
      '2.5',
      '3.0',
      '3.5',
      '4.0',
    ]);
  } finally {
    clientWidth.mockRestore();
  }
});

it('sizes the separate label pane from natural label and control widths without a resize handle', () => {
  const metric = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.hasAttribute('data-track-label')
      ? 130
      : this.hasAttribute('data-track-controls')
        ? 64
        : 0;
  });
  try {
    const { host, props } = renderTimeline();
    const panes = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timelinePanes"]')!;
    expect(panes.style.getPropertyValue('--review-label-width')).toBe('238px');
    expect(host.querySelector('[role="separator"]')).toBeNull();
    expect(props.onSeek).not.toHaveBeenCalled();
  } finally {
    metric.mockRestore();
  }
});

it('keeps the whole playhead inside the plane at the final frame', () => {
  const { host } = renderTimeline({ time: 4 });
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const playhead = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.playhead"]')!;
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  expect(plane.style.width).toBe('100%');
  expect(Number.parseFloat(playhead.style.left)).toBeLessThan(viewport.clientWidth);
  expect(playhead.style.clipPath).toBeTruthy();
});

function changeZoom(host: HTMLElement, value: string) {
  const slider = host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, value);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('clears object selection on empty source-lane seek, leaving interactive action clicks alone', () => {
  const clear = vi.fn();
  const { host } = renderTimeline({ onClearSelection: clear });
  const plane = planeWithMetrics(host);
  dispatchPlane(plane, [
    { type: 'pointerdown', x: 300 },
    { type: 'pointerup', x: 300 },
  ]);
  expect(clear).toHaveBeenCalledTimes(1);
});

it('allows seeking while writes lock track editing, without creating a new range', () => {
  const { props, host } = renderTimeline({ busy: true });
  const plane = planeWithMetrics(host);
  expect(plane.hasAttribute('inert')).toBe(false);
  expect(
    host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')?.closest('[inert]')
  ).not.toBeNull();
  dispatchPlane(plane, [
    { type: 'pointerdown', x: 300 },
    { type: 'pointermove', x: 350 },
    { type: 'pointerup', x: 350 },
  ]);
  expect(props.onSeek).toHaveBeenCalledWith(3, false);
  expect(props.onSelect).not.toHaveBeenCalled();
});

it('routes focus drawing to its own tool and cancels without committing', () => {
  const onFocusRangeCommit = vi.fn();
  const onRangeCommit = vi.fn();
  const onFocusRangePreview = vi.fn();
  const { host, props } = renderTimeline({
    onFocusRangeCommit,
    onFocusRangePreview,
    onRangeCommit,
    zoomTrack: <div data-ui="gallery.videoReview.zoomLane" />,
  });
  const plane = planeWithMetrics(host);
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
  dispatchPlane(lane, [{ type: 'pointerdown', x: 250 }]);
  dispatchPlane(plane, [
    { type: 'pointermove', x: 100 },
    { type: 'pointerup', x: 100 },
  ]);
  expect(onFocusRangeCommit).toHaveBeenCalledExactlyOnceWith({ kind: 'range', start: 1, end: 2.5 });
  expect(onRangeCommit).not.toHaveBeenCalled();
  expect(onFocusRangePreview).toHaveBeenCalledWith({ kind: 'range', start: 1, end: 2.5 });
  expect(onFocusRangePreview).toHaveBeenLastCalledWith(null);
  expect(props.onSelect).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'range' }));
  dispatchPlane(lane, [{ type: 'pointerdown', x: 250 }]);
  dispatchPlane(plane, [{ type: 'pointermove', x: 100 }]);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  dispatchPlane(plane, [{ type: 'pointerup', x: 100 }]);
  expect(onFocusRangeCommit).toHaveBeenCalledTimes(1);
  expect(onFocusRangePreview).toHaveBeenLastCalledWith(null);
});

it('fits the time plane to live CSS width without a resize-observer frame of overflow', () => {
  const { host } = renderTimeline();
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  expect(plane.style.width).toBe('100%');
  expect(viewport.style.overflowX).toBe('hidden');
});

it('keeps export in More and available while timeline edits are busy', async () => {
  const onOpenExport = vi.fn();
  renderTimeline({ busy: true, onOpenExport });
  const buttons = environment.host!.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.toolbar"] button'
  );
  const more = buttons[buttons.length - 1]!;
  expect(more.getAttribute('aria-label')).toBe('gallery.videoReview.moreActions');
  expect(more.disabled).toBe(false);
  await act(async () => more.click());
  const opener = document
    .querySelector(
      '[data-ui="gallery.videoReview.utilityMenu"] [data-ui="gallery.videoReview.openExport"]'
    )
    ?.closest<HTMLButtonElement>('[role="menuitem"]');
  expect(opener).not.toBeNull();
  expect(opener!.textContent).toBe('gallery.videoReview.exportSection');
  expect(opener!.disabled).toBe(false);
  await act(async () => opener!.click());
  expect(onOpenExport).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-ui="gallery.videoReview.utilityMenu"]')).toBeNull();
});

it('cancels focus capture and preview when the drawing capability changes', () => {
  const preview = vi.fn(),
    commit = vi.fn();
  const { host, props } = renderTimeline({
    onFocusRangeCommit: commit,
    onFocusRangePreview: preview,
    zoomTrack: <div data-ui="gallery.videoReview.zoomLane" />,
  });
  const plane = planeWithMetrics(host);
  const focus = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
  dispatchPlane(focus, [
    { type: 'pointerdown', x: 100 },
    { type: 'pointermove', x: 250 },
  ]);
  expect(preview).toHaveBeenCalledWith({ kind: 'range', start: 1, end: 2.5 });
  renderTimeline({ ...props, onFocusRangeCommit: undefined, originalRangeTool: true });
  dispatchPlane(plane, [{ type: 'pointerup', x: 250 }]);
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(commit).not.toHaveBeenCalled();
  expect(plane.releasePointerCapture).toHaveBeenCalled();
});

it('centers the source playhead through repeated zoom changes without seeking or selecting', () => {
  const { host, props } = renderTimeline({ duration: 10, time: 7 });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  const width = viewport.clientWidth - gutter;
  for (const slider of [25, 50, 75, 40, 0]) {
    changeZoom(host, String(slider));
    const zoom = 2 ** (slider / 25);
    const expected = Math.max(0, Math.min(width * (zoom - 1), width * zoom * 0.7 - width / 2));
    expect(viewport.scrollLeft).toBeCloseTo(expected);
  }
  expect(props.onSeek).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
});

it.each([0, 1, 5, 9, 10])(
  'centers or clamps selected source anchor %s even with playhead at start',
  (anchor) => {
    const { host, props } = renderTimeline({ duration: 10, time: 0, zoomAnchor: anchor });
    const viewport = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timelineViewport"]'
    )!;
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const width =
      viewport.clientWidth -
      Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
    for (const value of [25, 50, 75]) {
      changeZoom(host, String(value));
      const zoom = 2 ** (value / 25);
      expect(viewport.scrollLeft).toBeCloseTo(
        Math.max(0, Math.min(width * (zoom - 1), (anchor / 10) * width * zoom - width / 2))
      );
    }
    expect(props.onSeek).not.toHaveBeenCalled();
    expect(props.onSelect).not.toHaveBeenCalled();
  }
);

it('centers a selected held take inside its Freeze interval', () => {
  const { host, props } = renderTimeline({
    duration: 10,
    time: 0,
    edits: [
      {
        id: 'hold',
        kind: 'freeze',
        start: 4,
        end: 4,
        requestedStart: 4,
        requestedEnd: 4,
        frameTime: 4,
        frameDuration: 0.1,
        duration: 2,
      },
    ],
    zoomAnchor: {
      heldAudio: [{ start: 0.25, end: 0.75, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 4 }],
    },
  });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const width =
    viewport.clientWidth - Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  changeZoom(host, '50');
  expect(viewport.scrollLeft).toBeCloseTo((4.5 / 12) * width * 4 - width / 2);
  expect(props.onSeek).not.toHaveBeenCalled();
});

it('centers a retained take after its Freeze has been removed', () => {
  const { host } = renderTimeline({
    duration: 10,
    time: 0,
    zoomAnchor: { heldAudio: [{ start: 4, end: 5, offset: 0, rate: 1 }] },
  });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const width =
    viewport.clientWidth - Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  changeZoom(host, '50');
  expect(viewport.scrollLeft).toBeCloseTo((4.5 / 10) * width * 4 - width / 2);
});

it('defers zoom and its scroll change until the existing before-action gate accepts', () => {
  let accept: (() => void) | undefined;
  const { host, props } = renderTimeline({
    duration: 10,
    time: 7,
    beforeAction: (action) => {
      accept = action;
    },
  });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  changeZoom(host, '50');
  expect(viewport.scrollLeft).toBe(0);
  expect(accept).toBeDefined();
  act(() => accept?.());
  expect(viewport.scrollLeft).toBeGreaterThan(0);
  expect(props.onSeek).not.toHaveBeenCalled();
});

it('zooms with normalized wheel input, clamps the thumb and contains handled gestures', () => {
  const { host, props } = renderTimeline();
  const slider = host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!;
  const parentWheel = vi.fn();
  host.addEventListener('wheel', parentWheel);
  const wheel = (options: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...options });
    act(() => slider.dispatchEvent(event));
    return event;
  };
  expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(5);
  expect(wheel({ deltaY: 1, deltaMode: 1 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(3);
  wheel({ deltaY: 1, deltaMode: 2 });
  expect(slider.valueAsNumber).toBeCloseTo(0);
  expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(0);
  changeZoom(host, '100');
  expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(100);
  expect(parentWheel).not.toHaveBeenCalled();
  expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
  expect(wheel({ deltaY: 0 }).defaultPrevented).toBe(false);
  wheel({ deltaX: 20 });
  expect(slider.valueAsNumber).toBeCloseTo(99);
  expect(props.onSeek).not.toHaveBeenCalled();
  act(() => environment.root!.render(null));
  expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(false);
});

it('admits wheel zoom through the existing pending-note gate', () => {
  let accept: (() => void) | undefined;
  const { host } = renderTimeline({
    beforeAction: (action) => {
      accept = action;
    },
  });
  const slider = host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!;
  act(() =>
    slider.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
  );
  expect(slider.valueAsNumber).toBeCloseTo(0);
  expect(accept).toBeDefined();
  act(() => accept?.());
  expect(slider.valueAsNumber).toBeCloseTo(5);
});

it('blocks playback while an export transaction owns the busy timeline', () => {
  const { host, props } = renderTimeline({ busy: true });
  const play = host.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.videoReview.play"]'
  )!;
  expect(play.disabled).toBe(true);
  act(() => play.click());
  expect(props.onPlay).not.toHaveBeenCalled();
});

it('owns Ctrl+wheel throughout the timeline without changing playback or ordinary scrolling', () => {
  const { host, props } = renderTimeline();
  const timeline = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timeline"]')!;
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const slider = host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!;
  const parentWheel = vi.fn();
  host.addEventListener('wheel', parentWheel);
  const wheel = (target: Element, options: WheelEventInit) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...options });
    act(() => target.dispatchEvent(event));
    return event;
  };
  expect(wheel(viewport, { ctrlKey: true, deltaY: -100 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(5);
  expect(wheel(timeline, { ctrlKey: true, deltaY: 1, deltaMode: 1 }).defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBeCloseTo(3);
  wheel(slider, { ctrlKey: true, deltaY: 1, deltaMode: 2 });
  expect(slider.valueAsNumber).toBe(0);
  expect(wheel(viewport, { ctrlKey: true, deltaY: 100 }).defaultPrevented).toBe(true);
  expect(parentWheel).not.toHaveBeenCalled();
  expect(wheel(viewport, { deltaY: -100 }).defaultPrevented).toBe(false);
  expect(wheel(viewport, { ctrlKey: true, deltaY: 0 }).defaultPrevented).toBe(false);
  expect(wheel(viewport, { ctrlKey: true, metaKey: true, deltaY: -100 }).defaultPrevented).toBe(
    false
  );
  expect(slider.valueAsNumber).toBe(0);
  expect(props.onSeek).not.toHaveBeenCalled();
  expect(props.onSelect).not.toHaveBeenCalled();
  act(() => environment.root!.render(null));
  expect(wheel(timeline, { ctrlKey: true, deltaY: -100 }).defaultPrevented).toBe(false);
});

it('defers Ctrl+wheel zoom until the pending-note gate accepts', () => {
  let accept: (() => void) | undefined;
  const { host } = renderTimeline({
    beforeAction: (action) => {
      accept = action;
    },
  });
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const slider = host.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]')!;
  const event = new WheelEvent('wheel', {
    ctrlKey: true,
    deltaY: -100,
    bubbles: true,
    cancelable: true,
  });
  act(() => viewport.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  expect(slider.valueAsNumber).toBe(0);
  expect(accept).toBeDefined();
  act(() => accept?.());
  expect(slider.valueAsNumber).toBeCloseTo(5);
});

it('keeps a separate ruler marker aligned with the scrolling source playhead', () => {
  const { host } = renderTimeline({ time: 1.5, duration: 4 });
  const ruler = host.querySelector('[data-ui="gallery.videoReview.rulerRow"]')!;
  const cap = ruler.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerPlayhead"]')!;
  const head = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.playhead"]')!;
  expect(cap.style.left).toBe(head.style.left);
  renderTimeline({ time: 3, duration: 4 });
  expect(cap.style.left).toBe(head.style.left);
  expect(ruler.contains(head)).toBe(false);
});

it('retains timeline keyboard focus when a committed row becomes inert', () => {
  const zoomTrack = (
    <div>
      <input aria-label="Child value" />
      <button type="button">Child command</button>
    </div>
  );
  const { host } = renderTimeline({ zoomTrack });
  document.body.appendChild(host);
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const field = host.querySelector<HTMLInputElement>('[aria-label="Child value"]')!;
  const command = Array.from(host.querySelectorAll('button')).find(
    (node) => node.textContent === 'Child command'
  )!;
  const external = document.createElement('button');
  document.body.appendChild(external);
  try {
    for (const target of [field, command]) {
      renderTimeline({ zoomTrack, busy: false });
      target.focus();
      expect(document.activeElement).toBe(target);
      renderTimeline({ zoomTrack, busy: true });
      // jsdom does not implement the native blur caused by an inert ancestor.
      act(() => target.blur());
      expect(document.activeElement).toBe(plane);
    }
    renderTimeline({ zoomTrack, busy: false });
    field.focus();
    act(() => field.blur());
    expect(document.activeElement).toBe(document.body);
    field.focus();
    renderTimeline({ zoomTrack, busy: true });
    act(() => external.focus());
    expect(document.activeElement).toBe(external);
  } finally {
    external.remove();
    host.remove();
  }
});

it('moves the time label away from the cursor while retaining the visible ruler bounds', () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 70, 18)
  );
  const viewport = document.createElement('div');
  const render = (x: number, pointerY: number) =>
    act(() =>
      environment.root!.render(
        <ReviewTimelineHoverGuide
          viewport={{ current: viewport }}
          gutter={100}
          width={700}
          hover={{ x, time: 2, snapped: false, lane: 'ruler', pointerX: x, pointerY }}
        />
      )
    );
  const offset = () => environment.host!.querySelector('span')!.style.transform;
  render(300, 12);
  expect(offset()).toBe('translateX(-78px)');
  render(300, 80);
  expect(offset()).toBe('translateX(4px)');
  render(101, 12);
  expect(offset()).toBe('translateX(32px)');
});

it('reports the actual visible source range after zoom and horizontal scroll', () => {
  const onHistoryRange = vi.fn();
  const { host } = renderTimeline({ duration: 100, time: 0, onHistoryRange });
  expect(onHistoryRange).toHaveBeenLastCalledWith({ start: 0, end: 100 });
  changeZoom(host, '25');
  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  act(() => {
    viewport.scrollLeft = 400;
    viewport.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
  expect(onHistoryRange).toHaveBeenLastCalledWith({ start: 25, end: 75 });
});
it('keeps the archived technical cursor hidden without inventing motion markers', () => {
  const { host } = renderTimeline({ markers: [], cursorArchiveAvailable: true });
  expect(host.querySelector('[data-ui="gallery.videoReview.archivedCursorHistory"]')).toBeNull();
  expect(host.querySelector('[data-history-family="cursor"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.historyTrack"]')).toBeNull();
  expect(host.querySelector('[data-review-track="mouse"]')).not.toBeNull();
  expect(host.querySelector('[data-review-track="keyboard"]')).not.toBeNull();
});

it('does not rebuild animation membership on playhead ticks and refreshes changed effects', async () => {
  const { REVIEW_CLICK_DEFAULT } =
    await import('../../features/video/review/advanced/click-animation');
  let reads = 0;
  const click = {
    ...REVIEW_CLICK_DEFAULT,
    id: 'event',
    get effect() {
      reads++;
      return 'ripple' as const;
    },
  };
  const markers = [
    { ref: { kind: 'action' as const, id: 'event' }, eventType: 'CLICK', start: 1, end: 1 },
  ];
  const clickAnimations = [click],
    onMarker = vi.fn();
  const { host } = renderTimeline({ markers, clickAnimations, onMarker, time: 0 });
  const before = reads;
  renderTimeline({ markers, clickAnimations, onMarker, time: 0.1 });
  renderTimeline({ markers, clickAnimations, onMarker, time: 0.2 });
  expect(reads).toBe(before);
  expect(host.querySelector('[data-animated="true"]')).not.toBeNull();
  renderTimeline({
    markers,
    clickAnimations: [{ ...REVIEW_CLICK_DEFAULT, id: 'event', effect: 'off' }],
    onMarker,
    time: 0.2,
  });
  expect(host.querySelector('[data-animated="true"]')).toBeNull();
});

it('keeps source selection and comment identities while inserted time expands the visible lane', () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2.5,
    end: 3,
    requestedStart: 2.5,
    requestedEnd: 3,
  };
  const note = { id: 'note', text: 'After hold', anchor: { kind: 'point' as const, time: 3.5 } };
  const onSeekResult = vi.fn();
  const onEdit = vi.fn();
  const { host, props } = renderTimeline({
    edits: [freeze, cut],
    annotations: [note],
    onSeekResult,
    onEdit,
    resultTime: 2,
    playbackRange: { start: 0.5, end: 3.5 },
    boundaries: [0, 1, 4],
    snapTimes: [3],
    zoomAnchor: 3,
  });
  const block = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.freezeBlock"]'
  )!;
  expect(block).not.toBeNull();
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(100 / 3);
  act(() => block.querySelector<HTMLButtonElement>('button')!.click());
  expect(onEdit).toHaveBeenCalledWith(freeze);
  expect(onSeekResult).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>('[title="After hold"]')!.click());
  expect(props.onComment).toHaveBeenCalledWith(note);
  const plane = planeWithMetrics(host);
  dispatchPlane(plane, [{ type: 'pointerdown', x: 300 }]);
  expect(props.onSeek).toHaveBeenCalledWith(2.5, undefined);
  expect(props.onSelect).toHaveBeenCalledWith({ kind: 'point', time: 2.5 });
  dispatchPlane(plane, [{ type: 'pointerup', x: 300 }]);
  dispatchPlane(plane, [{ type: 'pointerdown', x: 100 }]);
  expect(onSeekResult).toHaveBeenLastCalledWith(1.5);
});

it('keeps speed selection enabled after a freeze without activating another lane tool', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 2,
    end: 3,
    requestedStart: 2,
    requestedEnd: 3,
    rate: 2 as const,
    audio: 'mute' as const,
  };
  const onEdit = vi.fn();
  const onChangeEdit = vi.fn();
  const { host } = renderTimeline({ edits: [freeze, speed], onEdit, onChangeEdit });
  const button = host.querySelector<HTMLButtonElement>(
    '[data-review-removal-key="edit:speed"] button'
  )!;
  expect(button.disabled).toBe(false);
  act(() => button.click());
  expect(onEdit).toHaveBeenCalledWith(speed);
  const block = button.parentElement!;
  vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 600, 48)
  );
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  for (const [type, x] of [
    ['pointerdown', 450],
    ['pointermove', 350],
    ['pointerup', 350],
  ] as const) {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    await act(async () => block.dispatchEvent(event));
  }
  expect(onChangeEdit).toHaveBeenCalledExactlyOnceWith(speed, { kind: 'range', start: 1, end: 2 });
});

it('resizes a freeze duration through the shared end handle without moving its source frame', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const onFreezeDurationChange = vi.fn(async () => {});
  const { host } = renderTimeline({ edits: [freeze], onFreezeDurationChange });
  const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.freezeBlock"]')!;
  vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 600, 48)
  );
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const handle = block.querySelector<HTMLButtonElement>('[data-edge="end"]')!;
  for (const [type, x] of [
    ['pointerdown', 300],
    ['pointermove', 400],
    ['pointerup', 400],
  ] as const) {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    await act(async () => (type === 'pointerdown' ? handle : block).dispatchEvent(event));
  }
  expect(onFreezeDurationChange).toHaveBeenCalledExactlyOnceWith(freeze, 3);
  expect(freeze).toMatchObject({ start: 1, end: 1, frameTime: 0.98, duration: 2 });
});

it('extends the final freeze with the keyboard when source boundaries are indexed', async () => {
  const freeze = {
    id: 'final-hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const onFreezeDurationChange = vi.fn();
  const { host } = renderTimeline({
    duration: 4,
    edits: [freeze],
    boundaries: [0, 2, 4],
    onFreezeDurationChange,
  });
  const handle = host.querySelector(
    '[data-ui="gallery.videoReview.freezeBlock"] [data-edge="end"]'
  )!;
  await act(async () => {
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    );
  });
  expect(onFreezeDurationChange).toHaveBeenCalledExactlyOnceWith(freeze, 3);
});

it('reports an unchanged visible source window once while the playhead traverses inserted time', () => {
  const onHistoryRange = vi.fn();
  const edits = [
    {
      id: 'hold',
      kind: 'freeze' as const,
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.96,
      frameDuration: 0.04,
    },
  ];
  const { props } = renderTimeline({ edits, resultTime: 2, onHistoryRange });
  expect(onHistoryRange).toHaveBeenCalledExactlyOnceWith({ start: 0, end: 4 });
  for (let frame = 1; frame <= 8; frame++) {
    act(() =>
      environment.root!.render(<ReviewTimeline {...props} time={2} resultTime={2 + frame / 10} />)
    );
  }
  expect(onHistoryRange).toHaveBeenCalledOnce();
});

it('does not read scroll geometry when playback follow is disabled by a selected interval', () => {
  const viewport = { current: document.createElement('div') };
  const read = vi.fn(() => 0);
  Object.defineProperty(viewport.current, 'scrollLeft', { get: read, set() {} });
  function Harness() {
    useReviewTimelineNavigation(
      {
        duration: 12,
        time: 3.865,
        playing: true,
        playbackRange: { start: 3.865, end: 6.105 },
        onSeek() {},
      },
      { viewport, gutter: 0, width: 800 }
    );
    return null;
  }
  act(() => environment.root!.render(<Harness />));
  expect(read).not.toHaveBeenCalled();
});

it('resizes an interval inside freeze time, pauses before drafting and commits once in result time', () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const onPause = vi.fn();
  const onPlaybackRange = vi.fn();
  const onHoverTime = vi.fn();
  const { host, props } = renderTimeline({
    edits: [freeze],
    playing: true,
    time: 1,
    resultTime: 2,
    playbackRange: { start: 1, end: 1, result: { start: 1, end: 3 } },
    onPause,
    onPlaybackRange,
    onHoverTime,
  });
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  const geometry = vi.fn(() => new DOMRect(100, 0, 600 + gutter, 400));
  Object.assign(plane, { getBoundingClientRect: geometry });
  const handle = host.querySelector<HTMLElement>('[data-playback-range-edge="start"]')!;
  Object.assign(handle, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const pointer = (type: string, x: number) =>
    act(() =>
      handle.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          clientX: x,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
        })
      )
    );
  pointer('pointerdown', 300);
  expect(onPause).toHaveBeenCalledOnce();
  pointer('pointermove', 350);
  expect(onPlaybackRange).not.toHaveBeenCalled();
  expect(props.onSeek).not.toHaveBeenCalled();
  expect(onHoverTime.mock.calls.every(([time]) => time === null)).toBe(true);
  pointer('pointerup', 350);
  expect(onPlaybackRange).toHaveBeenCalledExactlyOnceWith({
    start: 1,
    end: 1,
    result: { start: 1.5, end: 3 },
  });
  expect(geometry).toHaveBeenCalledOnce();
});

it('keeps live pointer capture to one geometry read on selection targets and zero on resize handles', () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const timelinePointer = {
    capture: vi.fn(),
    move: vi.fn(),
    release: vi.fn(),
    clear: vi.fn(),
  };
  const props: Parameters<typeof ReviewTimeline>[0] = {
    duration: 4,
    time: 1,
    resultTime: 2,
    playing: false,
    selection: { kind: 'point', time: 1 },
    annotations: [],
    edits: [freeze],
    markers: [],
    playbackRange: { start: 1, end: 1, result: { start: 1, end: 3 } },
    onPlaybackRange: vi.fn(),
    onSeek: vi.fn(),
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    onMarker: vi.fn(),
    onComment: vi.fn(),
  };
  act(() =>
    environment.root!.render(
      <ReviewTimelinePointerCaptureContext.Provider value={timelinePointer}>
        <ReviewTimeline {...props} />
      </ReviewTimelinePointerCaptureContext.Provider>
    )
  );
  const host = environment.host!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  const geometry = vi.fn(() => new DOMRect(100, 0, 600 + gutter, 400));
  Object.assign(plane, { getBoundingClientRect: geometry });

  const rangeHandle = host.querySelector<HTMLElement>('[data-playback-range-edge="start"]')!;
  Object.assign(rangeHandle, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  act(() =>
    rangeHandle.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 300, button: 0 })
    )
  );
  expect(geometry).toHaveBeenCalledOnce();
  expect(timelinePointer.capture).not.toHaveBeenCalled();
  expect(timelinePointer.clear).toHaveBeenCalled();

  geometry.mockClear();
  timelinePointer.capture.mockClear();
  timelinePointer.clear.mockClear();

  const freezeBody = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.freezeBlock"] button:not([data-edge])'
  )!;
  const freezePointerDown = new MouseEvent('pointerdown', {
    bubbles: true,
    clientX: 100 + gutter + 300,
    button: 0,
  });
  Object.defineProperty(freezePointerDown, 'pointerId', { value: 7 });
  act(() => freezeBody.dispatchEvent(freezePointerDown));
  expect(geometry).toHaveBeenCalledOnce();
  expect(timelinePointer.capture).toHaveBeenCalledExactlyOnceWith(7, 100 + gutter + 300, 3);
  const stopBubble = (event: Event) => event.stopPropagation();
  freezeBody.addEventListener('pointerup', stopBubble);
  const freezePointerUp = new MouseEvent('pointerup', {
    bubbles: true,
    clientX: 100 + gutter + 300,
    button: 0,
  });
  Object.defineProperty(freezePointerUp, 'pointerId', { value: 7 });
  act(() => freezeBody.dispatchEvent(freezePointerUp));
  freezeBody.removeEventListener('pointerup', stopBubble);
  expect(timelinePointer.release).toHaveBeenCalledExactlyOnceWith(7);

  geometry.mockClear();
  timelinePointer.capture.mockClear();
  timelinePointer.clear.mockClear();

  const freezeBlock = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.freezeBlock"]'
  )!;
  Object.assign(freezeBlock, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const freezeEdge = freezeBlock.querySelector<HTMLElement>('[data-edge="end"]')!;
  act(() =>
    freezeEdge.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 100 + gutter + 300, button: 0 })
    )
  );
  expect(geometry).not.toHaveBeenCalled();
  expect(timelinePointer.capture).not.toHaveBeenCalled();
  expect(timelinePointer.clear).toHaveBeenCalledOnce();
});

it('keeps event lane presentation asleep for seek-only parent updates and publishes the latest marker action', () => {
  const markers: Parameters<typeof ReviewTimeline>[0]['markers'] = [
    { ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 1, end: 1 },
  ];
  const edits: NonNullable<Parameters<typeof ReviewTimeline>[0]['edits']> = [];
  const annotations: Parameters<typeof ReviewTimeline>[0]['annotations'] = [];
  const first = vi.fn();
  const latest = vi.fn();
  const calls = vi.spyOn(i18n, 'translate');
  const { host } = renderTimeline({ time: 0, markers, edits, annotations, onMarker: first });
  const count = () =>
    calls.mock.calls.filter(
      ([key]) =>
        key === 'gallery.videoReview.historyKeyboard' || key === 'gallery.videoReview.historyMouse'
    ).length;
  const initial = count();
  renderTimeline({ time: 3, markers, edits, annotations, onMarker: latest });
  expect.soft(count()).toBe(initial);
  const button = host.querySelector<HTMLButtonElement>('[data-history-family="mouse"] button')!;
  act(() => button.click());
  expect(latest).toHaveBeenCalledWith(markers[0]);
  expect(first).not.toHaveBeenCalled();
  calls.mockRestore();
});

it('keeps event commands committed when a seek-only parent render is abandoned', async () => {
  const markers: Parameters<typeof ReviewTimeline>[0]['markers'] = [
    { ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 1, end: 1 },
  ];
  const { props, host } = renderTimeline({ markers, edits: [] });
  const committed = vi.fn();
  const abandoned = vi.fn();
  const latest = vi.fn();
  const attempted = vi.fn();
  const pending = new Promise<void>(() => {});
  function Wait({ suspend }: { suspend: boolean }) {
    if (suspend) {
      attempted();
      throw pending;
    }
    return null;
  }
  const view = (onMarker: typeof committed, suspend: boolean, time: number) => (
    <Suspense fallback={<span data-pending-events />}>
      <ReviewTimeline {...props} onMarker={onMarker} time={time} />
      <Wait suspend={suspend} />
    </Suspense>
  );
  await act(async () => environment.root!.render(view(committed, false, 0)));
  const button = host.querySelector<HTMLButtonElement>('[data-history-family="mouse"] button')!;
  await act(async () => {
    startTransition(() => environment.root!.render(view(abandoned, true, 3)));
  });
  expect(attempted).toHaveBeenCalled();
  expect(host.querySelector('[data-pending-events]')).toBeNull();
  act(() => button.click());
  expect(committed).toHaveBeenCalledWith(markers[0]);
  expect(abandoned).not.toHaveBeenCalled();
  await act(async () => environment.root!.render(view(latest, false, 3)));
  act(() => button.click());
  expect(latest).toHaveBeenCalledWith(markers[0]);
  expect(abandoned).not.toHaveBeenCalled();
});

it('selects a freeze body without moving it or changing its duration on drag', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const onFreezeDurationChange = vi.fn();
  const onChangeEdit = vi.fn();
  const onEdit = vi.fn();
  const { host } = renderTimeline({
    edits: [freeze],
    onFreezeDurationChange,
    onChangeEdit,
    onEdit,
  });
  const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.freezeBlock"]')!;
  vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 600, 48)
  );
  const capture = vi.fn();
  Object.assign(block, {
    setPointerCapture: capture,
    hasPointerCapture: () => false,
    releasePointerCapture: vi.fn(),
  });
  const before = block.style.cssText;
  for (const [type, x] of [
    ['pointerdown', 200],
    ['pointermove', 300],
    ['pointerup', 300],
  ] as const) {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    await act(async () =>
      (type === 'pointerdown' ? block.querySelector('button')! : block).dispatchEvent(event)
    );
  }
  expect(capture).not.toHaveBeenCalled();
  expect(block.style.cssText).toBe(before);
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(freeze);
  expect(onFreezeDurationChange).not.toHaveBeenCalled();
  expect(onChangeEdit).not.toHaveBeenCalled();
});

it.each([
  { holdAt: 3, travel: 4, requested: { start: 4, end: 6 }, split: 7.5, placement: { split: 5.5 } },
  { holdAt: 4, travel: 1, requested: { start: 3, end: 5 }, split: 4.5, placement: { split: 4.5 } },
  {
    holdAt: 4,
    travel: 2.5,
    requested: { start: 4, end: 6 },
    split: 6,
    placement: { split: 5.5, freezeStart: { freezeId: 'hold', offset: 0.5 } },
  },
  {
    holdAt: 9,
    travel: 6.5,
    requested: { start: 8, end: 10 },
    split: 10,
    placement: { split: 9.5, displaySourceStart: 8.5 },
  },
])('keeps the transition width during a move near the hold at $holdAt', async (test) => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: test.holdAt,
    end: test.holdAt,
    requestedStart: test.holdAt,
    requestedEnd: test.holdAt,
    duration: 2,
    frameTime: test.holdAt - 0.02,
    frameDuration: 0.04,
  };
  const edit = {
    id: 'join',
    kind: 'transition' as const,
    start: 2,
    end: 4,
    split: 3.5,
    requestedStart: 2,
    requestedEnd: 4,
    effect: { type: 'dissolve' as const },
  };
  const change = vi.fn();
  const { host } = renderTimeline({ duration: 10, edits: [freeze, edit], onChangeEdit: change });
  const block = host.querySelector<HTMLElement>('[data-edit-kind="transition"]')!;
  vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1200, 48)
  );
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const drag = async (type: string, x: number) =>
    act(async () => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey: true });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      block.dispatchEvent(event);
    });
  await drag('pointerdown', 260);
  await drag('pointermove', 260 + test.travel * 100);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo((2 / 12) * 100);
  expect(block.style.clipPath).toBe('');
  if (test.holdAt === 4) expect(block.parentElement?.classList.contains('h-[60px]')).toBe(true);
  expect(block.querySelector('[role="slider"]')?.getAttribute('aria-valuenow')).toBe(
    String(test.split)
  );
  await drag('pointerup', 260 + test.travel * 100);
  expect(change).toHaveBeenCalledExactlyOnceWith(
    edit,
    { kind: 'range', ...test.requested },
    test.placement
  );
});

it('releases hover intent once on lost capture, pointerup, or pointercancel only for the active pointer', () => {
  const onHoverIntent = vi.fn();
  const { host, props } = renderTimeline({
    onHoverIntent,
    zoomTrack: (
      <div data-ui="gallery.videoReview.zoomLane">
        <button
          type="button"
          data-focus-key="key-1"
          onPointerDown={(event) => event.stopPropagation()}
        />
      </div>
    ),
  });
  const key = host.querySelector<HTMLButtonElement>('[data-focus-key="key-1"]')!;
  const dispatchPointer = (type: string, pointerId: number, button = 0) => {
    const event = new MouseEvent(type, { bubbles: true, button });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    act(() => {
      key.dispatchEvent(event);
    });
  };

  dispatchPointer('pointerdown', 7);
  expect(onHoverIntent.mock.calls).toEqual([[true]]);

  dispatchPointer('pointerdown', 8);
  dispatchPointer('lostpointercapture', 8);
  dispatchPointer('pointerup', 8);
  dispatchPointer('pointercancel', 8);
  expect(onHoverIntent.mock.calls).toEqual([[true]]);

  dispatchPointer('lostpointercapture', 7);
  expect(onHoverIntent.mock.calls).toEqual([[true], [false]]);
  dispatchPointer('pointerup', 7);
  dispatchPointer('pointercancel', 7);
  expect(onHoverIntent.mock.calls).toEqual([[true], [false]]);
  expect(props.onSeek).not.toHaveBeenCalled();

  onHoverIntent.mockClear();
  dispatchPointer('pointerdown', 11);
  dispatchPointer('pointerup', 11);
  dispatchPointer('lostpointercapture', 11);
  expect(onHoverIntent.mock.calls).toEqual([[true], [false, true]]);

  onHoverIntent.mockClear();
  dispatchPointer('pointerdown', 12);
  dispatchPointer('pointercancel', 12);
  dispatchPointer('lostpointercapture', 12);
  expect(onHoverIntent.mock.calls).toEqual([[true], [false]]);
});

it('operates the folded ReviewToolbar viewport popover with zoom, fit, keyboard, and outside dismiss', () => {
  const layout = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect());
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset['ui'] === 'gallery.videoReview.toolbar') {
        return this.dataset['viewportFolded'] === 'true' ? 760 : 920;
      }
      return 0;
    });
  const outside = document.createElement('button');
  outside.type = 'button';
  document.body.appendChild(outside);
  document.body.appendChild(environment.host!);
  const { host } = renderTimeline();
  try {
    const toolbar = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.toolbar"]')!;
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
    )!;
    const inlineViewport = host.querySelector<HTMLElement>('[data-toolbar-viewport]')!;
    const getPopover = () =>
      document.querySelector<HTMLElement>('[data-ui="gallery.videoReview.viewportPopover"]');

    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(toolbar.dataset['viewportMenuOpen']).toBeUndefined();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(getPopover()).toBeNull();

    // Open by click: mounts portal dialog, hides inline viewport controls, focuses zoom slider.
    act(() => trigger.click());
    const popover = getPopover()!;
    expect(popover).not.toBeNull();
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(toolbar.dataset['viewportMenuOpen']).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(inlineViewport.querySelector('input[type="range"]')).toBeNull();

    const slider = popover.querySelector<HTMLInputElement>(
      '[aria-label="videoEditor.timeline.zoom"]'
    )!;
    const fit = popover.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.fit"]')!;
    expect(document.activeElement).toBe(slider);

    // Native range zoom and Fit work inside the popover.
    changeZoom(popover, '50');
    expect(slider.valueAsNumber).toBeCloseTo(50);
    act(() => fit.click());
    expect(slider.valueAsNumber).toBe(0);

    // Escape closes the popover and returns focus to the trigger.
    act(() =>
      slider.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
    expect(getPopover()).toBeNull();
    expect(toolbar.dataset['viewportMenuOpen']).toBeUndefined();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    // ArrowDown reopens; Shift+Tab at first focusable closes and returns focus to trigger.
    act(() =>
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      )
    );
    const reopened = getPopover()!;
    expect(reopened).not.toBeNull();
    const reopenedSlider = reopened.querySelector<HTMLInputElement>(
      '[aria-label="videoEditor.timeline.zoom"]'
    )!;
    expect(document.activeElement).toBe(reopenedSlider);
    act(() =>
      reopenedSlider.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      )
    );
    expect(getPopover()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Inside pointerdown keeps popover open; outside pointerdown dismisses without stealing focus.
    act(() => trigger.click());
    const thirdPopover = getPopover()!;
    expect(thirdPopover).not.toBeNull();
    act(() => thirdPopover.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(getPopover()).not.toBeNull();
    act(() => outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
    expect(getPopover()).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(trigger);
  } finally {
    outside.remove();
    host.remove();
    scrollWidth.mockRestore();
    layout.mockRestore();
  }
});

it('transfers viewport focus on resize and Escape after widening', async () => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const observers: Array<{ callback: ResizeObserverCallback; targets: Set<Element> }> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private entry: { callback: ResizeObserverCallback; targets: Set<Element> };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: new Set() };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    }
  );
  let available = 1200;
  const clientWidth = vi
    .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.dataset['ui'] === 'gallery.videoReview.toolbar' ? available : 800;
    });
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset['ui'] === 'gallery.videoReview.toolbar') {
        return this.dataset['viewportFolded'] === 'true' ? 760 : 920;
      }
      return 0;
    });
  const layout = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect());
  document.body.appendChild(environment.host!);
  const { host } = renderTimeline();
  const toolbar = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.toolbar"]')!;
  const inlineViewport = host.querySelector<HTMLElement>('[data-toolbar-viewport]')!;
  const trigger = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
  )!;
  const play = host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.play"]')!;
  const getInlineZoom = () =>
    inlineViewport.querySelector<HTMLInputElement>('[aria-label="videoEditor.timeline.zoom"]');
  const getPopover = () =>
    document.querySelector<HTMLElement>('[data-ui="gallery.videoReview.viewportPopover"]');
  const resizeToolbar = (nextWidth: number) => {
    available = nextWidth;
    const boxSize: ResizeObserverSize = { inlineSize: nextWidth, blockSize: 40 };
    const entry: ResizeObserverEntry = {
      target: toolbar,
      contentRect: new DOMRect(0, 0, nextWidth, 40),
      borderBoxSize: [boxSize],
      contentBoxSize: [boxSize],
      devicePixelContentBoxSize: [boxSize],
    };
    act(() => {
      for (const observer of observers) {
        if (!observer.targets.has(toolbar)) continue;
        observer.callback([entry], { observe() {}, unobserve() {}, disconnect() {} });
      }
    });
  };

  try {
    // Starts wide (unfolded): focusing inline zoom and narrowing transfers focus to the trigger.
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    const inlineZoom = getInlineZoom()!;
    inlineZoom.focus();
    expect(document.activeElement).toBe(inlineZoom);

    resizeToolbar(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(trigger);

    // Widening back transfers focus from the trigger to the inline zoom range.
    resizeToolbar(1200);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(getInlineZoom());

    // Unrelated toolbar controls never lose focus across fold transitions.
    play.focus();
    expect(document.activeElement).toBe(play);
    resizeToolbar(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(play);
    resizeToolbar(1200);
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(play);

    // Popup stays open across widening; Escape restores to trigger and subsequent fit transfers to inline zoom.
    resizeToolbar(800);
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    act(() => trigger.click());
    const popover = getPopover()!;
    expect(popover).not.toBeNull();
    const popoverSlider = popover.querySelector<HTMLInputElement>(
      '[aria-label="videoEditor.timeline.zoom"]'
    )!;
    expect(document.activeElement).toBe(popoverSlider);

    resizeToolbar(1200);
    expect(getPopover()).not.toBeNull();
    expect(toolbar.dataset['viewportFolded']).toBe('true');
    expect(document.activeElement).toBe(popoverSlider);

    await act(async () => {
      popoverSlider.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(getPopover()).toBeNull();
    expect(toolbar.dataset['viewportFolded']).toBeUndefined();
    expect(document.activeElement).toBe(getInlineZoom());
  } finally {
    host.remove();
    clientWidth.mockRestore();
    scrollWidth.mockRestore();
    layout.mockRestore();
  }
});

it('maps anchored keyboard/mouse markers onto source axis in Cut-only mode without shifting', async () => {
  const { resolveReviewInteractions } =
    await import('../../features/video/review/interaction-timeline');
  const markers = resolveReviewInteractions([], {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 2.4, end: 2.6, offset: 0, rate: 1 }],
        id: 'k-inside',
        family: 'keyboard',
        start: 2.4,
        end: 2.6,
        label: 'K',
        keys: ['K'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 4.7, end: 5.6, offset: 0, rate: 1 }],
        id: 'k-across',
        family: 'keyboard',
        start: 4.7,
        end: 5.6,
        label: 'Cmd+S',
        keys: ['Meta', 'S'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8.2, end: 9.0, offset: 0, rate: 1 }],
        id: 'k-after',
        family: 'keyboard',
        start: 8.2,
        end: 9.0,
        label: 'Cmd+P',
        keys: ['Meta', 'P'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  });
  const { host } = renderTimeline({
    duration: 12,
    time: 0,
    edits: [{ id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 }],
    markers,
  });
  expect(
    host.querySelectorAll(
      '[data-review-track="keyboard"] [data-ui="gallery.videoReview.historyCluster"]'
    )
  ).toHaveLength(0);
  const afterEl = host.querySelector(
    '[data-review-track="keyboard"] [data-review-action-key="telemetry:action:k-after"]'
  );
  const insideEl = host.querySelector(
    '[data-review-track="keyboard"] [data-review-action-key="telemetry:action:k-inside"]'
  );
  const acrossEl = host.querySelector(
    '[data-review-track="keyboard"] [data-review-action-key="telemetry:action:k-across"]'
  );
  expect(Number(insideEl?.getAttribute('data-review-snap-start'))).toBeCloseTo(2.4, 5);
  expect(Number(acrossEl?.getAttribute('data-review-snap-start'))).toBeCloseTo(4.7, 5);
  expect(Number(afterEl?.getAttribute('data-review-snap-start'))).toBeCloseTo(8.2, 5);
  expect(Number(afterEl?.getAttribute('data-review-snap-end'))).toBeCloseTo(9, 5);
});

it('maps anchored markers onto source coordinates even after the last Speed or Freeze edit is removed', async () => {
  const { resolveReviewInteractions } =
    await import('../../features/video/review/interaction-timeline');
  // Authored at result [4, 4.2] under 2x Speed -> source [8, 8.4], then all edits removed (edits = []).
  const markers = resolveReviewInteractions([], {
    presses: [
      {
        timeDomain: 'result',
        visualAnchor: [{ start: 8, end: 8.4, offset: 0, rate: 2 }],
        id: 'k-speed-removed',
        family: 'keyboard',
        start: 4,
        end: 4.2,
        label: 'Cmd+S',
        keys: ['Meta', 'S'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  });
  const onMarker = vi.fn();
  const { host } = renderTimeline({
    duration: 12,
    time: 0,
    edits: [],
    markers,
    onMarker,
  });
  const el = host.querySelector<HTMLButtonElement>(
    '[data-review-track="keyboard"] [data-review-action-key="telemetry:action:k-speed-removed"]'
  );
  expect(el).not.toBeNull();
  expect(Number(el?.getAttribute('data-review-snap-start'))).toBeCloseTo(8, 5);
  expect(Number(el?.getAttribute('data-review-snap-end'))).toBeCloseTo(8.4, 5);
  act(() => {
    el!.click();
  });
  expect(onMarker).toHaveBeenCalledWith(markers[0]);
});

it('captures unmodified primary timeline clicks and skips modifier multi-select or text resize handles', () => {
  const capture = vi.fn();
  const clear = vi.fn();
  const pointer = {
    capture,
    move: vi.fn(),
    release: vi.fn(),
    clear,
  };
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
    rate: 2 as const,
    audio: 'mute' as const,
  };
  const host = environment.host!;
  act(() =>
    environment.root!.render(
      <ReviewTimelinePointerCaptureContext.Provider value={pointer}>
        <ReviewTimeline
          duration={4}
          time={0}
          playing={false}
          annotations={[]}
          markers={[]}
          edits={[speed]}
          selection={{ kind: 'point', time: 0 }}
          onPlay={() => {}}
          onSeek={() => {}}
          onSelect={() => {}}
          onComment={() => {}}
          onMarker={() => {}}
        />
      </ReviewTimelinePointerCaptureContext.Provider>
    )
  );
  const timePlane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = parseFloat(timePlane.style.getPropertyValue('--review-track-gutter')) || 0;
  vi.spyOn(timePlane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, gutter + 400, 200)
  );
  const editBlock = host.querySelector<HTMLElement>('[data-review-removal-key="edit:speed"]')!;
  const button = editBlock.querySelector<HTMLButtonElement>('button')!;
  for (const target of [timePlane, editBlock]) {
    Object.assign(target, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
  }

  const dispatchPointerDown = (target: Element, init: MouseEventInit = {}) => {
    const event = new MouseEvent('pointerdown', {
      bubbles: true,
      button: 0,
      buttons: 1,
      clientX: gutter + 200,
      ...init,
    });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => target.dispatchEvent(event));
  };

  dispatchPointerDown(button);
  expect(capture).toHaveBeenCalledExactlyOnceWith(1, gutter + 200, 2);

  capture.mockClear();
  clear.mockClear();
  dispatchPointerDown(button, { ctrlKey: true });
  expect(capture).not.toHaveBeenCalled();
  expect(clear).toHaveBeenCalledOnce();

  clear.mockClear();
  dispatchPointerDown(button, { shiftKey: true });
  expect(capture).not.toHaveBeenCalled();
  expect(clear).toHaveBeenCalledOnce();

  clear.mockClear();
  dispatchPointerDown(button, { metaKey: true });
  expect(capture).not.toHaveBeenCalled();
  expect(clear).toHaveBeenCalledOnce();

  const textEdge = document.createElement('span');
  textEdge.setAttribute('data-text-edge', 'start');
  timePlane.appendChild(textEdge);
  clear.mockClear();
  dispatchPointerDown(textEdge);
  expect(capture).not.toHaveBeenCalled();
  expect(clear).toHaveBeenCalledOnce();
});

it('reports resize boundary times without moving playhead and clears on end, cancel, or reset', async () => {
  const onResizePreviewTime = vi.fn();
  const onChangeEdit = vi.fn();
  const speed = {
    id: 'speed-resize',
    kind: 'speed' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const { host, props } = renderTimeline({
    sourceId: 'source-a',
    duration: 10,
    time: 1,
    edits: [speed],
    onResizePreviewTime,
    onChangeEdit,
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  const captured = new Set<number>();
  Object.assign(block, {
    setPointerCapture: vi.fn((id: number) => captured.add(id)),
    hasPointerCapture: vi.fn((id: number) => captured.has(id)),
    releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
  });
  const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  const dispatch = async (target: Element, type: string, clientX: number, buttons = 1) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons,
      clientX,
      altKey: true,
    });
    Object.defineProperty(event, 'pointerId', { value: 3 });
    await act(async () => {
      target.dispatchEvent(event);
    });
  };

  // Drag past duration: accepted edge clamps to 10 (not raw pointer 12) and commits on release.
  await dispatch(endHandle, 'pointerdown', 400, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(4);
  await dispatch(block, 'pointermove', 1200, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(10);
  await dispatch(block, 'pointerup', 1200, 0);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
  expect(onChangeEdit).toHaveBeenCalledExactlyOnceWith(speed, { kind: 'range', start: 2, end: 10 });
  expect(props.onSeek).not.toHaveBeenCalled();

  // Escape clears resize preview without seeking.
  await dispatch(endHandle, 'pointerdown', 400, 1);
  await dispatch(block, 'pointermove', 500, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(5);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // pointercancel clears resize preview without seeking.
  await dispatch(endHandle, 'pointerdown', 400, 1);
  await dispatch(block, 'pointermove', 550, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(5.5);
  await dispatch(block, 'pointercancel', 550, 0);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // lostpointercapture clears resize preview without seeking.
  await dispatch(endHandle, 'pointerdown', 400, 1);
  await dispatch(block, 'pointermove', 600, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(6);
  await dispatch(block, 'lostpointercapture', 600, 0);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // Switching sourceId while resizing clears resize preview on guide reset.
  await dispatch(endHandle, 'pointerdown', 400, 1);
  await dispatch(block, 'pointermove', 650, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(6.5);
  renderTimeline({
    sourceId: 'source-b',
    duration: 10,
    time: 1,
    edits: [speed],
    onSeek: props.onSeek,
    onResizePreviewTime,
    onChangeEdit,
  });
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
  expect(props.onSeek).not.toHaveBeenCalled();
});

it('maps resize preview boundary through Freeze/Hold and Speed display clocks', () => {
  const onResizePreviewTime = vi.fn();
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 2,
    frameTime: 1.98,
    frameDuration: 0.04,
  };
  const speed = {
    id: 'fast',
    kind: 'speed' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const { host, props } = renderTimeline({
    duration: 10,
    time: 0,
    edits: [freeze, speed],
    onResizePreviewTime,
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
  const freezeBlock = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.freezeBlock"]'
  )!;
  const speedBlock = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  for (const node of [freezeBlock, speedBlock]) {
    Object.assign(node, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
  }
  const dispatch = (target: Element, type: string, clientX: number, buttons = 1) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons,
      clientX,
      altKey: true,
    });
    Object.defineProperty(event, 'pointerId', { value: 4 });
    act(() => target.dispatchEvent(event));
  };

  // Display duration is 12: freeze occupies display [2,4] (source 2, result [2,4]).
  const freezeEnd = freezeBlock.querySelector<HTMLElement>('[data-edge="end"]')!;
  dispatch(freezeEnd, 'pointerdown', 400, 1);
  dispatch(freezeBlock, 'pointermove', 300, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(2, 3);
  dispatch(freezeBlock, 'pointerup', 300, 0);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // Speed [4,6] at 2x occupies display [6,8] (result [6,7]); display 7 -> source 5, result 6.5.
  const speedEnd = speedBlock.querySelector<HTMLElement>('[data-edge="end"]')!;
  dispatch(speedEnd, 'pointerdown', 800, 1);
  dispatch(speedBlock, 'pointermove', 700, 1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(5, 6.5);
  dispatch(speedBlock, 'pointerup', 700, 0);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
  expect(props.onSeek).not.toHaveBeenCalled();
});

it('activates resize release handoff only after admitted changed commit across pointer lifecycles', async () => {
  const events: string[] = [];
  const onResizePreviewTime = vi.fn((time: number | null) => {
    events.push(`preview:${time === null ? 'null' : time}`);
  });
  const onResizePreviewRelease = vi.fn((time: number) => {
    events.push(`release:${time}`);
  });
  const onChangeSourceStyle =
    vi.fn<
      (
        id: string,
        range: { start: number; end: number },
        edge?: 'start' | 'end' | 'move'
      ) => boolean | void
    >();
  const style = {
    id: 'style-1',
    start: 2,
    end: 4,
    visualAnchor: [{ start: 2, end: 4, offset: 0, rate: 1 }],
    inherit: {
      background: true as const,
      windowHeader: true as const,
      sourceFilters: true as const,
    },
  };
  let admitAction: ((action: () => void) => void) | undefined;
  const beforeAction = (action: () => void) => {
    if (admitAction) admitAction(action);
    else action();
  };
  const { host } = renderTimeline({
    duration: 10,
    time: 1,
    sourceStyles: [style],
    snapTimes: [4],
    beforeAction,
    onChangeSourceStyle,
    onResizePreviewTime,
    onResizePreviewRelease,
  });
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 1000, 120)
  );
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.sourceStyleBlock"]'
  )!;
  const captured = new Set<number>();
  Object.assign(block, {
    setPointerCapture: vi.fn((id: number) => captured.add(id)),
    hasPointerCapture: vi.fn((id: number) => captured.has(id)),
    releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
  });
  const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  const dispatch = async (
    target: Element,
    type: string,
    clientX: number,
    options: { buttons?: number; altKey?: boolean; pointerId?: number } = {}
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons: options.buttons ?? 1,
      clientX,
      clientY: 20,
      altKey: options.altKey ?? false,
    });
    Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 7 });
    await act(async () => {
      target.dispatchEvent(event);
    });
  };

  // 1. Source-style snap back to original boundary (moved > 3px, snapped back to 4): no handoff.
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 1 });
  await dispatch(block, 'pointermove', 405, { buttons: 1, pointerId: 1 });
  await dispatch(block, 'pointerup', 405, { buttons: 0, pointerId: 1 });
  expect(onChangeSourceStyle).not.toHaveBeenCalled();
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
  expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')).toBeNull();

  // 2. Lane owner refusal (onChange returns false): no handoff and boundary clears.
  onChangeSourceStyle.mockReturnValueOnce(false);
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 2 });
  await dispatch(block, 'pointermove', 600, { buttons: 1, altKey: true, pointerId: 2 });
  await dispatch(block, 'pointerup', 600, { buttons: 0, altKey: true, pointerId: 2 });
  expect(onChangeSourceStyle).toHaveBeenCalledTimes(1);
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // 3. Admission cancel / uncompleted beforeAction: no handoff and boundary clears.
  let deferred: (() => void) | null = null;
  admitAction = (action) => {
    deferred = action;
  };
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 3 });
  await dispatch(block, 'pointermove', 600, { buttons: 1, altKey: true, pointerId: 3 });
  await dispatch(block, 'pointerup', 600, { buttons: 0, altKey: true, pointerId: 3 });
  expect(deferred).not.toBeNull();
  expect(onChangeSourceStyle).toHaveBeenCalledTimes(1);
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
  admitAction = undefined;

  // 4. Click without move (!moved) and capture loss do not retain a frame.
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 4 });
  await dispatch(block, 'pointerup', 400, { buttons: 0, pointerId: 4 });
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 5 });
  await dispatch(block, 'pointermove', 550, { buttons: 1, altKey: true, pointerId: 5 });
  await dispatch(block, 'lostpointercapture', 550, { buttons: 0, altKey: true, pointerId: 5 });
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);

  // 5. Admitted changed resize activates handoff before boundary reset without flashing back.
  events.length = 0;
  onChangeSourceStyle.mockReturnValueOnce(true);
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 6 });
  await dispatch(block, 'pointermove', 600, { buttons: 1, altKey: true, pointerId: 6 });
  await dispatch(block, 'pointerup', 600, { buttons: 0, altKey: true, pointerId: 6 });
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-1', { start: 2, end: 6 }, 'end');
  expect(onResizePreviewRelease).toHaveBeenCalledExactlyOnceWith(6);
  expect(events).toEqual(['preview:4', 'preview:6', 'release:6', 'preview:null']);

  // 6. Following pointercancel does not reuse the previous release sample.
  await dispatch(endHandle, 'pointerdown', 400, { buttons: 1, pointerId: 7 });
  await dispatch(block, 'pointermove', 700, { buttons: 1, altKey: true, pointerId: 7 });
  await dispatch(block, 'pointercancel', 700, { buttons: 0, altKey: true, pointerId: 7 });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(onResizePreviewTime).toHaveBeenLastCalledWith(null);
});

it('waits for async edit and cut-transition settlement before resize release handoff', async () => {
  const events: string[] = [];
  const onResizePreviewTime = vi.fn((time: number | null) => {
    events.push(`preview:${time === null ? 'null' : time}`);
  });
  const onResizePreviewRelease = vi.fn((time: number) => {
    events.push(`release:${time}`);
  });
  const onHoverTime = vi.fn((time: number | null) => {
    if (time !== null) events.push(`hover:${time}`);
  });
  const deferred = () => {
    let resolve!: (value: boolean) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<boolean>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  let editPending = deferred();
  let cutPending = deferred();
  const onChangeCutTransition = vi.fn(() => cutPending.promise);
  const cutEdit = {
    id: 'cut-async',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    transition: { type: 'dissolve' as const, before: 0.5, after: 0.5 },
  };
  const { host } = renderTimeline({
    duration: 10,
    time: 1,
    edits: [cutEdit],
    selectedEditId: cutEdit.id,
    onChangeEdit: () => editPending.promise,
    onChangeCutTransition,
    onHoverTime,
    onResizePreviewTime,
    onResizePreviewRelease,
  });
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 1000, 120)
  );
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  const attachCapture = <T extends HTMLElement>(node: T) => {
    Object.assign(node, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    return node;
  };
  attachCapture(block);
  const queryCutBefore = () =>
    attachCapture(
      host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
      )!
    );
  const dispatch = async (
    target: Element,
    type: string,
    clientX: number,
    options: { buttons?: number; pointerId?: number; relatedTarget?: EventTarget | null } = {}
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons: options.buttons ?? 1,
      clientX,
      clientY: 20,
      altKey: true,
      ...(options.relatedTarget !== undefined ? { relatedTarget: options.relatedTarget } : {}),
    });
    Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 });
    await act(async () => {
      target.dispatchEvent(event);
    });
  };

  // 1. Controlled pending edit resize holds clear until true settlement, then hands off once.
  events.length = 0;
  await dispatch(endHandle, 'pointerdown', 600, { buttons: 1, pointerId: 1 });
  await dispatch(block, 'pointermove', 700, { buttons: 1, pointerId: 1 });
  await dispatch(block, 'pointerup', 700, { buttons: 0, pointerId: 1 });
  expect(onResizePreviewRelease).not.toHaveBeenCalled();
  expect(events).toEqual(['preview:6', 'preview:7']);
  await act(async () => {
    editPending.resolve(true);
    await editPending.promise;
  });
  expect(events).toEqual(['preview:6', 'preview:7', 'release:7', 'preview:null']);

  // 2. False settlement clears without release handoff.
  editPending = deferred();
  events.length = 0;
  await dispatch(endHandle, 'pointerdown', 600, { buttons: 1, pointerId: 2 });
  await dispatch(block, 'pointermove', 750, { buttons: 1, pointerId: 2 });
  await dispatch(block, 'pointerup', 750, { buttons: 0, pointerId: 2 });
  await act(async () => {
    editPending.resolve(false);
    await editPending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(events).toEqual(['preview:6', 'preview:7.5', 'preview:null']);

  // 3. Rejected promise clears without release handoff.
  editPending = deferred();
  events.length = 0;
  await dispatch(endHandle, 'pointerdown', 600, { buttons: 1, pointerId: 3 });
  await dispatch(block, 'pointermove', 800, { buttons: 1, pointerId: 3 });
  await dispatch(block, 'pointerup', 800, { buttons: 0, pointerId: 3 });
  await act(async () => {
    editPending.reject(new Error('commit rejected'));
    await editPending.promise.catch(() => {});
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(events).toEqual(['preview:6', 'preview:8', 'preview:null']);

  // 4. Pointer move while pending cancels approval, keeps pointer unblocked, and ignores late true.
  editPending = deferred();
  events.length = 0;
  await dispatch(endHandle, 'pointerdown', 600, { buttons: 1, pointerId: 4 });
  await dispatch(block, 'pointermove', 850, { buttons: 1, pointerId: 4 });
  await dispatch(block, 'pointerup', 850, { buttons: 0, pointerId: 4 });
  await dispatch(plane, 'pointermove', 200, { buttons: 0, pointerId: 4 });
  expect(events).toEqual(['preview:6', 'preview:8.5', 'preview:null', 'hover:2']);
  await act(async () => {
    editPending.resolve(true);
    await editPending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);

  // 5. Pointer leave while pending clears immediately and ignores late true.
  editPending = deferred();
  events.length = 0;
  await dispatch(endHandle, 'pointerdown', 600, { buttons: 1, pointerId: 5 });
  await dispatch(block, 'pointermove', 820, { buttons: 1, pointerId: 5 });
  await dispatch(block, 'pointerup', 820, { buttons: 0, pointerId: 5 });
  await dispatch(plane, 'pointerout', 820, {
    buttons: 0,
    pointerId: 5,
    relatedTarget: document.body,
  });
  expect(events).toEqual(['preview:6', 'preview:8.2', 'preview:null']);
  await act(async () => {
    editPending.resolve(true);
    await editPending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);

  // 6. Async cut transition waits for settlement: false refuses handoff, true approves once.
  const cutBefore = queryCutBefore();
  events.length = 0;
  await dispatch(cutBefore, 'pointerdown', 350, { buttons: 1, pointerId: 6 });
  await dispatch(cutBefore, 'pointermove', 300, { buttons: 1, pointerId: 6 });
  expect(cutBefore.style.left).toBe('30%');
  expect(events).toEqual(['preview:3.5', 'preview:3']);
  await dispatch(cutBefore, 'pointerup', 300, { buttons: 0, pointerId: 6 });
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutEdit, {
    type: 'dissolve',
    before: expect.closeTo(1),
    after: 0.5,
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(events).toEqual(['preview:3.5', 'preview:3']);
  await act(async () => {
    cutPending.resolve(false);
    await cutPending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(events).toEqual(['preview:3.5', 'preview:3', 'preview:null']);

  cutPending = deferred();
  events.length = 0;
  await dispatch(cutBefore, 'pointerdown', 350, { buttons: 1, pointerId: 7 });
  await dispatch(cutBefore, 'pointermove', 250, { buttons: 1, pointerId: 7 });
  expect(cutBefore.style.left).toBe('25%');
  expect(events).toEqual(['preview:3.5', 'preview:2.5']);
  await dispatch(cutBefore, 'pointerup', 250, { buttons: 0, pointerId: 7 });
  expect(onChangeCutTransition).toHaveBeenCalledTimes(2);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutEdit, {
    type: 'dissolve',
    before: expect.closeTo(1.5),
    after: 0.5,
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(1);
  expect(events).toEqual(['preview:3.5', 'preview:2.5']);
  await act(async () => {
    cutPending.resolve(true);
    await cutPending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(2);
  expect(onResizePreviewRelease).toHaveBeenLastCalledWith(2.5);
  expect(events).toEqual(['preview:3.5', 'preview:2.5', 'release:2.5', 'preview:null']);
});

it(
  'renders distinct point and range task markers without redundant labels' +
    ' and preserves selection, hover, group cycling, and cut states',
  () => {
    const annotations: ReviewAnnotation[] = [
      { id: 'p1', text: 'First point', anchor: { kind: 'point', time: 1 } },
      { id: 'p2', text: 'Second point', anchor: { kind: 'point', time: 1 } },
      { id: 'r1', text: 'Span task', anchor: { kind: 'range', start: 2, end: 3.5 } },
      { id: 'proj', text: 'Project note', anchor: { kind: 'project' } },
    ];
    const edits = [
      {
        id: 'cut-1',
        kind: 'cut' as const,
        start: 2.5,
        end: 3,
        requestedStart: 2.5,
        requestedEnd: 3,
      },
      {
        id: 'cut-2',
        kind: 'cut' as const,
        start: 0.5,
        end: 1.5,
        requestedStart: 0.5,
        requestedEnd: 1.5,
      },
    ];
    let hovered: ReviewAnnotation | null = null;
    const listeners = new Set<() => void>();
    const hoveredAnnotation = {
      read: () => hovered,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      set: (next: ReviewAnnotation | null) => {
        hovered = next;
        for (const listener of listeners) listener();
      },
    };

    const { host, props } = renderTimeline({
      duration: 4,
      time: 0,
      annotations,
      edits,
      selectedAnnotationId: 'r1',
      playbackRange: { start: 1, end: 3 },
      hoveredAnnotation,
    });

    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    expect(lane.querySelector('[data-review-markers]')).toBeNull();
    const rail = host.querySelector('[data-review-task-rail]')!;
    expect(rail.closest('[data-ui="gallery.videoReview.rulerRow"]')).toBeTruthy();
    const interval = rail.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.taskRangeOverlay"]'
    )!;
    const plane = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.playbackRangeOverlay"]'
    )!;
    expect(interval.style.width).toBe(plane.style.width);
    expect(interval.classList.contains('pointer-events-none')).toBe(true);
    expect(interval.querySelector('[data-playback-range-edge]')).toBeNull();

    const markers = [...host.querySelectorAll<HTMLButtonElement>('[data-review-markers]')];
    expect(markers).toHaveLength(2);

    const pointMarker = markers.find((node) => node.dataset['markerKind'] === 'point')!;
    const rangeMarker = markers.find((node) => node.dataset['markerKind'] === 'range')!;
    expect(pointMarker.className).toContain('review-task-marker');
    expect(rangeMarker.className).toContain('review-task-marker');

    // Range marker omits redundant "Task" label text while keeping aria/title/hint metadata.
    expect(rangeMarker.textContent).toBe('');
    expect(rangeMarker.querySelector('[data-ui="gallery.videoReview.timelineLabel"]')).toBeNull();
    expect(rangeMarker.getAttribute('aria-label')).toContain('Span task');
    expect(rangeMarker.dataset['reviewHint']).toContain('Span task');
    expect(rangeMarker.style.left).toBe('50%');
    expect(rangeMarker.style.width).toBe('37.5%');

    // Coincident point group shows tabular count and cycles through records on click.
    expect(pointMarker.querySelector('.review-task-marker-count')?.textContent).toBe('2');
    expect(pointMarker.dataset['reviewMarkers']).toBe(JSON.stringify(['p1', 'p2']));
    expect(pointMarker.dataset['selected']).toBe('false');
    expect(pointMarker.getAttribute('aria-pressed')).toBe('false');
    expect(pointMarker.dataset['cutSuppressed']).toBe('true');

    // Selected state applies only to the selected marker; cut mask renders inside range marker.
    expect(rangeMarker.dataset['selected']).toBe('true');
    expect(rangeMarker.getAttribute('aria-pressed')).toBe('true');
    expect(rangeMarker.dataset['cutSuppressed']).toBe('true');
    expect(rangeMarker.querySelectorAll('.review-task-marker-cut-mask')).toHaveLength(1);

    // External hover store updates only marker hover state without parent rerender.
    expect(pointMarker.dataset['hovered']).toBe('false');
    act(() => hoveredAnnotation.set(annotations[1]!));
    expect(pointMarker.dataset['hovered']).toBe('true');
    expect(rangeMarker.dataset['hovered']).toBe('false');
    act(() => hoveredAnnotation.set(null));
    expect(pointMarker.dataset['hovered']).toBe('false');

    // Clicking coincident point marker cycles across both records.
    act(() => pointMarker.click());
    expect(props.onComment).toHaveBeenNthCalledWith(1, annotations[0]);
    act(() => pointMarker.click());
    expect(props.onComment).toHaveBeenNthCalledWith(2, annotations[1]);
  }
);

it('omits the task marker rail when annotations only contain project or element notes', () => {
  const { host } = renderTimeline({
    annotations: [
      { id: 'proj', text: 'General note', anchor: { kind: 'project' } },
      {
        id: 'elem',
        text: 'Element note',
        anchor: { kind: 'element', type: 'edit', id: 'edit-1' },
      },
    ],
  });
  expect(host.querySelector('[data-review-task-rail]')).toBeNull();
  expect(host.querySelectorAll('[data-review-markers]')).toHaveLength(0);
});

it('styles note-owned range selection neutral without affecting ordinary timeline ranges or task marker tokens', () => {
  const annotations: ReviewAnnotation[] = [
    { id: 'p1', text: 'Point task', anchor: { kind: 'point', time: 1 } },
    { id: 'r1', text: 'Range task', anchor: { kind: 'range', start: 2, end: 3.5 } },
  ];

  // 1. Ordinary playback range without a matching selected range note stays unflagged.
  const { host } = renderTimeline({
    duration: 4,
    time: 2,
    annotations,
    playbackRange: { start: 2, end: 3.5 },
    selectedAnnotationId: null,
  });
  const timeline = () =>
    host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timeline"]')!;
  expect(timeline().dataset['reviewNoteRange']).toBeUndefined();

  // 2. Selecting a point note does not turn an unrelated playback range neutral.
  renderTimeline({
    duration: 4,
    time: 1,
    annotations,
    playbackRange: { start: 2, end: 3.5 },
    selectedAnnotationId: 'p1',
  });
  expect(timeline().dataset['reviewNoteRange']).toBeUndefined();

  // 3. Selecting the matching range note flags the timeline for neutral note-range styling.
  renderTimeline({
    duration: 4,
    time: 2,
    annotations,
    playbackRange: { start: 2, end: 3.5 },
    selectedAnnotationId: 'r1',
  });
  expect(timeline().dataset['reviewNoteRange']).toBe('true');

  // 4. A different playback range while a range note is selected reverts to ordinary accent.
  renderTimeline({
    duration: 4,
    time: 0.5,
    annotations,
    playbackRange: { start: 0.5, end: 1.5 },
    selectedAnnotationId: 'r1',
  });
  expect(timeline().dataset['reviewNoteRange']).toBeUndefined();

  // 5. Unsaved range draft flagged explicitly via noteRangeSelection also stays neutral.
  renderTimeline({
    duration: 4,
    time: 2,
    annotations,
    playbackRange: { start: 2, end: 3.5 },
    selectedAnnotationId: 'draft-new',
    noteRangeSelection: true,
  });
  expect(timeline().dataset['reviewNoteRange']).toBe('true');

  // 6. Task marker and note-range CSS rules use neutral theme tokens with no orange accent.
  const css = readFileSync(
    resolve(process.cwd(), 'apps/extension/src/composition/video-review/track-row.css'),
    'utf8'
  );
  const markerSection = css.slice(
    css.indexOf('.review-task-marker {'),
    css.indexOf('[data-review-cut-preview]')
  );
  expect(markerSection).not.toContain('--sniptale-color-accent');
  expect(markerSection).toContain('--sniptale-color-field-selected');
  expect(markerSection).toContain('--sniptale-color-field-hover');
  expect(markerSection).toContain('--sniptale-color-text-primary-strong');
  expect(markerSection).toContain("[data-review-note-range='true']");
});

it('formats timeline task marker hints for point, range, grouped, and multiline text without expanding markers', () => {
  const longMultiline =
    'First line of a very long task description that should stay inside the tooltip\nSecond line with details';
  const annotations: ReviewAnnotation[] = [
    { id: 'p1', text: longMultiline, anchor: { kind: 'point', time: 1 } },
    { id: 'p2', text: 'Second grouped task', anchor: { kind: 'point', time: 1 } },
    { id: 'r1', text: 'Range line 1\nRange line 2', anchor: { kind: 'range', start: 2, end: 3.5 } },
  ];

  const { host, props } = renderTimeline({
    duration: 4,
    time: 0,
    annotations,
    edits: [
      {
        id: 'cut-1',
        kind: 'cut',
        requestedStart: 0.5,
        requestedEnd: 1.5,
        start: 0.5,
        end: 1.5,
      },
    ],
  });

  const markers = [...host.querySelectorAll<HTMLButtonElement>('[data-review-markers]')];
  const pointMarker = markers.find((node) => node.dataset['markerKind'] === 'point')!;
  const rangeMarker = markers.find((node) => node.dataset['markerKind'] === 'range')!;

  // Grouped point marker preserves multiline text as numbered entries plus cut overlap hint.
  expect(pointMarker.dataset['reviewHint']).toBe(
    [
      '1.0',
      `1. ${longMultiline}`,
      '2. Second grouped task',
      'gallery.videoReview.cutOverlapHint',
    ].join('\n')
  );
  expect(pointMarker.dataset['reviewHint']).not.toContain('gallery.videoReview.commentText');
  expect(pointMarker.getAttribute('aria-label')).toContain('gallery.videoReview.commentText');
  expect(pointMarker.textContent).toBe('2');

  // Range marker preserves multiline text without expanding marker chrome or redundant heading.
  expect(rangeMarker.dataset['reviewHint']).toBe(
    ['2.0 – 3.5 · 1.5', 'Range line 1\nRange line 2'].join('\n')
  );
  expect(rangeMarker.dataset['reviewHint']).not.toContain('gallery.videoReview.commentText');
  expect(rangeMarker.textContent).toBe('');
  expect(rangeMarker.getAttribute('aria-label')).toContain('gallery.videoReview.commentText');
  expect(rangeMarker.getAttribute('aria-label')).toContain('Range line 1 Range line 2');

  // Click navigation remains intact on grouped markers.
  act(() => pointMarker.click());
  expect(props.onComment).toHaveBeenNthCalledWith(1, annotations[0]);
  act(() => pointMarker.click());
  expect(props.onComment).toHaveBeenNthCalledWith(2, annotations[1]);
});

it('exposes active, playing, and folded popover toolbar button states on the live DOM', () => {
  const layout = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect());
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.dataset['ui'] === 'gallery.videoReview.toolbar') {
        return this.dataset['viewportFolded'] === 'true' ? 760 : 920;
      }
      return 0;
    });
  document.body.appendChild(environment.host!);
  const navigationControls = (
    <button
      type="button"
      className="review-command"
      aria-label="gallery.videoReview.annotationMagnet"
      aria-pressed="true"
    >
      <span className="review-command-content">
        <svg aria-hidden="true" />
      </span>
    </button>
  );
  try {
    const { host } = renderTimeline({
      playing: false,
      onOpenExport: vi.fn(),
      exportActive: false,
      navigationControls,
    });
    const playToggle = host.querySelector<HTMLButtonElement>(
      '.review-timeline-toolbar button.review-play-toggle'
    )!;
    expect(playToggle.dataset['playing']).toBe('false');

    const more = host.querySelector<HTMLButtonElement>(
      '.review-timeline-toolbar [data-toolbar-utilities] ' +
        'button[data-ui="gallery.videoReview.moreActions"]'
    )!;
    const exportItem = () =>
      document
        .querySelector(
          '[data-ui="gallery.videoReview.utilityMenu"] [data-ui="gallery.videoReview.openExport"]'
        )
        ?.closest<HTMLButtonElement>('button.sniptale-dropdown-emphasis[role="menuitem"]');
    act(() => more.click());
    expect(exportItem()?.classList.contains('sniptale-popover-item-selected')).toBe(false);
    expect(exportItem()?.querySelector('svg')).not.toBeNull();

    renderTimeline({
      playing: true,
      onOpenExport: vi.fn(),
      exportActive: true,
      navigationControls,
    });
    expect(playToggle.dataset['playing']).toBe('true');
    expect(exportItem()?.classList.contains('sniptale-popover-item-selected')).toBe(true);
    act(() => more.click());

    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
    )!;
    act(() => trigger.click());

    const popoverActiveToggle = document.querySelector<HTMLButtonElement>(
      ".review-viewport-popover-actions button.review-command[aria-pressed='true']"
    );
    expect(popoverActiveToggle).not.toBeNull();
    expect(popoverActiveToggle?.querySelector('svg')).not.toBeNull();
    expect(
      host.querySelector(
        ".review-timeline-toolbar [data-toolbar-viewport] button.review-command[aria-pressed='true']"
      )
    ).toBeNull();
  } finally {
    environment.host!.remove();
    scrollWidth.mockRestore();
    layout.mockRestore();
  }
});

it('keeps marker drag, chapter and color changes stable through publication and delayed saves', async () => {
  vi.useFakeTimers();
  const commands = createReviewCommandFixture(() => ({ time: 0, duration: 8 }));
  const guideTime = vi.fn();
  const task: ReviewAnnotation = { id: 'task', anchor: { kind: 'point', time: 2 }, text: 'Text' };
  const feed = {
    annotations: [task],
    editTask: vi.fn().mockResolvedValue(true),
    lockedTaskIds: new Set<string>(),
    fixedCommentIds: new Set<string>(),
  };
  const gate = Promise.withResolvers<void>();
  const persisted = Promise.withResolvers<void>();
  const writes: ProjectStructure[] = [];
  const notice = vi.fn();
  function Controls() {
    const model = useStructure()!;
    return <MarkerForm item={model.markers[0]!} model={model} />;
  }
  function Harness() {
    const [sequence, setSequence] = useState(() => ({
      ...sequenceFixture(8),
      structure: {
        scenes: [
          { id: 'a', title: 'A', start: 0, end: 4, chapter: false, excluded: false },
          { id: 'b', title: 'B', start: 4, end: 8, chapter: false, excluded: false },
        ],
        markers: [{ id: 'm', time: 1, color: 'blue', title: '', chapter: false }],
      } as ProjectStructure,
    }));
    return (
      <StructureProvider
        sequence={sequence}
        commands={commands}
        setNotice={notice}
        tasksActive={false}
        openTasks={vi.fn()}
        leaveTasks={vi.fn()}
        duration={8}
        time={0}
        playing={false}
        frameRate={30}
        magnet={false}
        active={() => false}
        busy={false}
        clipId={undefined}
        group={undefined}
        range={null}
        intro={0}
        seek={vi.fn()}
        select={vi.fn()}
        pause={vi.fn()}
        play={vi.fn()}
        download={vi.fn()}
        read={() => ({ epoch: 0, mapRevision: 0, resultTime: 0, source: null, media: null })}
        subscribe={() => () => {}}
        submit={async (command) => {
          if (!('value' in command)) throw Error();
          writes.push(command.value);
          if (writes.length === 1) await gate.promise;
          setSequence((old) => ({ ...old, structure: command.value }));
          if (writes.length === 1) await persisted.promise;
        }}
      >
        <Controls />
        <TaskRailContext.Provider value={feed}>
          <ReviewCommentMarkers duration={8} annotations={[task]} onComment={vi.fn()} />
        </TaskRailContext.Provider>
        <ReviewTimelineResizeGuide
          viewport={{ current: null }}
          duration={8}
          width={800}
          gutter={0}
          onBoundaryTime={guideTime}
        >
          <StructureStrip width={800} />
          <StructurePointRail width={800} tasks={null} anchors={undefined} busy={false}>
            {null}
          </StructurePointRail>
        </ReviewTimelineResizeGuide>
      </StructureProvider>
    );
  }
  try {
    act(() => environment.root!.render(<Harness />));
    const host = environment.host!;
    act(() => host.querySelector<HTMLButtonElement>('.review-task-marker')!.click());
    const link = document.querySelector<HTMLButtonElement>(
      '.story-popover .story-note-tools button[aria-pressed]'
    )!;
    const heldLink = Promise.withResolvers<boolean>();
    feed.editTask.mockReturnValueOnce(heldLink.promise);
    act(() => link.click());
    expect(feed.editTask).toHaveBeenLastCalledWith(task, { clipId: 'a1' });
    expect(link.getAttribute('aria-pressed')).toBe('true');
    expect(link.disabled).toBe(false);
    expect(document.querySelector('.story-popover button:disabled')).toBeNull();
    act(() => link.click());
    expect(link.getAttribute('aria-pressed')).toBe('false');
    expect(feed.editTask).toHaveBeenCalledOnce();
    await act(async () => heldLink.resolve(true));
    expect(feed.editTask).toHaveBeenLastCalledWith({ ...task, clipId: 'a1' }, { clipId: null });
    expect(link.getAttribute('aria-pressed')).toBe('false');
    feed.editTask.mockResolvedValueOnce(false);
    await act(async () => link.click());
    expect(link.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    const edge = host.querySelector<HTMLButtonElement>('.story-grip.end')!;
    Object.assign(edge, { setPointerCapture: vi.fn() });
    Object.defineProperty(edge.closest('.story-rail')!, 'clientWidth', { value: 800 });
    dispatchPlane(edge, [
      { type: 'pointerdown', x: 400 },
      { type: 'pointermove', x: 500 },
    ]);
    expect(guideTime).toHaveBeenLastCalledWith(5);
    dispatchPlane(edge, [{ type: 'pointercancel', x: 500 }]);
    expect(guideTime).toHaveBeenLastCalledWith(null);
    expect(writes).toHaveLength(0);
    const flag = host.querySelector<HTMLButtonElement>('.story-flag')!;
    const change = (color: string) =>
      act(() =>
        host.querySelector<HTMLButtonElement>('.story-swatch[data-ink="' + color + '"]')!.click()
      );
    Object.assign(flag, { setPointerCapture: vi.fn() });
    const [chapter, binding] = host.querySelectorAll<HTMLButtonElement>(
      '.story-note-tools .story-tool[aria-pressed]'
    );
    const states: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) states.push(record.attributeName + ':' + record.oldValue);
    });
    observer.observe(chapter!, {
      attributeFilter: ['aria-pressed', 'disabled'],
      attributeOldValue: true,
    });
    observer.observe(binding!, { attributeFilter: ['disabled'], attributeOldValue: true });
    act(() => chapter!.click());
    expect(chapter!.getAttribute('aria-pressed')).toBe('true');
    change('gold');
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(writes).toHaveLength(1);
    expect(chapter!.disabled).toBe(false);
    expect(binding!.disabled).toBe(false);
    await act(async () => gate.resolve());
    expect(chapter!.getAttribute('aria-pressed')).toBe('true');
    act(() => chapter!.click());
    expect(chapter!.getAttribute('aria-pressed')).toBe('false');
    change('rose');
    expect(flag.dataset['ink']).toBe('rose');
    expect(flag.dataset['reviewHint']).toContain('00:01');
    const pole = flag.style.marginLeft;
    expect(parseFloat(pole)).toBeCloseTo(14 / 3, 3);
    dispatchPlane(flag, [
      { type: 'pointerdown', x: 100 },
      { type: 'pointermove', x: 300 },
    ]);
    expect(flag.style.left).toBe('37.5%');
    expect(flag.style.marginLeft).toBe(pole);
    expect(host.querySelector('.story-drag-origin')).toBeTruthy();
    expect(host.querySelector('[data-resizing=true]')).toBeTruthy();
    expect(guideTime).toHaveBeenLastCalledWith(3);
    dispatchPlane(flag, [{ type: 'pointerup', x: 300 }]);
    expect(guideTime).toHaveBeenLastCalledWith(null);
    expect(flag.dataset['reviewSnapStart']).toBe('3');
    expect(flag.style.marginLeft).toBe(pole);
    await act(async () => persisted.resolve());
    expect(chapter!.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(writes).toHaveLength(2);
    observer.disconnect();
    expect(states).toEqual(['aria-pressed:false', 'aria-pressed:true']);
    const buttons = host.querySelectorAll('.story-note-tools .story-tool[aria-pressed]');
    expect(buttons[0]).toBe(chapter);
    expect(buttons[1]).toBe(binding);
    expect(writes[1]?.markers[0]).toMatchObject({ time: 3, color: 'rose', chapter: false });
    expect(notice).toHaveBeenLastCalledWith({
      message: expect.stringContaining('00:03'),
      tone: 'success',
    });
  } finally {
    vi.useRealTimers();
  }
});

it('shows task marker information as a status and failures as alerts', () => {
  function TaskMarker({ failed }: { failed: boolean }) {
    const toast = useReviewToast();
    return failed ? (
      <ReviewIssue id="task" tone="error">
        failure
      </ReviewIssue>
    ) : (
      <button onClick={() => toast('info', 'notice')}>move</button>
    );
  }
  const view = (failed: boolean) =>
    act(() =>
      environment.root!.render(
        <ReviewFeedbackProvider>
          <TaskMarker failed={failed} />
          <ReviewFeedbackHost />
        </ReviewFeedbackProvider>
      )
    );
  view(false);
  act(() => environment.host!.querySelector('button')!.click());
  expect(environment.host!.querySelector('[role=status] .lucide-info')).toBeTruthy();
  view(true);
  expect(environment.host!.querySelector('[role=status]')).toBeNull();
  expect(environment.host!.querySelector('[role=alert]')).toBeTruthy();
});

it('seeks from the task rail and moves and resizes task markers without activating them', () => {
  const onMoveComment = vi.fn();
  const preview = vi.fn();
  const { host, props } = renderTimeline({
    onMoveComment,
    onResizePreviewTime: preview,
    annotations: [
      { id: 'p', text: 'p', anchor: { kind: 'point', time: 1 } },
      { id: 'r', text: 'r', anchor: { kind: 'range', start: 1, end: 3 } },
    ],
  });
  const rail = host.querySelector<HTMLElement>('[data-review-task-rail]')!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 400, 24));
  dispatchPlane(rail, [{ type: 'pointerdown', x: 200 }]);
  expect(props.onSeek).toHaveBeenCalledWith(1, false);
  function drag(selector: string, delta: number) {
    const node = rail.querySelector<HTMLElement>(selector)!;
    const button = node.closest('button')!;
    Object.assign(button, { setPointerCapture: vi.fn() });
    dispatchPlane(node, [
      { type: 'pointerdown', x: 200 },
      { type: 'pointermove', x: 200 + delta },
      { type: 'pointerup', x: 200 + delta },
    ]);
    return onMoveComment.mock.lastCall?.[1];
  }
  const point = rail.querySelector<HTMLElement>('[data-marker-kind=point]')!;
  Object.assign(point, { setPointerCapture: vi.fn() });
  dispatchPlane(point, [
    { type: 'pointerdown', x: 200 },
    { type: 'pointermove', x: 250 },
    { type: 'pointercancel', x: 250 },
  ]);
  expect(onMoveComment).not.toHaveBeenCalled();
  expect(preview).toHaveBeenCalledWith(1.5);
  expect(preview).toHaveBeenLastCalledWith(null);
  dispatchPlane(point, [
    { type: 'pointerdown', x: 200 },
    { type: 'pointermove', x: 250 },
  ]);
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    point.dispatchEvent(escape);
  });
  expect(escape.defaultPrevented).toBe(true);
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(onMoveComment).not.toHaveBeenCalled();
  expect(point.dataset['moving']).toBe('false');
  expect(drag('[data-marker-kind=point]', 50)).toEqual({ kind: 'point', time: 1.5 });
  expect(drag('[data-marker-kind=range]', 200)).toEqual({ kind: 'range', start: 2, end: 4 });
  expect(drag('[data-task-edge=start]', 50)).toEqual({ kind: 'range', start: 1.5, end: 3 });
  expect(drag('[data-task-edge=end]', -50)).toEqual({ kind: 'range', start: 1, end: 2.5 });
  act(() => point.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(props.onComment).not.toHaveBeenCalled();
  expect(props.onSeek).toHaveBeenCalledTimes(1);
});

it('holds the dropped task marker through a delayed write and restores it on refusal', async () => {
  const gate = Promise.withResolvers<boolean>();
  const preview = vi.fn();
  const release = vi.fn();
  const { host } = renderTimeline({
    onResizePreviewRelease: release,
    onResizePreviewTime: preview,
    onMoveComment: () => gate.promise,
    annotations: [{ id: 'p', text: 'p', anchor: { kind: 'range', start: 1, end: 2 } }],
  });
  const plane = planeWithMetrics(host);
  const rail = host.querySelector<HTMLElement>('[data-review-task-rail]')!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 400, 24));
  const button = rail.querySelector('button')!;
  Object.assign(button, { setPointerCapture: vi.fn() });
  const edge = button.querySelector<HTMLElement>('[data-task-edge=end]')!;
  dispatchPlane(edge, [
    { type: 'pointerdown', x: 300 },
    { type: 'pointermove', x: 400 },
  ]);
  expect(button.style.width).toBe('50%');
  expect(host.querySelector('[data-resizing=true]')).toBeTruthy();
  expect(preview).toHaveBeenLastCalledWith(3);
  const origin = rail.querySelector<HTMLElement>('.story-drag-origin');
  dispatchPlane(button, [
    { type: 'pointerup', x: 400 },
    { type: 'lostpointercapture', x: 400 },
  ]);
  expect(button.style.width).toBe('50%');
  expect(plane.contains(button)).toBe(true);
  expect(release).toHaveBeenCalledOnce();
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(origin?.style.width).toBe('25%');
  expect(rail.querySelector('.story-guide,.story-drag-origin')).toBeNull();
  await act(async () => gate.resolve(false));
  expect(button.style.width).toBe('25%');
});

it('retains the task marker rail clip layout and prepared range only across metadata edits', () => {
  const initial = sequenceFixture(8);
  let snapshot = {
    document: { sequence: initial },
    snapshot: { workspace: { revision: 1, advanced: { ui: {} } } },
  };
  const session = { getSnapshot: () => snapshot } as unknown as Parameters<
    typeof useRangeRevision
  >[0];
  let view: ReturnType<typeof useSequenceLayout>;
  let range!: ReturnType<typeof useRangeRevision>;
  function Harness() {
    view = useSequenceLayout(snapshot.document.sequence);
    range = useRangeRevision(session, true);
    return null;
  }
  const render = () => act(() => environment.root!.render(<Harness />));
  render();
  const original = view!;
  const before = range;
  const update = (sequence: typeof initial) => {
    snapshot = { ...snapshot, document: { sequence } };
    render();
    snapshot = {
      document: { sequence },
      snapshot: {
        workspace: {
          ...snapshot.snapshot.workspace,
          revision: snapshot.snapshot.workspace.revision + 1,
        },
      },
    };
    render();
  };
  update({
    ...structuredClone(initial),
    structure: {
      scenes: [],
      markers: [{ id: 'm', time: 1, color: 'blue', title: '', chapter: false }],
    },
  });
  expect(view!).toBe(original);
  expect(sameSequenceLayout(snapshot.document.sequence, original)).toBe(true);
  expect(range.revision).toBe(1);
  expect(before.accepts(2)).toBe(true);
  expect(before.accepts(3)).toBe(false);
  update({ ...initial, tracks: [] });
  expect(view!).not.toBe(original);
  expect(range.revision).toBe(3);
  expect(before.accepts(3)).toBe(false);
});

it('edits task marker text in place and keeps a refused draft until Escape', async () => {
  const note: ReviewAnnotation = { id: 'n', text: 'previous', anchor: { kind: 'point', time: 1 } };
  const editTask = vi.fn().mockResolvedValue(false);
  const feed = {
    annotations: [note],
    editTask,
    fixedCommentIds: new Set<string>(),
    lockedTaskIds: new Set<string>(),
  };
  act(() =>
    environment.root!.render(
      <TaskRailContext.Provider value={feed}>
        <ReviewCommentMarkers duration={4} annotations={[note]} onComment={vi.fn()} />
      </TaskRailContext.Provider>
    )
  );
  act(() => environment.host!.querySelector('button')!.click());
  const field = document.querySelector<HTMLTextAreaElement>('.story-popover textarea')!;
  expect(field.value).toBe('previous');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'updated'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const key = (value: string) =>
    field.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
  await act(async () => {
    key('Enter');
  });
  expect(editTask).toHaveBeenCalledWith(note, { text: 'updated' });
  expect(field.isConnected).toBe(true);
  expect(field.value).toBe('updated');
  act(() => {
    key('Escape');
  });
  expect(field.isConnected).toBe(false);
  expect(editTask).toHaveBeenCalledTimes(1);
  act(() => environment.host!.querySelector('button')!.click());
  const remove = document.querySelector<HTMLButtonElement>(
    '.story-popover .story-note-tools button'
  )!;
  await act(async () => remove.click());
  expect(editTask).toHaveBeenLastCalledWith(note, { remove: true });
  expect(remove.isConnected).toBe(true);
  editTask.mockResolvedValueOnce(true);
  await act(async () => remove.click());
  expect(remove.isConnected).toBe(false);
});

it('opens a task draft from the editor without a pre-existing task rail', async () => {
  const commands = createReviewCommandFixture(() => ({ duration: 4, time: 2 }));
  const feed = {
    commands,
    annotations: [],
    editTask: vi.fn().mockResolvedValue(true),
    lockedTaskIds: new Set<string>(),
    fixedCommentIds: new Set<string>(),
  };
  const editor = document.createElement('dialog');
  editor.open = true;
  editor.dataset['ui'] = 'gallery.videoReview.dialog';
  editor.append(environment.host!);
  document.body.append(editor);
  const marker = vi.fn();
  structureKeys.set(commands, marker);
  let anchor: ReviewAnchor = { kind: 'point', time: 2 };
  const { props } = renderTimeline();
  function Harness() {
    useReviewEditorShortcuts({
      commands,
      time: 2,
      navigation: { start: 0, end: 4 },
      seek: vi.fn(),
      play: vi.fn(),
      composerAnnotation: null,
      busy: false,
      exporterPhase: 'idle',
      exporterAvailable: true,
      boundaries: undefined,
      run: async (action) => action(),
      undo: vi.fn(),
      redo: vi.fn(),
      cancelDrawing: vi.fn(),
      pointTool: vi.fn(),
      remove: vi.fn(),
      addComment: (open) => open!(anchor),
      toggleCut: vi.fn(),
    });
    return (
      <TaskRailContext.Provider value={feed}>
        <ReviewTimeline {...props} />
      </TaskRailContext.Provider>
    );
  }
  const key = (target: Element, value: string, code = '') =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, code, bubbles: true, cancelable: true })
    );
  const field = () => editor.querySelector<HTMLTextAreaElement>('.story-popover textarea');
  try {
    act(() => environment.root!.render(<Harness />));
    expect(editor.querySelector('[data-review-task-rail]')).toBeNull();
    act(() => {
      key(document.body, 'т', 'KeyN');
    });
    expect(document.activeElement).toBe(field());
    expect(editor.querySelector('[data-marker-kind=point]')).toBeTruthy();
    act(() => {
      key(field()!, 'm', 'KeyM');
      key(field()!, 'Escape');
    });
    expect(marker).not.toHaveBeenCalled();
    expect(feed.editTask).not.toHaveBeenCalled();
    expect(field()).toBeNull();
    anchor = { kind: 'range', start: 1, end: 3 };
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    editor.append(slider);
    act(() => {
      key(slider, 'n', 'KeyN');
    });
    expect(editor.querySelector<HTMLElement>('[data-marker-kind=range]')?.style.width).toBe('50%');
    const text = field()!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        text,
        'New'
      );
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      key(text, 'Enter');
    });
    expect(feed.editTask).toHaveBeenCalledOnce();
    expect(feed.editTask).toHaveBeenCalledWith(expect.objectContaining({ text: 'New', anchor }), {
      create: true,
      explicit: true,
    });
    expect(field()).toBeNull();
  } finally {
    structureKeys.delete(commands);
    editor.remove();
  }
});

it('opens and focuses a marker name before persistence and reopens it without a duplicate', async () => {
  vi.useFakeTimers();
  const host = environment.host!;
  document.body.append(host);
  const commands = createReviewCommandFixture(() => ({ time: 2, duration: 8 }));
  const gate = Promise.withResolvers<void>();
  const writes: ProjectStructure[] = [];
  let refuse = false;
  function Harness() {
    const [sequence, setSequence] = useState(() => sequenceFixture(8));
    return (
      <StructureProvider
        sequence={sequence}
        commands={commands}
        setNotice={vi.fn()}
        tasksActive={false}
        openTasks={vi.fn()}
        leaveTasks={vi.fn()}
        duration={8}
        time={2}
        playing={false}
        frameRate={30}
        magnet={false}
        active={() => false}
        busy={false}
        clipId={undefined}
        group={undefined}
        range={null}
        intro={0}
        seek={vi.fn()}
        select={vi.fn()}
        pause={vi.fn()}
        play={vi.fn()}
        download={vi.fn()}
        read={() => ({ epoch: 0, mapRevision: 0, resultTime: 2, source: null, media: null })}
        subscribe={() => () => {}}
        submit={async (command) => {
          if (!('value' in command)) throw Error();
          if (refuse) throw Error('refused');
          writes.push(command.value);
          await gate.promise;
          setSequence((old) => ({ ...old, structure: command.value }));
        }}
      >
        <StructureTools />
        <StructurePointRail width={800} tasks={null} anchors={undefined} busy={false}>
          {null}
        </StructurePointRail>
      </StructureProvider>
    );
  }
  const open = () => {
    act(() => {
      structureKeys.get(commands)!(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM' }), host);
    });
    const field = document.querySelector<HTMLInputElement>('.story-popover input')!;
    expect(field).toBeTruthy();
    expect(document.activeElement).toBe(field);
    return field;
  };
  try {
    act(() => environment.root!.render(<Harness />));
    expect(host.querySelector('[data-structure-tools] [aria-keyshortcuts="M"]')).toBeNull();
    const discarded = open();
    act(() => {
      discarded.value = 'Discard new';
      discarded.blur();
      document
        .querySelector<HTMLButtonElement>('.story-popover .story-swatch[data-ink="rose"]')!
        .click();
    });
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(writes).toHaveLength(0);
    act(() => {
      discarded.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.story-flag')).toBeNull();
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(writes).toHaveLength(0);
    const field = open();
    expect(document.activeElement).toBe(field);
    act(() => {
      field.value = 'Demo';
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(field.isConnected).toBe(false);
    // Exit before the debounce expires must wait for the same write as manual save.
    const flush = markerWrites.get(commands)!;
    const exit = flush();
    expect(writes).toHaveLength(1);
    const save = flush();
    const beforeReceipt = open();
    act(() => {
      beforeReceipt.value = 'Updated';
      beforeReceipt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => {
      gate.resolve();
    });
    expect(await exit).toBe(true);
    expect(await save).toBe(true);
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(writes.at(-1)?.markers).toMatchObject([{ title: 'Updated', time: 2 }]);
    const existing = open();
    expect(existing.value).toBe('Updated');
    act(() => {
      existing.value = 'Discard';
      existing.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(existing.isConnected).toBe(false);
    expect(host.querySelectorAll('.story-flag')).toHaveLength(1);
    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(writes).toHaveLength(2);
    const retry = open();
    refuse = true;
    act(() => {
      retry.value = 'Retry';
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(32);
    });
    const concurrent = open();
    act(() => {
      document
        .querySelector<HTMLButtonElement>('.story-popover .story-swatch[data-ink="rose"]')!
        .click();
      concurrent.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {
      expect(await flush()).toBe(false);
      await vi.runOnlyPendingTimersAsync();
    });
    refuse = false;
    await act(async () => {
      expect(await flush()).toBe(true);
    });
    expect(writes).toHaveLength(3);
    expect(writes.at(-1)?.markers).toMatchObject([{ title: 'Retry', time: 2, color: 'rose' }]);
  } finally {
    host.remove();
    vi.useRealTimers();
  }
});

it('handles time-plane keyboard stepping, pointer guards, fill height, and event lane toggles', () => {
  const timelinePointer = {
    capture: vi.fn(),
    move: vi.fn(),
    release: vi.fn(),
    clear: vi.fn(),
  };
  const onSeek = vi.fn();
  const onToggleFamily = vi.fn();
  const markers: Parameters<typeof ReviewTimeline>[0]['markers'] = [
    { ref: { kind: 'action', id: 'key-1' }, eventType: 'KEY', start: 1, end: 1.2 },
    { ref: { kind: 'action', id: 'click-1' }, eventType: 'CLICK', start: 2, end: 2.1 },
  ];
  const baseProps: Parameters<typeof ReviewTimeline>[0] = {
    duration: 10,
    time: 4,
    playing: false,
    fillHeight: true,
    keyboardEnabled: false,
    mouseEnabled: true,
    keyAnimations: [{ ...REVIEW_KEY_DEFAULT, id: 'key-1', enabled: true }],
    selection: { kind: 'point', time: 4 },
    annotations: [],
    markers,
    onSeek,
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    onMarker: vi.fn(),
    onComment: vi.fn(),
    onToggleFamily,
  };
  const render = (overrides: Partial<Parameters<typeof ReviewTimeline>[0]> = {}) =>
    act(() =>
      environment.root!.render(
        <ReviewTimelinePointerCaptureContext.Provider value={timelinePointer}>
          <ReviewTimeline {...baseProps} {...overrides} />
        </ReviewTimelinePointerCaptureContext.Provider>
      )
    );
  render();
  const host = environment.host!;
  const timeline = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timeline"]')!;
  expect(timeline.className).toContain('h-full');
  expect(
    host.querySelector('[data-history-family="keyboard"] [data-animated="true"]')
  ).not.toBeNull();

  const keyboardToggle = host.querySelector<HTMLButtonElement>(
    '[data-review-header-track="keyboard"] [aria-label="gallery.videoReview.historyEffectsEnabled"]'
  )!;
  const mouseToggle = host.querySelector<HTMLButtonElement>(
    '[data-review-header-track="mouse"] [aria-label="gallery.videoReview.historyEffectsEnabled"]'
  )!;
  act(() => keyboardToggle.click());
  act(() => mouseToggle.click());
  expect(onToggleFamily.mock.calls).toEqual([['keyboard'], ['mouse']]);

  const plane = planeWithMetrics(host);
  timelinePointer.clear.mockClear();
  act(() => {
    plane.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
  });
  expect(timelinePointer.clear).toHaveBeenCalled();
  expect(onSeek).toHaveBeenCalledTimes(1);
  expect(onSeek.mock.calls[0]?.[0]).toBeGreaterThan(4);

  act(() => {
    plane.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    );
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
  });
  expect(onSeek).toHaveBeenCalledTimes(2);
  expect(onSeek.mock.calls[1]?.[0]).toBeLessThan(4);

  act(() => {
    plane.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
  });
  expect(onSeek).toHaveBeenCalledTimes(2);

  timelinePointer.clear.mockClear();
  act(() => plane.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(timelinePointer.clear).toHaveBeenCalledOnce();

  timelinePointer.clear.mockClear();
  act(() => plane.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 })));
  expect(timelinePointer.clear).toHaveBeenCalledOnce();
  expect(timelinePointer.capture).not.toHaveBeenCalled();

  const mouseButton = host.querySelector<HTMLButtonElement>(
    '[data-history-family="mouse"] button'
  )!;
  timelinePointer.clear.mockClear();
  act(() =>
    mouseButton.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: -10 })
    )
  );
  expect(timelinePointer.clear).toHaveBeenCalledOnce();
  expect(timelinePointer.capture).not.toHaveBeenCalled();

  render({ actionsTrackVisible: false });
  expect(host.querySelector('[data-review-track="keyboard"]')).toBeNull();
  expect(host.querySelector('[data-review-track="mouse"]')).toBeNull();
});

it('renders sequence interval impact, pinned tracks, extended zoom, and double-click gap select', () => {
  const base = sequenceFixture(10);
  const [firstClip] = base.tracks[0]!.clips;
  const sequence = {
    ...base,
    tracks: [
      {
        ...base.tracks[0]!,
        clips: [
          { ...firstClip!, id: 'a1', start: 0, sourceStart: 0, sourceEnd: 3 },
          {
            ...firstClip!,
            id: 'a2',
            occurrenceId: 'second',
            start: 6,
            sourceStart: 6,
            sourceEnd: 10,
          },
        ],
      },
    ],
  };
  const advanced = createQuickEditAdvancedState();
  const document = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(advanced),
    sequence,
  };
  const commands = createReviewCommandFixture(() => ({ duration: 10, time: 0, document }));
  const selectInterval = vi.fn();
  const resource = {
    session: { getSnapshot: () => ({ document }), commitSequence: vi.fn() },
    sequenceMedia: undefined,
  } as unknown as Controls['resource'];
  const cuts = {
    mode: 'advanced',
    sequence,
    track: sequence.tracks[0]!,
    blocked: false,
    canApply: () => true,
  } as unknown as Controls['cuts'];

  function Harness() {
    const controls = useReviewSequenceControls({
      sequence,
      resource,
      commands,
      cuts,
      duration: 10,
      time: 0,
      active: true,
      editing: false,
      blocked: false,
      selectedObject: false,
      range: { start: 1, end: 4 },
      selectTrack: vi.fn(),
      selectInterval,
      seek: vi.fn(),
    });
    return (
      <SequenceControlsContext.Provider value={controls}>
        <ReviewTimeline
          duration={10}
          time={0}
          playing={false}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          markers={[]}
          stylePinned
          trackOrder={['canvasGraphics', 'composition', 'style', 'source', 'mouse']}
          canvasGraphicsTrack={<div data-test-canvas-graphics="" />}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onPlay={vi.fn()}
          onMarker={vi.fn()}
          onComment={vi.fn()}
        />
      </SequenceControlsContext.Provider>
    );
  }

  act(() => environment.root!.render(<Harness />));
  const host = environment.host!;
  expect(host.querySelector('[data-test-canvas-graphics]')).not.toBeNull();
  expect(host.querySelector('[data-review-cut-time]')).not.toBeNull();
  expect(host.querySelector('[data-review-cut-preview]')).not.toBeNull();
  expect(host.querySelector('[data-review-cut-shift]')).not.toBeNull();

  const workspace = host.querySelector<HTMLElement>('[data-review-workspace]')!;
  const plane = planeWithMetrics(host);
  changeZoom(host, '25');
  expect(workspace.style.width).toBe('200%');
  expect(plane.style.getPropertyValue('--review-tail')).toContain('6%');

  const clipRow = host.querySelector<HTMLElement>('[data-review-clip-row]')!;
  act(() =>
    clipRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0, clientX: 180 }))
  );
  expect(selectInterval).toHaveBeenCalledExactlyOnceWith(3, 6);

  act(() =>
    clipRow.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, button: 0, clientX: 180, shiftKey: true })
    )
  );
  expect(selectInterval).toHaveBeenCalledTimes(1);

  const clipButton = clipRow.querySelector('button');
  if (clipButton) {
    act(() =>
      clipButton.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, button: 0, clientX: 60 })
      )
    );
  }
  expect(selectInterval).toHaveBeenCalledTimes(1);
});

it('defers approved resize hover restore while busy and cancels it on scroll', async () => {
  const onHoverTime = vi.fn();
  const onResizePreviewTime = vi.fn();
  const onResizePreviewRelease = vi.fn();
  const deferred = () => Promise.withResolvers<boolean>();
  let pending = deferred();
  const cutEdit = {
    id: 'cut-busy',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
  };
  const render = (busy: boolean) =>
    renderTimeline({
      duration: 10,
      time: 1,
      busy,
      edits: [cutEdit],
      onChangeEdit: () => pending.promise,
      onHoverTime,
      onResizePreviewTime,
      onResizePreviewRelease,
    });
  const { host } = render(false);
  const scrollport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  Object.defineProperty(scrollport, 'clientWidth', { configurable: true, value: 1300 });
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 1000, 120)
  );
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  const dispatch = async (target: Element, type: string, clientX: number, buttons: number) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons,
      clientX,
      clientY: 20,
      altKey: true,
    });
    Object.defineProperty(event, 'pointerId', { value: 9 });
    await act(async () => {
      target.dispatchEvent(event);
    });
  };

  await dispatch(endHandle, 'pointerdown', 600, 1);
  await dispatch(block, 'pointermove', 700, 1);
  // Capture delivers pointerup to the block even when the pointer is over the lane.
  const hit = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => lane });
  try {
    await dispatch(block, 'pointerup', 700, 0);
  } finally {
    if (hit) Object.defineProperty(document, 'elementFromPoint', hit);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  }
  render(true);
  await act(async () => {
    pending.resolve(true);
    await pending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledExactlyOnceWith(7);
  expect(onHoverTime).not.toHaveBeenCalledWith(7);

  render(false);
  expect(host.querySelector('[data-ui="gallery.videoReview.hoverTime"]')?.textContent).toBe('7.0');

  pending = deferred();
  onHoverTime.mockClear();
  await dispatch(endHandle, 'pointerdown', 600, 1);
  await dispatch(block, 'pointermove', 750, 1);
  await dispatch(block, 'pointerup', 750, 0);
  render(true);
  await act(async () => {
    pending.resolve(true);
    await pending.promise;
  });
  expect(onResizePreviewRelease).toHaveBeenCalledTimes(2);

  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  act(() => viewport.dispatchEvent(new Event('scroll', { bubbles: true })));
  expect(onHoverTime).toHaveBeenLastCalledWith(null);
  onHoverTime.mockClear();
  render(false);
  expect(onHoverTime).not.toHaveBeenCalled();
});

it('maps freeze-mode hover, zoom anchor, range commits, comment resize, and marker updates', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 1,
    end: 1,
    requestedStart: 1,
    requestedEnd: 1,
    duration: 2,
    frameTime: 0.98,
    frameDuration: 0.04,
  };
  const note: ReviewAnnotation = {
    id: 'range-note',
    text: 'Range note',
    anchor: { kind: 'range', start: 0.5, end: 2.5 },
  };
  const marker = {
    ref: { kind: 'action' as const, id: 'click-hold' },
    eventType: 'CLICK',
    start: 2,
    end: 2.5,
  };
  const onHoverTime = vi.fn();
  const onPlaybackRange = vi.fn();
  const onRangeCommit = vi.fn();
  const onFocusRangeCommit = vi.fn();
  const onFocusRangePreview = vi.fn();
  const onMoveComment = vi.fn(async () => true);
  const onMarker = vi.fn();
  const updateInteraction = vi.fn();
  const interactionEditor = {
    update: updateInteraction,
  } as unknown as Parameters<typeof ReviewTimeline>[0]['interactionEditor'];

  const { host } = renderTimeline({
    duration: 4,
    time: 0,
    edits: [freeze],
    annotations: [note],
    markers: [marker],
    playbackRange: { start: 0.5, end: 2.5 },
    zoomAnchor: { result: 2.5 },
    sourceRangeTool: true,
    onHoverTime,
    onPlaybackRange,
    onRangeCommit,
    onMoveComment,
    onMarker,
    interactionEditor,
  });

  const viewport = host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.timelineViewport"]'
  )!;
  const plane = planeWithMetrics(host);
  changeZoom(host, '50');
  expect(viewport.scrollLeft).toBeGreaterThan(0);
  changeZoom(host, '0');

  const sourceLane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  hoverAt(sourceLane, 200);
  expect(onHoverTime).toHaveBeenLastCalledWith(1, 3);
  act(() => plane.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  expect(onHoverTime).toHaveBeenLastCalledWith(null);

  const clearRange = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.loopSummary"] button'
  )!;
  act(() => clearRange.click());
  expect(onPlaybackRange).toHaveBeenCalledExactlyOnceWith(null);

  dispatchPlane(plane, [
    { type: 'pointerdown', x: 300 },
    { type: 'pointermove', x: 350 },
    { type: 'pointerup', x: 350 },
  ]);
  expect(onRangeCommit).toHaveBeenCalledExactlyOnceWith({ kind: 'range', start: 2.5, end: 3.25 });

  const rail = host.querySelector<HTMLElement>('[data-review-task-rail]')!;
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 600, 24));
  const noteButton = rail.querySelector<HTMLButtonElement>('[data-marker-kind="range"]')!;
  Object.assign(noteButton, { setPointerCapture: vi.fn() });
  const endEdge = noteButton.querySelector<HTMLElement>('[data-task-edge="end"]')!;
  dispatchPlane(endEdge, [
    { type: 'pointerdown', x: 550 },
    { type: 'pointermove', x: 600 },
    { type: 'pointerup', x: 600 },
  ]);
  expect(onMoveComment).toHaveBeenCalledExactlyOnceWith(note, {
    kind: 'range',
    start: 0.5,
    end: 3,
  });

  let dragTime = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => dragTime);
  const mouseStrip = host.querySelector<HTMLElement>(
    '[data-review-track="mouse"] [data-ui="gallery.videoReview.historyStrip"]'
  )!;
  vi.spyOn(mouseStrip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 28));
  const markerButton = host.querySelector<HTMLButtonElement>(
    '[data-review-track="mouse"] [data-review-action-key="telemetry:action:click-hold"]'
  )!;
  Object.assign(markerButton, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  act(() => markerButton.click());
  expect(onMarker).toHaveBeenCalledExactlyOnceWith(marker);

  for (const [type, x] of [
    ['pointerdown', 400],
    ['pointermove', 450],
    ['pointerup', 450],
  ] as const) {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, altKey: true });
    Object.defineProperty(event, 'pointerId', { value: 5 });
    act(() => markerButton.dispatchEvent(event));
    dragTime += 500;
  }
  clock.mockRestore();
  expect(updateInteraction).toHaveBeenCalledOnce();
  expect(updateInteraction.mock.calls[0]?.[0]).toMatchObject({
    ref: marker.ref,
    timeDomain: 'result',
  });

  renderTimeline({
    duration: 4,
    time: 0,
    edits: [freeze],
    annotations: [],
    markers: [],
    onFocusRangeCommit,
    onFocusRangePreview,
    zoomTrack: <div data-ui="gallery.videoReview.zoomLane" />,
  });
  const focusPlane = planeWithMetrics(host);
  const zoomLane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.zoomLane"]')!;
  dispatchPlane(zoomLane, [{ type: 'pointerdown', x: 300 }]);
  dispatchPlane(focusPlane, [
    { type: 'pointermove', x: 350 },
    { type: 'pointerup', x: 350 },
  ]);
  expect(onFocusRangePreview).toHaveBeenCalledWith({ kind: 'range', start: 2.5, end: 3.25 });
  expect(onFocusRangePreview).toHaveBeenLastCalledWith(null);
  expect(onFocusRangeCommit).toHaveBeenCalledExactlyOnceWith({
    kind: 'range',
    start: 2.5,
    end: 3.25,
  });
});
