// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTimelineMagnets, useReviewTimelineMagnet } from './timeline-magnets';
import { createTrackProjection } from './track-projection';
import { createReviewDisplayMap } from '../../features/video/review/timeline';

it('normalizes display endpoints once before source and display consumers select magnets', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const display = createReviewDisplayMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let sourceResult: number | undefined, displayResult: number | undefined;
  function Consumers() {
    const source = useReviewTimelineMagnet({ domain: 'source' });
    const view = useReviewTimelineMagnet({ domain: 'display' });
    return (
      <div data-ui="gallery.videoReview.timePlane">
        <div
          data-testid="target"
          data-review-snap-domain="display"
          data-review-snap-start="10"
          data-review-snap-end="10"
        />
        <button
          data-testid="source"
          onPointerDown={() => {
            sourceResult = source.point({ time: 7.9, threshold: 0.2 }).time;
          }}
        >
          Source
        </button>
        <button
          data-testid="display"
          onPointerDown={() => {
            displayResult = view.point({ time: 9.9, threshold: 0.2 }).time;
          }}
        >
          Display
        </button>
      </div>
    );
  }
  try {
    act(() =>
      root.render(
        <ReviewTimelineMagnets display={display}>
          <Consumers />
        </ReviewTimelineMagnets>
      )
    );
    const target = host.querySelector('[data-testid="target"]')!;
    Object.defineProperty(target, 'getClientRects', { value: () => [new DOMRect(0, 0, 10, 20)] });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 10, 20));
    for (const kind of ['source', 'display']) {
      const event = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 10 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => host.querySelector(`[data-testid="${kind}"]`)!.dispatchEvent(event));
    }
    expect(sourceResult).toBe(8);
    expect(displayResult).toBe(10);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['start', 'end'] as const)(
  'keeps the freeze %s edge distinct for display and result-time lanes',
  (edge) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const edits = [
      { id: 'cut', kind: 'cut' as const, start: 0, end: 2, requestedStart: 0, requestedEnd: 2 },
      {
        id: 'hold',
        kind: 'freeze' as const,
        start: 4,
        end: 4,
        requestedStart: 4,
        requestedEnd: 4,
        duration: 2,
        frameTime: 3.98,
        frameDuration: 0.04,
      },
    ];
    const display = createReviewDisplayMap(12, edits);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    let result: number | undefined;
    let resultTime: number | undefined;
    function Lane() {
      const outputSnap = useReviewTimelineMagnet({
        domain: 'result',
        clock: createTrackProjection(12, edits),
      });
      const snap = useReviewTimelineMagnet({ domain: 'display' });
      return (
        <div data-ui="gallery.videoReview.timePlane">
          <div
            data-testid="freeze"
            data-review-snap-domain="display"
            data-review-snap-start="4"
            data-review-snap-end="6"
          />
          <button
            onPointerDown={() => {
              const match = snap.point({ time: edge === 'start' ? 3.9 : 5.9, threshold: 0.2 });
              snap.highlight(match.target);
              result = match.time;
            }}
          >
            Move
          </button>
          <button
            data-testid="output"
            onPointerDown={() => {
              resultTime = outputSnap.point({
                time: edge === 'start' ? 1.9 : 3.9,
                threshold: 0.2,
              }).time;
            }}
          >
            Move audio
          </button>
        </div>
      );
    }
    try {
      act(() =>
        root.render(
          <ReviewTimelineMagnets display={display}>
            <Lane />
          </ReviewTimelineMagnets>
        )
      );
      const target = host.querySelector<HTMLElement>('[data-testid="freeze"]')!;
      Object.defineProperty(target, 'getClientRects', { value: () => [new DOMRect(0, 0, 10, 20)] });
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 10, 20));
      const event = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 10 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      act(() => host.querySelector('button')!.dispatchEvent(event));
      expect(result).toBe(edge === 'start' ? 4 : 6);
      expect(target.dataset['reviewMagnetEdge']).toBe(edge);
      act(() => host.querySelector('[data-testid="output"]')!.dispatchEvent(event));
      expect(resultTime).toBe(edge === 'start' ? 2 : 4);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('extends a freeze at EOF without clamping its duration to the old display length', async () => {
  const { snapReviewEditDrag } = await import('./timeline-edit-snap');
  const view = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 10,
    end: 12,
    requestedStart: 10,
    requestedEnd: 10,
    duration: 2,
    frameTime: 9.98,
    frameDuration: 0.02,
  };
  expect(
    snapReviewEditDrag({
      edge: 'end',
      deltaPx: 100,
      widthPx: 1200,
      duration: 12,
      bypass: true,
      edits: [],
      boundaries: undefined,
      playhead: 10,
      current: view,
      keyframeMove: false,
    })
  ).toEqual({ start: 10, end: 13, guide: null, target: null });
});

it(
  'prevents result-timed magnets from snapping across a cut' +
    ' and keeps 8 CSS px reach across 2x/0.5x speed and freeze',
  () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const runScenario = (args: {
      duration: number;
      edits: Parameters<typeof createReviewDisplayMap>[1];
      planeWidth: number;
      targetStart: string;
      targetEnd?: string;
      targetDisplayDomain?: boolean;
      domain: 'source' | 'display' | 'result';
      checks: (magnet: ReturnType<typeof useReviewTimelineMagnet>, targetEl: HTMLElement) => void;
    }) => {
      const display = createReviewDisplayMap(args.duration, args.edits);
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      let magnet!: ReturnType<typeof useReviewTimelineMagnet>;
      function Harness() {
        magnet = useReviewTimelineMagnet({ domain: args.domain });
        return (
          <div data-ui="gallery.videoReview.timePlane">
            <div
              data-testid="target"
              {...(args.targetDisplayDomain ? { 'data-review-snap-domain': 'display' } : {})}
              data-review-snap-start={args.targetStart}
              {...(args.targetEnd !== undefined ? { 'data-review-snap-end': args.targetEnd } : {})}
            />
            <button data-testid="source" data-review-action-key="source" />
          </div>
        );
      }
      try {
        act(() =>
          root.render(
            <ReviewTimelineMagnets display={display}>
              <Harness />
            </ReviewTimelineMagnets>
          )
        );
        const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
        const targetEl = host.querySelector<HTMLElement>('[data-testid="target"]')!;
        const sourceEl = host.querySelector<HTMLElement>('[data-testid="source"]')!;
        vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
          new DOMRect(0, 0, args.planeWidth, 200)
        );
        vi.spyOn(targetEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 20, 20));
        vi.spyOn(sourceEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 20, 20));
        const event = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 50 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        act(() => sourceEl.dispatchEvent(event));
        args.checks(magnet, targetEl);
      } finally {
        act(() => root.unmount());
        host.remove();
      }
    };

    try {
      // Cut [4, 14] (10s cut): result 3.95 (before cut, display 3.95) must not snap to
      // source 14 (display 14, result 4).
      runScenario({
        duration: 20,
        edits: [{ id: 'cut', kind: 'cut', start: 4, end: 14, requestedStart: 4, requestedEnd: 14 }],
        planeWidth: 2000, // 100 px/s -> 8px = 0.08 display-s
        targetStart: '14',
        targetEnd: '16',
        domain: 'result',
        checks: (magnet, targetEl) => {
          expect(magnet.point({ time: 3.95, edge: 'end' }).candidate).toBeNull();
          expect(targetEl.dataset['reviewMagnetEdge']).toBeUndefined();
          const afterCut = magnet.point({ time: 4.05, edge: 'start' });
          expect(afterCut.time).toBe(4);
          expect(afterCut.target?.element).toBe(targetEl);
        },
      });

      // 2x speed on [4, 10] (display [4, 10], result [4, 7]): 8 CSS px = 0.08 display-s = 0.04 result-s.
      runScenario({
        duration: 14,
        edits: [
          {
            id: 'fast',
            kind: 'speed',
            start: 4,
            end: 10,
            requestedStart: 4,
            requestedEnd: 10,
            rate: 2,
            audio: 'speed',
          },
        ],
        planeWidth: 1400, // 100 px/s
        targetStart: '6',
        targetEnd: '6',
        domain: 'result',
        checks: (magnet) => {
          expect(magnet.point({ time: 4.97 }).time).toBe(5); // 0.06 display-s = 6px <= 8px
          expect(magnet.point({ time: 4.95 }).candidate).toBeNull(); // 0.10 display-s = 10px > 8px
        },
      });

      // 0.5x speed on [4, 10] (display [4, 10], result [4, 16]): 8 CSS px = 0.08 display-s = 0.16 result-s.
      runScenario({
        duration: 14,
        edits: [
          {
            id: 'slow',
            kind: 'speed',
            start: 4,
            end: 10,
            requestedStart: 4,
            requestedEnd: 10,
            rate: 0.5,
            audio: 'speed',
          },
        ],
        planeWidth: 1400, // 100 px/s
        targetStart: '6',
        targetEnd: '6',
        domain: 'result',
        checks: (magnet) => {
          expect(magnet.point({ time: 7.88 }).time).toBe(8); // 0.06 display-s = 6px <= 8px
          expect(magnet.point({ time: 7.8 }).candidate).toBeNull(); // 0.10 display-s = 10px > 8px
        },
      });

      // Freeze at source 4 (duration 2, display [4, 6]): source consumer before freeze snaps to start (4), not end (6).
      runScenario({
        duration: 12,
        edits: [
          {
            id: 'hold',
            kind: 'freeze',
            start: 4,
            end: 4,
            requestedStart: 4,
            requestedEnd: 4,
            duration: 2,
            frameTime: 3.98,
            frameDuration: 0.04,
          },
        ],
        planeWidth: 1400, // 100 px/s -> 8px = 0.08 display-s
        targetStart: '4',
        targetEnd: '6',
        targetDisplayDomain: true,
        domain: 'source',
        checks: (magnet, targetEl) => {
          const beforeFreeze = magnet.point({ time: 3.95, edge: 'end' });
          expect(beforeFreeze.time).toBe(4);
          expect(beforeFreeze.target).toEqual({
            element: targetEl,
            edge: 'start',
            displayTime: 4,
          });
          const afterFreeze = magnet.point({ time: 4.05, edge: 'start' });
          expect(afterFreeze.time).toBe(4);
          expect(afterFreeze.target).toEqual({
            element: targetEl,
            edge: 'end',
            displayTime: 6,
          });
        },
      });
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
);

it('activates freeze-edge display snapping with Alt when the shared magnet toggle is OFF and clears on release', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const display = createReviewDisplayMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
    },
  ]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let magnet!: ReturnType<typeof useReviewTimelineMagnet>;
  function Harness() {
    magnet = useReviewTimelineMagnet({ domain: 'display' });
    return (
      <div data-ui="gallery.videoReview.timePlane">
        <div
          data-testid="freeze"
          data-review-snap-domain="display"
          data-review-snap-start="4"
          data-review-snap-end="6"
        />
        <button data-testid="source" data-review-action-key="source" />
      </div>
    );
  }
  try {
    act(() =>
      root.render(
        <ReviewTimelineMagnets display={display} enabled={false}>
          <Harness />
        </ReviewTimelineMagnets>
      )
    );
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const freezeEl = host.querySelector<HTMLElement>('[data-testid="freeze"]')!;
    const sourceEl = host.querySelector<HTMLElement>('[data-testid="source"]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 200));
    vi.spyOn(freezeEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 20, 20));
    vi.spyOn(sourceEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 20, 20));

    const down = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 50 });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    act(() => sourceEl.dispatchEvent(down));

    expect(magnet.point({ time: 3.95, bypass: false }).candidate).toBeNull();
    expect(freezeEl.dataset['reviewMagnetEdge']).toBeUndefined();

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
    const match = magnet.point({ time: 3.95, bypass: true });
    expect(match.time).toBe(4);
    expect(match.target).toEqual({ element: freezeEl, edge: 'start', displayTime: 4 });
    magnet.highlight(match.target);
    expect(freezeEl.dataset['reviewMagnetEdge']).toBe('start');

    act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
    expect(freezeEl.dataset['reviewMagnetEdge']).toBeUndefined();
    expect(magnet.point({ time: 3.95, bypass: false }).candidate).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
