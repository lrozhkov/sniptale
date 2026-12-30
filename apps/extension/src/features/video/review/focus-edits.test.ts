import { sequenceFixture } from './montage/test-support';
import { quickEditFocusConflicts } from './advanced/focus-layout';
import { createQuickEditSpotlight } from '../project/scene/focus-appearance';
import { expect, it } from 'vitest';
import { spatialFocus, createQuickEditZoomRegion } from './advanced/zoom';

import { evaluateQuickEditCameraAtTime } from './advanced/scene';
import {
  hasReviewBindingConflict,
  placeReviewFocus,
  projectReviewFocus,
  reviewFocusSourceRange,
  reconcileReviewFocus,
} from './focus-edits';
import { SpeedRamp } from './speed-ramp';
import { evaluateQuickEditFocusPhase } from './advanced/focus-keyframes';
import { buildReviewTimeMap } from './timeline';
import type { ReviewEdit } from './types';

const cut = (start: number, end: number): ReviewEdit => ({
  id: 'cut',
  kind: 'cut',
  start,
  end,
  requestedStart: start,
  requestedEnd: end,
});
const focus = (id: string, start: number, end: number) =>
  createQuickEditZoomRegion({ id, at: start, duration: end - start });

it('removes partial intersections for both effects, preserves touching boundaries and breaks a cut gap', () => {
  const regions = [
    { ...focus('left', 0, 2), linkTo: 'right', linkEasing: 'linear' as const },
    { ...focus('inside', 2, 3), spotlight: createQuickEditSpotlight() },
    focus('partial', 3, 5),
    focus('right', 6, 8),
  ];
  expect(
    reconcileReviewFocus({ regions, duration: 12, before: [], after: [cut(2, 4)], edit: cut(2, 4) })
  ).toEqual([focus('left', 0, 2), focus('right', 4, 6)]);
});

it('retains authored focus and link through a partial and full cut, then restores placement', () => {
  const regions = [
    { ...focus('first', 1, 3), linkTo: 'second', linkEasing: 'linear' as const },
    { ...focus('second', 4, 6), spotlight: createQuickEditSpotlight() },
  ];
  const removed = cut(2, 6);
  const hidden = reconcileReviewFocus({
    regions,
    duration: 10,
    before: [],
    after: [removed],
    edit: removed,
    preserveUnderCuts: true,
  });
  expect(hidden).toMatchObject([
    { id: 'first', linkTo: 'second', linkEasing: 'linear', sourceAnchor: { start: 1, end: 3 } },
    { id: 'second', sourceAnchor: { start: 4, end: 6 } },
  ]);
  expect(projectReviewFocus(hidden, buildReviewTimeMap(10, [removed]))).toMatchObject([
    { id: 'first', start: 1, end: 2 },
  ]);
  expect(
    reconcileReviewFocus({
      regions: hidden,
      duration: 10,
      before: [removed],
      after: [],
      edit: null,
      preserveUnderCuts: true,
    })
  ).toMatchObject(regions);
});

it('does not replay focus transitions at an internal cut boundary', () => {
  const authored = { ...focus('held', 1, 5), sourceAnchor: { start: 1, end: 5 } };
  const slices = projectReviewFocus([authored], buildReviewTimeMap(8, [cut(2, 4)]));
  expect(slices).toHaveLength(2);
  expect(slices[0]?.exit.type).toBe('none');
  expect(slices[1]?.enter.type).toBe('none');
  expect(evaluateQuickEditCameraAtTime(slices, 1.9)).toEqual(authored.transform);
  expect(evaluateQuickEditCameraAtTime(slices, 2.1)).toEqual(authored.transform);
  expect(authored.enter.type).not.toBe('none');
  expect(authored.exit.type).not.toBe('none');
});

it('projects authored focus transitions with video Speed without changing source duration', () => {
  const authored = { ...focus('held', 2, 6), sourceAnchor: { start: 2, end: 6 } };
  const speed: ReviewEdit = { ...cut(2, 6), kind: 'speed', rate: 2, audio: 'speed' };
  const projected = projectReviewFocus([authored], buildReviewTimeMap(10, [speed]));
  expect(projected[0]).toMatchObject({ start: 2, end: 4 });
  expect(projected[0]!.enter.duration).toBeCloseTo(0.15);
  expect(projected[0]!.exit.duration).toBeCloseTo(0.15);
  expect(authored.enter.duration).toBe(0.3);
  expect(authored.sourceAnchor).toEqual({ start: 2, end: 6 });
});

it('preserves unrelated links and source anchors across cut changes with existing speed', () => {
  const speed: ReviewEdit = { ...cut(0, 4), id: 'speed', kind: 'speed', rate: 2, audio: 'speed' };
  const regions = [{ ...focus('a', 5, 6), linkTo: 'b' }, focus('b', 7, 8)];
  const before = [speed];
  const after = [speed, cut(4, 6)];
  const changed = reconcileReviewFocus({ regions, duration: 12, before, after, edit: cut(4, 6) });
  expect(changed).toEqual([{ ...focus('a', 3, 4), linkTo: 'b' }, focus('b', 5, 6)]);
  expect(
    reconcileReviewFocus({
      regions: changed,
      duration: 12,
      before: after,
      after: before,
      edit: null,
    })
  ).toEqual(regions);
  const moved = cut(10, 11);
  expect(
    reconcileReviewFocus({
      regions: changed,
      duration: 12,
      before: after,
      after: [speed, moved],
      edit: moved,
    })
  ).toEqual(regions);
});

it('anchors focus when a speed edit is inserted or changed and does not revive dormant regions', () => {
  const speed: ReviewEdit = { ...cut(0, 4), kind: 'speed', rate: 2, audio: 'speed' };
  const dormant = { ...focus('dormant', 20, 22), dormant: true };
  const regions = [focus('active', 2, 6), dormant];
  expect(
    reconcileReviewFocus({ regions, duration: 12, before: [], after: [speed], edit: speed })
  ).toEqual([focus('active', 1, 4), dormant]);
});

it('projects fitted legacy phases through mixed Speed without mutating authored history', () => {
  const original = {
    ...focus('legacy', 0, 10),
    sourceAnchor: { start: 0, end: 10 },
    enter: { type: 'linear' as const, duration: 8 },
    exit: { type: 'linear' as const, duration: 8 },
  };
  const map = buildReviewTimeMap(10, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 5,
      requestedStart: 0,
      requestedEnd: 5,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const projected = projectReviewFocus([original], map);
  expect(projected[0]).toMatchObject({
    start: 0,
    end: 7.5,
    enter: { duration: 2.5 },
    exit: { duration: 5 },
  });
  expect(evaluateQuickEditCameraAtTime(projected, 1.25).scale).toBeCloseTo(1.25);
  expect(evaluateQuickEditCameraAtTime(projected, 2.5).scale).toBeCloseTo(1.5);
  expect(evaluateQuickEditCameraAtTime(projected, 5).scale).toBeCloseTo(1.25);
  expect(original.enter.duration).toBe(8);
});

it('bounds output phases by each surviving cut slice', () => {
  const original = {
    ...focus('cut', 0, 10),
    sourceAnchor: { start: 0, end: 10 },
    enter: { type: 'linear' as const, duration: 5 },
    exit: { type: 'linear' as const, duration: 5 },
  };
  const projected = projectReviewFocus([original], buildReviewTimeMap(10, [cut(2, 4)]));
  expect(projected).toHaveLength(2);
  expect(projected[0]).toMatchObject({
    start: 0,
    end: 2,
    enter: { duration: 2 },
    exit: { type: 'none', duration: 0 },
  });
  expect(projected[1]).toMatchObject({
    start: 2,
    end: 8,
    enter: { type: 'none', duration: 0 },
    exit: { duration: 5 },
  });
  for (const item of projected)
    expect(item.enter.duration + item.exit.duration).toBeLessThanOrEqual(item.end - item.start);
  expect(original.enter.duration).toBe(5);
});

it('keeps the authored zoom link across a partially removed gap and restores it on undo', () => {
  const regions = [
    {
      ...focus('left', 0, 2),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      linkTo: 'right',
      linkEasing: 'linear' as const,
    },
    { ...focus('right', 6, 8), transform: { scale: 3, centerX: 0.5, centerY: 0.5 } },
  ];
  const edit = cut(3, 5);
  const authored = reconcileReviewFocus({
    regions,
    duration: 10,
    before: [],
    after: [edit],
    edit,
    preserveUnderCuts: true,
  });
  const projected = projectReviewFocus(authored, buildReviewTimeMap(10, [edit]));
  expect(projected[0]).toMatchObject({ linkTo: 'right', linkEasing: 'linear', end: 2 });
  expect(projected[1]).toMatchObject({ start: 4 });
  expect(evaluateQuickEditCameraAtTime(projected, 3).scale).toBeCloseTo(2.5);
  const restored = reconcileReviewFocus({
    regions: authored,
    duration: 10,
    before: [edit],
    after: [],
    edit: null,
    preserveUnderCuts: true,
  });
  expect(projectReviewFocus(restored, buildReviewTimeMap(10, []))).toMatchObject(
    regions.map(({ id, start, end, transform }) => ({ id, start, end, transform }))
  );
  expect(projectReviewFocus(restored, buildReviewTimeMap(10, []))[0]).toMatchObject({
    linkTo: 'right',
    linkEasing: 'linear',
  });
  const touching = projectReviewFocus(authored, buildReviewTimeMap(10, [cut(2, 6)]));
  expect(touching[0]).toMatchObject({ linkTo: 'right', end: 2 });
  expect(touching[1]).toMatchObject({ start: 2 });
});

it('holds camera phase without slowing the enter animation before an inserted frame', () => {
  const original = {
    ...focus('held-enter', 2, 8),
    sourceAnchor: { start: 2, end: 8 },
    enter: { type: 'linear' as const, duration: 2 },
    exit: { type: 'linear' as const, duration: 2 },
  };
  const map = buildReviewTimeMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 2,
      frameTime: 2.98,
      frameDuration: 0.04,
    },
  ]);
  const projected = projectReviewFocus([original], map);
  for (const [result] of [
    [2.5, 2.5],
    [3, 3],
    [4, 4],
    [4.99, 4.99],
    [5.5, 5.5],
    [8.5, 6.5],
  ]) {
    expect(evaluateQuickEditCameraAtTime(projected, result!).scale).toBeCloseTo(
      evaluateQuickEditCameraAtTime([{ ...original, end: 10 }], result!).scale,
      8
    );
  }
});

it('locks keyed sourceAnchor phaseClock across Cut and Speed without deleting hidden keys', () => {
  const original = {
    ...focus('keyframed', 0, 10),
    sourceAnchor: { start: 0, end: 10 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
    keys: [
      {
        id: 'k0',
        at: 0,
        family: 'zoom' as const,
        transition: 'linear' as const,
        transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'k1',
        at: 0.5,
        family: 'zoom' as const,
        transition: 'linear' as const,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      },
      {
        id: 'k2',
        at: 1,
        family: 'zoom' as const,
        transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
      },
    ],
  };
  const map = buildReviewTimeMap(10, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
    cut(4, 6),
  ]);
  const projected = projectReviewFocus([original], map);
  expect(projected).toHaveLength(2);
  expect(projected[0]?.phaseClock).toMatchObject({ offset: 0, rate: 2, duration: 10 });
  expect(projected[1]?.phaseClock).toMatchObject({ offset: 6, rate: 1, duration: 10 });
  // Result t=1 -> source 2 -> phase 0.2 -> scale 1.4.
  expect(evaluateQuickEditCameraAtTime(projected, 1).scale).toBeCloseTo(1.4, 8);
  // Result t=4 -> source 8 -> phase 0.8 -> scale 2.6.
  expect(evaluateQuickEditCameraAtTime(projected, 4).scale).toBeCloseTo(2.6, 8);
  // Authored key at 0.5 (source 5, inside cut [4,6)) is preserved intact on the authored region.
  expect(original.keys.map((key) => key.id)).toEqual(['k0', 'k1', 'k2']);
});

it('rebuilds the authored phase across a speed change, a hold and a removed source interval', () => {
  const map = buildReviewTimeMap(16, [
    { ...cut(0, 4), id: 'speed', kind: 'speed', rate: 2, audio: 'speed' },
    { ...cut(5, 5), id: 'hold', kind: 'freeze', duration: 2, frameTime: 5, frameDuration: 0.1 },
    cut(6, 8),
  ]);
  const camera = { ...focus('shot', 10, 11), sourceAnchor: { start: 10, end: 11 } };
  const moved = placeReviewFocus(camera, { start: 1, end: 7 }, map)!;
  expect(moved.sourceAnchor).toBeUndefined();
  expect(moved.visualAnchor).toEqual([
    { start: 2, end: 4, offset: 0, rate: 2 },
    { start: 4, end: 5, offset: 1, rate: 1 },
    { start: 0, end: 2, offset: 2, rate: 1, freezeId: 'hold', sourceTime: 5 },
    { start: 5, end: 6, offset: 4, rate: 1 },
    { start: 8, end: 9, offset: 5, rate: 1 },
  ]);
  const slices = projectReviewFocus([moved], map);
  expect(slices[0]?.start).toBe(1);
  expect(slices.at(-1)?.end).toBe(7);
  const again = placeReviewFocus(moved, { start: 3.5, end: 4.5 }, map)!;
  expect(again.visualAnchor).toEqual([
    { start: 0.5, end: 1.5, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 5 },
  ]);
  expect(placeReviewFocus(again, { start: 1, end: 15 }, map)).toBeNull();
});

it('distinguishes a display drag into a cut from an ordinary result-clock move', () => {
  const map = buildReviewTimeMap(10, [cut(3, 8)]);
  const current = focus('camera', 0, 2);
  const hidden = { start: 3, end: 6, visualAnchor: [{ start: 4, end: 7, offset: 0, rate: 1 }] };
  const placed = placeReviewFocus(current, hidden, map)!;
  expect(placed.visualAnchor).toEqual(hidden.visualAnchor);
  expect(projectReviewFocus([placed], map)).toEqual([]);
  expect(projectReviewFocus([placed], buildReviewTimeMap(10, []))).toMatchObject([
    { start: 4, end: 7 },
  ]);
  const moved = placeReviewFocus(current, { start: 3, end: 5 }, map)!;
  expect(moved).toMatchObject({ start: 3, end: 5, timeDomain: 'result' });
  expect(moved.visualAnchor).toBeUndefined();
  expect(placeReviewFocus(current, { start: 0, end: 1 }, [])).toBeNull();
  for (const [start, end] of [
    [-1, 2],
    [2, 2],
    [NaN, 2],
    [0, Infinity],
  ]) {
    expect(placeReviewFocus(current, { start: start!, end: end! }, map)).toBeNull();
  }
});

it.each([false, true])('keeps adjacent shots visible on different clocks (3D %s)', (spatial) => {
  const map = buildReviewTimeMap(10, [cut(0, 2)]);
  const effect = spatial ? { effect: '3d' as const } : {};
  const left = {
    ...focus('left', 4, 6),
    ...effect,
    timeDomain: 'result' as const,
    visualAnchor: [{ start: 4, end: 6, offset: 0, rate: 1 }],
  };
  const right = {
    ...focus('right', 4, 6),
    ...effect,
    timeDomain: 'result' as const,
    binding: 'timeline' as const,
  };
  expect(quickEditFocusConflicts([left], right)).toBe(false);
  expect(projectReviewFocus([left, right], map).map((s) => [s.start, s.end])).toEqual([
    [2, 4],
    [4, 6],
  ]);
});

it('protects the gap between linked fixed shots when a third shot moves inside it', () => {
  const fixed = {
    timeDomain: 'result' as const,
    effect: '3d' as const,
    binding: 'timeline' as const,
  };
  const moving = {
    ...focus('other', 7.5, 8.5),
    effect: '3d' as const,
    visualAnchor: [{ start: 7.5, end: 8.5, offset: 0, rate: 1 }],
  };
  const regions = [
    { ...focus('a', 1, 3), ...fixed, linkTo: 'b' },
    { ...focus('b', 5, 7), ...fixed },
    moving,
  ];
  expect(hasReviewBindingConflict(regions, buildReviewTimeMap(12, []))).toBe(false);
  expect(hasReviewBindingConflict(regions, buildReviewTimeMap(12, [cut(0, 4)]))).toBe(true);
});

it('checks timeline-bound camera conflicts per video', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const regions = ['a', 'b'].map((id) => ({
    ...spatialFocus(createQuickEditZoomRegion({ id, at: 1, duration: 3 })),
    binding: 'timeline' as const,
  }));
  const map = buildReviewTimeMap(12, []);
  expect(hasReviewBindingConflict(regions, map, sequence)).toBe(true);
  expect(
    hasReviewBindingConflict(regions, map, {
      ...sequence,
      tracks: [
        track,
        {
          ...track,
          id: 'B',
          clips: [],
          bindings: [
            { id: 'bound', kind: 'focus', itemId: 'b', position: 'layer', time: 'project' },
          ],
        },
      ],
    })
  ).toBe(false);
});

it('projects legacy source focus onto a ramp without moving its recording endpoints', () => {
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 8, curve: 'linear', inSeconds: 1, outSeconds: 1 },
    { mode: 'duration', duration: 3.5 }
  );
  const map = buildReviewTimeMap(10, [
    {
      ...cut(2, 8),
      kind: 'speed',
      rate: 2,
      audio: 'speed',
      ramp: ramp.store(),
    },
  ]);
  const sourceAnchor = { start: 2.625, end: 7.375 };
  const shot = { ...focus('recorded', sourceAnchor.start, sourceAnchor.end), sourceAnchor };
  const [presented] = projectReviewFocus([shot], map);
  expect(presented).toMatchObject({ start: 2.5, end: 5 });
  expect(reviewFocusSourceRange(presented!, map)).toEqual(sourceAnchor);
  expect(evaluateQuickEditFocusPhase(presented!, 3)).toBeCloseTo((3.5 - 2.625) / 4.75, 12);
});
