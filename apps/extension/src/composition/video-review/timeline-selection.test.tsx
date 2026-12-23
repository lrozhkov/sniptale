// @vitest-environment jsdom
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { act, memo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewCommentMarkers } from './timeline-comment-markers';
import { ReviewSourceLane } from './timeline-selection';
import type { ReviewAnchor, ReviewEdit } from '../../features/video/review/types';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import {
  anchorReviewVisualDisplay,
  anchorReviewVisualSource,
} from '../../features/video/review/visual-anchor';
import type { QuickEditSourceStyle } from '../../features/video/review/advanced/types';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let root: Root;
let host: HTMLDivElement;
let now = 1000;

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderLane(args: {
  beforeAction?: Parameters<typeof ReviewSourceLane>[0]['beforeAction'];
  edits: ReviewEdit[];
  onEdit?: (edit: ReviewEdit) => void;
  onChangeEdit: (edit: ReviewEdit, range: ReviewAnchor) => void;
  time: number;
  selection: ReviewAnchor;
  boundaries?: number[];
  snapTimes?: number[];
  snapToKeyframes?: boolean;
  plane?: { left: number; width: number };
}) {
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          beforeAction={args.beforeAction}
          duration={10}
          time={args.time}
          selection={args.selection}
          annotations={[]}
          edits={args.edits}
          snapTimes={args.snapTimes}
          boundaries={args.boundaries ?? [0, 2, 4, 6, 8, 10]}
          {...(args.snapToKeyframes ? { snapToKeyframes: true } : {})}
          onEdit={args.onEdit ?? vi.fn()}
          onChangeEdit={args.onChangeEdit}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(args.plane?.left ?? 0, 0, args.plane?.width ?? 1000, 48)
  );
  const button = lane.querySelector<HTMLButtonElement>('button')!;
  const block = button.parentElement!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const event = async (target: Element, kind: string, x: number, extra: PointerInit = {}) =>
    act(async () => {
      const { elapsedMs, ...rest } = extra;
      if (elapsedMs !== undefined) now += elapsedMs;
      else if (kind === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, ...rest }));
    });
  return {
    block,
    start: block.querySelector('[data-edge="start"]')!,
    end: block.querySelector('[data-edge="end"]')!,
    event,
  };
}

type PointerInit = { altKey?: boolean; elapsedMs?: number };

const cut = (start: number, end: number): Extract<ReviewEdit, { kind: 'cut' }> => ({
  id: 'cut',
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});

it('moves and resizes edit blocks once per gesture, cancelling transient geometry safely', async () => {
  const change = vi.fn();
  const edit = cut(2, 4);
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
  });
  const { block } = lane;
  const event = async (target: Element, kind: string, x: number, button = 0) =>
    act(async () => {
      if (kind === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x, button }));
    });
  await event(block, 'pointerdown', 200);
  await event(block, 'pointermove', 400);
  expect(block.style.left).toBe('40%');
  expect(change).not.toHaveBeenCalled();
  await event(block, 'pointerup', 400);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 4, end: 6 });
  expect(change).toHaveBeenCalledOnce();
  await event(lane.start, 'pointerdown', 200);
  await event(block, 'pointermove', 0);
  await event(block, 'pointerup', 0);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 0, end: 4 });
  await event(lane.end, 'pointerdown', 400);
  await event(block, 'pointermove', 605);
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(60% - 0.5px)');
  await event(block, 'pointerup', 605);
  expect(host.querySelector('[data-resizing]')).toBeNull();
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6 });
  change.mockClear();
  await event(block, 'pointerdown', 200);
  await event(block, 'pointermove', 600);
  await event(block, 'pointercancel', 600);
  await event(block, 'pointerup', 600);
  expect(change).not.toHaveBeenCalled();
  expect(block.style.left).toBe('20%');
  for (const target of [block, lane.start, lane.end]) {
    vi.mocked(block.releasePointerCapture).mockClear();
    const destination = target === lane.start ? 0 : 400;
    await event(target, 'pointerdown', 200);
    await event(block, 'pointermove', destination);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(block.style.left).toBe('20%');
    expect(block.style.width).toBe('20%');
    expect(block.releasePointerCapture).toHaveBeenCalled();
    await event(block, 'pointerup', destination);
    expect(change).not.toHaveBeenCalled();
  }
  await event(block, 'pointerdown', 200, 2);
  await event(block, 'pointermove', 500);
  await event(block, 'pointerup', 500);
  expect(change).not.toHaveBeenCalled();
  await act(async () =>
    lane.end.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6 });
  await act(async () =>
    lane.start.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }))
  );
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 0, end: 4 });
});

it('snaps boundary drags to candidates inside the pixel threshold with a Alt bypass', async () => {
  const change = vi.fn();
  const edit = cut(2, 4);
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 6,
    selection: { kind: 'point', time: 6 },
  });
  // Trim end edge: 605px is 5px from the 6s boundary (8px threshold) and snaps only that edge.
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 605);
  expect(lane.block.style.left).toBe('20%');
  expect(change).not.toHaveBeenCalled();
  await lane.event(lane.block, 'pointerup', 605);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6 });
  // Beyond the threshold the magnet releases and the edge follows the pointer.
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 650);
  await lane.event(lane.block, 'pointerup', 650);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6.5 });
  // Trim start edge: the untouched end edge never snaps.
  await lane.event(lane.start, 'pointerdown', 200);
  await lane.event(lane.block, 'pointermove', 230);
  await lane.event(lane.block, 'pointerup', 230);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2.3, end: 4 });
  // Shift temporarily disables the magnet.
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 605, { altKey: true });
  await lane.event(lane.block, 'pointerup', 605, { altKey: true });
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6.05 });
});

it('keeps a whole source edit at its original width when only one edge meets a magnet', async () => {
  const change = vi.fn();
  const edit = cut(2, 4);
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 5,
    selection: { kind: 'point', time: 5 },
  });
  await lane.event(lane.block, 'pointerdown', 200);
  await lane.event(lane.block, 'pointermove', 305);
  expect(lane.block.style.left).toBe('30%');
  expect(lane.block.style.width).toBe('20%');
  await lane.event(lane.block, 'pointerup', 305);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 3, end: 5 });

  await lane.event(lane.block, 'pointerdown', 200);
  await lane.event(lane.block, 'pointermove', 305, { altKey: true });
  expect(parseFloat(lane.block.style.width)).toBeCloseTo(20);
  await lane.event(lane.block, 'pointerup', 305, { altKey: true });
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 3.05, end: 5.05 });
});

it('keeps a basic edit in place when the target keyframe has no equal-length partner', async () => {
  const change = vi.fn();
  const edit = cut(0, 2);
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
    boundaries: [0, 2, 4, 7, 9, 10],
    snapToKeyframes: true,
  });
  await lane.event(lane.block, 'pointerdown', 0);
  await lane.event(lane.block, 'pointermove', 400);
  expect(lane.block.style.left).toBe('0%');
  expect(lane.block.style.width).toBe('20%');
  await lane.event(lane.block, 'pointerup', 400);
  expect(change).not.toHaveBeenCalled();
  await lane.event(lane.block, 'pointerdown', 0);
  await lane.event(lane.block, 'pointermove', 700);
  expect(lane.block.style.left).toBe('70%');
  expect(lane.block.style.width).toBe('20%');
  await lane.event(lane.block, 'pointerup', 700);
  expect(change).toHaveBeenCalledWith(edit, { kind: 'range', start: 7, end: 9 });
});

it.each([
  { left: 0, width: 500, travel: 124.5 },
  { left: -240, width: 1500, travel: 373.5 },
])('moves a speed block near the track end at width $width and scroll $left', async (plane) => {
  const change = vi.fn();
  const edit: ReviewEdit = {
    ...cut(5.5, 7.5),
    kind: 'speed',
    rate: 2,
    audio: 'speed',
  };
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
    boundaries: [8.01, 9.95],
    plane,
  });
  await lane.event(lane.block, 'pointerdown', 0);
  await lane.event(lane.block, 'pointermove', plane.travel);
  expect(Number.parseFloat(lane.block.style.width)).toBeCloseTo(20);
  expect(Number.parseFloat(lane.block.style.left)).toBeCloseTo(79.5);
  await lane.event(lane.block, 'pointerup', plane.travel);
  const committed = change.mock.calls[0]?.[1] as ReviewAnchor;
  expect(committed.kind).toBe('range');
  if (committed.kind === 'range') {
    expect(committed.start).toBeCloseTo(7.95);
    expect(committed.end).toBeCloseTo(9.95);
    expect(committed.end - committed.start).toBeCloseTo(2);
  }
  renderLane({
    edits: [{ ...edit, start: 7.95, end: 9.95 }],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
    plane,
  });
  expect(
    Number.parseFloat(
      host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!.style.width
    )
  ).toBeCloseTo(20);
});

it('keeps resize geometry while a deferred commit is pending and restores it on rejection', async () => {
  let settle!: () => void;
  const pending = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const lane = renderLane({
    edits: [cut(2, 4)],
    time: 0,
    selection: { kind: 'point', time: 0 },
    onChangeEdit: () => pending,
  });
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 600, { altKey: true });
  expect(lane.block.style.width).toBe('40%');
  await lane.event(lane.block, 'pointerup', 600, { altKey: true });
  expect(lane.block.style.width).toBe('40%');
  await act(async () => settle());
  expect(lane.block.style.width).toBe('20%');
});

it('retains the complete edit drag until new-note admission finishes', async () => {
  let admit!: () => void;
  const change = vi.fn();
  const edit = cut(2, 4);
  const lane = renderLane({
    edits: [edit],
    time: 0,
    selection: { kind: 'point', time: 0 },
    onChangeEdit: change,
    beforeAction: (action) => {
      admit = action;
    },
  });
  await lane.event(lane.block, 'pointerdown', 200);
  await lane.event(lane.block, 'pointermove', 400);
  await lane.event(lane.block, 'pointerup', 400);
  expect(change).not.toHaveBeenCalled();
  await act(async () => admit());
  expect(change).toHaveBeenCalledExactlyOnceWith(edit, { kind: 'range', start: 4, end: 6 });
});

it('keeps compact range notes above source content without changing authored anchors', async () => {
  const note = {
    id: 'interval-note',
    text: 'A long note '.repeat(100),
    anchor: { kind: 'range' as const, start: 2, end: 6 },
  };
  const onComment = vi.fn();
  await act(async () =>
    root.render(<ReviewCommentMarkers duration={10} annotations={[note]} onComment={onComment} />)
  );
  const marker = host.querySelector<HTMLButtonElement>('button')!;
  expect(Number.parseFloat(marker.style.top) + 16).toBeLessThanOrEqual(0);
  expect(marker.className).toContain('review-task-marker');
  expect(marker.dataset['markerKind']).toBe('range');
  expect(marker.style.left).toBe('20%');
  expect(marker.style.width).toBe('40%');
  expect(marker.title).toBe(note.text.trim());
  await act(async () => marker.click());
  expect(onComment).toHaveBeenCalledExactlyOnceWith(note);
  expect(note.anchor).toEqual({ kind: 'range', start: 2, end: 6 });
});

it.each(['start', 'end', 'move'] as const)(
  'does not snap source %s gestures to their own old edges',
  async (edge) => {
    const change = vi.fn();
    const edit = cut(2, 4);
    const lane = renderLane({
      edits: [edit],
      onChangeEdit: change,
      time: 9,
      selection: { kind: 'point', time: 9 },
      boundaries: [],
    });
    const at = edge === 'end' ? 400 : 200;
    await lane.event(edge === 'move' ? lane.block : lane[edge], 'pointerdown', at);
    await lane.event(lane.block, 'pointermove', at + 6);
    await lane.event(lane.block, 'pointerup', at + 6);
    expect(change).toHaveBeenLastCalledWith(edit, {
      kind: 'range',
      start: expect.closeTo(edge === 'end' ? 2 : 2.06, 6),
      end: expect.closeTo(edge === 'start' ? 4 : 4.06, 6),
    });
  }
);

it.each(['playhead', 'neighbor'] as const)(
  'retains a source %s target coinciding with its old edge',
  async (target) => {
    const change = vi.fn();
    const edit = cut(2, 4);
    const lane = renderLane({
      edits: target === 'neighbor' ? [edit, { ...cut(1, 2), id: 'neighbor' }] : [edit],
      onChangeEdit: change,
      time: target === 'playhead' ? 2 : 9,
      selection: { kind: 'point', time: 9 },
      boundaries: [],
    });
    await lane.event(lane.block, 'pointerdown', 200);
    await lane.event(lane.block, 'pointermove', 206);
    expect(lane.block.getAttribute('data-review-dragging')).toBe('true');
    expect(lane.block.style.left).toBe('20%');
    expect(lane.block.style.width).toBe('20%');
    await lane.event(lane.block, 'pointerup', 206);
    expect(change).not.toHaveBeenCalled();
  }
);

it('snaps both source edges to disposable range boundaries and retains Alt bypass', async () => {
  const change = vi.fn();
  const edit = cut(2, 4);
  const lane = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
    boundaries: [0, 10],
    snapTimes: [1.5, 6.5],
  });
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 655);
  await lane.event(lane.block, 'pointerup', 655);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6.5 });
  await lane.event(lane.start, 'pointerdown', 200);
  await lane.event(lane.block, 'pointermove', 145);
  await lane.event(lane.block, 'pointerup', 145);
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 1.5, end: 4 });
  await lane.event(lane.end, 'pointerdown', 400);
  await lane.event(lane.block, 'pointermove', 655, { altKey: true });
  await lane.event(lane.block, 'pointerup', 655, { altKey: true });
  expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 6.55 });
});

it('drags a standalone transition split independently of its trim edges and cancels a draft', async () => {
  const edit: ReviewEdit = {
    id: 'join',
    kind: 'transition',
    start: 2,
    split: 3,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
    effect: { type: 'dissolve' },
  };
  const onChangeEdit = vi.fn();
  const { block, event, end } = renderLane({
    edits: [edit],
    onChangeEdit,
    time: 0,
    selection: { kind: 'point', time: 0 },
    snapToKeyframes: true,
  });
  const split = block.querySelector('[role="slider"]')!;
  await event(split, 'pointerdown', 300);
  await event(block, 'pointermove', 350);
  expect(split.getAttribute('aria-valuenow')).toBe('3.5');
  expect(block.style.width).toBe('30%');
  await event(block, 'pointercancel', 350);
  expect(split.getAttribute('aria-valuenow')).toBe('3');
  expect(onChangeEdit).not.toHaveBeenCalled();
  await event(split, 'pointerdown', 300);
  await event(block, 'pointermove', 375);
  await event(block, 'pointerup', 375);
  expect(onChangeEdit).toHaveBeenLastCalledWith(edit, { kind: 'point', time: 3.75 });
  await event(end, 'pointerdown', 500);
  await event(block, 'pointermove', 525, { altKey: true });
  await event(block, 'pointerup', 525, { altKey: true });
  expect(onChangeEdit).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 2, end: 5.25 });
});

it('restores the split display when the pointer releases before command admission', async () => {
  const edit: ReviewEdit = {
    id: 'join',
    kind: 'transition',
    start: 2,
    split: 3,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
    effect: { type: 'dissolve' },
  };
  const onChangeEdit = vi.fn();
  const beforeAction = vi.fn();
  const { block, event } = renderLane({
    edits: [edit],
    beforeAction,
    onChangeEdit,
    time: 0,
    selection: { kind: 'point', time: 0 },
  });
  const split = block.querySelector('[role="slider"]')!;
  await event(split, 'pointerdown', 300);
  await event(block, 'pointermove', 375);
  expect(split.getAttribute('aria-valuenow')).toBe('3.75');
  await event(block, 'pointerup', 375);
  expect(split.getAttribute('aria-valuenow')).toBe('3');
  expect(onChangeEdit).not.toHaveBeenCalled();
});

it('keeps the released split at its pending position and restores it on refusal', async () => {
  const edit: ReviewEdit = {
    id: 'join',
    kind: 'transition',
    start: 2,
    split: 3,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
    effect: { type: 'dissolve' },
  };
  let finish!: () => void;
  const write = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const change = vi.fn().mockReturnValueOnce(write);
  const { block, event } = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
  });
  const split = block.querySelector('[role="slider"]')!;
  await event(split, 'pointerdown', 300);
  await event(block, 'pointermove', 375);
  await event(block, 'pointerup', 375);
  expect(split.getAttribute('aria-valuenow')).toBe('3.75');
  expect(block.getAttribute('data-drag-edge')).toBe('split');
  await act(async () => finish());
  expect(split.getAttribute('aria-valuenow')).toBe('3');
  await event(split, 'pointerdown', 300);
  await event(block, 'pointermove', 350);
  await event(block, 'pointerup', 350);
  expect(change).toHaveBeenCalledTimes(2);
});

it('moves a transition block and its displayed split together in keyframe editing mode', async () => {
  const edit: ReviewEdit = {
    id: 'move-join',
    kind: 'transition',
    start: 2,
    split: 2.75,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    effect: { type: 'dissolve' },
  };
  const change = vi.fn();
  const { block, event } = renderLane({
    edits: [edit],
    onChangeEdit: change,
    time: 0,
    selection: { kind: 'point', time: 0 },
    snapToKeyframes: true,
  });
  await event(block, 'pointerdown', 270);
  await event(block, 'pointermove', 405, { altKey: true });
  expect(block.querySelector('[role="slider"]')?.getAttribute('aria-valuenow')).toBe('4.1');
  await event(block, 'pointerup', 405, { altKey: true });
  expect(change).toHaveBeenCalledWith(edit, {
    kind: 'range',
    start: expect.closeTo(3.35),
    end: expect.closeTo(5.35),
  });
});

it.each([
  [4, 'h-[60px]', 'top-1'],
  [3.5, 'h-[88px]', 'top-[60px]'],
])('reuses freed overlap rows when speed starts at %s', (start, height, speedRow) => {
  const transition: ReviewEdit = {
    id: 'join',
    kind: 'transition',
    start: 3,
    split: 5,
    end: 8,
    requestedStart: 3,
    requestedEnd: 8,
    effect: { type: 'dissolve' },
  };
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start,
    end: 7,
    requestedStart: start,
    requestedEnd: 7,
    rate: 2,
    audio: 'speed',
  };
  renderLane({
    edits: [cut(2, 4), transition, speed],
    onChangeEdit: vi.fn(),
    time: 0,
    selection: { kind: 'point', time: 0 },
  });
  const lane = host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!;
  expect(lane.classList.contains(height)).toBe(true);
  expect(
    lane.querySelector('[data-review-removal-key="edit:join"]')?.classList.contains('top-8')
  ).toBe(true);
  expect(
    lane.querySelector('[data-review-removal-key="edit:speed"]')?.classList.contains(speedRow)
  ).toBe(true);
});

it('retains the snap guide when a moved end is rounded to an adjacent float', async () => {
  const edit = cut(0, 0.118);
  const { block, event } = renderLane({
    edits: [edit],
    onChangeEdit: vi.fn(),
    time: 0,
    snapTimes: [1.118],
    selection: { kind: 'point', time: 0 },
  });
  await event(block, 'pointerdown', 5);
  await event(block, 'pointermove', 105);
  const guide = block.parentElement!.querySelector<HTMLElement>('.z-20');
  expect(Number.parseFloat(guide?.style.left ?? '')).toBeCloseTo(11.18);
  await event(block, 'pointercancel', 105);
});

it('leaves each overlapping transition selectable when the lane needs five rows', () => {
  const edits: ReviewEdit[] = Array.from({ length: 5 }, (_, index) => ({
    id: `join-${index}`,
    kind: 'transition',
    start: 3,
    split: 4,
    end: 5,
    requestedStart: 3,
    requestedEnd: 5,
    effect: { type: 'dissolve' },
  }));
  renderLane({ edits, onChangeEdit: vi.fn(), time: 0, selection: { kind: 'point', time: 0 } });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  const fifth = lane.querySelector<HTMLElement>('[data-review-removal-key="edit:join-4"]')!;
  expect(lane.style.height).toBe('144px');
  expect(fifth.style.top).toBe('116px');
  expect(fifth.querySelector('button')?.disabled).toBe(false);
});

it('packs source edits and styles together with typed keys, clamps peer collisions, and cancels safely', async () => {
  const base = createQuickEditAdvancedContent();
  const edits: ReviewEdit[] = [
    {
      id: 'shared',
      kind: 'cut',
      start: 2,
      end: 4,
      requestedStart: 2,
      requestedEnd: 4,
    },
  ];
  const display = createReviewDisplayMap(10, edits);
  const styleA: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'shared',
    placement: anchorReviewVisualDisplay({ start: 2, end: 4 }, display),
    appearance: base,
  })!;
  const styleB: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'peer',
    placement: anchorReviewVisualDisplay({ start: 6, end: 8 }, display),
    appearance: base,
  })!;
  const onSelectSourceStyle = vi.fn();
  const onChangeSourceStyle = vi.fn(() => true);
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={edits}
          sourceStyles={[styleA, styleB]}
          sourceDisplay={display}
          selectedSourceStyleId="shared"
          onSelectSourceStyle={onSelectSourceStyle}
          onChangeSourceStyle={onChangeSourceStyle}
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 60));
  expect(lane.classList.contains('h-[60px]')).toBe(true);
  const editBlock = lane.querySelector<HTMLElement>('[data-review-removal-key="edit:shared"]')!;
  const styleBlock = lane.querySelector<HTMLElement>(
    '[data-review-removal-key="source-style:shared"]'
  )!;
  const peerBlock = lane.querySelector<HTMLElement>(
    '[data-review-removal-key="source-style:peer"]'
  )!;
  expect(editBlock.classList.contains('top-1')).toBe(true);
  expect(styleBlock.classList.contains('top-8')).toBe(true);
  expect(peerBlock.classList.contains('top-1')).toBe(true);
  expect(styleBlock.getAttribute('data-cut-suppressed')).toBe('true');

  Object.assign(styleBlock, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatch = async (target: Element, type: string, x: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }));
    });

  // Dragging styleA into peer [6, 8] clamps flush at [4, 6] without jumping or resizing.
  await dispatch(styleBlock, 'pointerdown', 200);
  await dispatch(styleBlock, 'pointermove', 500);
  expect(styleBlock.style.left).toBe('40%');
  expect(styleBlock.style.width).toBe('20%');
  expect(onChangeSourceStyle).not.toHaveBeenCalled();
  await dispatch(styleBlock, 'pointerup', 500);
  expect(onChangeSourceStyle).toHaveBeenCalledTimes(1);
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('shared', { start: 4, end: 6 }, 'move');

  // Escape restores accepted position without committing.
  onChangeSourceStyle.mockClear();
  const endHandle = styleBlock.querySelector('[data-edge="end"]')!;
  await dispatch(endHandle, 'pointerdown', 400);
  await dispatch(styleBlock, 'pointermove', 550);
  expect(styleBlock.style.width).toBe('35%');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(styleBlock.style.left).toBe('20%');
  expect(styleBlock.style.width).toBe('20%');
  await dispatch(styleBlock, 'pointerup', 550);
  expect(onChangeSourceStyle).not.toHaveBeenCalled();
});

it('handles style pointer cancel, lost capture, Alt snap bypass, and keyboard or disabled guards', async () => {
  const base = createQuickEditAdvancedContent();
  const display = createReviewDisplayMap(10, []);
  const styleA: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'style-a',
    placement: anchorReviewVisualDisplay({ start: 2, end: 4 }, display),
    appearance: base,
  })!;
  const styleB: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'style-b',
    placement: anchorReviewVisualDisplay({ start: 6, end: 8 }, display),
    appearance: base,
  })!;
  const onSelectSourceStyle = vi.fn();
  const onChangeSourceStyle = vi.fn(() => true);
  const renderStyleLane = (rangeEnabled = true) => {
    act(() => {
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          <ReviewSourceLane
            duration={10}
            time={5}
            selection={{ kind: 'point', time: 5 }}
            annotations={[]}
            edits={[]}
            snapTimes={[5]}
            sourceStyles={[styleA, styleB]}
            sourceDisplay={display}
            selectedSourceStyleId="style-a"
            rangeEnabled={rangeEnabled}
            onSelectSourceStyle={onSelectSourceStyle}
            onChangeSourceStyle={onChangeSourceStyle}
            onEdit={vi.fn()}
            onChangeEdit={vi.fn()}
            onSeek={vi.fn()}
            onSelect={vi.fn()}
            onComment={vi.fn()}
          />
        </ReviewTimelineResizeGuide>
      );
    });
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 60));
    const block = lane.querySelector<HTMLElement>(
      '[data-review-removal-key="source-style:style-a"]'
    )!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    return {
      block,
      body: block.querySelector<HTMLButtonElement>('button')!,
      startHandle: block.querySelector<HTMLButtonElement>('[data-edge="start"]')!,
      endHandle: block.querySelector<HTMLButtonElement>('[data-edge="end"]')!,
    };
  };
  const dispatch = async (target: Element, type: string, x: number, extra: PointerInit = {}) =>
    act(async () => {
      const { elapsedMs, ...rest } = extra;
      if (elapsedMs !== undefined) now += elapsedMs;
      else if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0, ...rest }));
    });

  let refs = renderStyleLane(true);

  // Clicking the body selects without committing; clicking a resize handle without moving cancels.
  await dispatch(refs.block, 'pointerdown', 250);
  await dispatch(refs.block, 'pointerup', 250);
  expect(onSelectSourceStyle).toHaveBeenCalledExactlyOnceWith('style-a');
  expect(onChangeSourceStyle).not.toHaveBeenCalled();

  onSelectSourceStyle.mockClear();
  await dispatch(refs.startHandle, 'pointerdown', 200);
  await dispatch(refs.block, 'pointerup', 200);
  expect(onSelectSourceStyle).not.toHaveBeenCalled();
  expect(onChangeSourceStyle).not.toHaveBeenCalled();

  // pointercancel and lostpointercapture restore last accepted geometry without committing.
  await dispatch(refs.block, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 350);
  expect(refs.block.style.left).toBe('35%');
  await dispatch(refs.block, 'pointercancel', 350);
  await dispatch(refs.block, 'pointerup', 350);
  expect(refs.block.style.left).toBe('20%');
  expect(onChangeSourceStyle).not.toHaveBeenCalled();

  await dispatch(refs.startHandle, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 100);
  expect(refs.block.style.left).toBe('10%');
  await dispatch(refs.block, 'lostpointercapture', 100);
  expect(refs.block.style.left).toBe('20%');
  expect(refs.block.style.width).toBe('20%');
  expect(onChangeSourceStyle).not.toHaveBeenCalled();

  // Move snaps to the 5s playhead by default and bypasses snapping when Alt is held.
  await dispatch(refs.block, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 305);
  expect(refs.block.style.left).toBe('30%');
  expect(refs.block.style.width).toBe('20%');
  await dispatch(refs.block, 'pointerup', 305);
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-a', { start: 3, end: 5 }, 'move');

  await dispatch(refs.block, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 305, { altKey: true });
  await dispatch(refs.block, 'pointerup', 305, { altKey: true });
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith(
    'style-a',
    {
      start: expect.closeTo(3.05),
      end: expect.closeTo(5.05),
    },
    'move'
  );

  // Start and end edge drags resize independently with snap.
  await dispatch(refs.startHandle, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 150);
  await dispatch(refs.block, 'pointerup', 150);
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-a', { start: 1.5, end: 4 }, 'start');

  await dispatch(refs.endHandle, 'pointerdown', 400);
  await dispatch(refs.block, 'pointermove', 505);
  await dispatch(refs.block, 'pointerup', 505);
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-a', { start: 2, end: 5 }, 'end');

  // Keyboard resize handles Shift and fine steps, ignores non-arrow keys, and body click (detail 0) selects.
  onChangeSourceStyle.mockClear();
  await act(async () =>
    refs.startHandle.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', shiftKey: true })
    )
  );
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-a', { start: 1, end: 4 }, 'start');
  await act(async () =>
    refs.endHandle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith(
    'style-a',
    {
      start: 2,
      end: expect.closeTo(4 + 1 / 30),
    },
    'end'
  );
  onChangeSourceStyle.mockClear();
  await act(async () =>
    refs.endHandle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
  );
  expect(onChangeSourceStyle).not.toHaveBeenCalled();

  onSelectSourceStyle.mockClear();
  await act(async () =>
    refs.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
  );
  expect(onSelectSourceStyle).toHaveBeenCalledExactlyOnceWith('style-a');

  // Disabled rangeEnabled keeps selection enabled while blocking drags and keyboard resize.
  refs = renderStyleLane(false);
  expect(refs.body.disabled).toBe(false);
  expect(refs.body.getAttribute('data-review-draggable')).toBeNull();
  expect(refs.startHandle.disabled).toBe(true);
  expect(refs.endHandle.disabled).toBe(true);
  onSelectSourceStyle.mockClear();
  await act(async () => refs.body.click());
  expect(onSelectSourceStyle).toHaveBeenCalledExactlyOnceWith('style-a');
  await dispatch(refs.block, 'pointerdown', 200);
  await dispatch(refs.block, 'pointermove', 350);
  await dispatch(refs.block, 'pointerup', 350);
  await act(async () =>
    refs.endHandle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(onChangeSourceStyle).not.toHaveBeenCalled();
});

it('clamps large Style drags and trims around a peer inside a freeze', async () => {
  const base = createQuickEditAdvancedContent();
  const display = createReviewDisplayMap(10, []);
  const styleLeft: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'style-left',
    placement: anchorReviewVisualDisplay({ start: 1, end: 3 }, display),
    appearance: base,
  })!;
  const styleMid: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'style-mid',
    placement: anchorReviewVisualDisplay({ start: 4, end: 6 }, display),
    appearance: base,
  })!;
  const styleRight: QuickEditSourceStyle = createQuickEditSourceStyle({
    id: 'style-right',
    placement: anchorReviewVisualDisplay({ start: 7, end: 9 }, display),
    appearance: base,
  })!;
  const onChangeSourceStyle = vi.fn(() => true);
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[]}
          sourceStyles={[styleLeft, styleMid, styleRight]}
          sourceDisplay={display}
          selectedSourceStyleId="style-left"
          onSelectSourceStyle={vi.fn()}
          onChangeSourceStyle={onChangeSourceStyle}
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 60));
  const prepareBlock = (id: string) => {
    const block = lane.querySelector<HTMLElement>(
      `[data-review-removal-key="source-style:${id}"]`
    )!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    return block;
  };
  const dispatch = async (target: Element, type: string, x: number, extra: PointerInit = {}) =>
    act(async () => {
      const { elapsedMs, ...rest } = extra;
      if (elapsedMs !== undefined) now += elapsedMs;
      else if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0, ...rest }));
    });

  // Single large drag right from [1, 3] across peer [4, 6] clamps flush at [2, 4] without resizing.
  const leftBlock = prepareBlock('style-left');
  await dispatch(leftBlock, 'pointerdown', 100);
  await dispatch(leftBlock, 'pointermove', 800, { altKey: true });
  expect(leftBlock.style.left).toBe('20%');
  expect(leftBlock.style.width).toBe('20%');
  await dispatch(leftBlock, 'pointerup', 800, { altKey: true });
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-left', { start: 2, end: 4 }, 'move');

  // Single large drag left from [7, 9] across peer [4, 6] clamps flush at [6, 8] without resizing.
  const rightBlock = prepareBlock('style-right');
  await dispatch(rightBlock, 'pointerdown', 700);
  await dispatch(rightBlock, 'pointermove', 0, { altKey: true });
  expect(rightBlock.style.left).toBe('60%');
  expect(rightBlock.style.width).toBe('20%');
  await dispatch(rightBlock, 'pointerup', 0, { altKey: true });
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('style-right', { start: 6, end: 8 }, 'move');

  // Edge trim on an outer style spanning a freeze with an inner freeze-offset style succeeds and emits 'end'.
  const freezeEdit: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.95,
    frameDuration: 0.05,
  };
  const freezeDisplay = createReviewDisplayMap(10, [freezeEdit]);
  const outer = createQuickEditSourceStyle({
    id: 'outer',
    placement: { start: 2, end: 6, visualAnchor: anchorReviewVisualSource({ start: 2, end: 6 }) },
    appearance: base,
  })!;
  const inner = createQuickEditSourceStyle({
    id: 'inner',
    placement: anchorReviewVisualDisplay({ start: 4.5, end: 5.5 }, freezeDisplay),
    appearance: base,
  })!;
  onChangeSourceStyle.mockClear();
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1200}
        duration={12}
      >
        <ReviewSourceLane
          duration={12}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[{ ...freezeEdit, start: 4, end: 6 }]}
          sourceStyles={[outer, inner]}
          sourceDisplay={freezeDisplay}
          selectedSourceStyleId="outer"
          onSelectSourceStyle={vi.fn()}
          onChangeSourceStyle={onChangeSourceStyle}
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const freezeLane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(freezeLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 60));
  const outerBlock = freezeLane.querySelector<HTMLElement>(
    '[data-review-removal-key="source-style:outer"]'
  )!;
  Object.assign(outerBlock, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const outerEndHandle = outerBlock.querySelector('[data-edge="end"]')!;
  await dispatch(outerEndHandle, 'pointerdown', 800);
  await dispatch(outerBlock, 'pointermove', 900, { altKey: true });
  expect(Number.parseFloat(outerBlock.style.width)).toBeCloseTo((7 / 12) * 100);
  await dispatch(outerBlock, 'pointerup', 900, { altKey: true });
  expect(onChangeSourceStyle).toHaveBeenLastCalledWith('outer', { start: 2, end: 9 }, 'end');
});

it('renders cut transition handles for selected cuts and supports independent pointer/keyboard drag', async () => {
  const cutNoTransition = cut(4, 6);
  const cutWithTransition: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 0.5, after: 0.5 },
  };
  const onChangeCutTransition = vi.fn();
  const onPreviewCutTransition = vi.fn();
  const renderCut = (args: {
    edits: ReviewEdit[];
    selectedEditId?: string | undefined;
    duration?: number;
    sourceDisplay?: ReturnType<typeof createReviewDisplayMap>;
    rangeEnabled?: boolean;
  }) => {
    const duration = args.duration ?? 10;
    act(() => {
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={duration}
        >
          <ReviewSourceLane
            duration={duration}
            time={0}
            selection={{ kind: 'point', time: 0 }}
            annotations={[]}
            edits={args.edits}
            selectedEditId={args.selectedEditId}
            sourceDisplay={args.sourceDisplay}
            {...(args.rangeEnabled !== undefined ? { rangeEnabled: args.rangeEnabled } : {})}
            onEdit={vi.fn()}
            onChangeEdit={vi.fn()}
            onChangeCutTransition={onChangeCutTransition}
            onPreviewCutTransition={onPreviewCutTransition}
            onSeek={vi.fn()}
            onSelect={vi.fn()}
            onComment={vi.fn()}
          />
        </ReviewTimelineResizeGuide>
      );
    });
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
    const handles = () => ({
      before: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
      ),
      after: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
      ),
      beforeWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="before"]'
      ),
      afterWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="after"]'
      ),
    });
    const attach = (node: HTMLElement | null) => {
      if (!node) return;
      Object.assign(node, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
    };
    const refs = handles();
    attach(refs.before);
    attach(refs.after);
    return { lane, ...refs };
  };
  const dispatch = async (target: Element, type: string, x: number) =>
    act(async () => {
      if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }));
    });

  // Hidden when cut has no transition or is not selected.
  let view = renderCut({ edits: [cutNoTransition], selectedEditId: 'cut' });
  expect(view.before).toBeNull();
  expect(view.after).toBeNull();

  view = renderCut({ edits: [cutWithTransition], selectedEditId: undefined });
  expect(view.before).toBeNull();
  expect(view.after).toBeNull();

  // Visible on both sides when selected cut has a transition.
  view = renderCut({ edits: [cutWithTransition], selectedEditId: 'cut' });
  expect(view.before).not.toBeNull();
  expect(view.after).not.toBeNull();
  expect(view.before!.style.left).toBe('35%');
  expect(view.after!.style.left).toBe('65%');
  expect(view.beforeWing?.style.width).toBe('5%');
  expect(view.afterWing?.style.width).toBe('5%');

  // Drag before handle left: transient preview updates without committing, after stays unchanged.
  await dispatch(view.before!, 'pointerdown', 350);
  await dispatch(view.before!, 'pointermove', 250);
  expect(view.before!.style.left).toBe('25%');
  expect(view.after!.style.left).toBe('65%');
  expect(host.querySelector('[data-resizing]')).not.toBeNull();
  expect(onChangeCutTransition).not.toHaveBeenCalled();
  expect(onPreviewCutTransition).toHaveBeenLastCalledWith({
    editId: 'cut',
    transition: { type: 'dissolve', before: expect.closeTo(1.5), after: 0.5 },
  });
  await dispatch(view.before!, 'pointerup', 250);
  expect(host.querySelector('[data-resizing]')).toBeNull();
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutWithTransition, {
    type: 'dissolve',
    before: expect.closeTo(1.5),
    after: 0.5,
  });
  expect(onPreviewCutTransition).toHaveBeenLastCalledWith(null);

  // Drag after handle right: independent of before.
  onChangeCutTransition.mockClear();
  await dispatch(view.after!, 'pointerdown', 650);
  await dispatch(view.after!, 'pointermove', 750);
  expect(view.after!.style.left).toBe('75%');
  expect(view.before!.style.left).toBe('35%');
  await dispatch(view.after!, 'pointerup', 750);
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutWithTransition, {
    type: 'dissolve',
    before: 0.5,
    after: expect.closeTo(1.5),
  });

  // One-sided model constraint: dragging sole non-zero side into cut clamps to REVIEW_TRANSITION_MIN_SIDE.
  onChangeCutTransition.mockClear();
  const oneSided: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 0.5, after: 0 },
  };
  view = renderCut({ edits: [oneSided], selectedEditId: 'cut' });
  await dispatch(view.before!, 'pointerdown', 350);
  await dispatch(view.before!, 'pointermove', 450);
  await dispatch(view.before!, 'pointerup', 450);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(oneSided, {
    type: 'dissolve',
    before: expect.closeTo(0.01),
    after: 0,
  });

  // Keyboard: ArrowLeft grows before, ArrowRight shrinks before; ArrowRight grows after, ArrowLeft shrinks after.
  onChangeCutTransition.mockClear();
  view = renderCut({ edits: [cutWithTransition], selectedEditId: 'cut' });
  await act(async () =>
    view.before!.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft', shiftKey: true })
    )
  );
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutWithTransition, {
    type: 'dissolve',
    before: expect.closeTo(1.5),
    after: 0.5,
  });
  await act(async () =>
    view.after!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
  );
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutWithTransition, {
    type: 'dissolve',
    before: 0.5,
    after: expect.closeTo(0.5 + 1 / 30),
  });

  // Disabled rangeEnabled blocks pointer and keyboard changes.
  onChangeCutTransition.mockClear();
  view = renderCut({ edits: [cutWithTransition], selectedEditId: 'cut', rangeEnabled: false });
  expect(view.before!.disabled).toBe(true);
  expect(view.after!.disabled).toBe(true);
  await dispatch(view.before!, 'pointerdown', 350);
  await dispatch(view.before!, 'pointermove', 250);
  await dispatch(view.before!, 'pointerup', 250);
  await act(async () =>
    view.before!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }))
  );
  expect(onChangeCutTransition).not.toHaveBeenCalled();
});

it('cancels cut transition handle drags on Escape, pointercancel, and lostpointercapture', async () => {
  const edit: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 0.5, after: 0.5 },
  };
  const onChangeCutTransition = vi.fn();
  const onPreviewCutTransition = vi.fn();
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[edit]}
          selectedEditId="cut"
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onChangeCutTransition={onChangeCutTransition}
          onPreviewCutTransition={onPreviewCutTransition}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const before = lane.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
  )!;
  Object.assign(before, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatch = async (type: string, x: number) =>
    act(async () => {
      before.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }));
    });

  // Escape cancels and releases capture.
  await dispatch('pointerdown', 350);
  await dispatch('pointermove', 200);
  expect(before.style.left).toBe('20%');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(before.style.left).toBe('35%');
  expect(before.releasePointerCapture).toHaveBeenCalled();
  expect(onPreviewCutTransition).toHaveBeenLastCalledWith(null);
  await dispatch('pointerup', 200);
  expect(onChangeCutTransition).not.toHaveBeenCalled();

  // pointercancel reverts without commit.
  await dispatch('pointerdown', 350);
  await dispatch('pointermove', 250);
  expect(before.style.left).toBe('25%');
  await dispatch('pointercancel', 250);
  await dispatch('pointerup', 250);
  expect(before.style.left).toBe('35%');
  expect(onChangeCutTransition).not.toHaveBeenCalled();

  // lostpointercapture reverts without commit.
  await dispatch('pointerdown', 350);
  await dispatch('pointermove', 250);
  expect(before.style.left).toBe('25%');
  await dispatch('lostpointercapture', 250);
  await dispatch('pointerup', 250);
  expect(before.style.left).toBe('35%');
  expect(onChangeCutTransition).not.toHaveBeenCalled();
});

it('projects cut transition handles accurately across speed and freeze segments', async () => {
  const onChangeCutTransition = vi.fn();

  // 2x speed on [2, 4] before cut [4, 6]: 0.5 result seconds = 1.0 display second (30%).
  const speedBefore: ReviewEdit = {
    id: 'speed-before',
    kind: 'speed',
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    rate: 2,
    audio: 'speed',
  };
  const cutSpeed: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 0.5, after: 0.5 },
  };
  const speedDisplay = createReviewDisplayMap(10, [speedBefore, cutSpeed]);
  act(() => {
    root.render(
      <ReviewSourceLane
        duration={10}
        time={0}
        selection={{ kind: 'point', time: 0 }}
        annotations={[]}
        edits={[speedBefore, cutSpeed]}
        sourceDisplay={speedDisplay}
        selectedEditId="cut"
        onEdit={vi.fn()}
        onChangeEdit={vi.fn()}
        onChangeCutTransition={onChangeCutTransition}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onComment={vi.fn()}
      />
    );
  });
  let lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 60));
  let before = lane.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
  )!;
  expect(Number.parseFloat(before.style.left)).toBeCloseTo(30);
  Object.assign(before, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  await act(async () => {
    before.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, button: 0 }));
    before.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 200, button: 0 }));
    before.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200, button: 0 }));
  });
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(cutSpeed, {
    type: 'dissolve',
    before: expect.closeTo(1),
    after: 0.5,
  });

  // Freeze of 2s at source 4 right before cut [4, 6] (display: keep 0..4, freeze 4..6, cut 6..8, keep 8..12).
  onChangeCutTransition.mockClear();
  const freezeBefore: ReviewEdit = {
    id: 'freeze-before',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.96,
    frameDuration: 0.04,
  };
  const cutFreezeRaw: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 1, after: 0.5 },
  };
  const freezeDisplay = createReviewDisplayMap(10, [freezeBefore, cutFreezeRaw]);
  const mappedCut: ReviewEdit = { ...cutFreezeRaw, start: 6, end: 8 };
  const mappedFreeze: ReviewEdit = { ...freezeBefore, start: 4, end: 6 };
  act(() => {
    root.render(
      <ReviewSourceLane
        duration={freezeDisplay.duration}
        time={0}
        selection={{ kind: 'point', time: 0 }}
        annotations={[]}
        edits={[mappedFreeze, mappedCut]}
        sourceDisplay={freezeDisplay}
        selectedEditId="cut"
        onEdit={vi.fn()}
        onChangeEdit={vi.fn()}
        onChangeCutTransition={onChangeCutTransition}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onComment={vi.fn()}
      />
    );
  });
  lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 60));
  before = lane.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
  )!;
  expect(Number.parseFloat(before.style.left)).toBeCloseTo((5 / 12) * 100);
  Object.assign(before, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  // Dragging past the start of the adjacent freeze clamps to the freeze duration (2s).
  await act(async () => {
    before.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 500, button: 0 }));
    before.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100, button: 0 }));
    before.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, button: 0 }));
  });
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(mappedCut, {
    type: 'dissolve',
    before: expect.closeTo(2),
    after: 0.5,
  });
});

it('fits adjacent cut transition wings to canonical effective windows on a shared retained island', () => {
  const cutA: ReviewEdit = {
    ...cut(2, 3),
    id: 'cut-a',
    transition: { type: 'dissolve', before: 0.4, after: 0.8 },
  };
  const cutB: ReviewEdit = {
    ...cut(4, 5),
    id: 'cut-b',
    transition: { type: 'dissolve', before: 0.8, after: 0.4 },
  };
  const edits: ReviewEdit[] = [cutA, cutB];
  const renderSelected = (selectedEditId: string) => {
    act(() => {
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          <ReviewSourceLane
            duration={10}
            time={0}
            selection={{ kind: 'point', time: 0 }}
            annotations={[]}
            edits={edits}
            selectedEditId={selectedEditId}
            onEdit={vi.fn()}
            onChangeEdit={vi.fn()}
            onChangeCutTransition={vi.fn()}
            onSeek={vi.fn()}
            onSelect={vi.fn()}
            onComment={vi.fn()}
          />
        </ReviewTimelineResizeGuide>
      );
    });
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    return {
      before: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
      ),
      after: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
      ),
      beforeWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="before"]'
      ),
      afterWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="after"]'
      ),
    };
  };

  // Canonical planReviewCutTransitions fits 0.8 + 0.8 on the 1s island [3, 4] to 0.5 each (meeting at 3.5 = 35%).
  const first = renderSelected('cut-a');
  expect(Number.parseFloat(first.before!.style.left)).toBeCloseTo(16);
  expect(Number.parseFloat(first.after!.style.left)).toBeCloseTo(35);
  expect(Number.parseFloat(first.afterWing!.style.width)).toBeCloseTo(5);

  const second = renderSelected('cut-b');
  expect(Number.parseFloat(second.before!.style.left)).toBeCloseTo(35);
  expect(Number.parseFloat(second.beforeWing!.style.width)).toBeCloseTo(5);
  expect(Number.parseFloat(second.after!.style.left)).toBeCloseTo(54);
});

it('clips and suppresses cut transition wings against overlapping standalone transitions', () => {
  const selectedCut: ReviewEdit = {
    ...cut(4, 6),
    id: 'cut',
    transition: { type: 'dissolve', before: 1.5, after: 1.5 },
  };
  const leftStandalone: ReviewEdit = {
    id: 'join-left',
    kind: 'transition',
    start: 2.5,
    split: 3,
    end: 3.5,
    requestedStart: 2.5,
    requestedEnd: 3.5,
    effect: { type: 'dissolve' },
  };
  const rightStandalone: ReviewEdit = {
    id: 'join-right',
    kind: 'transition',
    start: 6.5,
    split: 7,
    end: 7.5,
    requestedStart: 6.5,
    requestedEnd: 7.5,
    effect: { type: 'dissolve' },
  };
  const renderSelected = (edits: ReviewEdit[]) => {
    act(() => {
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          <ReviewSourceLane
            duration={10}
            time={0}
            selection={{ kind: 'point', time: 0 }}
            annotations={[]}
            edits={edits}
            selectedEditId="cut"
            onEdit={vi.fn()}
            onChangeEdit={vi.fn()}
            onChangeCutTransition={vi.fn()}
            onSeek={vi.fn()}
            onSelect={vi.fn()}
            onComment={vi.fn()}
          />
        </ReviewTimelineResizeGuide>
      );
    });
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    return {
      before: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
      ),
      after: lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
      ),
      beforeWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="before"]'
      ),
      afterWing: lane.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="after"]'
      ),
    };
  };

  // Adjacent standalone transitions [2.5, 3.5] and [6.5, 7.5] clip cut [4, 6] effective sides to 0.5s each.
  const clipped = renderSelected([leftStandalone, selectedCut, rightStandalone]);
  expect(Number.parseFloat(clipped.before!.style.left)).toBeCloseTo(35);
  expect(Number.parseFloat(clipped.beforeWing!.style.width)).toBeCloseTo(5);
  expect(Number.parseFloat(clipped.after!.style.left)).toBeCloseTo(65);
  expect(Number.parseFloat(clipped.afterWing!.style.width)).toBeCloseTo(5);

  // A standalone transition splicing the same cut seam suppresses both cut transition wings.
  const spliceStandalone: ReviewEdit = {
    id: 'join-splice',
    kind: 'transition',
    start: 3.5,
    split: 5,
    end: 6.5,
    requestedStart: 3.5,
    requestedEnd: 6.5,
    effect: { type: 'dissolve' },
  };
  const suppressed = renderSelected([selectedCut, spliceStandalone]);
  expect(suppressed.beforeWing).toBeNull();
  expect(suppressed.afterWing).toBeNull();
});

it('drags and cancels clipped cut transition handles from effective positions without jumping', async () => {
  const selectedCut: ReviewEdit = {
    ...cut(4, 6),
    id: 'cut',
    transition: { type: 'dissolve', before: 1.5, after: 0.5 },
  };
  const leftStandalone: ReviewEdit = {
    id: 'join-left',
    kind: 'transition',
    start: 2.5,
    split: 3,
    end: 3.5,
    requestedStart: 2.5,
    requestedEnd: 3.5,
    effect: { type: 'dissolve' },
  };
  const onChangeCutTransition = vi.fn();
  const onPreviewCutTransition = vi.fn();
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[leftStandalone, selectedCut]}
          selectedEditId="cut"
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onChangeCutTransition={onChangeCutTransition}
          onPreviewCutTransition={onPreviewCutTransition}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const before = lane.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
  )!;
  Object.assign(before, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatch = async (type: string, x: number) =>
    act(async () => {
      before.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }));
    });

  expect(Number.parseFloat(before.style.left)).toBeCloseTo(35);
  await dispatch('pointerdown', 350);
  await dispatch('pointermove', 375);
  expect(Number.parseFloat(before.style.left)).toBeCloseTo(37.5);
  expect(onPreviewCutTransition).toHaveBeenLastCalledWith({
    editId: 'cut',
    transition: { type: 'dissolve', before: expect.closeTo(0.25), after: 0.5 },
  });
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(Number.parseFloat(before.style.left)).toBeCloseTo(35);
  expect(onChangeCutTransition).not.toHaveBeenCalled();

  await dispatch('pointerdown', 350);
  await dispatch('pointermove', 375);
  await dispatch('pointerup', 375);
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(selectedCut, {
    type: 'dissolve',
    before: expect.closeTo(0.25),
    after: 0.5,
  });
});

it('updates resize guide on drag without recreating ResizeObserver or sibling lanes', async () => {
  let observerCreations = 0;
  let observerDisconnects = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor() {
        observerCreations++;
      }
      observe() {}
      unobserve() {}
      disconnect() {
        observerDisconnects++;
      }
    }
  );
  let siblingRenders = 0;
  const SiblingLane = memo(function SiblingLane() {
    siblingRenders++;
    return <div data-sibling-lane />;
  });
  const onChangeEdit = vi.fn();
  const edit = cut(2, 4);
  const noop = vi.fn();
  const edits = [edit];
  const annotations: never[] = [];
  const boundaries = [0, 2, 4, 6, 8, 10];
  const selection: ReviewAnchor = { kind: 'point', time: 0 };
  const viewport = { current: null };

  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={viewport}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={selection}
          annotations={annotations}
          edits={edits}
          boundaries={boundaries}
          onEdit={noop}
          onChangeEdit={onChangeEdit}
          onSeek={noop}
          onSelect={noop}
          onComment={noop}
        />
        <SiblingLane />
      </ReviewTimelineResizeGuide>
    );
  });

  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = lane.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  const end = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const dispatch = async (target: Element, kind: string, x: number) =>
    act(async () => {
      target.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, altKey: true })
      );
    });

  await dispatch(end, 'pointerdown', 400);
  await dispatch(block, 'pointermove', 450);
  expect(host.querySelector<HTMLElement>('[data-resizing="true"]')?.style.left).toBe(
    'calc(45% - 0.5px)'
  );
  expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).not.toBeNull();

  observerCreations = 0;
  observerDisconnects = 0;
  siblingRenders = 0;

  for (const x of [500, 550, 600]) {
    await dispatch(block, 'pointermove', x);
    expect(host.querySelector<HTMLElement>('[data-resizing="true"]')?.style.left).toBe(
      `calc(${x / 10}% - 0.5px)`
    );
  }

  expect(host.querySelector('[data-ui="gallery.videoReview.resizeDuration"]')).not.toBeNull();
  expect(siblingRenders).toBe(0);
  expect(observerCreations).toBe(0);
  expect(observerDisconnects).toBe(0);

  await dispatch(block, 'pointerup', 600);
  expect(host.querySelector('[data-resizing="true"]')).toBeNull();
  expect(onChangeEdit).toHaveBeenCalledExactlyOnceWith(edit, { kind: 'range', start: 2, end: 6 });
});

it('defers resize approval until async edit and cut-transition promises settle', async () => {
  const approve = vi.fn();
  const cancelHandle = vi.fn();
  const onResizeCommit = vi.fn();
  const onResizeCommitPending = vi.fn(() => ({ approve, cancel: cancelHandle }));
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
  const edit: ReviewEdit = {
    ...cut(4, 6),
    transition: { type: 'dissolve', before: 0.5, after: 0.5 },
  };
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
        onResizeCommit={onResizeCommit}
        onResizeCommitPending={onResizeCommitPending}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[edit]}
          selectedEditId={edit.id}
          onEdit={vi.fn()}
          onChangeEdit={() => editPending.promise}
          onChangeCutTransition={onChangeCutTransition}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = lane.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
  const end = block.querySelector<HTMLElement>('[data-edge="end"]')!;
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
      lane.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
      )!
    );
  const dispatch = async (target: Element, type: string, x: number) =>
    act(async () => {
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey: true })
      );
    });

  // Async edit resize does not approve before settlement; rejection cancels cleanly.
  await dispatch(end, 'pointerdown', 600);
  await dispatch(block, 'pointermove', 700);
  await dispatch(block, 'pointerup', 700);
  expect(onResizeCommit).not.toHaveBeenCalled();
  expect(approve).not.toHaveBeenCalled();
  await act(async () => {
    editPending.reject(new Error('edit failed'));
    await editPending.promise.catch(() => {});
  });
  expect(approve).not.toHaveBeenCalled();
  expect(cancelHandle).toHaveBeenCalledTimes(1);

  // Async cut transition does not treat Promise !== false as immediate approval.
  const before = queryCutBefore();
  await dispatch(before, 'pointerdown', 350);
  await dispatch(before, 'pointermove', 250);
  expect(before.style.left).toBe('25%');
  expect(host.querySelector('[data-resizing]')).not.toBeNull();
  await dispatch(before, 'pointerup', 250);
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
  expect(onChangeCutTransition).toHaveBeenLastCalledWith(edit, {
    type: 'dissolve',
    before: expect.closeTo(1.5),
    after: 0.5,
  });
  expect(onResizeCommitPending).toHaveBeenCalledTimes(2);
  expect(onResizeCommit).not.toHaveBeenCalled();
  expect(approve).not.toHaveBeenCalled();
  await act(async () => {
    cutPending.resolve(true);
    await cutPending.promise;
  });
  expect(approve).toHaveBeenCalledTimes(1);

  // Second edit resize resolving true approves after settlement.
  editPending = deferred();
  cutPending = deferred();
  await dispatch(end, 'pointerdown', 600);
  await dispatch(block, 'pointermove', 750);
  await dispatch(block, 'pointerup', 750);
  expect(approve).toHaveBeenCalledTimes(1);
  await act(async () => {
    editPending.resolve(true);
    await editPending.promise;
  });
  expect(approve).toHaveBeenCalledTimes(2);
});

it(
  'keeps source edit range and selection on quick >6px swipes and held <6px clicks,' +
    ' rebasing pre-arm motion without jumping',
  async () => {
    const change = vi.fn();
    const onEdit = vi.fn();
    const edit = cut(2, 4);
    const lane = renderLane({
      edits: [edit],
      onEdit,
      onChangeEdit: change,
      time: 9,
      selection: { kind: 'point', time: 9 },
      boundaries: [],
    });
    expect(lane.block.querySelector('button')?.getAttribute('data-review-draggable')).toBe('true');

    // Quick swipe-click with >6px lateral travel before hold expires stays selection, never previews/commits.
    await lane.event(lane.block, 'pointerdown', 200);
    await lane.event(lane.block, 'pointermove', 160, { elapsedMs: 40 });
    expect(lane.block.style.left).toBe('20%');
    expect(lane.block.getAttribute('data-review-dragging')).toBeNull();
    await lane.event(lane.block, 'pointerup', 160, { elapsedMs: 10 });
    expect(change).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(edit);
    expect(lane.block.style.left).toBe('20%');

    // Held <6px stays selection.
    onEdit.mockClear();
    await lane.event(lane.block, 'pointerdown', 200);
    await lane.event(lane.block, 'pointermove', 195, { elapsedMs: REVIEW_TIMELINE_DRAG_HOLD_MS });
    expect(lane.block.style.left).toBe('20%');
    expect(lane.block.getAttribute('data-review-dragging')).toBeNull();
    await lane.event(lane.block, 'pointerup', 195);
    expect(change).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(edit);

    // Pre-arm incidental drift (+20px at 40ms) rebases cleanly; intentional -6px after hold moves by -6px, not +14px.
    await lane.event(lane.block, 'pointerdown', 200);
    await lane.event(lane.block, 'pointermove', 220, { elapsedMs: 40, altKey: true });
    expect(lane.block.getAttribute('data-review-dragging')).toBeNull();
    await lane.event(lane.block, 'pointermove', 214, {
      elapsedMs: REVIEW_TIMELINE_DRAG_HOLD_MS,
      altKey: true,
    });
    expect(lane.block.getAttribute('data-review-dragging')).toBe('true');
    await lane.event(lane.block, 'pointerup', 214, { altKey: true });
    expect(change).toHaveBeenCalledExactlyOnceWith(edit, {
      kind: 'range',
      start: expect.closeTo(1.94),
      end: expect.closeTo(3.94),
    });
  }
);

it('activates cut transition handle resize at 4px inclusive and ignores 3px jitter', async () => {
  const onBoundaryTime = vi.fn();
  const onChangeCutTransition = vi.fn();
  const onPreviewCutTransition = vi.fn();
  const edit: ReviewEdit = {
    ...cut(3, 5),
    transition: { type: 'dissolve', before: 0.5, after: 0.5 },
  };
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
        onBoundaryTime={onBoundaryTime}
      >
        <ReviewSourceLane
          duration={10}
          time={0}
          selection={{ kind: 'point', time: 0 }}
          annotations={[]}
          edits={[edit]}
          selectedEditId={edit.id}
          onEdit={vi.fn()}
          onChangeEdit={vi.fn()}
          onChangeCutTransition={onChangeCutTransition}
          onPreviewCutTransition={onPreviewCutTransition}
          onSeek={vi.fn()}
          onSelect={vi.fn()}
          onComment={vi.fn()}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  const laneNode = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  vi.spyOn(laneNode, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const before = laneNode.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
  )!;
  Object.assign(before, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const send = async (type: string, clientX: number) =>
    act(async () => {
      const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      before.dispatchEvent(event);
    });
  await send('pointerdown', 250);
  expect(host.querySelector('[data-resizing]')).not.toBeNull();
  expect(onBoundaryTime).toHaveBeenLastCalledWith(expect.closeTo(2.5));
  expect(before.getAttribute('data-dragging')).toBeNull();
  expect(onPreviewCutTransition).not.toHaveBeenCalled();
  await send('pointermove', 247);
  expect(before.getAttribute('data-dragging')).toBeNull();
  expect(onPreviewCutTransition).not.toHaveBeenCalled();
  await send('pointerup', 247);
  expect(onChangeCutTransition).not.toHaveBeenCalled();
  expect(host.querySelector('[data-resizing]')).toBeNull();

  await send('pointerdown', 250);
  expect(host.querySelector('[data-resizing]')).not.toBeNull();
  expect(before.getAttribute('data-dragging')).toBeNull();
  await send('pointermove', 246);
  expect(before.getAttribute('data-dragging')).toBe('true');
  expect(onPreviewCutTransition).toHaveBeenCalledTimes(1);
  await send('pointerup', 246);
  expect(onChangeCutTransition).toHaveBeenCalledTimes(1);
});

it(
  're-evaluates mounted cut drag draft, guide, highlight, and release on stationary Alt' +
    ' for both global magnet states',
  async () => {
    const change = vi.fn();
    const seek = vi.fn();
    const edit = cut(2, 4);
    const display = createReviewDisplayMap(10, [edit]);
    let magnetEnabled = true;

    const mount = () =>
      act(() => {
        root.render(
          <ReviewTimelineMagnets display={display} enabled={magnetEnabled}>
            <div data-ui="gallery.videoReview.timePlane">
              <div data-testid="snap-target" data-review-snap-start="5" data-review-snap-end="6" />
              <ReviewSourceLane
                duration={10}
                time={0}
                selection={{ kind: 'point', time: 0 }}
                annotations={[]}
                edits={[edit]}
                boundaries={[0, 10]}
                onEdit={vi.fn()}
                onChangeEdit={change}
                onSeek={seek}
                onSelect={vi.fn()}
                onComment={vi.fn()}
              />
            </div>
          </ReviewTimelineMagnets>
        );
      });

    mount();
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    const target = host.querySelector<HTMLElement>('[data-testid="snap-target"]')!;
    const block = lane.querySelector<HTMLButtonElement>('button')!.parentElement!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 120));
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 0, 100, 24));
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 200, 24));
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });

    const guideNode = () =>
      lane.querySelector<HTMLElement>('.pointer-events-none.absolute.inset-y-0.z-20.w-px');
    const dispatch = async (type: string, x: number, pointerId: number, altKey = false) =>
      act(async () => {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0, altKey });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        block.dispatchEvent(event);
      });

    const settle = () =>
      act(async () => {
        vi.advanceTimersByTime(120);
      });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Global magnet ON: stationary Alt keydown disables snap, clears guide/highlight, and commits unsnapped.
      await dispatch('pointerdown', 200, 1);
      await dispatch('pointermove', 305, 1);
      await settle();
      expect(block.style.left).toBe('30%');
      expect(guideNode()?.style.left).toBe('50%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');

      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();

      await dispatch('pointerup', 305, 1, true);
      expect(change).toHaveBeenLastCalledWith(edit, {
        kind: 'range',
        start: expect.closeTo(3.05, 6),
        end: expect.closeTo(5.05, 6),
      });

      // Global magnet ON: stationary Alt keydown then keyup restores snap, guide/highlight, and commits snapped.
      change.mockClear();
      await dispatch('pointerdown', 200, 2);
      await dispatch('pointermove', 305, 2);
      await settle();
      expect(block.style.left).toBe('30%');
      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
      expect(block.style.left).toBe('30%');
      expect(guideNode()?.style.left).toBe('50%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');
      await dispatch('pointerup', 305, 2, false);
      expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 3, end: 5 });

      // Global magnet OFF: stationary Alt keydown enables snap, shows guide/highlight, and commits snapped.
      change.mockClear();
      magnetEnabled = false;
      mount();
      await dispatch('pointerdown', 200, 3);
      await dispatch('pointermove', 305, 3);
      await settle();
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();

      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(block.style.left).toBe('30%');
      expect(guideNode()?.style.left).toBe('50%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');

      await dispatch('pointerup', 305, 3, true);
      expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 3, end: 5 });

      // Global magnet OFF: stationary Alt keydown then keyup reverses back to unsnapped and commits unsnapped.
      change.mockClear();
      await dispatch('pointerdown', 200, 4);
      await dispatch('pointermove', 305, 4);
      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(block.style.left).toBe('30%');
      expect(target.dataset['reviewMagnetEdge']).toBe('start');
      act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      expect(guideNode()).toBeNull();
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();
      await dispatch('pointerup', 305, 4, false);
      expect(change).toHaveBeenLastCalledWith(edit, {
        kind: 'range',
        start: expect.closeTo(3.05, 6),
        end: expect.closeTo(5.05, 6),
      });

      // Release with altKey=false overrides stored Alt bypass without a prior keyup and commits once.
      change.mockClear();
      magnetEnabled = true;
      mount();
      await dispatch('pointerdown', 200, 5);
      await dispatch('pointermove', 305, 5, true);
      expect(parseFloat(block.style.left)).toBeCloseTo(30.5, 5);
      await dispatch('pointerup', 305, 5, false);
      expect(change).toHaveBeenCalledTimes(1);
      expect(change).toHaveBeenLastCalledWith(edit, { kind: 'range', start: 3, end: 5 });

      // Alt pressed before drag intent activates does not start a drag or trigger a timeline seek.
      change.mockClear();
      await dispatch('pointerdown', 200, 6);
      act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' })));
      expect(block.style.left).toBe('20%');
      expect(target.dataset['reviewMagnetEdge']).toBeUndefined();
      act(() => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' })));
      await dispatch('pointerup', 200, 6);
      expect(change).not.toHaveBeenCalled();
      expect(seek).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  }
);

it(
  'preserves freeze no-capture, edge timing, split drag, pointerId cancel filtering, ' +
    'and capture/release/commit ordering across edit and style blocks',
  async () => {
    const order: string[] = [];
    const onEdit = vi.fn((edit: ReviewEdit) => order.push(`select-edit:${edit.id}`));
    const onChangeEdit = vi.fn((edit: ReviewEdit) => {
      order.push(`commit-edit:${edit.id}`);
    });
    const onSelectSourceStyle = vi.fn((id: string) => order.push(`select-style:${id}`));
    const onChangeSourceStyle = vi.fn((id: string) => {
      order.push(`commit-style:${id}`);
      return true;
    });
    const freezeEdit: ReviewEdit = {
      kind: 'freeze',
      id: 'f1',
      start: 0.5,
      end: 1.5,
      requestedStart: 0.5,
      requestedEnd: 0.5,
      duration: 1,
      frameTime: 0.46,
      frameDuration: 0.04,
    };
    const cutEdit = cut(2, 4);
    const transitionEdit: ReviewEdit = {
      kind: 'transition',
      id: 't1',
      start: 4.5,
      split: 5.5,
      end: 6.5,
      requestedStart: 4.5,
      requestedEnd: 6.5,
      effect: { type: 'dissolve' },
    };
    const edits: ReviewEdit[] = [freezeEdit, cutEdit, transitionEdit];
    const display = createReviewDisplayMap(10, []);
    const styleItem: QuickEditSourceStyle = createQuickEditSourceStyle({
      id: 'style-1',
      placement: anchorReviewVisualDisplay({ start: 7, end: 9 }, display),
      appearance: createQuickEditAdvancedContent(),
    })!;

    act(() => {
      root.render(
        <ReviewTimelineResizeGuide
          hover={null}
          viewport={{ current: null }}
          gutter={0}
          width={1000}
          duration={10}
        >
          <ReviewSourceLane
            duration={10}
            time={0}
            selection={{ kind: 'point', time: 0 }}
            annotations={[]}
            edits={edits}
            sourceStyles={[styleItem]}
            sourceDisplay={display}
            onEdit={onEdit}
            onChangeEdit={onChangeEdit}
            onSelectSourceStyle={onSelectSourceStyle}
            onChangeSourceStyle={onChangeSourceStyle}
            onSeek={vi.fn()}
            onSelect={vi.fn()}
            onComment={vi.fn()}
          />
        </ReviewTimelineResizeGuide>
      );
    });

    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 88));
    const attachCapture = (el: HTMLElement, label: string) => {
      let capturedId: number | null = null;
      const setPointerCapture = vi.fn((id: number) => {
        capturedId = id;
        order.push(`capture:${label}:${id}`);
      });
      const releasePointerCapture = vi.fn((id: number) => {
        if (capturedId === id) capturedId = null;
        order.push(`release:${label}:${id}`);
      });
      Object.assign(el, {
        setPointerCapture,
        hasPointerCapture: (id: number) => capturedId === id,
        releasePointerCapture,
      });
      return { setPointerCapture, releasePointerCapture };
    };
    const send = async (
      target: Element,
      type: string,
      x: number,
      pointerId: number,
      elapsedMs?: number
    ) =>
      act(async () => {
        if (elapsedMs !== undefined) now += elapsedMs;
        else if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        const ev = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
        Object.defineProperty(ev, 'pointerId', { value: pointerId });
        target.dispatchEvent(ev);
      });

    const freezeBlock = lane.querySelector<HTMLElement>('[data-review-removal-key="edit:f1"]')!;
    const cutBlock = lane.querySelector<HTMLElement>(
      `[data-review-removal-key="edit:${cutEdit.id}"]`
    )!;
    const transBlock = lane.querySelector<HTMLElement>('[data-review-removal-key="edit:t1"]')!;
    const styleBlock = lane.querySelector<HTMLElement>(
      '[data-review-removal-key="source-style:style-1"]'
    )!;
    const freezeCap = attachCapture(freezeBlock, 'freeze');
    attachCapture(cutBlock, 'cut');
    attachCapture(transBlock, 'trans');
    attachCapture(styleBlock, 'style');

    // 1. Freeze body selects immediately without pointer capture; freeze end handle captures
    // and sets drag-edge on pointerDown.
    await send(freezeBlock, 'pointerdown', 100, 1);
    expect(freezeCap.setPointerCapture).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(freezeEdit);
    const freezeEnd = freezeBlock.querySelector<HTMLButtonElement>('[data-edge="end"]')!;
    await send(freezeEnd, 'pointerdown', 150, 2);
    expect(freezeCap.setPointerCapture).toHaveBeenCalledWith(2);
    expect(freezeBlock.getAttribute('data-drag-edge')).toBe('end');
    await send(freezeBlock, 'pointerup', 150, 2);
    expect(freezeBlock.getAttribute('data-drag-edge')).toBeNull();

    // 2. Cut move: drag-edge stays null on pointerDown & pre-intent, activates on hold+6px,
    // ignores foreign pointerId cancel, and cancels on matching pointerId.
    await send(cutBlock, 'pointerdown', 200, 10);
    expect(cutBlock.getAttribute('data-drag-edge')).toBeNull();
    await send(cutBlock, 'pointermove', 203, 10, 10);
    expect(cutBlock.getAttribute('data-drag-edge')).toBeNull();
    await send(cutBlock, 'pointermove', 250, 10, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(cutBlock.getAttribute('data-drag-edge')).toBe('move');
    await send(cutBlock, 'pointercancel', 250, 99);
    await send(cutBlock, 'lostpointercapture', 250, 99);
    expect(cutBlock.getAttribute('data-drag-edge')).toBe('move');
    await send(cutBlock, 'lostpointercapture', 250, 10);
    expect(cutBlock.getAttribute('data-drag-edge')).toBeNull();
    expect(cutBlock.style.left).toBe('20%');
    expect(onChangeEdit).not.toHaveBeenCalled();

    // 3. Transition split: unset on pointerDown, sets split after 4px resize intent,
    // ignores foreign cancel, and cancels on matching pointercancel.
    const splitHandle = transBlock.querySelector<HTMLButtonElement>('[data-edge="split"]')!;
    await send(splitHandle, 'pointerdown', 550, 20);
    expect(transBlock.getAttribute('data-drag-edge')).toBeNull();
    await send(transBlock, 'pointermove', 580, 20, 0);
    expect(transBlock.getAttribute('data-drag-edge')).toBe('split');
    await send(transBlock, 'pointercancel', 580, 99);
    expect(transBlock.getAttribute('data-drag-edge')).toBe('split');
    await send(transBlock, 'pointercancel', 580, 20);
    expect(transBlock.getAttribute('data-drag-edge')).toBeNull();
    expect(onChangeEdit).not.toHaveBeenCalled();

    // 4. Style block: resize edge on pointerDown, move edge only after drag-intent, pointerId cancel filtering, and capture->release->select/commit order.
    const styleStart = styleBlock.querySelector<HTMLButtonElement>('[data-edge="start"]')!;
    await send(styleStart, 'pointerdown', 700, 30);
    expect(styleBlock.getAttribute('data-drag-edge')).toBe('start');
    await send(styleBlock, 'pointerup', 700, 30);
    expect(styleBlock.getAttribute('data-drag-edge')).toBeNull();

    order.length = 0;
    await send(styleBlock, 'pointerdown', 750, 31);
    expect(styleBlock.getAttribute('data-drag-edge')).toBeNull();
    await send(styleBlock, 'pointerup', 750, 31);
    expect(order).toEqual(['capture:style:31', 'release:style:31', 'select-style:style-1']);

    order.length = 0;
    await send(styleBlock, 'pointerdown', 750, 32);
    await send(styleBlock, 'pointermove', 753, 32, 10);
    expect(styleBlock.getAttribute('data-drag-edge')).toBeNull();
    await send(styleBlock, 'pointermove', 700, 32, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(styleBlock.getAttribute('data-drag-edge')).toBe('move');
    await send(styleBlock, 'pointercancel', 700, 99);
    await send(styleBlock, 'lostpointercapture', 700, 99);
    expect(styleBlock.getAttribute('data-drag-edge')).toBe('move');
    await send(styleBlock, 'pointerup', 700, 32);
    expect(order).toEqual(['capture:style:32', 'release:style:32', 'commit-style:style-1']);
  }
);
