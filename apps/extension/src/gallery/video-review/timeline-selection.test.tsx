// @vitest-environment jsdom
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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

beforeEach(() => {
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
          onEdit={vi.fn()}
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
      target.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, ...extra })
      );
    });
  return {
    block,
    start: block.querySelector('[data-edge="start"]')!,
    end: block.querySelector('[data-edge="end"]')!,
    event,
  };
}

type PointerInit = { altKey?: boolean };

const cut = (start: number, end: number): ReviewEdit => ({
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
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('600px');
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
  await lane.event(lane.block, 'pointerup', 605);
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
  await lane.event(lane.block, 'pointerup', 305);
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
  await lane.event(lane.block, 'pointerup', 600);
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
    root.render(
      <ReviewSourceLane
        duration={10}
        time={0}
        selection={{ kind: 'point', time: 0 }}
        annotations={[note]}
        onSeek={vi.fn()}
        onSelect={vi.fn()}
        onComment={onComment}
      />
    )
  );
  const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
  const marker = lane.querySelector<HTMLButtonElement>('button')!;
  expect(Number.parseFloat(marker.style.top) + 16).toBeLessThanOrEqual(0);
  expect(marker.style.height).toBe('16px');
  expect(marker.style.left).toBe('20%');
  expect(marker.style.width).toBe('40%');
  expect(marker.title).toBe(note.text);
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
    await lane.event(lane.block, 'pointermove', at + 5);
    await lane.event(lane.block, 'pointerup', at + 5);
    expect(change).toHaveBeenLastCalledWith(edit, {
      kind: 'range',
      start: edge === 'end' ? 2 : 2.05,
      end: edge === 'start' ? 4 : 4.05,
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
    await lane.event(lane.block, 'pointermove', 205);
    expect(lane.block.style.left).toBe('20%');
    expect(lane.block.style.width).toBe('20%');
    await lane.event(lane.block, 'pointerup', 205);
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
  await lane.event(lane.block, 'pointerup', 655);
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
  await event(block, 'pointerup', 405);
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
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, button: 0, ...extra })
      );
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

  // Disabled rangeEnabled blocks pointer drags and keyboard resize.
  refs = renderStyleLane(false);
  expect(refs.body.disabled).toBe(true);
  expect(refs.startHandle.disabled).toBe(true);
  expect(refs.endHandle.disabled).toBe(true);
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
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, button: 0, ...extra })
      );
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
