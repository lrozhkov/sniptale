// @vitest-environment jsdom
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { act, Suspense, startTransition } from 'react';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { createReviewPlaybackPresentationClock } from './playback-presentation-clock.test-support';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { ReviewAnnotationEffectsTrack } from './annotation-effects-track';
import * as i18n from '../../platform/i18n';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createTrackProjection } from './track-projection';

let host: HTMLDivElement;
let root: Root;
const select = vi.fn();
const begin = vi.fn<() => boolean>();
const preview = vi.fn();
const commit = vi.fn();
const cancel = vi.fn();
const enabled = vi.fn();
const item = (id: string, start = 1, end = 4): ReviewAnnotationEffect => ({
  id,
  snapshotId: 'snapshot',
  enabled: true,
  start,
  end,
  attachment: 'content',
  transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
  controls: {},
  order: id === 'first' ? 0 : 1,
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  begin.mockReturnValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(overrides: Partial<Parameters<typeof ReviewAnnotationEffectsTrack>[0]> = {}) {
  act(() =>
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewAnnotationEffectsTrack
          instances={[item('first'), item('second', 2, 3)]}
          snapshots={[]}
          duration={10}
          time={7}
          enabled={false}
          busy={false}
          selectedId="first"
          snapTimes={[5]}
          onEnabled={enabled}
          onSelect={select}
          onBegin={begin}
          onPreview={preview}
          onCommit={commit}
          onCancel={cancel}
          {...overrides}
        />
      </ReviewTimelineResizeGuide>
    )
  );
  const lane = host.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.annotationEffectsLane"]'
  )!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
  for (const block of [
    lane,
    ...lane.querySelectorAll<HTMLElement>('[data-annotation-effect-id]'),
  ]) {
    let captured = false;
    Object.assign(block, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
  }
  return lane;
}
function pointer(node: Element, type: string, x: number, altKey = false) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  act(() => node.dispatchEvent(event));
}

it('places a default-duration click or explicit overlapping source range without entering history', () => {
  const place = vi.fn();
  const lane = render({ drawing: true, onPlace: place });
  pointer(lane, 'pointerdown', 250);
  pointer(lane, 'pointerup', 250);
  expect(place).toHaveBeenLastCalledWith({ start: 2.5 }, lane);
  pointer(lane, 'pointerdown', 600);
  pointer(lane, 'pointermove', 100);
  expect(lane.querySelector<HTMLElement>('[data-annotation-effect-placement]')?.style.width).toBe(
    '50%'
  );
  pointer(lane, 'pointerup', 100);
  expect(place).toHaveBeenLastCalledWith({ start: 1, end: 6 }, lane);
  expect(begin).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});

it('draws with source-edge magnets and Alt bypass, clamping a final click within the source', () => {
  const place = vi.fn();
  const lane = render({ drawing: true, onPlace: place });
  pointer(lane, 'pointerdown', 100);
  pointer(lane, 'pointermove', 494);
  pointer(lane, 'pointerup', 494);
  expect(place).toHaveBeenLastCalledWith({ start: 1, end: 5 }, lane);
  pointer(lane, 'pointerdown', 100, true);
  pointer(lane, 'pointermove', 494, true);
  pointer(lane, 'pointerup', 494, true);
  expect(place).toHaveBeenLastCalledWith({ start: 1, end: 4.94 }, lane);
  pointer(lane, 'pointerdown', 1000);
  pointer(lane, 'pointerup', 1000);
  expect(place).toHaveBeenLastCalledWith({ start: 9.999 }, lane);
});

it.each(['body', 'start', 'end'])(
  'edits the existing %s instead of placing another annotation while Add is active',
  (target) => {
    const place = vi.fn();
    const lane = render({ drawing: true, onPlace: place });
    const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id]')!;
    const node =
      target === 'body' ? plate : plate.querySelector(`[data-annotation-effect-edge="${target}"]`)!;
    pointer(node, 'pointerdown', 200);
    pointer(plate, 'pointermove', 600);
    pointer(plate, 'pointerup', 600);
    expect(place).not.toHaveBeenCalled();
    expect(begin).toHaveBeenCalledWith('first');
    expect(preview).toHaveBeenCalled();
    expect(commit).toHaveBeenCalledOnce();
    expect(select).not.toHaveBeenCalled();
  }
);

it.each(['pointercancel', 'lostpointercapture', 'Escape', 'tool-change'] as const)(
  'cancels drawing on %s and suppresses late note admission',
  (reason) => {
    const place = vi.fn();
    let admitted: (() => void) | undefined;
    const props = {
      drawing: true,
      onPlace: place,
      beforeAction: (action: () => void) => {
        admitted = action;
      },
    };
    const lane = render(props);
    pointer(lane, 'pointerdown', 100);
    pointer(lane, 'pointermove', 500);
    if (reason === 'Escape') {
      pointer(lane, 'pointerup', 500);
      act(() =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      );
    } else if (reason === 'tool-change') render({ ...props, drawing: false });
    else pointer(lane, reason, 500);
    act(() => admitted?.());
    pointer(lane, 'pointerup', 500);
    expect(place).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  }
);

it('keyboard placement uses the playhead and busy placement is inert', () => {
  const place = vi.fn();
  const lane = render({ drawing: true, onPlace: place });
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(place).toHaveBeenCalledExactlyOnceWith({ start: 7 }, lane);
  render({ drawing: true, onPlace: place, busy: true });
  pointer(lane, 'pointerdown', 100);
  pointer(lane, 'pointerup', 100);
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(place).toHaveBeenCalledTimes(1);
});

it('packs overlap independently of order and retains disabled plates and stable drag rows', () => {
  const lane = render();
  const first = lane.querySelector<HTMLDivElement>('[data-annotation-effect-id="first"]')!;
  const second = lane.querySelector<HTMLDivElement>('[data-annotation-effect-id="second"]')!;
  expect(first.dataset['annotationEffectRow']).toBe('0');
  expect(first.querySelector('[data-label-part="value"]')?.textContent).toBe('3.0');
  expect(second.dataset['annotationEffectRow']).toBe('1');
  expect(
    host.querySelector('[data-review-track-muted]')?.getAttribute('data-review-track-muted')
  ).toBe('true');
  pointer(first, 'pointerdown', 100);
  pointer(first, 'pointermove', 500);
  expect(first.style.left).toBe('50%');
  expect(second.dataset['annotationEffectRow']).toBe('1');
  expect(commit).not.toHaveBeenCalled();
  pointer(first, 'pointerup', 500);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(preview).toHaveBeenLastCalledWith({ start: 5, end: 8 });
});

it('snaps the moving end, preserves duration, and bypasses magnets with Alt', () => {
  const lane = render({ instances: [item('first')], time: 10 });
  const block = lane.querySelector('[data-annotation-effect-id]')!;
  pointer(block, 'pointerdown', 100);
  pointer(block, 'pointermove', 196);
  expect(preview).toHaveBeenLastCalledWith({ start: 2, end: 5 });
  pointer(block, 'pointermove', 196, true);
  expect(preview.mock.lastCall?.[0].start).toBeCloseTo(1.96);
  expect(lane.querySelector('[data-annotation-effect-guide]')).toBeNull();
  pointer(block, 'pointerup', 196);
});

it('trims through overlap and Escape cancels without committing', () => {
  const lane = render();
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  pointer(block.querySelector('[data-annotation-effect-edge="end"]')!, 'pointerdown', 400);
  pointer(block, 'pointermove', 500);
  expect(preview).toHaveBeenLastCalledWith({ start: 1, end: 5 });
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('500px');
  expect(lane.querySelector('[data-annotation-effect-guide]')).toBeNull();
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  pointer(block, 'pointerup', 500);
  expect(host.querySelector('[data-resizing]')).toBeNull();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();
});

it('joins a pointer-up held by note admission, while cancellation suppresses late admission', () => {
  let admission: (() => void) | undefined;
  const lane = render({
    beforeAction: (action) => {
      admission = action;
    },
  });
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  pointer(block, 'pointerdown', 100);
  pointer(block, 'pointermove', 200);
  pointer(block, 'pointerup', 200);
  expect(begin).not.toHaveBeenCalled();
  act(() => admission?.());
  expect(begin).toHaveBeenCalledTimes(1);
  expect(preview).toHaveBeenLastCalledWith({ start: 2, end: 5 });
  expect(commit).toHaveBeenCalledTimes(1);
  pointer(block, 'pointerdown', 100);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  act(() => admission?.());
  expect(begin).toHaveBeenCalledTimes(1);
});

it('shares keyboard commits and lane toggles, and ignores disabled activation', () => {
  const lane = render();
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  act(() =>
    block.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    )
  );
  expect(preview).toHaveBeenLastCalledWith({ start: 1, end: 4.1 });
  expect(commit).toHaveBeenCalledTimes(1);
  act(() => host.querySelector<HTMLButtonElement>('button')?.click());
  expect(enabled).toHaveBeenCalledWith(true);
  render({ busy: true });
  act(() =>
    block.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  pointer(block, 'pointerdown', 100);
  expect(commit).toHaveBeenCalledTimes(1);
});

it('unmount cancels note admission after pointer-up and cannot begin a stale gesture', async () => {
  let admission: (() => void) | undefined;
  const lane = render({
    beforeAction: (action) => {
      admission = action;
    },
  });
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  pointer(block, 'pointerdown', 100);
  pointer(block, 'pointermove', 200);
  pointer(block, 'pointerup', 200);
  await act(async () => root.render(null));
  act(() => admission?.());
  expect(begin).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);
});

it.each(['pointercancel', 'lostpointercapture'])(
  '%s cancels a captured drag without committing',
  (type) => {
    const lane = render();
    const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
    pointer(block, 'pointerdown', 100);
    pointer(block, 'pointermove', 200);
    pointer(block, type, 200);
    pointer(block, 'pointerup', 200);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
  }
);

it('Escape cancels admission retained after pointer-up without later beginning or committing', () => {
  let admission: (() => void) | undefined;
  const lane = render({
    beforeAction: (action) => {
      admission = action;
    },
  });
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  pointer(block, 'pointerdown', 100);
  pointer(block, 'pointermove', 200);
  pointer(block, 'pointerup', 200);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  act(() => admission?.());
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(begin).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it('keeps annotation presentation asleep for unrelated seek time and fresh command receivers', () => {
  const instances = [item('first')];
  const snapshots: Parameters<typeof ReviewAnnotationEffectsTrack>[0]['snapshots'] = [];
  const first = vi.fn();
  const latest = vi.fn();
  const place = vi.fn();
  const calls = vi.spyOn(i18n, 'translate');
  render({ instances, snapshots, drawing: true, time: 1, onSelect: first, onPlace: place });
  const initial = calls.mock.calls.filter(
    ([key]) => key === 'gallery.videoReview.annotationEffects'
  ).length;
  const lane = render({
    instances,
    snapshots,
    drawing: true,
    time: 7,
    snapTimes: [8],
    onSelect: latest,
    onPlace: place,
  });
  expect
    .soft(calls.mock.calls.filter(([key]) => key === 'gallery.videoReview.annotationEffects'))
    .toHaveLength(initial);
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(place).toHaveBeenLastCalledWith({ start: 7 }, lane);
  act(() =>
    lane
      .querySelector('[data-annotation-effect-id]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
  expect(latest).toHaveBeenCalledWith('first');
  expect(first).not.toHaveBeenCalled();
});

it('uses the live gesture clock and rejects receivers from an abandoned annotation render', async () => {
  const clock = createReviewPlaybackPresentationClock(() => false);
  clock.publish(1);
  const committed = vi.fn();
  const abandoned = vi.fn();
  const latestPlace = vi.fn();
  const attempted = vi.fn();
  const instances = [item('first')];
  const snapshots: Parameters<typeof ReviewAnnotationEffectsTrack>[0]['snapshots'] = [];
  const pending = new Promise<void>(() => {});
  function Wait({ suspend }: { suspend: boolean }) {
    if (suspend) {
      attempted();
      throw pending;
    }
    return null;
  }
  const view = (place: typeof committed, suspend: boolean, busy = false) => (
    <ReviewPlaybackPresentationClockContext value={clock}>
      <Suspense fallback={<span data-pending-annotation />}>
        <ReviewAnnotationEffectsTrack
          instances={instances}
          snapshots={snapshots}
          duration={10}
          time={0}
          enabled
          busy={busy}
          drawing
          selectedId="first"
          snapTimes={[]}
          onEnabled={enabled}
          onSelect={select}
          onBegin={begin}
          onPreview={preview}
          onCommit={commit}
          onCancel={cancel}
          onPlace={place}
        />
        <Wait suspend={suspend} />
      </Suspense>
    </ReviewPlaybackPresentationClockContext>
  );
  await act(async () => root.render(view(committed, false)));
  const lane = host.querySelector('[data-ui="gallery.videoReview.annotationEffectsLane"]')!;
  clock.publish(7);
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(committed).toHaveBeenLastCalledWith({ start: 7 }, lane);
  await act(async () => {
    startTransition(() => root.render(view(abandoned, true)));
  });
  expect(attempted).toHaveBeenCalled();
  expect(host.querySelector('[data-pending-annotation]')).toBeNull();
  clock.publish(8);
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(committed).toHaveBeenLastCalledWith({ start: 8 }, lane);
  expect(abandoned).not.toHaveBeenCalled();
  await act(async () => root.render(view(latestPlace, false)));
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(latestPlace).toHaveBeenCalledExactlyOnceWith({ start: 8 }, lane);
  await act(async () => root.render(view(latestPlace, false, true)));
  act(() => lane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(latestPlace).toHaveBeenCalledOnce();
});

it('moves a native text clip to the end across a Speed edge on the result clock', () => {
  const projection = createTrackProjection(12, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 6,
      requestedStart: 0,
      requestedEnd: 6,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const title = createReviewAnnotationTextClip('title', 'Title', 1, 3, 0);
  const options = { duration: 12, projection, textClips: [title], instances: [] };
  const lane = render(options);
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(plate, 'pointerdown', 200);
  pointer(plate, 'pointermove', 200 + 8000 / 12, true);
  expect(preview).toHaveBeenLastCalledWith({ start: 7, end: 9 });
  const range = { left: plate.style.left, width: plate.style.width };
  pointer(plate, 'pointerup', 200 + 8000 / 12, true);
  expect(preview).toHaveBeenLastCalledWith({ start: 7, end: 9 });
  expect(commit).toHaveBeenCalledOnce();
  const published = render({ ...options, textClips: [{ ...title, start: 7, end: 9 }] });
  const end = published.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  expect({ left: end.style.left, width: end.style.width }).toEqual(range);
});

it('snaps native text across a CUT gap to the actual plate edge without changing its duration', () => {
  const projection = createTrackProjection(12, [
    {
      id: 'cut',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
    },
  ]);
  const title = createReviewAnnotationTextClip('title', 'Title', 1, 3, 0);
  const options = {
    duration: 12,
    projection,
    textClips: [title],
    instances: [],
    snapTimes: [6],
    time: 11,
  };
  const lane = render(options);
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(plate, 'pointerdown', 100);
  pointer(plate, 'pointermove', 100 + (4.95 / 12) * 1000);
  expect(preview).toHaveBeenLastCalledWith({ start: 4, end: 6 });
  const guide = lane.querySelector<HTMLElement>('[data-annotation-effect-guide]');
  expect(guide?.style.left).toBe(plate.style.left);
  const range = { left: plate.style.left, width: plate.style.width };
  pointer(plate, 'pointerup', 100 + (4.95 / 12) * 1000);
  expect(commit).toHaveBeenCalledOnce();
  const published = render({ ...options, textClips: [{ ...title, start: 4, end: 6 }] });
  const final = published.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  expect({ left: final.style.left, width: final.style.width }).toEqual(range);
});

it('moves a title right after a cut shortened the visible result without trimming the authored tail', () => {
  const projection = createTrackProjection(6, [
    {
      id: 'cut',
      kind: 'cut',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
    },
  ]);
  const title = createReviewAnnotationTextClip('title', 'Title', 1, 4, 0);
  const lane = render({
    duration: 6,
    projection,
    textClips: [title],
    instances: [],
    time: 0,
    snapTimes: [],
  });
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(plate, 'pointerdown', 700);
  pointer(plate, 'pointermove', 700 + 250 / 6);
  pointer(plate, 'pointerup', 700 + 250 / 6);
  const moved = preview.mock.lastCall?.[0];
  expect(moved?.start).toBeCloseTo(1.25);
  expect(moved?.end).toBeCloseTo(4.25);
  expect(commit).toHaveBeenCalledOnce();
});

it('moves an anchored title across a cut boundary without trimming its authored duration', () => {
  const projection = createTrackProjection(6, [
    {
      id: 'cut',
      kind: 'cut',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
    },
  ]);
  const title = {
    ...createReviewAnnotationTextClip('title', 'Title', 1, 4, 0),
    visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
  };
  const lane = render({
    duration: 6,
    projection,
    textClips: [title],
    instances: [],
    time: 0,
    snapTimes: [],
  });
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(plate, 'pointerdown', 200);
  pointer(plate, 'pointermove', 200 + 250 / 6);
  pointer(plate, 'pointerup', 200 + 250 / 6);
  const moved = preview.mock.lastCall?.[0];
  expect(moved?.visualAnchor).toEqual([
    { start: 1.25, end: 3, offset: 0, rate: 1 },
    { start: 3, end: 4.25, offset: 1.75, rate: 1 },
  ]);
  expect((moved?.end ?? 0) - (moved?.start ?? 0)).toBeCloseTo(3);
  expect(commit).toHaveBeenCalledOnce();
});

it('keeps anchored overlapping, covered and post-cut text plates fixed across Cut apply, move and remove', () => {
  const anchored = (id: string, start: number, end: number, order: number) => ({
    ...createReviewAnnotationTextClip(id, id, start, end, order),
    visualAnchor: [{ start, end, offset: 0, rate: 1 }],
  });
  const textClips = [
    anchored('text-a', 1, 4, 0),
    anchored('text-b', 2, 5, 1),
    anchored('text-c', 6, 8, 2),
    anchored('text-covered', 2.5, 3.5, 3),
    anchored('text-tail', 8, 10, 4),
  ];
  const expected = {
    'text-a': { left: '10%', width: '30%', start: '1', end: '4' },
    'text-b': { left: '20%', width: '30%', start: '2', end: '5' },
    'text-c': { left: '60%', width: '20%', start: '6', end: '8' },
    'text-covered': { left: '25%', width: '10%', start: '2.5', end: '3.5' },
    'text-tail': { left: '80%', width: '20%', start: '8', end: '10' },
  };
  const projections = [
    createTrackProjection(10, []),
    createTrackProjection(10, [
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    ]),
    createTrackProjection(10, [
      { id: 'cut', kind: 'cut', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 },
    ]),
  ];
  for (const projection of projections) {
    const lane = render({ duration: 10, projection, textClips, instances: [] });
    for (const [id, bounds] of Object.entries(expected)) {
      const plate = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${id}"]`)!;
      expect(plate).not.toBeNull();
      expect({
        left: plate.style.left,
        width: plate.style.width,
        start: plate.getAttribute('data-review-snap-start'),
        end: plate.getAttribute('data-review-snap-end'),
      }).toEqual(bounds);
    }
  }
});

it('clears the local title plate preview on late admission and shows the authored plate after Undo', () => {
  let admission: (() => void) | undefined;
  const projection = createTrackProjection(10, []);
  const title = createReviewAnnotationTextClip('title', 'Title', 1, 3, 0);
  const options = {
    projection,
    textClips: [title],
    instances: [],
    beforeAction: (action: () => void) => {
      admission = action;
    },
  };
  const lane = render(options);
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(plate, 'pointerdown', 100);
  pointer(plate, 'pointermove', 200, true);
  expect(plate.style.left).toBe('20%');
  pointer(plate, 'pointerup', 200, true);
  act(() => admission?.());
  expect(commit).toHaveBeenCalledOnce();
  expect(plate.style.left).toBe('10%');
  render({ ...options, textClips: [{ ...title, start: 2, end: 4 }] });
  expect(plate.style.left).toBe('20%');
  render(options);
  expect(plate.style.left).toBe('10%');
});

it('preserves authored duration when moving an anchored title across non-1x Speed while resize changes it', () => {
  const projection = createTrackProjection(12, [
    {
      id: 'speed-2x',
      kind: 'speed',
      start: 0.15,
      end: 6,
      requestedStart: 0.15,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
    {
      id: 'cut-tail',
      kind: 'cut',
      start: 10.7,
      end: 11.2,
      requestedStart: 10.7,
      requestedEnd: 11.2,
    },
  ]);
  const title = {
    ...createReviewAnnotationTextClip('title', 'Title', 1.225, 4.225, 0),
    visualAnchor: [
      { start: 2.3, end: 6, offset: 0, rate: 2 },
      { start: 6, end: 7.15, offset: 1.85, rate: 1 },
    ],
  };
  const options = { duration: 12, projection, textClips: [title], instances: [], snapTimes: [] };
  const lane = render(options);
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;

  // Move from 2x Speed into 1x Keep near the end: duration stays 3s and preview matches committed plate.
  pointer(plate, 'pointerdown', 400);
  pointer(plate, 'pointermove', 400 + (7.2 / 12) * 1000, true);
  const previewStyle = { left: plate.style.left, width: plate.style.width };
  pointer(plate, 'pointerup', 400 + (7.2 / 12) * 1000, true);
  const movedToEnd = preview.mock.lastCall?.[0];
  expect(movedToEnd).toBeDefined();
  expect((movedToEnd?.end ?? 0) - (movedToEnd?.start ?? 0)).toBeCloseTo(3, 6);
  expect(commit).toHaveBeenCalledOnce();
  const committedEnd = { ...title, ...movedToEnd };
  const afterEnd = render({ ...options, textClips: [committedEnd] });
  const endPlate = afterEnd.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  expect({ left: endPlate.style.left, width: endPlate.style.width }).toEqual(previewStyle);

  // Move back from 1x into 2x Speed with an end-edge snap at 6s: duration still stays 3s.
  commit.mockClear();
  const snapLane = render({ ...options, textClips: [committedEnd], snapTimes: [6], time: 0 });
  const snapPlate = snapLane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  pointer(snapPlate, 'pointerdown', 900);
  pointer(snapPlate, 'pointermove', 900 - (8.9 / 12) * 1000);
  const snapPreview = { left: snapPlate.style.left, width: snapPlate.style.width };
  pointer(snapPlate, 'pointerup', 900 - (8.9 / 12) * 1000);
  const movedIntoSpeed = preview.mock.lastCall?.[0];
  expect((movedIntoSpeed?.end ?? 0) - (movedIntoSpeed?.start ?? 0)).toBeCloseTo(3, 6);
  expect(commit).toHaveBeenCalledOnce();
  const afterSnap = render({
    ...options,
    textClips: [{ ...committedEnd, ...movedIntoSpeed }],
    snapTimes: [6],
    time: 0,
  });
  const snappedPlate = afterSnap.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  expect({ left: snappedPlate.style.left, width: snappedPlate.style.width }).toEqual(snapPreview);

  // Resizing the end handle of an anchored title still changes its authored duration.
  commit.mockClear();
  const resizeLane = render({ ...options, textClips: [committedEnd] });
  const resizePlate = resizeLane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  const endHandle = resizePlate.querySelector<HTMLElement>('[data-annotation-effect-edge="end"]')!;
  pointer(endHandle, 'pointerdown', 1000);
  pointer(endHandle, 'pointermove', 1000 - (1 / 12) * 1000, true);
  pointer(endHandle, 'pointerup', 1000 - (1 / 12) * 1000, true);
  const resized = preview.mock.lastCall?.[0];
  expect((resized?.end ?? 0) - (resized?.start ?? 0)).toBeCloseTo(2, 6);
  expect(commit).toHaveBeenCalledOnce();
});

it('keeps no-fit anchored title moves inert without reversing direction while resize still commits', () => {
  const fullFast = createTrackProjection(12, [
    {
      id: 'all',
      kind: 'speed',
      start: 0,
      end: 12,
      requestedStart: 0,
      requestedEnd: 12,
      rate: 8,
      audio: 'mute',
    },
  ]);
  const title = {
    ...createReviewAnnotationTextClip('title', 'Title', 3, 6, 0),
    visualAnchor: [{ start: 3, end: 6, offset: 0, rate: 1 }],
  };
  let admit: (() => void) | undefined;
  const lane = render({
    duration: 12,
    projection: fullFast,
    textClips: [title],
    instances: [],
    snapTimes: [],
    beforeAction: (action) => {
      admit = action;
    },
  });
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id="title"]')!;
  act(() =>
    plate.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  act(() => admit?.());
  expect(begin).not.toHaveBeenCalled();
  pointer(plate, 'pointerdown', 300);
  pointer(plate, 'pointermove', 600, true);
  pointer(plate, 'pointerup', 600, true);
  act(() => admit?.());
  expect(preview).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
  const syncLane = render({
    duration: 12,
    projection: fullFast,
    textClips: [title],
    instances: [],
    snapTimes: [],
  });
  const endHandle = syncLane.querySelector<HTMLElement>('[data-annotation-effect-edge="end"]')!;
  pointer(endHandle, 'pointerdown', 500);
  pointer(endHandle, 'pointermove', 450, true);
  pointer(endHandle, 'pointerup', 450, true);
  expect(commit).toHaveBeenCalledOnce();
  vi.clearAllMocks();
  begin.mockReturnValue(true);
  const partialFast = createTrackProjection(12, [
    {
      id: 'tail',
      kind: 'speed',
      start: 8,
      end: 12,
      requestedStart: 8,
      requestedEnd: 12,
      rate: 2,
      audio: 'mute',
    },
  ]);
  const late = {
    ...createReviewAnnotationTextClip('late', 'Title', 8, 11, 0),
    visualAnchor: [{ start: 8, end: 11, offset: 0, rate: 1 }],
  };
  const pPlate = render({
    duration: 12,
    projection: partialFast,
    textClips: [late],
    instances: [],
    snapTimes: [],
  }).querySelector<HTMLElement>('[data-annotation-effect-id="late"]')!;
  act(() =>
    pPlate.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  pointer(pPlate, 'pointerdown', 700);
  pointer(pPlate, 'pointermove', 800, true);
  pointer(pPlate, 'pointerup', 800, true);
  expect(preview).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  act(() =>
    pPlate.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  );
  expect(
    (preview.mock.lastCall?.[0]?.end ?? 0) - (preview.mock.lastCall?.[0]?.start ?? 0)
  ).toBeCloseTo(3, 6);
  expect(preview.mock.lastCall?.[0]?.visualAnchor?.[0]?.start).toBeCloseTo(7, 6);
  expect(commit).toHaveBeenCalledOnce();
});

it('keeps title and data-review-hint unchanged across drag pointermove while preserving final timing', () => {
  const lane = render({ instances: [item('first', 1, 4)], snapTimes: [5], time: 10 });
  const block = lane.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;

  pointer(block, 'pointerdown', 100);
  pointer(block, 'pointermove', 250);
  const titleDuringDrag = block.getAttribute('title');
  const hintDuringDrag = block.getAttribute('data-review-hint');

  const setAttribute = vi.spyOn(block, 'setAttribute');
  const removeAttribute = vi.spyOn(block, 'removeAttribute');
  pointer(block, 'pointermove', 350);
  pointer(block, 'pointermove', 500);

  expect(block.getAttribute('title')).toBe(titleDuringDrag);
  expect(block.getAttribute('data-review-hint')).toBe(hintDuringDrag);
  expect(setAttribute).not.toHaveBeenCalledWith('title', expect.anything());
  expect(setAttribute).not.toHaveBeenCalledWith('data-review-hint', expect.anything());
  expect(removeAttribute).not.toHaveBeenCalledWith('title');
  expect(removeAttribute).not.toHaveBeenCalledWith('data-review-hint');
  expect(block.style.left).toBe('50%');

  pointer(block, 'pointerup', 500);
  expect(preview).toHaveBeenLastCalledWith({ start: 5, end: 8 });
  expect(commit).toHaveBeenCalledOnce();
});

it('shows only the active rectangle curve and seeks the mapped time from its marker', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const seek = vi.fn();
  const curve = {
    id: 'first',
    name: 'Opacity',
    selectedId: 'key',
    points: [
      { id: 'key', at: 1, target: 3, project: () => null },
      { id: 'later', at: 2, target: 4 },
    ],
    seek,
  };
  const shape = { ...createReviewRectangle(2, 5, 0), id: 'first' };
  const props = {
    instances: [],
    shapeClips: [shape],
    curveSelection: { read: () => curve, subscribe: () => () => {}, show: () => () => {} },
  };
  render(props);
  const marker = host.querySelector<HTMLButtonElement>('[data-shape-key-row] button')!;
  expect(
    marker.closest('[data-annotation-effect-id]')?.getAttribute('data-annotation-effect-id')
  ).toBe('first');
  expect(marker.className).toContain('top-[4px]');
  expect(marker.style.left).toContain('33.333');
  expect(marker.getAttribute('aria-label')).toBe('Opacity · 1.0');
  marker.click();
  expect(seek).toHaveBeenCalledWith(3);
  expect(marker.getAttribute('aria-pressed')).toBe('true');
  const shortcut = (node: Element, key: string, mods: KeyboardEventInit) =>
    act(() => {
      node.dispatchEvent(new KeyboardEvent('keydown', { key, ...mods, bubbles: true }));
    });
  marker.focus();
  shortcut(marker, 'ArrowLeft', { shiftKey: true });
  shortcut(marker, 'ArrowRight', { ctrlKey: true });
  expect(begin).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  shortcut(marker.closest('[data-annotation-effect-id]')!, 'ArrowLeft', { shiftKey: true });
  expect(begin).toHaveBeenCalledWith('first');
  expect(commit).toHaveBeenCalledOnce();
  expect(marker.getAttribute('data-local-space-activation')).toBe('true');
  const later = host.querySelector<HTMLButtonElement>('[data-property-key="later"]')!;
  expect(later.getAttribute('aria-pressed')).toBe('false');
  function press(key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      document.activeElement!.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  }
  marker.focus();
  press('ArrowRight');
  expect(document.activeElement).toBe(later);
  expect(seek).toHaveBeenCalledTimes(1);
  press(' ');
  expect(seek).toHaveBeenLastCalledWith(4);
  press('ArrowLeft');
  expect(document.activeElement).toBe(marker);
  press('Enter');
  expect(seek).toHaveBeenLastCalledWith(3);
  render({ ...props, busy: true });
  expect(marker.disabled).toBe(true);
  marker.click();
  expect(seek).toHaveBeenCalledTimes(3);
  render({ ...props, selectedId: null });
  expect(host.querySelector('[data-shape-key-row]')).toBeNull();
});

it('moves one property key on release and discards cancelled or superseded gestures', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const commit = vi.fn(),
    seek = vi.fn();
  const point = {
    id: 'point',
    at: 1,
    target: 3,
    project: (target: number) =>
      target < 4 ? { at: target - 2, commit: () => commit(target) } : null,
  };
  const curve = { id: 'first', name: 'Y', points: [point], seek };
  const props = {
    instances: [],
    shapeClips: [{ ...createReviewRectangle(2, 5, 0), id: 'first' }],
    curveSelection: { read: () => curve, subscribe: () => () => {}, show: () => () => {} },
  };
  render(props);
  const marker = host.querySelector<HTMLButtonElement>('[data-property-key]')!;
  const row = marker.closest<HTMLElement>('[data-shape-key-row]')!;
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 300, 20));
  Object.assign(marker, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const move = (end: number) => {
    pointer(marker, 'pointerdown', 300);
    pointer(marker, 'pointermove', end);
  };
  move(350);
  expect(marker.getAttribute('aria-label')).toBe('Y · 1.5');
  expect(commit).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  pointer(marker, 'pointerup', 350);
  expect(marker.getAttribute('aria-label')).toBe('Y · 1.0');
  move(350);
  pointer(marker, 'pointercancel', 350);
  move(350);
  act(() => {
    window.dispatchEvent(new Event('blur'));
  });
  expect(marker.getAttribute('aria-label')).toBe('Y · 1.0');
  pointer(marker, 'pointerup', 350);
  move(400);
  pointer(marker, 'pointerup', 400);
  expect(commit).not.toHaveBeenCalled();
  move(350);
  pointer(marker, 'pointerup', 350);
  marker.click();
  expect(seek).not.toHaveBeenCalled();
  expect(commit).toHaveBeenCalledExactlyOnceWith(3.5);
  let allow = () => {};
  render({
    ...props,
    beforeAction: (action) => {
      allow = action;
    },
  });
  move(350);
  pointer(marker, 'pointerup', 350);
  const stale = allow;
  move(360);
  pointer(marker, 'pointerup', 360);
  act(() => stale());
  render({ ...props, busy: true });
  act(() => allow());
  expect(commit).toHaveBeenCalledTimes(1);
});

it('reveals the selected annotation under pinned Video when Graphics also has motion', () => {
  host.dataset['ui'] = 'gallery.videoReview.timelineViewport';
  host.style.scrollPaddingBlockStart = '50px';
  host.scrollTop = 90;
  host.scrollLeft = 120;
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 130));
  render({ selectedId: null });
  const item = host.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
  vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(220, 12, 90, 30));
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  render({ selectedId: 'first' });
  for (const frame of frames.splice(0)) frame(0);
  expect(host.scrollTop).toBe(48);
  expect(host.scrollLeft).toBe(120);
});

it('lists overlapping graphics at the pointer, restores on Escape and selects by ID from the keyboard', () => {
  const release = vi.fn();
  const onSolo = vi.fn(() => release);
  const onSeekResult = vi.fn();
  const lane = render({
    enabled: true,
    onSolo,
    onSeekResult,
    instances: [item('first'), item('second', 2, 3), item('ended', 0, 2)],
  });
  const first = lane.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
  const popup = () =>
    document.querySelector<HTMLElement>('[data-ui="gallery.videoReview.graphicsPicker"]');
  act(() => {
    first.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 100 })
    );
  });
  expect(onSeekResult).toHaveBeenCalledWith(2);
  const buttons = popup()!.querySelectorAll('button');
  expect(buttons).toHaveLength(4);
  act(() => buttons[1]!.click());
  expect(onSolo).toHaveBeenLastCalledWith('second');
  act(() => {
    buttons[1]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(popup()).toBeNull();
  expect(release).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(first);
  act(() => {
    first.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'F10', shiftKey: true })
    );
  });
  expect(onSeekResult).toHaveBeenLastCalledWith(2.5);
  act(() => popup()!.querySelector('button')!.click());
  expect(select).toHaveBeenCalledWith('second');
  expect(begin).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
  expect(popup()).toBeNull();
});

it('repositions the picker and releases solo when its connected clip scrolls out', () => {
  const release = vi.fn();
  const lane = render({ enabled: true, onSolo: () => release });
  host.dataset['ui'] = 'gallery.videoReview.timelineViewport';
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 250));
  const clip = lane.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
  const bounds = vi
    .spyOn(clip, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(100, 100, 300, 32));
  act(() => {
    clip.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 120 })
    );
  });
  const popup = () =>
    document.querySelector<HTMLElement>('[data-ui="gallery.videoReview.graphicsPicker"]');
  act(() => {
    popup()!
      .querySelector('button[aria-pressed]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  bounds.mockReturnValue(new DOMRect(100, 60, 300, 32));
  act(() => {
    host.dispatchEvent(new Event('scroll'));
  });
  expect(popup()?.parentElement?.style.top).toBe('84px');
  expect(release).not.toHaveBeenCalled();
  bounds.mockReturnValue(new DOMRect(100, -32, 300, 32));
  act(() => {
    host.dispatchEvent(new Event('scroll'));
  });
  expect(clip.isConnected).toBe(true);
  expect(popup()).toBeNull();
  expect(release).toHaveBeenCalledOnce();
});
