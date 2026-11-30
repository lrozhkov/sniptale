import { expect, it } from 'vitest';
import {
  createQuickEditWebcam,
  quickEditWebcamFrameAt,
  quickEditWebcamCropAt,
  quickEditWebcamPlacementAt,
  quickEditWebcamScreenPlacementAt,
  type QuickEditWebcam,
} from './advanced/webcam';
import { buildReviewCameraTimeMap, buildReviewTimeMap, createReviewDisplayMap } from './timeline';
import { projectReviewWebcam } from './timeline-placement';
import { MAX_REVIEW_VISUAL_ANCHOR_SPANS } from './visual-anchor';
import {
  anchorReviewWebcam,
  moveAnchoredReviewWebcamPosition,
  reviewWebcamDisplayPositions,
} from './webcam-anchors';
import type { ReviewEdit } from './types';
import type { ReviewTimeSegment } from './time-segment';

const scene = { width: 160, height: 90 };
const sourceDuration = 12;
const makeCamera = (): QuickEditWebcam => ({
  ...createQuickEditWebcam('project-asset:camera', scene, scene),
  timeDomain: 'result',
});
const cut: ReviewEdit = {
  id: 'cut',
  kind: 'cut',
  start: 2,
  end: 5,
  requestedStart: 2,
  requestedEnd: 5,
};

it('keeps a newly inserted Freeze hidden when it holds a hidden source frame', () => {
  const camera = makeCamera();
  camera.hiddenRanges = [{ id: 'hidden', start: 5.5, end: 7.5 }];
  const authored = anchorReviewWebcam(camera, buildReviewTimeMap(sourceDuration, []))!;
  const freeze: ReviewEdit = {
    id: 'hold-in-hidden',
    kind: 'freeze',
    start: 6.5,
    end: 6.5,
    requestedStart: 6.5,
    requestedEnd: 6.5,
    duration: 2,
    frameTime: 6.48,
    frameDuration: 0.04,
  };
  const segments = buildReviewTimeMap(sourceDuration, [cut, freeze]);
  const projected = projectReviewWebcam(authored, segments)!;
  expect(projected.hiddenRanges).toEqual([{ id: 'hidden', start: 2.5, end: 6.5 }]);
  expect(quickEditWebcamFrameAt(projected, 6.48, 12, 4)).toBeNull();
  expect(quickEditWebcamFrameAt(projected, 7.6, 12, 6.6)).not.toBeNull();
});

it('continues authored layout and crop at the Cut seam after two points collapse onto it', () => {
  const camera = makeCamera();
  camera.positions = [
    {
      id: 'first',
      time: 3.5,
      placement: camera.placement,
      split: 'right',
      screenBehavior: 'shrink',
      crop: { zoom: 2, panX: -0.5, panY: 0 },
      transition: { type: 'ease-in-out', duration: 0.5 },
    },
    {
      id: 'second',
      time: 4.15,
      placement: { ...camera.placement, x: 0.1 },
      split: 'left',
      screenBehavior: 'shift',
      crop: { zoom: 3, panX: 0.5, panY: 0.25 },
      transition: { type: 'shrink', duration: 1.1 },
    },
    {
      id: 'after',
      time: 7.5,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  camera.hiddenRanges = [
    { id: 'inside', start: 2.4, end: 3.3 },
    { id: 'crossing', start: 4.2, end: 7.2 },
  ];
  const original = structuredClone(camera);
  const initial = buildReviewTimeMap(sourceDuration, []);
  const anchored = anchorReviewWebcam(camera, initial)!;
  const map = buildReviewTimeMap(sourceDuration, [cut]);
  const projected = projectReviewWebcam(anchored, map)!;

  expect(projectReviewWebcam(anchored, map)).toBe(projected);
  expect(projected.positions.map(({ id, time }) => [id, time])).toEqual([
    ['second', 2],
    ['after', 4.5],
  ]);
  expect(projected.hiddenRanges).toEqual([{ id: 'crossing', start: 2, end: 4.2 }]);
  expect(anchored.positions).toMatchObject(camera.positions);
  expect(anchored.hiddenRanges).toMatchObject(camera.hiddenRanges);
  expect(camera).toEqual(original);

  for (const sourceTime of [5, 5.08, 5.2, 5.3]) {
    const resultTime = sourceTime - 3;
    const expected = quickEditWebcamPlacementAt(camera, sourceTime);
    const actual = quickEditWebcamPlacementAt(projected, resultTime);
    expect(actual.x).toBeCloseTo(expected.x, 9);
    expect(actual.width).toBeCloseTo(expected.width, 9);
    const expectedCrop = quickEditWebcamCropAt(camera, sourceTime);
    const actualCrop = quickEditWebcamCropAt(projected, resultTime);
    expect(actualCrop.zoom).toBeCloseTo(expectedCrop.zoom, 9);
    expect(actualCrop.panX).toBeCloseTo(expectedCrop.panX, 9);
    const expectedScreen = quickEditWebcamScreenPlacementAt(camera, sourceTime);
    const actualScreen = quickEditWebcamScreenPlacementAt(projected, sourceTime, resultTime);
    expect(actualScreen.x).toBeCloseTo(expectedScreen.x, 9);
    expect(actualScreen.width).toBeCloseTo(expectedScreen.width, 9);
  }

  const reopened = projectReviewWebcam(anchored, initial)!;
  expect(reopened.positions).toEqual(camera.positions);
  expect(reopened.hiddenRanges).toEqual(camera.hiddenRanges);
});

it('retains Freeze offsets when earlier Speed and Cut change its result position', () => {
  const speed: ReviewEdit = {
    id: 'fast',
    kind: 'speed',
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
    rate: 2,
    audio: 'speed',
  };
  const freeze: ReviewEdit = {
    id: 'freeze',
    kind: 'freeze',
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  const earlyCut: ReviewEdit = {
    ...cut,
    start: 0.5,
    end: 1,
    requestedStart: 0.5,
    requestedEnd: 1,
  };
  const camera = makeCamera();
  camera.positions = [
    {
      id: 'during-freeze',
      time: 3.5,
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  camera.hiddenRanges = [{ id: 'hidden-freeze', start: 3.25, end: 4.25 }];

  const anchored = anchorReviewWebcam(camera, buildReviewTimeMap(sourceDuration, [speed, freeze]))!;
  expect(anchored.positions[0]?.pointAnchor).toEqual({
    sourceTime: 4,
    freezeId: 'freeze',
    offset: 0.5,
  });
  const display = createReviewDisplayMap(sourceDuration, [earlyCut, speed, freeze]);
  const moved = moveAnchoredReviewWebcamPosition(anchored, display, 'during-freeze', 5.25);
  expect(moved.positions[0]?.pointAnchor).toEqual({
    sourceTime: 4,
    freezeId: 'freeze',
    offset: 1.25,
  });
  expect(reviewWebcamDisplayPositions(moved, display)[0]?.time).toBe(5.25);
  expect(
    projectReviewWebcam(moved, buildReviewTimeMap(sourceDuration, [speed, freeze]))?.positions[0]
      ?.time
  ).toBe(4.25);
  expect(moved.hiddenRanges).toEqual(anchored.hiddenRanges);
  const projected = projectReviewWebcam(
    anchored,
    buildReviewTimeMap(sourceDuration, [earlyCut, speed, freeze])
  )!;
  expect(projected.positions[0]?.time).toBe(3);
  expect(projected.hiddenRanges).toEqual([{ id: 'hidden-freeze', start: 2.75, end: 3.75 }]);

  const coveringCut = { ...cut, start: 3, end: 5, requestedStart: 3, requestedEnd: 5 };
  const masked = buildReviewCameraTimeMap(sourceDuration, [speed, freeze, coveringCut]);
  expect(projectReviewWebcam(anchored, masked)?.positions).toMatchObject([
    { id: 'during-freeze', time: 2 },
  ]);
  const maskedShortened = buildReviewCameraTimeMap(sourceDuration, [
    speed,
    { ...freeze, duration: 0.4 },
    coveringCut,
  ]);
  expect(projectReviewWebcam(anchored, maskedShortened)?.positions).toEqual([]);
  expect(
    projectReviewWebcam(anchored, buildReviewTimeMap(sourceDuration, [speed, coveringCut]))
      ?.positions
  ).toEqual([]);

  const shortened = projectReviewWebcam(
    anchored,
    buildReviewTimeMap(sourceDuration, [speed, { ...freeze, duration: 0.4 }])
  )!;
  expect(shortened.positions).toEqual([]);
  expect(shortened.hiddenRanges).toEqual([{ id: 'hidden-freeze', start: 3.25, end: 3.4 }]);

  const withoutFreeze = projectReviewWebcam(anchored, buildReviewTimeMap(sourceDuration, [speed]))!;
  expect(withoutFreeze.positions).toEqual([]);
  expect(withoutFreeze.hiddenRanges).toEqual([]);
  expect(
    projectReviewWebcam(anchored, buildReviewTimeMap(sourceDuration, [speed, freeze]))!.positions
  ).toEqual(camera.positions);
});

it('keeps the last held pose when a moved Freeze and a point share a Cut seam', () => {
  const camera = makeCamera();
  camera.positions = [
    {
      id: 'held',
      time: 3.5,
      pointAnchor: { sourceTime: 3, freezeId: 'hold', offset: 0.5 },
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
    {
      id: 'before-moved-hold',
      time: 7.5,
      pointAnchor: { sourceTime: 7.5 },
      placement: camera.placement,
      transition: { type: 'none', duration: 0 },
    },
  ];
  const segments = buildReviewCameraTimeMap(sourceDuration, [
    { ...cut, start: 7, end: 9, requestedStart: 7, requestedEnd: 9 },
    {
      id: 'hold',
      kind: 'freeze',
      start: 8,
      end: 8,
      requestedStart: 8,
      requestedEnd: 8,
      duration: 1,
      frameTime: 7.99,
      frameDuration: 0.04,
    },
  ]);
  expect(projectReviewWebcam(camera, segments)?.positions).toMatchObject([{ id: 'held', time: 7 }]);
});

it('returns a refusal without changing the camera if a hidden interval exceeds its span budget', () => {
  const count = MAX_REVIEW_VISUAL_ANCHOR_SPANS + 1;
  const segments = Array.from({ length: count }, (_, index): ReviewTimeSegment => ({
    kind: 'keep',
    rate: 1,
    sourceStart: index,
    sourceEnd: index + 1,
    resultStart: index,
    resultEnd: index + 1,
  }));
  const camera = makeCamera();
  camera.hiddenRanges = [{ id: 'many', start: 0, end: count }];
  const original = structuredClone(camera);

  expect(anchorReviewWebcam(camera, segments)).toBeNull();
  expect(camera).toEqual(original);
});
