import { expect, it } from 'vitest';
import { previewHandles, resizeCursor } from './preview-selection';
import { rotationAt, shapePose, textPose } from './preview-transform';

const plane = { width: 400, height: 200 };
const frame = { x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: 0 };
const corners = [
  { x: 100, y: 50 },
  { x: 300, y: 50 },
  { x: 300, y: 150 },
  { x: 100, y: 150 },
];

it('keeps the opposite edge fixed when resizing in rotated local axes', () => {
  const next = shapePose(
    { ...frame, rotation: 90 },
    plane,
    5,
    { x: 200, y: 200 },
    { x: 200, y: 240 },
    false
  );
  expect(next).toMatchObject({ width: 0.6, height: 0.5, x: 0.2, y: 0.35 });
  expect(resizeCursor(90)).toBe('ns-resize');
});

it('moves the arrow tip around the fixed tail', () => {
  expect(shapePose(frame, plane, 5, { x: 300, y: 100 }, { x: 100, y: 300 }, true)).toMatchObject({
    x: 0,
    y: 0.75,
    width: 0.5,
    rotation: 90,
  });
});

it('scales text and its font around the opposite corner', () => {
  const result = textPose(frame, 0.04, plane, corners, 2, corners[2]!, { x: 400, y: 200 });
  expect(result).toMatchObject({
    fontSize: 0.06,
    transform: { x: 0.25, y: 0.25, width: 0.75, height: 0.75 },
  });
});

it('keeps animated ink centred when rotating a single moving title', () => {
  const shifted = corners.map((corner) => ({ x: corner.x + 30, y: corner.y }));
  const result = textPose(
    frame,
    0.04,
    plane,
    shifted,
    'rotate',
    { x: 330, y: 100 },
    { x: 230, y: 200 },
    undefined,
    { x: 30, y: 0 }
  );
  expect(result.transform).toEqual({ ...frame, rotation: Math.PI / 2 });
});

it('allows fine rotation and explicit 15 degree increments', () => {
  const angle = (43 * Math.PI) / 180;
  const rotate = (shiftKey: boolean, ctrlKey: boolean) =>
    rotationAt(
      0,
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: Math.cos(angle), y: Math.sin(angle) },
      { shiftKey, ctrlKey }
    );
  expect(rotate(false, false)).toBeCloseTo(Math.PI / 4);
  expect(rotate(false, true)).toBeCloseTo(angle);
  expect(
    rotationAt(
      0,
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 0.3 },
      { shiftKey: true, ctrlKey: false }
    )
  ).toBeCloseTo(Math.PI / 12);
});

it('includes the five degree boundary and gives Control priority over Shift', () => {
  for (const angle of [-140, -40, 50, 130]) {
    const radians = (angle * Math.PI) / 180;
    const point = { x: Math.cos(radians), y: Math.sin(radians) };
    const rotate = (ctrlKey: boolean, shiftKey: boolean) =>
      rotationAt(0, { x: 0, y: 0 }, { x: 1, y: 0 }, point, { ctrlKey, shiftKey });
    expect(rotate(false, false)).toBeCloseTo((Math.round(angle / 45) * Math.PI) / 4, 12);
    expect(rotate(true, true)).toBeCloseTo(radians, 12);
  }
});

it('hides side handles at small display sizes and drops controls outside the viewport', () => {
  const full = previewHandles(plane, plane);
  const small = previewHandles(plane, { width: 80, height: 40 });
  expect(full.box(corners, 'shape')).toHaveLength(9);
  expect(small.box(corners, 'shape')).toHaveLength(5);
  expect(
    full.box(
      corners.map((p) => ({ ...p, x: p.x + 400 })),
      'shape'
    )
  ).toEqual([]);
});

it('rotates off-centre text around the measured ink and shapes around their center', () => {
  const start = { x: 300, y: 100 };
  const end = { x: 200, y: 200 };
  const text = textPose({ ...frame, x: 0.3 }, 0.04, plane, corners, 'rotate', start, end);
  expect(text.transform.x).toBeCloseTo(0.25);
  expect(text.transform.y).toBeCloseTo(0.35);
  expect(text.transform.rotation).toBeCloseTo(Math.PI / 2);
  expect(shapePose(frame, plane, 'rotate', start, end, false)).toEqual({ rotation: 90 });
});

it('anchors connectors at the opposite end and keeps the aspect ratio with Shift', () => {
  const start = { x: 300, y: 100 };
  expect(shapePose(frame, plane, 5, start, { x: 100, y: 100 }, true)).toEqual({});
  expect(shapePose(frame, plane, 5, start, { x: 100, y: 300 }, true)).toMatchObject({
    rotation: 90,
    width: 0.5,
    x: 0,
    y: 0.75,
  });
  const keys = { ctrlKey: false, shiftKey: true };
  for (const point of [
    { x: 400, y: 150 },
    { x: 300, y: 200 },
  ]) {
    expect(shapePose(frame, plane, 2, corners[2]!, point, false, keys)).toMatchObject({
      width: 0.75,
      height: 0.75,
      x: 0.25,
      y: 0.25,
    });
  }
});
