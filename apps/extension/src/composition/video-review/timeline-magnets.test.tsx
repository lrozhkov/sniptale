// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ReviewTimelineMagnets,
  isReviewTimelineMagnetActive,
  useReviewTimelineMagnet,
  reviewTimelineMagnetPriority,
  snapReviewMagnet,
  type ReviewTimelineDisplayMap,
  type ReviewTimelineMagnetOptions,
  type ReviewTimelineSnapDomain,
} from './timeline-magnets';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { snapTimelineTime } from '../../features/video/review/snap';
import { snapReviewEditDrag } from './timeline-edit-snap';

it('prefers the nearer row for endpoints within one pixel horizontally', () => {
  const targets = [
    { time: 5.04, y: 50 },
    { time: 5.01, y: 200 },
  ];
  expect(snapReviewMagnet(5, targets, 0.8, 60).time).toBe(5.04);
  expect(snapReviewMagnet(5, targets, 0.8, 190).time).toBe(5.01);
});
it('prefers the upper row at equal vertical distance regardless of endpoint order', () => {
  const targets = [
    { time: 5.02, y: 120 },
    { time: 5.04, y: 80 },
  ];
  expect(snapReviewMagnet(5, targets, 0.8, 100).time).toBe(5.04);
  expect(snapReviewMagnet(5, targets.toReversed(), 0.8, 100).time).toBe(5.04);
});
it('prefers the nearer row within the comparable x tieband, prefers nearer x beyond it, and respects bypass', () => {
  const comparable = [
    { time: 5.2, y: 50 },
    { time: 5.01, y: 200 },
  ];
  expect(snapReviewMagnet(5, comparable, 0.8, 50).time).toBe(5.2);
  const substantiallyCloser = [
    { time: 5.4, y: 50 },
    { time: 5.01, y: 200 },
  ];
  expect(snapReviewMagnet(5, substantiallyCloser, 0.8, 50).time).toBe(5.01);
  expect(snapReviewMagnet(5, substantiallyCloser, 0, 50)).toEqual({ time: 5, candidate: null });
  expect(snapReviewMagnet(8, substantiallyCloser, 0.8, 50)).toEqual({ time: 8, candidate: null });
});

it('prefers authored boundaries over closer history events, but retains history as a fallback', () => {
  const event = { time: 5.001, y: 100, priority: 1 };
  const authored = { time: 5.4, y: 300, priority: 0 };
  expect(snapReviewMagnet(5, [event, authored], 0.8, 100).time).toBe(5.4);
  expect(snapReviewMagnet(5, [event], 0.8, 100).time).toBe(event.time);
  expect(snapReviewMagnet(5, [event, { ...authored, time: 6 }], 0.8, 100).time).toBe(event.time);
});
it(
  'excludes recorded mouse and keyboard history and disabled lanes/items' +
    ' while retaining authored effect targets',
  () => {
    const host = document.createElement('div');
    host.innerHTML = `
    <div data-ui="gallery.videoReview.historyStrip">
      <div data-history-family="cursor"><button id="cursor"></button></div>
      <div data-review-snap-priority="none"><button id="group"></button></div>
      <button id="event"></button>
      <div data-history-family="keyboard"><button id="keyboard"></button></div>
      <div data-history-family="mouse"><button id="mouse"></button></div>
    </div>
    <div data-ui="cursorFocusPath.timelineKeys"><button id="key"></button></div>
    <div data-review-track-muted="true"><button id="mutedLane"></button></div>
    <button id="disabledItem" data-enabled="false"></button>
    <button id="authored"></button>`;
    const node = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;
    for (const id of [
      'cursor',
      'group',
      'key',
      'event',
      'keyboard',
      'mouse',
      'mutedLane',
      'disabledItem',
    ])
      expect(reviewTimelineMagnetPriority(node(id))).toBeNull();
    expect(reviewTimelineMagnetPriority(node('authored'))).toBe(0);
  }
);

let mounted: { root: Root; host: HTMLDivElement } | undefined;
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mountMagnetGesture(
  options: {
    sourceTime?: (display: number) => number;
    domain?: ReviewTimelineSnapDomain;
    clock?: ReviewTimelineMagnetOptions['clock'];
  } = {}
) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  let magnet!: ReturnType<typeof useReviewTimelineMagnet>;
  function Source() {
    magnet = useReviewTimelineMagnet({
      domain: options.domain ?? 'source',
      clock: options.clock,
    });
    return createElement(
      'button',
      {
        'data-testid': 'source',
        'data-review-action-key': 'source',
        'data-review-snap-start': '4.96',
        'data-review-snap-end': '4.98',
      },
      createElement('span', { 'data-review-snap-start': '4.97' })
    );
  }
  const target = (id: string, start: string, end?: string) =>
    createElement('button', {
      key: id,
      'data-testid': id,
      'data-review-snap-start': start,
      ...(end === undefined ? {} : { 'data-review-snap-end': end }),
    });
  act(() =>
    root.render(
      <ReviewTimelineMagnets sourceTime={options.sourceTime}>
        <div data-ui="gallery.videoReview.timePlane">
          <Source />
          {target('authored', '5', '6')}
          {target('point', '8', '8')}
          {target('hidden', '4.96')}
          {target('invalid', 'NaN', '-1')}
          {target('blank', ' ')}
          <div data-history-family="mouse">{target('mouse', '4.97', '4.98')}</div>
          <div data-history-family="keyboard">{target('keyboard', '4.97', '4.98')}</div>
        </div>
      </ReviewTimelineMagnets>
    )
  );
  const node = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  for (const element of host.querySelectorAll<HTMLElement>('[data-review-snap-start]')) {
    const rect = element === node('hidden') ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, 40, 20, 20);
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
    vi.spyOn(element, 'getClientRects').mockReturnValue(
      Object.assign(element === node('hidden') ? [] : [rect], {
        item: (index: number) => (index === 0 ? rect : null),
      })
    );
  }
  const pointer = (type: string, element: Element = node('source'), pointerId = 1, button = 0) => {
    const event = new MouseEvent(type, { bubbles: true, clientY: 50, button });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    act(() => element.dispatchEvent(event));
  };
  const snap = (
    time: number,
    candidates: readonly number[],
    threshold: number,
    bounds?: { start: number; end: number }
  ) => {
    const match = magnet.point({ time, candidates, threshold, bounds });
    if (match.candidate !== null) magnet.highlight(match.target);
    return { time: match.time, candidate: match.candidate };
  };
  return { node, pointer, snap, host, root };
}

it('snaps the real gesture to authored bounds, excludes history, and clears Alt/end highlights', () => {
  const view = mountMagnetGesture();
  view.pointer('pointerdown');
  expect(view.snap(4.96, [], 0.1)).toEqual({ time: 5, candidate: 5 });
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');
  expect(view.node('mouse').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.node('keyboard').dataset['reviewMagnetEdge']).toBeUndefined();
  view.node('authored').dataset['reviewSnapStart'] = '7';
  expect(view.snap(4.96, [], 0.1).time).toBe(5);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.snap(4.96, [], 0.1).candidate).toBeNull();
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  expect(view.snap(5.98, [], 0.1).time).toBe(6);
  view.pointer('pointermove', view.node('source'), 2);
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('end');
  view.pointer('pointermove');
  // Keep the accepted guide until the solver publishes another target or clears it.
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('end');
  expect(view.snap(7.98, [], 0.1).time).toBe(8);
  expect(view.node('point').dataset['reviewMagnetEdge']).toBe('point');
  view.pointer('pointerup');
  expect(view.node('point').dataset['reviewMagnetEdge']).toBe('point');
  act(() => vi.runOnlyPendingTimers());
  expect(view.node('point').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.snap(8.96, [9], 0.1)).toEqual({ time: 9, candidate: 9 });
});

it('omits all moving clips only when the gesture starts in that clip group', () => {
  const view = mountMagnetGesture();
  const origin = view.node('source');
  origin.removeAttribute('data-review-action-key');
  origin.setAttribute('data-review-clip-target', '');
  origin.setAttribute('data-review-clip-group', '');
  const sibling = view.node('authored');
  sibling.setAttribute('data-review-clip-target', '');
  sibling.setAttribute('data-review-clip-group', '');
  view.pointer('pointerdown');
  expect(view.snap(4.98, [], 0.1).candidate).toBeNull();
  expect(view.snap(7.98, [], 0.1).time).toBe(8);
  view.pointer('pointerdown', view.node('point'));
  expect(view.snap(6.02, [], 0.1).time).toBe(6);
  origin.removeAttribute('data-review-clip-group');
  view.pointer('pointerdown');
  expect(view.snap(4.98, [], 0.1).time).toBe(5);
});

it('applies display/result clocks and bounds, then clears cancelled or blurred gestures', () => {
  const view = mountMagnetGesture({
    sourceTime: (display) => display / 2,
    clock: { output: (source) => source * 3 },
  });
  const plane = view.host.querySelector('[data-ui="gallery.videoReview.timePlane"]')!;
  plane.setAttribute('data-review-snap-domain', 'display');
  view.pointer('pointerdown');
  expect(view.snap(7.49, [], 0.1, { start: 0, end: 7.6 }).time).toBe(7.5);
  expect(view.snap(8.99, [], 0.1, { start: 0, end: 8.5 }).candidate).toBeNull();
  view.pointer('pointercancel');
  act(() => vi.runOnlyPendingTimers());
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
  view.pointer('pointerdown');
  expect(view.snap(7.49, [], 0.1).time).toBe(7.5);
  act(() => window.dispatchEvent(new Event('blur')));
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.snap(7.49, [7.55], 0.1).time).toBe(7.55);
  view.pointer('pointerdown', view.node('source'), 1, 2);
  expect(view.snap(7.49, [], 0.1).candidate).toBeNull();
  view.pointer('pointerdown', view.host);
  expect(view.snap(7.49, [], 0.1).candidate).toBeNull();
});

it('honors a consumer display clock and removes a selected target when unmounted', () => {
  const view = mountMagnetGesture({
    sourceTime: (display) => display / 2,
    clock: { output: (source) => source * 3, fromDisplay: (display) => display + 10 },
  });
  view.host
    .querySelector('[data-ui="gallery.videoReview.timePlane"]')!
    .setAttribute('data-review-snap-domain', 'display');
  view.pointer('pointerdown');
  expect(view.snap(14.98, [], 0.1).time).toBe(15);
  const target = view.node('authored');
  expect(target.dataset['reviewMagnetEdge']).toBe('start');
  act(() => view.root.unmount());
  expect(target.dataset['reviewMagnetEdge']).toBeUndefined();
  mounted?.host.remove();
  mounted = undefined;
});

it('reads snap target geometry without calling getClientRects while still skipping zero-size hidden targets', () => {
  const view = mountMagnetGesture();
  const hidden = view.node('hidden');
  vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));

  const authored = view.node('authored');
  const point = view.node('point');
  vi.spyOn(point, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 0, 20));
  const authoredRects = vi.spyOn(authored, 'getClientRects');
  const pointRects = vi.spyOn(point, 'getClientRects');
  const hiddenRects = vi.spyOn(hidden, 'getClientRects');
  authoredRects.mockClear();
  pointRects.mockClear();
  hiddenRects.mockClear();

  view.pointer('pointerdown');

  expect(authoredRects).not.toHaveBeenCalled();
  expect(pointRects).not.toHaveBeenCalled();
  expect(hiddenRects).not.toHaveBeenCalled();
  expect(view.snap(4.96, [], 0.1)).toEqual({ time: 5, candidate: 5 });
  expect(view.snap(7.98, [], 0.1).time).toBe(8);
});

it('does not traverse authored targets when the ruler or loop edge owns the gesture', () => {
  const view = mountMagnetGesture();
  const plane = view.host.querySelector('[data-ui="gallery.videoReview.timePlane"]')!;
  const ruler = document.createElement('div');
  ruler.dataset['ui'] = 'gallery.videoReview.ruler';
  plane.append(ruler);
  const edge = document.createElement('div');
  edge.dataset['playbackRangeEdge'] = 'start';
  plane.append(edge);
  const measure = vi.mocked(view.node('authored').getBoundingClientRect);
  for (const target of [ruler, edge]) view.pointer('pointerdown', target);
  expect(measure).not.toHaveBeenCalled();
  view.pointer('pointerdown');
  expect(measure).toHaveBeenCalledOnce();
  expect(view.snap(4.96, [], 0.1).candidate).toBe(5);
});

it('ignores synthetic pointer notifications when no magnet gesture exists', () => {
  const view = mountMagnetGesture();
  const target = view.node('source');
  const pending = vi.getTimerCount();
  act(() => target.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
  expect(vi.getTimerCount()).toBe(pending);
  act(() => target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true })));
  expect(view.snap(4.96, [], 0.1).candidate).toBeNull();
});

function mountMagnetContract(
  options: {
    display?: ReviewTimelineDisplayMap;
    enabled?: boolean;
    planeWidth?: number;
    domain?: 'source' | 'display' | 'result';
    targets?: readonly {
      id: string;
      start: string;
      end?: string;
      y: number;
      mutedLane?: boolean;
      disabledItem?: boolean;
      displayDomain?: boolean;
    }[];
    sourceY?: number;
  } = {}
) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  let magnet!: ReturnType<typeof useReviewTimelineMagnet>;
  const domain = options.domain ?? 'display';
  const targets = options.targets ?? [{ id: 'authored', start: '5', end: '6', y: 60 }];

  function Consumer() {
    magnet = useReviewTimelineMagnet({ domain });
    return (
      <button
        data-testid="source"
        data-review-action-key="source"
        data-review-snap-start="2"
        data-review-snap-end="3"
      />
    );
  }

  function Tree({ enabled }: { enabled: boolean }) {
    return (
      <ReviewTimelineMagnets display={options.display} enabled={enabled}>
        <div data-ui="gallery.videoReview.timePlane">
          <Consumer />
          {targets.map((item) => {
            const button = (
              <button
                key={item.id}
                data-testid={item.id}
                data-review-snap-start={item.start}
                {...(item.end !== undefined ? { 'data-review-snap-end': item.end } : {})}
                {...(item.displayDomain ? { 'data-review-snap-domain': 'display' } : {})}
                {...(item.disabledItem ? { 'data-enabled': 'false' } : {})}
              />
            );
            return item.mutedLane ? (
              <div key={item.id} data-review-track-muted="true">
                {button}
              </div>
            ) : (
              button
            );
          })}
        </div>
      </ReviewTimelineMagnets>
    );
  }

  const render = (enabled = options.enabled ?? true) => {
    act(() => root.render(<Tree enabled={enabled} />));
  };
  render();

  const node = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  let planeWidth = options.planeWidth ?? 1000;
  vi.spyOn(plane, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, planeWidth, 240)
  );
  const sourceY = options.sourceY ?? 60;
  vi.spyOn(node('source'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, sourceY - 10, 20, 20)
  );
  for (const item of targets) {
    vi.spyOn(node(item.id), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, item.y - 10, 20, 20)
    );
  }
  const pointer = (
    type: string,
    init: { clientX?: number; clientY?: number; altKey?: boolean; pointerId?: number } = {}
  ) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? sourceY,
      altKey: init.altKey ?? false,
    });
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
    act(() => node('source').dispatchEvent(event));
  };

  return {
    node,
    pointer,
    render,
    setPlaneWidth: (width: number) => {
      planeWidth = width;
    },
    get magnet() {
      return magnet;
    },
  };
}

it('disables both DOM and fallback candidates and clears highlight when enabled toggles off or Alt is held', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({ display, planeWidth: 2000, enabled: true });
  view.pointer('pointerdown');

  const hit = view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2 });
  expect(hit.time).toBe(5);
  expect(hit.target?.element).toBe(view.node('authored'));
  view.magnet.highlight(hit.target);
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

  // Turning off the shared magnet toggle clears highlight and blocks both DOM and fallback candidates.
  view.render(false);
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(
    view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2 }).candidate
  ).toBeNull();

  // Even without an active pointer gesture, disabled toggle blocks fallback candidates.
  view.pointer('pointerup');
  act(() => vi.runOnlyPendingTimers());
  expect(
    view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2 }).candidate
  ).toBeNull();

  // Re-enabling restores snapping; holding Alt bypasses both DOM and fallback candidates and clears highlight.
  view.render(true);
  view.pointer('pointerdown');
  const resumed = view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2 });
  expect(resumed.time).toBe(5);
  view.magnet.highlight(resumed.target);
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(
    view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2 }).candidate
  ).toBeNull();
});

it('passes targets in motion, rechecks on rest and never snaps after release', () => {
  vi.useFakeTimers();
  const view = mountMagnetContract({
    display: createReviewDisplayMap(10, []),
    targets: [{ id: 'target', start: '5', y: 60 }],
  });
  const settled = vi.fn();
  const unsubscribe = view.magnet.subscribe(settled);
  view.pointer('pointerdown');
  view.pointer('pointermove', { clientX: 24 });
  expect(view.magnet.point({ time: 4.96 }).candidate).toBeNull();
  act(() => vi.advanceTimersByTime(120));
  expect(settled).toHaveBeenCalledOnce();
  expect(view.magnet.point({ time: 4.96 }).time).toBe(5);
  view.pointer('pointermove', { clientX: 48 });
  view.pointer('pointerup', { clientX: 48 });
  expect(view.magnet.point({ time: 4.96 }).candidate).toBeNull();
  act(() => vi.advanceTimersByTime(150));
  expect(settled).toHaveBeenCalledOnce();
  unsubscribe();
});

it('tracks pointer Y only among comparable edges and resists jitter between lanes', () => {
  const display = createReviewDisplayMap(20, []);
  // 2000px / 20s = 100 px/s -> 1px = 0.01s, 8px = 0.08s, 3px tieband = 0.03s.
  const view = mountMagnetContract({
    display,
    planeWidth: 2000,
    sourceY: 60,
    targets: [
      { id: 'adjacent', start: '5.02', y: 60 },
      { id: 'distant', start: '5.005', y: 200 },
      { id: 'farAdjacent', start: '8.05', y: 60 },
      { id: 'nearDistant', start: '8.005', y: 200 },
    ],
  });
  view.pointer('pointerdown', { clientY: 60 });
  const first = view.magnet.point({ time: 5 });
  expect(first.target?.element).toBe(view.node('adjacent'));
  view.magnet.highlight(first.target);
  view.pointer('pointermove', { clientY: 131 });
  expect(view.magnet.point({ time: 5 }).time).toBe(5.02);
  view.pointer('pointermove', { clientY: 200 });
  const comparable = view.magnet.point({ time: 5 });
  expect(comparable.time).toBe(5.005);
  expect(comparable.target?.element).toBe(view.node('distant'));
  view.magnet.highlight(comparable.target);
  view.pointer('pointermove', { clientY: 60 });
  expect(view.magnet.point({ time: 5 }).time).toBe(5.02);

  // Substantial x difference (5px vs 0.5px, diff 4.5px > 3px tieband): nearer x wins.
  const substantial = view.magnet.point({ time: 8 });
  expect(substantial.time).toBe(8.005);
  expect(substantial.target?.element).toBe(view.node('nearDistant'));
});

it('ignores muted lanes and disabled items during mounted gestures', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({
    display,
    planeWidth: 2000,
    sourceY: 60,
    targets: [
      { id: 'muted', start: '5.001', y: 60, mutedLane: true },
      { id: 'disabled', start: '5.002', y: 60, disabledItem: true },
      { id: 'enabled', start: '5.05', y: 90 },
    ],
  });
  view.pointer('pointerdown');
  const match = view.magnet.point({ time: 5 });
  expect(match.time).toBe(5.05);
  expect(match.target?.element).toBe(view.node('enabled'));
});

it('evaluates range snap without highlight side effects and highlights only the accepted post-clamp target', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({
    display,
    planeWidth: 2000,
    sourceY: 60,
    targets: [
      { id: 'left', start: '2', end: '3', y: 60 },
      { id: 'right', start: '6', end: '7', y: 60 },
    ],
  });
  view.pointer('pointerdown');

  // Resizing 'end' must not evaluate 'start' (even at exact distance 0) and must not mutate highlight on search.
  const endMatch = view.magnet.range({ edge: 'end', start: 3, end: 5.96 });
  expect(endMatch.edge).toBe('end');
  expect(endMatch.time).toBe(6);
  expect(endMatch.target?.element).toBe(view.node('right'));
  expect(view.node('left').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.node('right').dataset['reviewMagnetEdge']).toBeUndefined();

  // Consumer accepts endMatch -> highlight is applied only to the accepted target.
  view.magnet.highlight(endMatch.target);
  expect(view.node('right').dataset['reviewMagnetEdge']).toBe('start');
  expect(view.node('left').dataset['reviewMagnetEdge']).toBeUndefined();

  // Consumer clamps/rejects on next move -> highlight(null) clears the previous target.
  const moveMatch = view.magnet.range({ edge: 'move', start: 3.01, end: 5.95 });
  expect(moveMatch.edge).toBe('start');
  expect(moveMatch.time).toBe(3);
  view.magnet.highlight(null);
  expect(view.node('right').dataset['reviewMagnetEdge']).toBeUndefined();
  expect(view.node('left').dataset['reviewMagnetEdge']).toBeUndefined();

  // Consumer accepts moveMatch -> highlight marks the winning edge target.
  view.magnet.highlight(moveMatch.target);
  expect(view.node('left').dataset['reviewMagnetEdge']).toBe('end');
});

it('maintains 8 CSS px reach across horizontal zoom levels (1x vs 4x)', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({
    display,
    planeWidth: 1000, // 1x: 50 px/s -> 8px = 0.16s
    targets: [{ id: 'target', start: '10', y: 60 }],
  });

  view.pointer('pointerdown');
  expect(view.magnet.point({ time: 9.88 }).time).toBe(10); // 0.12s = 6px <= 8px
  expect(view.magnet.point({ time: 9.8 }).candidate).toBeNull(); // 0.20s = 10px > 8px

  // Zoom in 4x: 4000px / 20s = 200 px/s -> 8px = 0.04s
  view.setPlaneWidth(4000);
  view.pointer('pointerdown');
  expect(view.magnet.point({ time: 9.97 }).time).toBe(10); // 0.03s = 6px <= 8px
  expect(view.magnet.point({ time: 9.88 }).candidate).toBeNull(); // 0.12s = 24px > 8px
});

it(
  'inverts the shared magnet toggle while Alt is held, clears highlights when OFF,' +
    ' and handles mid-gesture toggle flips',
  () => {
    expect(isReviewTimelineMagnetActive(true, false)).toBe(true);
    expect(isReviewTimelineMagnetActive(true, true)).toBe(false);
    expect(isReviewTimelineMagnetActive(false, false)).toBe(false);
    expect(isReviewTimelineMagnetActive(false, true)).toBe(true);

    const display = createReviewDisplayMap(20, []);
    const view = mountMagnetContract({ display, planeWidth: 2000, enabled: false });

    // Toggle OFF without an active pointer gesture: no Alt blocks fallback, Alt activates fallback.
    expect(
      view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2, bypass: false }).candidate
    ).toBeNull();
    expect(
      view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2, bypass: true }).time
    ).toBe(4.99);

    // Toggle OFF at pointerdown (no Alt): snapshot is captured, snapping stays OFF until Alt is pressed.
    view.pointer('pointerdown', { altKey: false });
    expect(
      view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2, bypass: false }).candidate
    ).toBeNull();
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();

    // Pressing Alt mid-gesture while toggle is OFF enables normal DOM target selection and highlight.
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
    const invertedHit = view.magnet.point({
      time: 4.95,
      candidates: [4.99],
      threshold: 0.2,
      bypass: true,
    });
    expect(invertedHit.time).toBe(5);
    expect(invertedHit.target?.element).toBe(view.node('authored'));
    view.magnet.highlight(invertedHit.target);
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

    // Releasing Alt returns immediately to OFF and clears the highlight without changing the toggle.
    act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
    expect(
      view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2, bypass: false }).candidate
    ).toBeNull();

    // Pressing Alt again activates snapping; flipping the global toggle ON while Alt is still held
    // makes effective snapping OFF and immediately clears the highlight.
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
    const rangeHit = view.magnet.range({
      edge: 'start',
      start: 4.95,
      end: 5.5,
      candidates: [4.99],
      threshold: 0.2,
      bypass: true,
    });
    expect(rangeHit.time).toBe(5);
    view.magnet.highlight(rangeHit.target);
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

    view.render(true);
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
    expect(
      view.magnet.point({ time: 4.95, candidates: [4.99], threshold: 0.2, bypass: true }).candidate
    ).toBeNull();

    // Releasing Alt with toggle ON restores snapping; pointermove altKey stays consistent.
    act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
    const restored = view.magnet.point({ time: 4.95, bypass: false });
    expect(restored.time).toBe(5);
    view.magnet.highlight(restored.target);
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

    // Starting a fresh gesture with toggle OFF and Alt already held snaps on pointerdown/pointermove
    // and clears when a subsequent pointermove has altKey=false.
    view.pointer('pointerup');
    act(() => vi.runOnlyPendingTimers());
    view.render(false);
    view.pointer('pointerdown', { altKey: true });
    view.pointer('pointermove', { altKey: true });
    const initialAltHit = view.magnet.point({ time: 4.95, bypass: true });
    expect(initialAltHit.time).toBe(5);
    view.magnet.highlight(initialAltHit.target);
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBe('start');

    view.pointer('pointermove', { altKey: false });
    expect(view.node('authored').dataset['reviewMagnetEdge']).toBeUndefined();
    expect(view.magnet.point({ time: 4.95, bypass: false }).candidate).toBeNull();
  }
);

it('snaps edit edges and whole-block moves through the canonical solver with bypass and clamp bounds', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({
    display,
    planeWidth: 2000,
    domain: 'source',
    targets: [
      { id: 'left', start: '2.5', end: '3', y: 60 },
      { id: 'right', start: '8', end: '9', y: 60 },
    ],
  });
  view.pointer('pointerdown');
  const current = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
  };
  const base = {
    duration: 20,
    widthPx: 2000,
    bypass: false,
    edits: [current],
    boundaries: undefined,
    playhead: 15,
    current,
    keyframeMove: false,
    magnet: view.magnet,
  };

  expect(snapReviewEditDrag({ ...base, edge: 'start', deltaPx: -96 })).toEqual({
    start: 3,
    end: 6,
    guide: 3,
    target: { element: view.node('left'), edge: 'end', displayTime: 3 },
  });
  expect(snapReviewEditDrag({ ...base, edge: 'end', deltaPx: 196 })).toEqual({
    start: 4,
    end: 8,
    guide: 8,
    target: { element: view.node('right'), edge: 'start', displayTime: 8 },
  });
  expect(snapReviewEditDrag({ ...base, edge: 'move', deltaPx: 195 })).toEqual({
    start: 6,
    end: 8,
    guide: 8,
    target: { element: view.node('right'), edge: 'start', displayTime: 8 },
  });
  expect(snapReviewEditDrag({ ...base, edge: 'move', deltaPx: 195, bypass: true })).toEqual({
    start: 5.95,
    end: 7.95,
    guide: null,
    target: null,
  });
  expect(
    snapReviewEditDrag({ ...base, edge: 'move', deltaPx: -396, boundaries: [0, 1.99] })
  ).toEqual({
    start: 0,
    end: 2,
    guide: 0,
    target: null,
  });
  expect(
    snapReviewEditDrag({ ...base, edge: 'move', deltaPx: 1396, boundaries: [18.01, 20] })
  ).toEqual({
    start: 18,
    end: 20,
    guide: 20,
    target: null,
  });
});

it('snaps edit edges and whole-block moves through the legacy snap path with bypass, bounds, and nearest edge', () => {
  const current = {
    id: 'cut-1',
    kind: 'cut' as const,
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
  };
  const other = {
    id: 'cut-2',
    kind: 'cut' as const,
    start: 10,
    end: 12,
    requestedStart: 10,
    requestedEnd: 12,
  };
  const base = {
    duration: 20,
    widthPx: 2000,
    bypass: false,
    edits: [current, other],
    boundaries: [3],
    snapTimes: [8],
    playhead: 15,
    current,
    keyframeMove: false,
  };

  expect(snapReviewEditDrag({ ...base, edge: 'start', deltaPx: -96 })).toEqual({
    start: 3,
    end: 6,
    guide: 3,
    target: null,
  });
  expect(snapReviewEditDrag({ ...base, edge: 'end', deltaPx: 196 })).toEqual({
    start: 4,
    end: 8,
    guide: 8,
    target: null,
  });
  expect(snapReviewEditDrag({ ...base, edge: 'end', deltaPx: 50 })).toEqual({
    start: 4,
    end: 6.5,
    guide: null,
    target: null,
  });
  expect(snapReviewEditDrag({ ...base, edge: 'start', deltaPx: -96, bypass: true })).toEqual({
    start: 3.04,
    end: 6,
    guide: null,
    target: null,
  });

  // Whole-block move selects the nearest accepted edge while preserving length.
  expect(
    snapReviewEditDrag({ ...base, edge: 'move', deltaPx: -98, boundaries: [3], snapTimes: [5.06] })
  ).toEqual({
    start: 3,
    end: 5,
    guide: 3,
    target: null,
  });
  expect(
    snapReviewEditDrag({ ...base, edge: 'move', deltaPx: -102, boundaries: [2.92], snapTimes: [5] })
  ).toEqual({
    start: expect.closeTo(3, 10),
    end: 5,
    guide: 5,
    target: null,
  });
  expect(snapReviewEditDrag({ ...base, edge: 'move', deltaPx: 50 })).toEqual({
    start: 4.5,
    end: 6.5,
    guide: null,
    target: null,
  });

  // Custom legacy snap callback receives clamp-filtered candidates and bounds for each edge.
  const calls: {
    candidates: readonly number[];
    bounds: { start: number; end: number } | undefined;
  }[] = [];
  const legacySnap = vi.fn(
    (
      time: number,
      candidates: readonly number[],
      threshold: number,
      bounds?: { start: number; end: number }
    ) => {
      calls.push({ candidates, bounds });
      return snapTimelineTime(time, candidates, threshold);
    }
  );
  expect(
    snapReviewEditDrag({
      ...base,
      edge: 'move',
      deltaPx: -396,
      edits: [current],
      boundaries: [0, 1.99, 18.5, 20],
      snapTimes: [],
      snap: legacySnap,
    })
  ).toEqual({
    start: 0,
    end: 2,
    guide: 0,
    target: null,
  });
  expect(calls).toEqual([
    { candidates: [0, 1.99, 15], bounds: { start: 0, end: 18 } },
    { candidates: [15, 18.5, 20], bounds: { start: 2, end: 20 } },
  ]);
});

it('notifies active magnet subscribers only on real Alt transitions and global toggle flips', () => {
  const display = createReviewDisplayMap(20, []);
  const view = mountMagnetContract({ display, planeWidth: 2000, enabled: true });
  const received: boolean[] = [];
  const unsubscribe = view.magnet.subscribe((bypass) => received.push(bypass));

  // No active pointer gesture: Alt key events do not notify subscribers.
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  expect(received).toEqual([]);

  // Active gesture: real Alt keydown/keyup transitions notify once each; repeats are ignored.
  view.pointer('pointerdown');
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', repeat: true })));
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
  expect(received).toEqual([true, false]);

  // Global toggle flip during an active gesture also notifies with current bypass state.
  view.render(false);
  view.render(true);
  expect(received).toEqual([true, false, false, false]);

  unsubscribe();
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
  expect(received).toEqual([true, false, false, false]);
});
