import { describe, expect, it } from 'vitest';
import {
  layoutOffsets,
  snapLayout,
  unionBox,
  type Box,
  type Delta,
  type Guide,
  type LayoutAction,
  type Locks,
} from './graphic-layout';

const FRAME: Box = { x: 0, y: 0, width: 1000, height: 600 };

function translate(box: Box, delta: Delta): Box {
  return { x: box.x + delta.x, y: box.y + delta.y, width: box.width, height: box.height };
}

describe('unionBox', () => {
  it('returns a zero box for empty input', () => {
    expect(unionBox([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('computes the tight bounding box for multiple boxes without mutating inputs', () => {
    const boxes: Box[] = [
      { x: 40, y: 80, width: 60, height: 30 },
      { x: 10, y: 20, width: 25, height: 150 },
      { x: 90, y: 50, width: 50, height: 40 },
    ];
    const snapshot = structuredClone(boxes);
    expect(unionBox(boxes)).toEqual({ x: 10, y: 20, width: 130, height: 150 });
    expect(boxes).toEqual(snapshot);
  });
});

describe('layoutOffsets', () => {
  const selection: Box[] = [
    { x: 100, y: 50, width: 40, height: 20 },
    { x: 200, y: 120, width: 60, height: 40 },
    { x: 150, y: 80, width: 20, height: 30 },
  ];

  it('returns empty offsets for empty input', () => {
    expect(layoutOffsets([], 'left')).toEqual([]);
  });

  it('aligns each box to the union box when frame is omitted and preserves order', () => {
    // Union: x=100..260 (centerX=180), y=50..160 (centerY=105)
    expect(layoutOffsets(selection, 'left')).toEqual([
      { x: 0, y: 0 },
      { x: -100, y: 0 },
      { x: -50, y: 0 },
    ]);
    expect(layoutOffsets(selection, 'centerX')).toEqual([
      { x: 60, y: 0 },
      { x: -50, y: 0 },
      { x: 20, y: 0 },
    ]);
    expect(layoutOffsets(selection, 'right')).toEqual([
      { x: 120, y: 0 },
      { x: 0, y: 0 },
      { x: 90, y: 0 },
    ]);
    expect(layoutOffsets(selection, 'top')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: -70 },
      { x: 0, y: -30 },
    ]);
    expect(layoutOffsets(selection, 'centerY')).toEqual([
      { x: 0, y: 45 },
      { x: 0, y: -35 },
      { x: 0, y: 10 },
    ]);
    expect(layoutOffsets(selection, 'bottom')).toEqual([
      { x: 0, y: 90 },
      { x: 0, y: 0 },
      { x: 0, y: 50 },
    ]);
  });

  it('moves the whole selection rigidly when frame is provided', () => {
    const actions: Array<[Exclude<LayoutAction, 'spreadX' | 'spreadY'>, Delta]> = [
      ['left', { x: -100, y: 0 }],
      ['centerX', { x: 320, y: 0 }],
      ['right', { x: 740, y: 0 }],
      ['top', { x: 0, y: -50 }],
      ['centerY', { x: 0, y: 195 }],
      ['bottom', { x: 0, y: 440 }],
    ];
    for (const [action, expected] of actions) {
      const offsets = layoutOffsets(selection, action, FRAME);
      expect(offsets).toEqual([expected, expected, expected]);
    }
  });

  it('returns zero offsets for spreadX and spreadY with fewer than three boxes', () => {
    expect(layoutOffsets([selection[0]!], 'spreadX')).toEqual([{ x: 0, y: 0 }]);
    expect(layoutOffsets(selection.slice(0, 2), 'spreadX')).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(layoutOffsets(selection.slice(0, 2), 'spreadY', FRAME)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('equalizes horizontal edge gaps for 3+ boxes while keeping extremes fixed and preserving order', () => {
    const boxes: Box[] = [
      { x: 300, y: 10, width: 50, height: 20 }, // rightmost (fixed)
      { x: 0, y: 20, width: 40, height: 20 }, // leftmost (fixed)
      { x: 50, y: 30, width: 20, height: 20 }, // middle 1
      { x: 90, y: 40, width: 60, height: 20 }, // middle 2
    ];
    // Available between 40 and 300 is 260; inner widths = 20 + 60 = 80; 3 gaps of 60 each.
    // Expected starts: [fixed 300, fixed 0, 40+60=100, 100+20+60=180]
    const offsets = layoutOffsets(boxes, 'spreadX');
    expect(offsets).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 90, y: 0 },
    ]);
    const moved = boxes
      .map((box, index) => translate(box, offsets[index]!))
      .sort((a, b) => a.x - b.x);
    expect(moved[1]!.x - (moved[0]!.x + moved[0]!.width)).toBeCloseTo(60, 8);
    expect(moved[2]!.x - (moved[1]!.x + moved[1]!.width)).toBeCloseTo(60, 8);
    expect(moved[3]!.x - (moved[2]!.x + moved[2]!.width)).toBeCloseTo(60, 8);
  });

  it('equalizes vertical edge gaps for 3+ boxes while keeping extremes fixed', () => {
    const boxes: Box[] = [
      { x: 10, y: 200, width: 30, height: 40 }, // bottom (fixed)
      { x: 10, y: 40, width: 30, height: 20 }, // middle
      { x: 10, y: 0, width: 30, height: 20 }, // top (fixed)
    ];
    // Available between 20 and 200 is 180; inner height = 20; 2 gaps of 80 each -> middle at y = 100.
    const offsets = layoutOffsets(boxes, 'spreadY');
    expect(offsets).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 60 },
      { x: 0, y: 0 },
    ]);
  });
});

it('keeps the outside centers stable when a wide central graphic contains both labels', () => {
  const boxes = [
    { x: 30, y: 0, width: 20, height: 10 },
    { x: 0, y: 0, width: 120, height: 50 },
    { x: 90, y: 0, width: 20, height: 10 },
  ];
  expect(layoutOffsets(boxes, 'spreadX')).toEqual([
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 0 },
  ]);
});

describe('snapLayout', () => {
  it('captures within 6 CSS px, holds up to 10 CSS px, and releases beyond 10 CSS px', () => {
    const box: Box = { x: 400, y: 100, width: 100, height: 60 };
    // Frame centerX is 500; box centerX at delta.x = 50 is 500.
    // Outside 6px capture (delta.x = 43 -> centerX = 493, dist = 7)
    const outside = snapLayout(box, { x: 43, y: 0 }, [], FRAME, {}, true);
    expect(outside.delta).toEqual({ x: 43, y: 0 });
    expect(outside.locks).toEqual({});

    // At 6px boundary (delta.x = 44 -> centerX = 494, dist = 6) captures to delta.x = 50
    const captured = snapLayout(box, { x: 44, y: 0 }, [], FRAME, {}, true);
    expect(captured.delta).toEqual({ x: 50, y: 0 });
    expect(captured.locks).not.toEqual({});
    const alignGuide = captured.guides.find((guide) => guide.distance === undefined);
    expect(alignGuide).toEqual({ axis: 'x', position: 500, from: 0, to: 600 });

    // Holds at 10px away from target (delta.x = 40 -> centerX = 490, dist = 10)
    const held = snapLayout(box, { x: 40, y: 0 }, [], FRAME, captured.locks, true);
    expect(held.delta).toEqual({ x: 50, y: 0 });
    expect(held.locks).toEqual(captured.locks);

    // Releases beyond 10px (delta.x = 39 -> centerX = 489, dist = 11)
    const released = snapLayout(box, { x: 39, y: 0 }, [], FRAME, held.locks, true);
    expect(released.delta).toEqual({ x: 39, y: 0 });
    expect(released.locks).toEqual({});
  });

  it('snaps to peer edges and centers on both axes and spans alignment guides across matched peers', () => {
    const box: Box = { x: 100, y: 200, width: 80, height: 40 };
    const peer: Box = { x: 250, y: 40, width: 100, height: 60 };
    // Move so box.right (100+dx+80) is 4px from peer.left (250) => dx = 66 snaps to 70 (box.right = 250)
    // and box.centerY (200+dy+20) is 3px from frame.centerY (300) => dy = 77 snaps to 80 (box.y = 280)
    const result = snapLayout(box, { x: 66, y: 77 }, [peer], FRAME, {}, true);
    expect(result.delta).toEqual({ x: 70, y: 80 });
    const alignGuides = result.guides.filter((guide) => guide.distance === undefined);
    expect(alignGuides).toContainEqual({ axis: 'x', position: 250, from: 40, to: 320 });
    expect(alignGuides).toContainEqual({ axis: 'y', position: 300, from: 0, to: 1000 });
  });

  it('snaps to equal intervals between two peers and emits spacing distance guides', () => {
    const leftPeer: Box = { x: 100, y: 200, width: 60, height: 40 }; // right = 160
    const rightPeer: Box = { x: 340, y: 200, width: 60, height: 40 }; // left = 340
    // Gap between peers is 180; moving width is 60 => equal gap = 60, snapped x = 220.
    const box: Box = { x: 200, y: 200, width: 60, height: 40 };
    const result = snapLayout(box, { x: 16, y: 0 }, [leftPeer, rightPeer], FRAME, {}, true, 'x');
    expect(result.delta).toEqual({ x: 20, y: 0 });
    const distanceGuides = result.guides.filter((guide) => guide.distance !== undefined);
    expect(distanceGuides).toEqual([
      { axis: 'y', position: 220, from: 160, to: 220, distance: 60 },
      { axis: 'y', position: 220, from: 280, to: 340, distance: 60 },
    ]);

    // Spacing lock also holds up to 10px and releases past 10px
    const held = snapLayout(
      box,
      { x: 29, y: 0 },
      [leftPeer, rightPeer],
      FRAME,
      result.locks,
      true,
      'x'
    );
    expect(held.delta).toEqual({ x: 20, y: 0 });

    const released = snapLayout(
      box,
      { x: 31, y: 0 },
      [leftPeer, rightPeer],
      FRAME,
      held.locks,
      true,
      'x'
    );
    expect(released.delta).toEqual({ x: 31, y: 0 });
    expect(released.locks).toEqual({});
  });

  it('snaps to equal intervals extending an adjacent pair on trailing and leading sides', () => {
    const first: Box = { x: 100, y: 100, width: 50, height: 40 }; // 100..150
    const second: Box = { x: 180, y: 100, width: 50, height: 40 }; // 180..230, gap = 30
    const box: Box = { x: 250, y: 100, width: 50, height: 40 };
    // Trailing equal gap => snapped x = 260 (delta.x = 10); raw delta.x = 6 is 4px away
    const trailing = snapLayout(box, { x: 6, y: 0 }, [first, second], FRAME, {}, true, 'x');
    expect(trailing.delta).toEqual({ x: 10, y: 0 });
    expect(trailing.guides).toEqual([
      { axis: 'y', position: 120, from: 150, to: 180, distance: 30 },
      { axis: 'y', position: 120, from: 230, to: 260, distance: 30 },
    ]);

    // Leading equal gap => snapped x = 100 - 30 - 50 = 20 (delta.x = -230); raw delta.x = -226 is 4px away
    const leading = snapLayout(box, { x: -226, y: 0 }, [first, second], FRAME, {}, true, 'x');
    expect(leading.delta).toEqual({ x: -230, y: 0 });
    expect(leading.guides).toEqual([
      { axis: 'y', position: 120, from: 70, to: 100, distance: 30 },
      { axis: 'y', position: 120, from: 150, to: 180, distance: 30 },
    ]);
  });

  it('ignores peers without cross-axis overlap for spacing and distance guides', () => {
    const distantA: Box = { x: 100, y: 450, width: 50, height: 40 };
    const distantB: Box = { x: 180, y: 450, width: 50, height: 40 };
    const box: Box = { x: 250, y: 100, width: 50, height: 40 };
    // Would match trailing gap at x=260 if cross-axis overlap were ignored
    const result = snapLayout(box, { x: 6, y: 0 }, [distantA, distantB], FRAME, {}, true, 'x');
    expect(result.delta).toEqual({ x: 6, y: 0 });
    // Nearest distances fall back to frame edges (left: 0..256, right: 306..1000)
    expect(result.guides).toEqual([
      { axis: 'y', position: 120, from: 0, to: 256, distance: 256 },
      { axis: 'y', position: 120, from: 306, to: 1000, distance: 694 },
    ]);
  });

  it('restricts movement and guides to the requested axis', () => {
    const box: Box = { x: 400, y: 200, width: 100, height: 60 };
    const result = snapLayout(box, { x: 48, y: 70 }, [], FRAME, {}, true, 'x');
    expect(result.delta).toEqual({ x: 50, y: 0 });
    // Vertical alignment guide (axis 'x') + horizontal nearest distance guides (axis 'y'), no Y-axis lock
    expect(result.locks.y).toBeUndefined();
    expect(result.locks.x).toBeDefined();
    expect(
      result.guides.every((guide: Guide) =>
        guide.distance === undefined ? guide.axis === 'x' : guide.axis === 'y'
      )
    ).toBe(true);
  });

  it('does not snap and clears locks when disabled, while still reporting nearest distances', () => {
    const box: Box = { x: 400, y: 100, width: 100, height: 60 };
    const peer: Box = { x: 200, y: 110, width: 50, height: 40 };
    const locked = snapLayout(box, { x: 48, y: 0 }, [peer], FRAME, {}, true);
    expect(locked.locks.x).toBeDefined();

    const previousLocks: Locks = locked.locks;
    const disabled = snapLayout(box, { x: 48, y: 15 }, [peer], FRAME, previousLocks, false);
    expect(disabled.delta).toEqual({ x: 48, y: 15 });
    expect(disabled.locks).toEqual({});
    // No alignment guides (all guides are distance guides)
    expect(disabled.guides.every((guide) => guide.distance !== undefined)).toBe(true);
    // Left distance to peer (250..448 = 198), right to frame (548..1000 = 452),
    // top to frame (0..115 = 115), bottom to frame (175..600 = 425)
    expect(disabled.guides).toEqual([
      { axis: 'y', position: 132.5, from: 250, to: 448, distance: 198 },
      { axis: 'y', position: 145, from: 548, to: 1000, distance: 452 },
      { axis: 'x', position: 498, from: 0, to: 115, distance: 115 },
      { axis: 'x', position: 498, from: 175, to: 600, distance: 425 },
    ]);
  });
});
