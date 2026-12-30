// @vitest-environment jsdom
import { ReviewInspectorPresentation } from './inspector-sections';
import {
  ReviewTimelineResizeGuide,
  type ReviewBoundaryDraft,
  type ReviewKeyDragDraft,
} from './timeline-resize-guide';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { act, Suspense, startTransition } from 'react';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import { createReviewPlaybackPresentationClock } from './playback-presentation-clock.test-support';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewAnnotationEffectsTrack } from './annotation-effects-track';
import { ReviewZoomTrack } from './zoom-track';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
} from '../../features/video/review/annotation-effects/shape';
import type { QuickEditZoomRegion } from '../../features/video/review/advanced/types';
import type { ReviewEdit } from '../../features/video/review/types';
import * as i18n from '../../platform/i18n';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createTrackProjection } from './track-projection';

let host: HTMLDivElement;
let root: Root;
let now = 1000;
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
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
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

function render(
  overrides: Partial<Parameters<typeof ReviewAnnotationEffectsTrack>[0]> & {
    onBoundaryTime?: (time: number | null, draft?: ReviewBoundaryDraft) => void;
  } = {}
) {
  const { onBoundaryTime, ...trackOverrides } = overrides;
  act(() =>
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
        onBoundaryTime={onBoundaryTime}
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
          {...trackOverrides}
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
function pointer(node: Element, type: string, x: number, altKey = false, elapsedMs?: number) {
  if (elapsedMs !== undefined) now += elapsedMs;
  else if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  act(() => node.dispatchEvent(event));
}

it('names an active privacy area on the timeline and keeps it selected across a mode change', () => {
  const shape = createReviewPrivacy(1, 4, 0, 'blur');
  const label = () => {
    const lane = render({
      instances: [],
      shapeClips: [shape],
      enabled: true,
      selectedId: shape.id,
    });
    const plate = lane.querySelector('[data-annotation-effect-id="' + shape.id + '"]')!;
    expect(plate.getAttribute('aria-pressed')).toBe('true');
    return plate.getAttribute('aria-label');
  };
  expect(label()).toContain(i18n.translate('gallery.videoReview.privacyBlur'));
  shape.privacy = { mode: 'cover', blurRadius: 12 };
  expect(label()).toContain(i18n.translate('gallery.videoReview.privacyCover'));
});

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

it('packs overlap independently of order, previews repacked drag rows, and retains disabled plates', () => {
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
  expect(first.dataset['annotationEffectRow']).toBe('0');
  expect(second.dataset['annotationEffectRow']).toBe('0');
  expect(first.getAttribute('data-review-dragging')).toBe('true');
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  pointer(first, 'pointerup', 500);
  expect(first.getAttribute('data-review-dragging')).toBeNull();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(preview).toHaveBeenLastCalledWith({ start: 5, end: 8 });
});

it('previews lower overlapping plate moving to free time on row 0, highlights only it, and restores on cancel', () => {
  const lane = render();
  const stackedHeight = lane.style.height;
  const first = lane.querySelector<HTMLDivElement>('[data-annotation-effect-id="first"]')!;
  const second = lane.querySelector<HTMLDivElement>('[data-annotation-effect-id="second"]')!;
  expect(first.dataset['annotationEffectRow']).toBe('0');
  expect(second.dataset['annotationEffectRow']).toBe('1');

  // Drag lower overlapping plate into free time and cancel with Escape.
  pointer(second, 'pointerdown', 200);
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  pointer(second, 'pointermove', 500);
  expect(second.dataset['annotationEffectRow']).toBe('0');
  expect(first.dataset['annotationEffectRow']).toBe('0');
  expect(lane.style.height).toBe(stackedHeight);
  expect(second.getAttribute('data-review-dragging')).toBe('true');
  expect(first.getAttribute('data-review-dragging')).toBeNull();
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  pointer(second, 'pointerup', 500);
  expect(second.dataset['annotationEffectRow']).toBe('1');
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();

  // Drag into free time and cancel via lostpointercapture.
  pointer(second, 'pointerdown', 200);
  pointer(second, 'pointermove', 500);
  expect(second.dataset['annotationEffectRow']).toBe('0');
  expect(second.getAttribute('data-review-dragging')).toBe('true');
  pointer(second, 'lostpointercapture', 500);
  expect(second.dataset['annotationEffectRow']).toBe('1');
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  expect(commit).not.toHaveBeenCalled();

  // Refused onBegin leaves no active drag state or row change.
  begin.mockReturnValueOnce(false);
  pointer(second, 'pointerdown', 200);
  pointer(second, 'pointermove', 500);
  expect(second.dataset['annotationEffectRow']).toBe('1');
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  pointer(second, 'pointerup', 500);
  expect(commit).not.toHaveBeenCalled();

  // Drop in free time commits and clears the active drag indicator.
  pointer(second, 'pointerdown', 200);
  pointer(second, 'pointermove', 500);
  expect(second.dataset['annotationEffectRow']).toBe('0');
  expect(second.getAttribute('data-review-dragging')).toBe('true');
  pointer(second, 'pointerup', 500);
  expect(second.getAttribute('data-review-dragging')).toBeNull();
  expect(preview).toHaveBeenLastCalledWith({ start: 5, end: 6 });
  expect(commit).toHaveBeenCalledTimes(1);
  render({ instances: [item('first'), item('second', 5, 6)] });
  expect(second.dataset['annotationEffectRow']).toBe('0');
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
  pointer(block, 'pointerup', 196, true);
});

it('trims through overlap and Escape cancels without committing', () => {
  const lane = render();
  const block = lane.querySelector('[data-annotation-effect-id="first"]')!;
  pointer(block.querySelector('[data-annotation-effect-edge="end"]')!, 'pointerdown', 400);
  pointer(block, 'pointermove', 500);
  expect(preview).toHaveBeenLastCalledWith({ start: 1, end: 5 });
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(50% - 0.5px)');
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

it('keeps the released title through delayed admission and publication, then follows Undo', async () => {
  let publish!: (value: boolean) => void;
  const completion = new Promise<boolean>((resolve) => {
    publish = resolve;
  });
  commit.mockReturnValueOnce(completion);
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
  expect(plate.style.left).toBe('20%');
  expect(plate.hasAttribute('data-review-dragging')).toBe(false);
  act(() => admission?.());
  expect(commit).toHaveBeenCalledOnce();
  expect(plate.style.left).toBe('20%');
  render({ ...options, textClips: [{ ...title, start: 2, end: 4 }] });
  await act(async () => publish(true));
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

it('distinguishes adjacent property keyframes in the accessible overview labels', () => {
  const shape = editRectangleKeys(createReviewRectangle(2, 5, 0), [
    { property: 'opacity', at: 1, value: 0.6 },
    { property: 'opacity', at: 1 + 1 / 30, value: 0.6 },
  ]);
  const lane = render({ instances: [], shapeClips: [shape], enabled: true, selectedId: null });
  const markers = [...lane.querySelectorAll<HTMLButtonElement>('[data-property-key]')];
  const property = i18n.translate('gallery.videoReview.shapeOpacity');
  expect(markers.map((marker) => marker.getAttribute('aria-label'))).toEqual([
    property + ' · 0:01.000',
    property + ' · 0:01.033',
  ]);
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
  expect(marker.dataset['keyframeBand']).toBe('top');
  expect(marker.className).toContain('-top-1.5');
  expect(marker.style.left).toContain('33.333');
  expect(marker.getAttribute('aria-label')).toBe('Opacity · 0:01.000');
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
  press('Delete');
  press('Backspace');
  expect(document.activeElement).toBe(marker);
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

it('renders secondary overview property keys as non-draggable and activates plus seeks on click', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const seek = vi.fn();
  const activate = vi.fn();
  const commit = vi.fn();
  const curve = {
    id: 'first',
    name: 'Opacity',
    selectedId: 'op-1',
    points: [
      {
        id: 'op-1',
        at: 1,
        target: 3,
        project: (target: number) => ({ at: target - 2, commit: () => commit(target) }),
      },
    ],
    overviewPoints: [
      {
        id: 'overview:width:w-1',
        at: 2,
        target: 4,
        label: 'Width · 2.0',
        activate,
      },
    ],
    seek,
  };
  const shape = { ...createReviewRectangle(2, 5, 0), id: 'first' };
  render({
    instances: [],
    shapeClips: [shape],
    curveSelection: { read: () => curve, subscribe: () => () => {}, show: () => () => {} },
  });
  const activeMarker = host.querySelector<HTMLButtonElement>('[data-property-key="op-1"]')!;
  const overviewMarker = host.querySelector<HTMLButtonElement>(
    '[data-property-key="overview:width:w-1"]'
  )!;
  expect(activeMarker.getAttribute('data-keyframe-secondary')).toBeNull();
  expect(overviewMarker.getAttribute('data-keyframe-secondary')).toBe('true');
  expect(overviewMarker.getAttribute('aria-label')).toBe('Width · 2.0');
  expect(overviewMarker.getAttribute('aria-pressed')).toBe('false');

  // Pointer drag on an overview marker does not start a timing move.
  pointer(overviewMarker, 'pointerdown', 400);
  pointer(overviewMarker, 'pointermove', 450);
  pointer(overviewMarker, 'pointerup', 450);
  expect(commit).not.toHaveBeenCalled();

  // Clicking an overview marker activates its curve and navigates to its time.
  act(() => overviewMarker.click());
  expect(activate).toHaveBeenCalledOnce();
  expect(seek).toHaveBeenCalledExactlyOnceWith(4);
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
  expect(marker.getAttribute('aria-label')).toBe('Y · 0:01.500');
  expect(commit).not.toHaveBeenCalled();
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  pointer(marker, 'pointerup', 350);
  expect(marker.getAttribute('aria-label')).toBe('Y · 0:01.000');
  move(350);
  pointer(marker, 'pointercancel', 350);
  move(350);
  act(() => {
    window.dispatchEvent(new Event('blur'));
  });
  expect(marker.getAttribute('aria-label')).toBe('Y · 0:01.000');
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
  const moveFocus = (key: string, expected: number) => {
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    });
    expect(document.activeElement).toBe(buttons[expected]);
  };
  moveFocus('ArrowUp', 2);
  moveFocus('ArrowDown', 0);
  moveFocus('End', 2);
  moveFocus('Home', 0);
  buttons[1]!.focus();
  moveFocus('ArrowDown', 2);
  expect(select).not.toHaveBeenCalled();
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

it('packs annotation and graphic focus regions in one grid, repacking on drag and cancel', () => {
  const projection = createTrackProjection(10, []);
  const onFocusCommit = vi.fn();
  const focusRegion = (
    id: string,
    start: number,
    end: number,
    kind: 'border' | 'spotlight' = 'border'
  ): QuickEditZoomRegion => ({
    id,
    start,
    end,
    timeDomain: 'result',
    transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'ease-in-out', duration: 0.3 },
    exit: { type: 'ease-in-out', duration: 0.3 },
    ...(kind === 'border'
      ? { border: createQuickEditBorder() }
      : { spotlight: createQuickEditSpotlight() }),
  });

  const mountShared = (
    shapeClips: ReturnType<typeof createReviewRectangle>[],
    regions: QuickEditZoomRegion[]
  ) => {
    const lane = render({
      instances: [],
      shapeClips,
      focusRegions: regions,
      enabled: true,
      selectedId: null,
      projection,
      motion: (
        <ReviewZoomTrack
          graphics
          projection={projection}
          enabled
          duration={10}
          time={null}
          regions={regions}
          edits={[]}
          toOutputTime={projection.output}
          selectedId={null}
          onSelect={vi.fn()}
          onDragCommit={onFocusCommit}
        />
      ),
    });
    const motionLane = host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.videoReview.graphicMotionLane"]'
    )!;
    vi.spyOn(motionLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
    for (const block of motionLane.querySelectorAll<HTMLElement>('[role="button"]')) {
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
    return { lane, motionLane };
  };

  // Disjoint rectangle [3.6, 5.0] and border [0.6, 1.75] share row 0 in one grid.
  const rectDisjoint = createReviewRectangle(3.6, 5.0, 0);
  const borderDisjoint = focusRegion('border-a', 0.6, 1.75, 'border');
  let { lane, motionLane } = mountShared([rectDisjoint], [borderDisjoint]);
  expect(motionLane.dataset['graphicSharedGrid']).toBe('true');
  expect(lane.style.height).toBe('36px');
  const rectBlock = lane.querySelector<HTMLDivElement>(
    `[data-annotation-effect-id="${rectDisjoint.id}"]`
  )!;
  const borderBlock = motionLane.querySelector<HTMLDivElement>(
    '[data-review-removal-key="focus:border-a"]'
  )!;
  expect(rectBlock.dataset['annotationEffectRow']).toBe('0');
  expect(rectBlock.style.top).toBe('2px');
  expect(borderBlock.style.top).toBe('2px');

  // Dragging rectangle onto border repacks rectangle to row 1 and Escape restores row 0.
  pointer(rectBlock, 'pointerdown', 400);
  pointer(rectBlock, 'pointermove', 140, true);
  expect(rectBlock.getAttribute('data-review-dragging')).toBe('true');
  expect(borderBlock.style.top).toBe('2px');
  expect(rectBlock.dataset['annotationEffectRow']).toBe('1');
  expect(rectBlock.style.top).toBe('38px');
  expect(lane.style.height).toBe('72px');
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  pointer(rectBlock, 'pointerup', 140, true);
  expect(rectBlock.getAttribute('data-review-dragging')).toBeNull();
  expect(rectBlock.dataset['annotationEffectRow']).toBe('0');
  expect(rectBlock.style.top).toBe('2px');
  expect(lane.style.height).toBe('36px');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(commit).not.toHaveBeenCalled();

  // Overlapping rectangle [1.0, 4.0] and border [2.0, 3.0] occupy rows 0 and 1.
  const rectOverlap = createReviewRectangle(1.0, 4.0, 0);
  const borderOverlap = focusRegion('border-b', 2.0, 3.0, 'border');
  ({ lane, motionLane } = mountShared([rectOverlap], [borderOverlap]));
  expect(lane.style.height).toBe('72px');
  const overlapRect = lane.querySelector<HTMLDivElement>(
    `[data-annotation-effect-id="${rectOverlap.id}"]`
  )!;
  const overlapBorder = motionLane.querySelector<HTMLDivElement>(
    '[data-review-removal-key="focus:border-b"]'
  )!;
  expect(overlapRect.style.top).toBe('2px');
  expect(overlapBorder.style.top).toBe('38px');

  // Dragging lower border into free time repacks to row 0 while preserving 72px height;
  // lostpointercapture restores row 1.
  pointer(overlapBorder, 'pointerdown', 250);
  pointer(overlapBorder, 'pointermove', 650, true);
  expect(overlapBorder.getAttribute('data-review-dragging')).toBe('true');
  expect(overlapBorder.style.top).toBe('2px');
  expect(overlapRect.style.top).toBe('2px');
  expect(lane.style.height).toBe('72px');
  pointer(overlapBorder, 'lostpointercapture', 650, true);
  expect(overlapBorder.getAttribute('data-review-dragging')).toBeNull();
  expect(overlapBorder.style.top).toBe('38px');
  expect(onFocusCommit).not.toHaveBeenCalled();

  // Dragging lower border into free time and releasing commits and shrinks stack to 1 row.
  pointer(overlapBorder, 'pointerdown', 250);
  pointer(overlapBorder, 'pointermove', 650, true);
  expect(overlapBorder.style.top).toBe('2px');
  expect(lane.style.height).toBe('72px');
  pointer(overlapBorder, 'pointerup', 650, true);
  expect(overlapBorder.getAttribute('data-review-dragging')).toBeNull();
  expect(onFocusCommit).toHaveBeenCalledExactlyOnceWith(
    'border-b',
    expect.objectContaining({ start: expect.closeTo(6, 4), end: expect.closeTo(7, 4) }),
    'move'
  );
  ({ lane, motionLane } = mountShared(
    [rectOverlap],
    [focusRegion('border-b', 6.0, 7.0, 'border')]
  ));
  expect(lane.style.height).toBe('36px');
  expect(
    motionLane.querySelector<HTMLDivElement>('[data-review-removal-key="focus:border-b"]')?.style
      .top
  ).toBe('2px');
});

it('keeps linked spotlight chains on one row, reserves their gap, and packs dormant focus on the display clock', () => {
  const hold: ReviewEdit = {
    id: 'hold',
    kind: 'freeze',
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 2,
    frameTime: 2,
    frameDuration: 0.04,
  };
  const projection = createTrackProjection(10, [hold]);
  const spotlight = (
    id: string,
    start: number,
    end: number,
    extra: Partial<QuickEditZoomRegion> = {}
  ): QuickEditZoomRegion => ({
    id,
    start,
    end,
    timeDomain: 'result',
    transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    enter: { type: 'ease-in-out', duration: 0.3 },
    exit: { type: 'ease-in-out', duration: 0.3 },
    spotlight: createQuickEditSpotlight(),
    ...extra,
  });
  const spotA = spotlight('spot-a', 1, 2, { linkTo: 'spot-b' });
  const spotB = spotlight('spot-b', 6, 7);
  const dormant = spotlight('spot-dormant', 8, 9, { dormant: true });
  const gapRect = createReviewRectangle(3, 5, 0);
  const regions = [spotA, spotB, dormant];

  const lane = render({
    instances: [],
    shapeClips: [gapRect],
    focusRegions: regions,
    enabled: true,
    selectedId: null,
    projection,
    motion: (
      <ReviewZoomTrack
        graphics
        projection={projection}
        enabled
        duration={projection.resultDuration}
        time={null}
        regions={regions}
        edits={[hold]}
        toOutputTime={projection.output}
        selectedId="spot-a"
        onSelect={vi.fn()}
        onLink={vi.fn()}
        onSelectLink={vi.fn()}
        onDragCommit={vi.fn()}
      />
    ),
  });
  const motionLane = host.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.graphicMotionLane"]'
  )!;
  const blockA = motionLane.querySelector<HTMLDivElement>(
    '[data-review-removal-key="focus:spot-a"]'
  )!;
  const blockB = motionLane.querySelector<HTMLDivElement>(
    '[data-review-removal-key="focus:spot-b"]'
  )!;
  const blockDormant = motionLane.querySelector<HTMLDivElement>(
    '[data-review-removal-key="focus:spot-dormant"]'
  )!;
  const rectBlock = lane.querySelector<HTMLDivElement>(
    `[data-annotation-effect-id="${gapRect.id}"]`
  )!;

  // Linked chain [spot-a, spot-b] stays on row 0 and reserves its connecting gap, pushing gapRect to row 1.
  expect(blockA.style.top).toBe('2px');
  expect(blockB.style.top).toBe('2px');
  expect(rectBlock.dataset['annotationEffectRow']).toBe('1');
  expect(rectBlock.style.top).toBe('38px');
  // Disjoint dormant spotlight packs onto row 0 without creating a link or extra row.
  expect(blockDormant.style.top).toBe('2px');
  expect(lane.style.height).toBe('72px');
});

it('publishes accepted display time and draft on shape key drag and clears on invalid, release, Esc, cancel', () => {
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const projection = createTrackProjection(10, [speed]);
  const shape = createReviewRectangle(1, 5, 0);
  const onBoundaryTime = vi.fn();
  const commitKey = vi.fn();
  const seekCurve = vi.fn();
  const drafts = new Map<number, ReviewKeyDragDraft>();
  const draftFor = (target: number): ReviewKeyDragDraft => {
    const existing = drafts.get(target);
    if (existing) return existing;
    const next: ReviewKeyDragDraft = (advanced) => advanced;
    drafts.set(target, next);
    return next;
  };
  let admit: (() => void) | undefined;
  const curve = {
    id: shape.id,
    name: 'Opacity',
    selectedId: 'k-mid',
    points: [
      { id: 'k-start', at: 0, target: 1 },
      {
        id: 'k-mid',
        at: 0.5,
        target: 3,
        project: (target: number) =>
          target >= 1.5 && target <= 4.5
            ? { at: (target - 1) / 4, draft: draftFor(target), commit: () => commitKey(target) }
            : null,
      },
    ],
    overviewPoints: [{ id: 'k-other', at: 0.2, label: 'X · 0.2', target: 2, activate: vi.fn() }],
    seek: seekCurve,
  };
  const lane = render({
    instances: [],
    shapeClips: [shape],
    enabled: true,
    selectedId: shape.id,
    projection,
    onBoundaryTime,
    beforeAction: (action) => {
      admit = action;
    },
    curveSelection: {
      read: () => curve,
      subscribe: () => () => {},
      show: () => () => {},
    },
  });
  const row = lane.querySelector<HTMLDivElement>('[data-shape-key-row]')!;
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 600, 32));
  const mid = row.querySelector<HTMLButtonElement>('[data-property-key="k-mid"]')!;
  const start = row.querySelector<HTMLButtonElement>('[data-property-key="k-start"]')!;
  const other = row.querySelector<HTMLButtonElement>('[data-property-key="k-other"]')!;
  let captured = false;
  Object.assign(mid, {
    setPointerCapture: () => {
      captured = true;
    },
    hasPointerCapture: () => captured,
    releasePointerCapture: () => {
      captured = false;
    },
  });

  // Pointer down and 5px jitter do not emit preview time, draft, or key move commit.
  pointer(mid, 'pointerdown', 400);
  expect(onBoundaryTime).not.toHaveBeenCalled();
  pointer(mid, 'pointermove', 395);
  expect(onBoundaryTime).not.toHaveBeenCalled();
  pointer(mid, 'pointerup', 395);
  act(() => admit?.());
  expect(commitKey).not.toHaveBeenCalled();
  admit = undefined;

  // Pointer down alone does not emit preview time or draft.
  pointer(mid, 'pointerdown', 400);
  expect(onBoundaryTime).not.toHaveBeenCalled();

  // Valid move emits display time 5 and draft without duration badge; invalid clears with null.
  pointer(mid, 'pointermove', 500);
  expect(onBoundaryTime.mock.calls).toEqual([[5, draftFor(3.5)]]);
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(50% - 0.5px)');
  expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).toBeNull();

  pointer(mid, 'pointermove', 680);
  expect(mid.style.cursor).toBe('grabbing');
  expect(onBoundaryTime.mock.calls).toEqual([[5, draftFor(3.5)], [null]]);

  pointer(mid, 'pointermove', 500);
  expect(onBoundaryTime.mock.calls).toEqual([[5, draftFor(3.5)], [null], [5, draftFor(3.5)]]);

  // The guide clears on release, while the key stays put through delayed admission.
  const releasedLeft = mid.style.left;
  pointer(mid, 'pointerup', 500);
  expect(mid.style.left).toBe(releasedLeft);
  expect(mid.style.cursor).not.toBe('grabbing');
  expect(onBoundaryTime.mock.calls).toEqual([
    [5, draftFor(3.5)],
    [null],
    [5, draftFor(3.5)],
    [null],
  ]);
  expect(commitKey).not.toHaveBeenCalled();
  act(() => admit?.());
  expect(commitKey).toHaveBeenCalledExactlyOnceWith(3.5);

  // Escape clears preview time and draft immediately without committing.
  onBoundaryTime.mockClear();
  commitKey.mockClear();
  admit = undefined;
  pointer(mid, 'pointerdown', 400);
  pointer(mid, 'pointermove', 500);
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onBoundaryTime.mock.calls).toEqual([[5, draftFor(3.5)], [null]]);
  pointer(mid, 'pointerup', 500);
  act(() => admit?.());
  expect(commitKey).not.toHaveBeenCalled();

  // Pointer cancel clears without committing.
  onBoundaryTime.mockClear();
  commitKey.mockClear();
  admit = undefined;
  pointer(mid, 'pointerdown', 400);
  pointer(mid, 'pointermove', 500);
  pointer(mid, 'pointercancel', 500);
  expect(onBoundaryTime.mock.calls).toEqual([[5, draftFor(3.5)], [null]]);
  act(() => admit?.());
  expect(commitKey).not.toHaveBeenCalled();

  // Pinned boundary and secondary keys do not start drags or emit preview time or draft.
  onBoundaryTime.mockClear();
  pointer(start, 'pointerdown', 100);
  pointer(start, 'pointermove', 200);
  pointer(start, 'pointerup', 200);
  pointer(other, 'pointerdown', 200);
  pointer(other, 'pointermove', 300);
  pointer(other, 'pointerup', 300);
  expect(onBoundaryTime).not.toHaveBeenCalled();
});

it('adds a shape keyframe on selected body double-click and ignores handles, markers, drags, and non-shapes', () => {
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  };
  const projection = createTrackProjection(10, [speed]);
  const shape = createReviewRectangle(1, 5, 0);
  const title = createReviewAnnotationTextClip('title', 'Title', 1, 5, 1);
  const onAddKeyAtResultTime = vi.fn();
  const curve = {
    id: shape.id,
    name: 'Opacity',
    selectedId: 'k-mid',
    points: [{ id: 'k-mid', at: 1, target: 2 }],
    seek: vi.fn(),
  };
  const baseProps = {
    instances: [],
    shapeClips: [shape],
    textClips: [title],
    enabled: true,
    selectedId: shape.id,
    projection,
    onAddKeyAtResultTime,
    curveSelection: {
      read: () => curve,
      subscribe: () => () => {},
      show: () => () => {},
    },
  };
  const doubleClick = (node: Element, x: number) => {
    act(() => {
      node.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, clientX: x })
      );
      node.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2, clientX: x })
      );
      node.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, button: 0, detail: 2, clientX: x })
      );
    });
  };
  let lane = render(baseProps);
  const block = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;

  // Selected shape body double-click maps display x=400 (display 4s inside 2x speed [2,6]) to result 3s.
  doubleClick(block, 400);
  expect(onAddKeyAtResultTime).toHaveBeenCalledTimes(1);
  expect(onAddKeyAtResultTime.mock.calls[0]![0]).toBe(shape.id);
  expect(onAddKeyAtResultTime.mock.calls[0]![1]).toBeCloseTo(3, 6);

  // Resize handle and keyframe marker double-clicks are ignored.
  onAddKeyAtResultTime.mockClear();
  doubleClick(block.querySelector('[data-annotation-effect-edge="end"]')!, 400);
  doubleClick(block.querySelector('[data-property-key="k-mid"]')!, 400);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();

  // Drag movement disarms double-click.
  pointer(block, 'pointerdown', 400);
  pointer(block, 'pointermove', 450, true);
  pointer(block, 'pointerup', 450, true);
  act(() => {
    block.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, button: 0, detail: 2, clientX: 450 })
    );
  });
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();

  // Unselected shape, busy, drawing, and text clips do not trigger keyframe insertion.
  lane = render({ ...baseProps, selectedId: null });
  doubleClick(lane.querySelector(`[data-annotation-effect-id="${shape.id}"]`)!, 400);
  lane = render({ ...baseProps, busy: true });
  doubleClick(lane.querySelector(`[data-annotation-effect-id="${shape.id}"]`)!, 400);
  lane = render({ ...baseProps, drawing: true });
  doubleClick(lane.querySelector(`[data-annotation-effect-id="${shape.id}"]`)!, 400);
  lane = render({ ...baseProps, selectedId: title.id });
  doubleClick(lane.querySelector(`[data-annotation-effect-id="${title.id}"]`)!, 400);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();
});

it('ignores shape body double-click after a dragged, range-refused, or cancelled gesture across two presses', () => {
  const shape = createReviewRectangle(1, 5, 0);
  const onAddKeyAtResultTime = vi.fn();
  const mouse = (node: Element, type: 'mousedown' | 'dblclick', detail: number, x: number) => {
    act(() => {
      node.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, detail, clientX: x }));
    });
  };
  const baseProps = {
    instances: [],
    shapeClips: [shape],
    enabled: true,
    selectedId: shape.id,
    onAddKeyAtResultTime,
  };

  // First press drags 6 px (at the 6 px move threshold); second press clicks cleanly; dblclick must not add a key.
  let lane = render(baseProps);
  let block = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 1, 400);
  pointer(block, 'pointermove', 406, true);
  pointer(block, 'pointerup', 406, true);
  pointer(block, 'pointerdown', 406);
  mouse(block, 'mousedown', 2, 406);
  pointer(block, 'pointerup', 406);
  mouse(block, 'dblclick', 2, 406);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();

  // First press jitters 5 px (below the 6 px move threshold); double-click still adds a key.
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 1, 400);
  pointer(block, 'pointermove', 395, true);
  pointer(block, 'pointerup', 395, true);
  pointer(block, 'pointerdown', 395);
  mouse(block, 'mousedown', 2, 395);
  pointer(block, 'pointerup', 395);
  mouse(block, 'dblclick', 2, 395);
  expect(onAddKeyAtResultTime).toHaveBeenCalledTimes(1);
  onAddKeyAtResultTime.mockClear();

  // First press moves >= 6 px while proposeAnnotationRange refuses the move; dblclick must not add a key.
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
  const refusedShape = {
    ...createReviewRectangle(3, 6, 0),
    visualAnchor: [{ start: 3, end: 6, offset: 0, rate: 1 }],
  };
  preview.mockClear();
  lane = render({
    ...baseProps,
    duration: 12,
    projection: fullFast,
    shapeClips: [refusedShape],
    selectedId: refusedShape.id,
    snapTimes: [],
  });
  block = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${refusedShape.id}"]`)!;
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 1, 400);
  pointer(block, 'pointermove', 406, true);
  pointer(block, 'pointerup', 406, true);
  expect(preview).not.toHaveBeenCalled();
  pointer(block, 'pointerdown', 406);
  mouse(block, 'mousedown', 2, 406);
  pointer(block, 'pointerup', 406);
  mouse(block, 'dblclick', 2, 406);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();

  // First gesture cancelled via pointercancel before second press; dblclick must not add a key.
  lane = render(baseProps);
  block = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 1, 400);
  pointer(block, 'pointercancel', 400);
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 2, 400);
  pointer(block, 'pointerup', 400);
  mouse(block, 'dblclick', 2, 400);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();

  // Second gesture cancelled via pointercancel before dblclick; dblclick must not add a key.
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 1, 400);
  pointer(block, 'pointerup', 400);
  pointer(block, 'pointerdown', 400);
  mouse(block, 'mousedown', 2, 400);
  pointer(block, 'pointercancel', 400);
  mouse(block, 'dblclick', 2, 400);
  expect(onAddKeyAtResultTime).not.toHaveBeenCalled();
});

it('adds a sampled shape key at clicked time via ReviewShapeInspector for selected and overview scopes', async () => {
  const { ReviewShapeInspector, addReviewShapeKeyAtResultTime } =
    await import('./annotation-shape-inspector');
  const { InspectorLayout } = await import('../../ui/compact-inspector-controls/layout');
  const { editRectangleKeys } =
    await import('../../features/video/review/annotation-effects/shape');
  let shape = createReviewRectangle(1, 5, 0);
  const seek = vi.fn();
  const curveSelection = {
    read: () => null,
    subscribe: () => () => {},
    show: () => () => {},
  };
  const changeShape = vi.fn(
    (_id: string, edit: (clip: typeof shape) => typeof shape, onStaged?: () => void) => {
      const next = edit(shape);
      if (JSON.stringify(next) !== JSON.stringify(shape)) {
        shape = next;
        onStaged?.();
      }
      return Promise.resolve(true);
    }
  );
  const editor = {
    changeShape,
    curveSelection,
    pending: false,
    placementGestureActive: false,
  } as unknown as Parameters<typeof ReviewShapeInspector>[0]['editor'];
  const mountBoth = (busy = false) => {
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
            instances={[]}
            shapeClips={[shape]}
            snapshots={[]}
            duration={10}
            time={2}
            enabled
            busy={busy}
            selectedId={shape.id}
            snapTimes={[]}
            curveSelection={curveSelection}
            onAddKeyAtResultTime={(id, resultTime) =>
              addReviewShapeKeyAtResultTime(curveSelection, id, resultTime)
            }
            onEnabled={enabled}
            onSelect={select}
            onBegin={begin}
            onPreview={preview}
            onCommit={commit}
            onCancel={cancel}
          />
          <InspectorLayout>
            <ReviewInspectorPresentation value="all">
              <ReviewShapeInspector
                clip={shape}
                editor={editor}
                busy={busy}
                segments={[]}
                time={2}
                seek={seek}
              />
            </ReviewInspectorPresentation>
          </InspectorLayout>
        </ReviewTimelineResizeGuide>
      )
    );
    const lane = host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.videoReview.annotationEffectsLane"]'
    )!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
    return lane;
  };
  const selectScope = async (label: string) => {
    const trigger = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${i18n.translate('gallery.videoReview.keyframeProperty')}"]`
    )!;
    await act(async () => trigger.click());
    const option = [...document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (item) => item.textContent?.startsWith(label)
    )!;
    await act(async () => option.click());
  };
  const doubleClickAt = (lane: HTMLElement, x: number) => {
    const block = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;
    act(() => {
      block.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 1, clientX: x })
      );
      block.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0, detail: 2, clientX: x })
      );
      block.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, button: 0, detail: 2, clientX: x })
      );
    });
  };

  // In "All properties" overview with 0 keys, double-click deterministically adds the first key on opacity only.
  let lane = mountBoth();
  await selectScope(i18n.translate('gallery.videoReview.keyframeAllProperties'));
  doubleClickAt(lane, 300);
  expect(Object.keys(shape.keys ?? {})).toEqual(['opacity']);
  expect(shape.keys?.opacity?.map((k) => k.at)).toEqual([2]);
  expect(seek).toHaveBeenLastCalledWith(3);

  // With Width selected, double-click adds a sampled Width key at clicked time without touching other channels.
  shape = editRectangleKeys(shape, [
    { property: 'width', at: 0, value: 0.2 },
    { property: 'width', at: 4, value: 0.6 },
  ]);
  lane = mountBoth();
  await selectScope(i18n.translate('gallery.videoReview.annotationWidth'));
  doubleClickAt(lane, 300);
  const addedWidth = shape.keys?.width?.find((k) => Math.abs(k.at - 2) < 1e-6);
  expect(addedWidth?.value).toBeCloseTo(0.4, 5);
  expect(shape.keys?.opacity?.map((k) => k.at)).toEqual([2]);

  // Busy blocks key insertion.
  changeShape.mockClear();
  lane = mountBoth(true);
  doubleClickAt(lane, 250);
  expect(changeShape).not.toHaveBeenCalled();
});

it('reveals grouped hover-only overview markers on unselected keyed shapes with non-drag select and seek', () => {
  const shape = editRectangleKeys(createReviewRectangle(1, 5, 0), [
    { property: 'opacity', at: 0, value: 0.2 },
    { property: 'opacity', at: 2, value: 0.8 },
    { property: 'width', at: 2.0004, value: 0.4 },
    { property: 'width', at: 3.5, value: 0.6 },
  ]);
  const onSeekResult = vi.fn();
  let admit: (() => void) | undefined;
  const lane = render({
    instances: [],
    shapeClips: [shape],
    enabled: true,
    selectedId: null,
    onSeekResult,
    beforeAction: (action) => {
      admit = action;
    },
  });
  const plate = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;
  expect(plate.getAttribute('aria-pressed')).toBe('false');
  expect(plate.className).toContain('group/pill');
  expect(plate.querySelector('[data-shape-key-row]')).toBeNull();

  // Coincident times (< 1e-3) merge into one marker; distinct times remain separate.
  const markers = [...plate.querySelectorAll<HTMLButtonElement>('[data-property-key]')];
  expect(markers).toHaveLength(3);
  expect(markers.map((marker) => Number.parseFloat(marker.style.left))).toEqual([0, 50, 87.5]);
  expect(markers[1]!.getAttribute('aria-label')).toContain(
    i18n.translate('gallery.videoReview.shapeOpacity')
  );
  expect(markers[1]!.getAttribute('aria-label')).toContain(
    i18n.translate('gallery.videoReview.annotationWidth')
  );
  for (const marker of markers) {
    expect(marker.dataset['keyframeSecondary']).toBe('true');
    expect(marker.className).toContain('opacity-0');
    expect(marker.className).toContain('pointer-events-none');
    expect(marker.className).toContain('group-hover/pill:opacity-100');
    expect(marker.className).toContain('group-hover/pill:pointer-events-auto');
    expect(marker.className).toContain('group-focus-within/pill:opacity-100');
    expect(marker.className).toContain('group-focus-within/pill:pointer-events-auto');
    expect(marker.style.cursor).toBe('grab');
  }

  // Hovering the unselected plate has no selection, seek, or drag side effects.
  act(() => {
    plate.dispatchEvent(new MouseEvent('pointerenter', { bubbles: false }));
    plate.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    plate.dispatchEvent(new MouseEvent('pointerleave', { bubbles: false }));
  });
  expect(select).not.toHaveBeenCalled();
  expect(onSeekResult).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();

  // Pointer drag on an unselected overview marker does not start a plate or key timing gesture.
  pointer(markers[1]!, 'pointerdown', 300);
  pointer(markers[1]!, 'pointermove', 420);
  pointer(markers[1]!, 'pointerup', 420);
  expect(begin).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();

  // Click routes through beforeAction to select the clip and seek the mapped result time.
  act(() => markers[1]!.click());
  expect(select).not.toHaveBeenCalled();
  expect(onSeekResult).not.toHaveBeenCalled();
  act(() => admit?.());
  expect(select).toHaveBeenCalledExactlyOnceWith(shape.id);
  expect(onSeekResult).toHaveBeenCalledTimes(1);
  expect(onSeekResult.mock.calls[0]![0]).toBeCloseTo(3, 6);

  // Keyboard Enter selects and seeks the third distinct key without starting a timing gesture.
  select.mockClear();
  onSeekResult.mockClear();
  admit = undefined;
  act(() =>
    markers[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
  act(() => admit?.());
  expect(select).toHaveBeenCalledExactlyOnceWith(shape.id);
  expect(onSeekResult.mock.calls[0]![0]).toBeCloseTo(4.5, 6);
  expect(begin).not.toHaveBeenCalled();
});

it(
  'projects both source and placement live-region keys across cuts,' +
    ' skips hidden keys, and hides markers during drag',
  () => {
    const projection = createTrackProjection(10, [
      {
        id: 'cut',
        kind: 'cut',
        start: 2,
        end: 4,
        requestedStart: 2,
        requestedEnd: 4,
      },
    ]);
    const live = editRectangleKeys(
      {
        ...createReviewRectangle(1, 6, 0, true),
        visualAnchor: [{ start: 1, end: 6, offset: 0, rate: 1 }],
      },
      [
        { property: 'sourceX', at: 0.5, value: 0.2 },
        { property: 'sourceY', at: 2, value: 0.25 },
        { property: 'x', at: 4, value: 0.5 },
      ]
    );
    const onSeekResult = vi.fn();
    const lane = render({
      instances: [],
      shapeClips: [live],
      duration: 10,
      projection,
      enabled: true,
      selectedId: null,
      onSeekResult,
    });
    const plate = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${live.id}"]`)!;
    const markers = [...plate.querySelectorAll<HTMLButtonElement>('[data-property-key]')];

    // Cut [2, 4] hides sourceY at elapsed 2 (source 3s), while keeping sourceX (display 1.5s) and x (display 5s).
    expect(markers).toHaveLength(2);
    expect(Number.parseFloat(markers[0]!.style.left)).toBeCloseTo(10, 4);
    expect(Number.parseFloat(markers[1]!.style.left)).toBeCloseTo(80, 4);

    // Clicking the post-cut placement marker seeks its mapped result time (3s) and selects the clip.
    act(() => markers[1]!.click());
    expect(select).toHaveBeenCalledExactlyOnceWith(live.id);
    expect(onSeekResult).toHaveBeenCalledTimes(1);
    expect(onSeekResult.mock.calls[0]![0]).toBeCloseTo(3, 6);

    // Plate preview drag hides overview markers and Escape restores them.
    pointer(plate, 'pointerdown', 150);
    pointer(plate, 'pointermove', 250, true);
    expect(plate.querySelectorAll('[data-property-key]')).toHaveLength(0);
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    pointer(plate, 'pointerup', 250, true);
    expect(plate.querySelectorAll('[data-property-key]')).toHaveLength(2);
  }
);

it(
  'renders only PropertyKeyRow without duplicate markers when a keyed shape' +
    ' is selected with active curveSelection',
  () => {
    const shape = editRectangleKeys(createReviewRectangle(1, 5, 0), [
      { property: 'opacity', at: 0, value: 0.2 },
      { property: 'opacity', at: 2, value: 0.8 },
      { property: 'width', at: 3, value: 0.5 },
    ]);
    const curve = {
      id: shape.id,
      name: 'Opacity',
      selectedId: 'k-mid',
      points: [
        { id: 'k-start', at: 0, target: 1 },
        { id: 'k-mid', at: 2, target: 3 },
      ],
      overviewPoints: [
        { id: 'overview:width:k-w', at: 3, label: 'Width · 3.0', target: 4, activate: vi.fn() },
      ],
      seek: vi.fn(),
    };
    const lane = render({
      instances: [],
      shapeClips: [shape],
      enabled: true,
      selectedId: shape.id,
      curveSelection: {
        read: () => curve,
        subscribe: () => () => {},
        show: () => () => {},
      },
    });
    const plate = lane.querySelector<HTMLElement>(`[data-annotation-effect-id="${shape.id}"]`)!;
    expect(plate.querySelector('[data-shape-key-row]')).not.toBeNull();
    const markers = [...plate.querySelectorAll<HTMLButtonElement>('[data-property-key]')];
    expect(markers.map((marker) => marker.dataset['propertyKey'])).toEqual([
      'k-start',
      'k-mid',
      'overview:width:k-w',
    ]);
    expect(markers[0]!.dataset['focusBoundaryMark']).toBe('start');
    expect(markers[1]!.dataset['focusBoundaryMark']).toBeUndefined();
    expect(markers[1]!.dataset['reviewDraggable']).toBeUndefined();
    expect(markers[1]!.className).toContain('opacity-100');
    expect(markers[2]!.dataset['keyframeSecondary']).toBe('true');
  }
);

it(
  'keeps annotation plate range and selects on quick >6px swipes and held <6px clicks,' +
    ' respects busy cursor state, and drags after hold + 6px',
  () => {
    const busyLane = render({ busy: true });
    const busyFirst = busyLane.querySelector<HTMLDivElement>(
      '[data-annotation-effect-id="first"]'
    )!;
    expect(busyFirst.dataset['reviewDraggable']).toBeUndefined();

    const lane = render();
    const first = lane.querySelector<HTMLDivElement>('[data-annotation-effect-id="first"]')!;
    expect(first.dataset['reviewDraggable']).toBe('true');
    expect(first.style.left).toBe('10%');

    // Quick >6px swipe before hold expires stays selection without preview or commit.
    pointer(first, 'pointerdown', 200);
    pointer(first, 'pointermove', 150, false, 40);
    expect(first.style.left).toBe('10%');
    expect(first.getAttribute('data-review-dragging')).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    pointer(first, 'pointerup', 150, false, 10);
    expect(commit).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledExactlyOnceWith('first');
    expect(first.style.left).toBe('10%');

    // Held <6px click stays selection without preview or commit.
    select.mockClear();
    pointer(first, 'pointerdown', 200);
    pointer(first, 'pointermove', 195, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(first.style.left).toBe('10%');
    expect(first.getAttribute('data-review-dragging')).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    pointer(first, 'pointerup', 195);
    expect(commit).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledExactlyOnceWith('first');

    // Held >=6px drags and commits cleanly.
    pointer(first, 'pointerdown', 200);
    pointer(first, 'pointermove', 194, true, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(first.getAttribute('data-review-dragging')).toBe('true');
    expect(preview).toHaveBeenCalled();
    pointer(first, 'pointerup', 194, true);
    expect(commit).toHaveBeenCalledTimes(1);
  }
);

it(
  'drags and commits a selected interior shape key on a 0.5x slowed span while preserving' +
    ' true endpoint boundaries and unprojectable interior markers',
  () => {
    const speed: ReviewEdit = {
      id: 'slow',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 0.5,
      audio: 'speed',
    };
    const projection = createTrackProjection(8, [speed]);
    const shape = {
      ...createReviewRectangle(2, 6, 0),
      visualAnchor: [{ start: 2, end: 4, offset: 0, rate: 0.5 }],
    };
    const commitKey = vi.fn();
    const seekCurve = vi.fn();
    const curve = {
      id: shape.id,
      name: 'Opacity',
      selectedId: 'k-interior',
      points: [
        { id: 'k-start', at: 0, target: 2 },
        { id: 'k-locked', at: 1, target: 3 },
        {
          id: 'k-interior',
          at: 3,
          target: 5,
          project: (target: number) =>
            target > 2 && target < 6
              ? {
                  at: target - 2,
                  commit: (onSettled?: (resultTime: number | null) => void) => {
                    commitKey(target);
                    onSettled?.(target);
                  },
                }
              : null,
        },
        { id: 'k-end', at: 4, target: 6 - 1e-8 },
      ],
      seek: seekCurve,
    };
    const lane = render({
      instances: [],
      shapeClips: [shape],
      duration: 8,
      projection,
      enabled: true,
      selectedId: shape.id,
      curveSelection: {
        read: () => curve,
        subscribe: () => () => {},
        show: () => () => {},
      },
    });
    const row = lane.querySelector<HTMLDivElement>('[data-shape-key-row]')!;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 200, 32));
    const startBtn = row.querySelector<HTMLButtonElement>('[data-property-key="k-start"]')!;
    const lockedBtn = row.querySelector<HTMLButtonElement>('[data-property-key="k-locked"]')!;
    const interiorBtn = row.querySelector<HTMLButtonElement>('[data-property-key="k-interior"]')!;
    const endBtn = row.querySelector<HTMLButtonElement>('[data-property-key="k-end"]')!;

    // Authored duration is 4s while displayed width is 2s: at=3s must stay an interior draggable key.
    expect(startBtn.dataset['focusBoundaryMark']).toBe('start');
    expect(startBtn.style.cursor).toBe('grab');
    expect(startBtn.className.split(/\s+/)).toContain('z-30');

    expect(lockedBtn.dataset['focusBoundaryMark']).toBeUndefined();
    expect(lockedBtn.style.cursor).toBe('grab');
    expect(lockedBtn.className.split(/\s+/)).toContain('z-20');

    expect(interiorBtn.dataset['focusBoundaryMark']).toBeUndefined();
    expect(interiorBtn.style.cursor).toBe('grab');
    expect(interiorBtn.className.split(/\s+/)).toContain('z-20');
    expect(Number.parseFloat(interiorBtn.style.left)).toBeCloseTo(75, 4);

    expect(endBtn.dataset['focusBoundaryMark']).toBe('end');
    expect(endBtn.style.cursor).toBe('grab');
    expect(endBtn.className.split(/\s+/)).toContain('z-30');

    const attachCapture = (button: HTMLButtonElement) => {
      let captured = false;
      const setPointerCapture = vi.fn(() => {
        captured = true;
      });
      Object.assign(button, {
        setPointerCapture,
        hasPointerCapture: () => captured,
        releasePointerCapture: vi.fn(() => {
          captured = false;
        }),
      });
      return setPointerCapture;
    };
    const startCapture = attachCapture(startBtn);
    const lockedCapture = attachCapture(lockedBtn);
    const interiorCapture = attachCapture(interiorBtn);
    const endCapture = attachCapture(endBtn);

    // True endpoints and unprojectable interior keys remain non-draggable.
    for (const [button, capture] of [
      [startBtn, startCapture],
      [lockedBtn, lockedCapture],
      [endBtn, endCapture],
    ] as const) {
      pointer(button, 'pointerdown', 250);
      pointer(button, 'pointermove', 300, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
      pointer(button, 'pointerup', 300);
      expect(capture).not.toHaveBeenCalled();
    }
    expect(commitKey).not.toHaveBeenCalled();

    // Held >=120ms + move on the interior key at 3s drags and commits on release.
    pointer(interiorBtn, 'pointerdown', 350);
    expect(interiorCapture).toHaveBeenCalledOnce();
    pointer(interiorBtn, 'pointermove', 300, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(interiorBtn.style.cursor).toBe('grabbing');
    expect(interiorBtn.getAttribute('aria-label')).toBe('Opacity · 0:02.000');
    expect(commitKey).not.toHaveBeenCalled();
    pointer(interiorBtn, 'pointerup', 300);
    expect(interiorBtn.style.cursor).toBe('grab');
    expect(commitKey).toHaveBeenCalledTimes(1);
    expect(commitKey.mock.calls[0]![0]).toBeCloseTo(4, 6);

    // Trailing click after drag is suppressed and does not seek.
    act(() => interiorBtn.click());
    expect(seekCurve).not.toHaveBeenCalled();
  }
);

it(
  'snaps only the active edge on resize without phantom start-edge highlight' +
    ' and respects Alt and global magnet toggle',
  () => {
    const projection = createTrackProjection(10, []);
    const mount = (magnetEnabled: boolean) => {
      act(() =>
        root.render(
          <ReviewTimelineResizeGuide
            hover={null}
            viewport={{ current: null }}
            gutter={0}
            width={1000}
            duration={10}
          >
            <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
              <div data-ui="gallery.videoReview.timePlane">
                <div
                  data-test-magnet="at-start"
                  data-review-snap-domain="display"
                  data-review-snap-start="1"
                  data-review-snap-end="1"
                />
                <div
                  data-test-magnet="at-end"
                  data-review-snap-domain="display"
                  data-review-snap-start="6"
                  data-review-snap-end="6"
                />
                <ReviewAnnotationEffectsTrack
                  instances={[item('first', 1, 4)]}
                  snapshots={[]}
                  duration={10}
                  time={0}
                  enabled={true}
                  busy={false}
                  projection={projection}
                  selectedId="first"
                  snapTimes={[]}
                  onEnabled={enabled}
                  onSelect={select}
                  onBegin={begin}
                  onPreview={preview}
                  onCommit={commit}
                  onCancel={cancel}
                />
              </div>
            </ReviewTimelineMagnets>
          </ReviewTimelineResizeGuide>
        )
      );
      const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
      const lane = host.querySelector<HTMLDivElement>(
        '[data-ui="gallery.videoReview.annotationEffectsLane"]'
      )!;
      const atStart = host.querySelector<HTMLElement>('[data-test-magnet="at-start"]')!;
      const atEnd = host.querySelector<HTMLElement>('[data-test-magnet="at-end"]')!;
      const block = lane.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 100));
      vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 10, 300, 24));
      vi.spyOn(atStart, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 10, 4, 24));
      vi.spyOn(atEnd, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 10, 4, 24));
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
      return { atStart, atEnd, block };
    };

    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let mounted = mount(true);
      const endEdge = mounted.block.querySelector('[data-annotation-effect-edge="end"]')!;
      // Drag end edge within 4px of 6s while start edge is already touching 1s (distance 0).
      pointer(endEdge, 'pointerdown', 400);
      pointer(mounted.block, 'pointermove', 596);
      settle();
      expect(mounted.atStart.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(mounted.atEnd.dataset['reviewMagnetEdge']).toBe('point');
      expect(preview.mock.lastCall?.[0]).toMatchObject({ start: 1, end: 6 });

      // Alt bypasses snapping and clears highlight.
      pointer(mounted.block, 'pointermove', 596, true);
      expect(mounted.atStart.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(mounted.atEnd.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(preview.mock.lastCall?.[0].end).toBeCloseTo(5.96, 4);
      pointer(mounted.block, 'pointerup', 596, true);

      // Global magnet toggle off disables snapping and highlighting.
      preview.mockClear();
      mounted = mount(false);
      pointer(
        mounted.block.querySelector('[data-annotation-effect-edge="end"]')!,
        'pointerdown',
        400
      );
      pointer(mounted.block, 'pointermove', 596);
      settle();
      expect(mounted.atStart.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(mounted.atEnd.dataset['reviewMagnetEdge']).toBeUndefined();
      expect(preview.mock.lastCall?.[0].end).toBeCloseTo(5.96, 4);
      pointer(mounted.block, 'pointerup', 596);
    } finally {
      vi.useRealTimers();
    }
  }
);

it(
  'snaps draggable interior shape property keys via canonical display projection' +
    ' while respecting Alt and global toggle',
  () => {
    const speed: ReviewEdit = {
      id: 'slow',
      kind: 'speed',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
      rate: 0.5,
      audio: 'speed',
    };
    const projection = createTrackProjection(8, [speed]);
    const shape = {
      ...createReviewRectangle(2, 6, 0),
      visualAnchor: [{ start: 2, end: 4, offset: 0, rate: 0.5 }],
    };
    const commitKey = vi.fn();
    const curve = {
      id: shape.id,
      name: 'Opacity',
      selectedId: 'k-interior',
      points: [
        { id: 'k-start', at: 0, target: 2 },
        {
          id: 'k-interior',
          at: 3,
          target: 5,
          project: (target: number) =>
            target > 2 && target < 6
              ? {
                  at: target - 2,
                  commit: (onSettled?: (resultTime: number | null) => void) => {
                    commitKey(target);
                    onSettled?.(target);
                  },
                }
              : null,
        },
        { id: 'k-end', at: 4, target: 6 - 1e-8 },
      ],
      seek: vi.fn(),
    };

    const mount = (magnetEnabled: boolean) => {
      act(() =>
        root.render(
          <ReviewTimelineResizeGuide
            hover={null}
            viewport={{ current: null }}
            gutter={0}
            width={800}
            duration={8}
          >
            <ReviewTimelineMagnets display={projection.display} enabled={magnetEnabled}>
              <div data-ui="gallery.videoReview.timePlane">
                <div
                  data-test-magnet="key-target"
                  data-review-snap-domain="display"
                  data-review-snap-start="3"
                  data-review-snap-end="3"
                />
                <ReviewAnnotationEffectsTrack
                  instances={[]}
                  shapeClips={[shape]}
                  snapshots={[]}
                  duration={8}
                  time={0}
                  enabled={true}
                  busy={false}
                  projection={projection}
                  selectedId={shape.id}
                  snapTimes={[]}
                  curveSelection={{
                    read: () => curve,
                    subscribe: () => () => {},
                    show: () => () => {},
                  }}
                  onEnabled={enabled}
                  onSelect={select}
                  onBegin={begin}
                  onPreview={preview}
                  onCommit={commit}
                  onCancel={cancel}
                />
              </div>
            </ReviewTimelineMagnets>
          </ReviewTimelineResizeGuide>
        )
      );
      const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
      const lane = host.querySelector<HTMLDivElement>(
        '[data-ui="gallery.videoReview.annotationEffectsLane"]'
      )!;
      const row = lane.querySelector<HTMLDivElement>('[data-shape-key-row]')!;
      const keyTarget = host.querySelector<HTMLElement>('[data-test-magnet="key-target"]')!;
      const interiorBtn = row.querySelector<HTMLButtonElement>('[data-property-key="k-interior"]')!;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 100));
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 100));
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 200, 32));
      vi.spyOn(keyTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 10, 4, 24));
      let captured = false;
      Object.assign(interiorBtn, {
        setPointerCapture: () => {
          captured = true;
        },
        hasPointerCapture: () => captured,
        releasePointerCapture: () => {
          captured = false;
        },
      });
      return { keyTarget, interiorBtn };
    };

    const settle = () =>
      act(() => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Drag within 4px of display 3.0s (result 4.0s under 0.5x speed): snaps and highlights.
      let mounted = mount(true);
      pointer(mounted.interiorBtn, 'pointerdown', 350);
      pointer(mounted.interiorBtn, 'pointermove', 304, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
      settle();
      expect(mounted.keyTarget.dataset['reviewMagnetEdge']).toBe('point');
      pointer(mounted.interiorBtn, 'pointerup', 304);
      expect(commitKey).toHaveBeenCalledTimes(1);
      expect(commitKey.mock.calls[0]![0]).toBeCloseTo(4, 6);
      expect(mounted.keyTarget.dataset['reviewMagnetEdge']).toBeUndefined();

      // Alt bypasses snapping and leaves highlight cleared.
      commitKey.mockClear();
      pointer(mounted.interiorBtn, 'pointerdown', 350, true);
      pointer(mounted.interiorBtn, 'pointermove', 304, true, REVIEW_TIMELINE_DRAG_HOLD_MS);
      expect(mounted.keyTarget.dataset['reviewMagnetEdge']).toBeUndefined();
      pointer(mounted.interiorBtn, 'pointerup', 304, true);
      expect(commitKey).toHaveBeenCalledTimes(1);
      expect(commitKey.mock.calls[0]![0]).toBeCloseTo(4.08, 4);

      // Global magnet toggle off disables snapping and highlighting.
      commitKey.mockClear();
      mounted = mount(false);
      pointer(mounted.interiorBtn, 'pointerdown', 350);
      pointer(mounted.interiorBtn, 'pointermove', 304, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
      settle();
      expect(mounted.keyTarget.dataset['reviewMagnetEdge']).toBeUndefined();
      pointer(mounted.interiorBtn, 'pointerup', 304);
      expect(commitKey).toHaveBeenCalledTimes(1);
      expect(commitKey.mock.calls[0]![0]).toBeCloseTo(4.08, 4);
    } finally {
      vi.useRealTimers();
    }
  }
);

it('holds the repacked row at release until an effect move is refused', async () => {
  let refuse!: (value: boolean) => void;
  const lane = render({
    onCommit: () =>
      new Promise<boolean>((resolve) => {
        refuse = resolve;
      }),
  });
  const first = lane.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
  const second = lane.querySelector<HTMLElement>('[data-annotation-effect-id="second"]')!;
  pointer(first, 'pointerdown', 100);
  pointer(first, 'pointermove', 500);
  pointer(first, 'pointerup', 600, true);
  expect(first.style.left).toBe('60%');
  expect(second.dataset['annotationEffectRow']).toBe('0');
  await act(async () => refuse(false));
  expect(first.style.left).toBe('10%');
  expect(second.dataset['annotationEffectRow']).toBe('1');
});

it('restores a released shape when admission is refused and accepts the next gesture', () => {
  let refuse!: () => void;
  const shape = createReviewRectangle(1, 4, 0);
  const lane = render({
    instances: [],
    shapeClips: [shape],
    beforeAction: (action, reject) => {
      if (!refuse) refuse = reject!;
      else action();
    },
  });
  const plate = lane.querySelector<HTMLElement>('[data-annotation-effect-id]')!;
  pointer(plate, 'pointerdown', 100);
  pointer(plate, 'pointermove', 300, true);
  pointer(plate, 'pointerup', 300, true);
  expect(plate.style.left).toBe('30%');
  act(() => refuse());
  expect(plate.style.left).toBe('10%');
  expect(commit).not.toHaveBeenCalled();
  pointer(plate, 'pointerdown', 100);
  pointer(plate, 'pointermove', 200, true);
  pointer(plate, 'pointerup', 200, true);
  expect(commit).toHaveBeenCalledOnce();
});

it('labels a group on both independent timeline clips without combining their ranges', () => {
  const group = {
    id: 'pair',
    name: 'Heading',
    members: ['first', 'second'],
    x: 0.4,
    y: 0.4,
    width: 0.3,
    height: 0.2,
    scale: 1,
    rotation: 0,
  };
  const selection = { ids: group.members };
  const lane = render({
    enabled: true,
    graphicGroups: [group],
    layout: { read: () => selection, subscribe: () => () => {} },
  });
  const blocks = [...lane.querySelectorAll('[data-graphic-group="pair"]')];
  expect(blocks).toHaveLength(2);
  for (const block of blocks) {
    expect(block.getAttribute('aria-label')).toContain('Heading');
    expect(block.getAttribute('aria-pressed')).toBe('true');
  }
  expect(blocks.map((block) => block.getAttribute('data-review-snap-start'))).toEqual(['1', '2']);
  expect(blocks.map((block) => block.getAttribute('data-review-snap-end'))).toEqual(['4', '3']);
});
