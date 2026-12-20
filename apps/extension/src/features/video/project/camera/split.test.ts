import { expect, it } from 'vitest';
import {
  isCameraSplitFraming,
  usesCameraSplitFraming,
  resolveCameraSplitPresentation,
  isCameraSplitSide,
  isCameraScreenBehavior,
  CAMERA_SPLIT_RATIOS,
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  hasCameraSplitScreenTransform,
  interpolateCameraScreen,
  isCameraSplitActive,
} from './split';

it.each(['left', 'right', 'top', 'bottom'] as const)(
  'keeps camera and screen separate within the frame for %s split',
  (side) => {
    const { camera, screen } = cameraSplitPanels(side);
    for (const panel of [camera, screen]) {
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(1);
      expect(panel.y + panel.height).toBeLessThanOrEqual(1);
    }
    const overlapWidth = Math.max(
      0,
      Math.min(camera.x + camera.width, screen.x + screen.width) - Math.max(camera.x, screen.x)
    );
    const overlapHeight = Math.max(
      0,
      Math.min(camera.y + camera.height, screen.y + screen.height) - Math.max(camera.y, screen.y)
    );
    expect(overlapWidth * overlapHeight).toBe(0);
    expect(camera.width * camera.height + screen.width * screen.height).toBeGreaterThan(0.95);
  }
);

it('keeps the unsplit screen at full scene size', () => {
  expect(FULL_CAMERA_PANEL).toEqual({ x: 0, y: 0, width: 1, height: 1 });
});

it.each(['left', 'right', 'top', 'bottom'] as const)(
  'preserves main video aspect in Shrink and scale in Shift for %s',
  (side) => {
    const shrink = cameraSplitPanels(side, 'shrink').screen;
    expect(shrink.width).toBeCloseTo(shrink.height, 10);
    const shift = cameraSplitPanels(side, 'shift').screen;
    expect(shift.width).toBe(1);
    expect(shift.height).toBe(1);
    expect(shift.clip).toEqual(cameraSplitPanels(side).screen);
    expect(cameraSplitPanels(side, 'overlay').screen).toMatchObject(FULL_CAMERA_PANEL);
  }
);

it.each(['left', 'right', 'top', 'bottom'] as const)(
  'keeps Shift covered at each supported proportion and both drag extremes for %s',
  (side) => {
    const horizontal = side === 'left' || side === 'right';
    for (const [index, ratio] of CAMERA_SPLIT_RATIOS.entries()) {
      const area = 0.98 / (index + 2);
      for (const position of [-1, 1]) {
        const { camera, screen } = cameraSplitPanels(side, 'shift', {
          ratio,
          screenPan: { x: position, y: position },
        });
        const clip = screen.clip!;
        expect(camera.width * camera.height).toBeCloseTo(area, 10);
        expect(clip.width * clip.height).toBeCloseTo(0.98 - area, 10);
        const start = horizontal ? clip.x : clip.y;
        const span = horizontal ? clip.width : clip.height;
        const sourceStart = horizontal ? screen.x : screen.y;
        expect(sourceStart).toBeCloseTo(position < 0 ? start + span - 1 : start, 10);
        expect(screen).toMatchObject({ width: 1, height: 1 });
      }
    }
  }
);

it('distinguishes screen-transforming splits from overlay and docked panels', () => {
  expect(hasCameraSplitScreenTransform(null)).toBe(false);
  expect(hasCameraSplitScreenTransform(undefined)).toBe(false);
  expect(hasCameraSplitScreenTransform(FULL_CAMERA_PANEL)).toBe(false);
  expect(isCameraSplitActive(null)).toBe(false);
  expect(isCameraSplitActive(FULL_CAMERA_PANEL)).toBe(false);

  const overlay = cameraSplitPanels('right', 'overlay').screen;
  expect(hasCameraSplitScreenTransform(overlay)).toBe(false);
  expect(isCameraSplitActive(overlay)).toBe(true);

  const midOverlay = interpolateCameraScreen(FULL_CAMERA_PANEL, overlay, 0.5);
  expect(hasCameraSplitScreenTransform(midOverlay)).toBe(false);
  expect(isCameraSplitActive(midOverlay)).toBe(true);

  const shrink = cameraSplitPanels('right', 'shrink').screen;
  expect(hasCameraSplitScreenTransform(shrink)).toBe(true);
  expect(isCameraSplitActive(shrink)).toBe(true);
  expect(
    hasCameraSplitScreenTransform(interpolateCameraScreen(FULL_CAMERA_PANEL, shrink, 0.5))
  ).toBe(true);

  const shiftZeroOffset = cameraSplitPanels('right', 'shift', {
    ratio: '1/2',
    screenPan: { x: 1, y: 1 },
  }).screen;
  expect(shiftZeroOffset).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
  expect(hasCameraSplitScreenTransform(shiftZeroOffset)).toBe(true);
  expect(isCameraSplitActive(shiftZeroOffset)).toBe(true);
  expect(
    hasCameraSplitScreenTransform(interpolateCameraScreen(FULL_CAMERA_PANEL, shiftZeroOffset, 0.5))
  ).toBe(true);
});

it('recognizes retained split framing and rejects malformed pan or ratio values', () => {
  const cameraSplitFraming = { ratio: '1/3', screenPan: { x: -1, y: 1 } };
  expect(isCameraSplitFraming(cameraSplitFraming)).toBe(true);
  for (const invalid of [
    null,
    {},
    { ratio: '1/4' },
    { ...cameraSplitFraming, screenPan: { x: 2, y: 0 } },
    { ...cameraSplitFraming, ratio: '1/5' },
  ])
    expect(isCameraSplitFraming(invalid)).toBe(false);
  for (const input of [
    { cameraSplitFraming },
    { cameraPositions: [{ cameraSplitFraming }] },
    { cameraPositions: [{ phase: { from: { cameraSplitFraming } } }] },
  ])
    expect(usesCameraSplitFraming(input)).toBe(true);
  for (const input of [null, {}, { cameraPositions: [null, {}, { phase: {} }] }])
    expect(usesCameraSplitFraming(input)).toBe(false);
  expect(isCameraSplitSide('bottom')).toBe(true);
  expect(isCameraSplitSide('auto')).toBe(false);
  expect(isCameraScreenBehavior('overlay')).toBe(true);
  expect(isCameraScreenBehavior('unknown')).toBe(false);
});

it('projects a bounded camera return, interpolating the crop and removing it at the next key', () => {
  const scene = { width: 1000, height: 500 };
  const transform = { x: 100, y: 50, width: 300, height: 150, rotation: 0, opacity: 1 };
  const base = { startTime: 0, sourceStart: 0, duration: 10, transform };
  expect(resolveCameraSplitPresentation(scene, base, 0)).toBeNull();
  const split = { ...base, cameraSplit: 'left' as const, cameraScreenBehavior: 'shift' as const };
  const resting = resolveCameraSplitPresentation(scene, split, 0)!;
  expect(resting.screen.clip).toEqual(cameraSplitPanels('left').screen);
  const key = { sourceTime: 2, transform, transition: { kind: 'smooth' as const, duration: 4 } };
  const clip = {
    ...split,
    cameraPositions: [
      key,
      { ...key, sourceTime: 4, transition: { kind: 'instant' as const, duration: 0 } },
    ],
    cameraTiming: { transitions: 'bounded' as const },
  };
  const middle = resolveCameraSplitPresentation(scene, clip, 3)!;
  expect(middle.camera.width).toBeCloseTo((resting.camera.width + transform.width) / 2);
  expect(middle.screen.clip?.width).toBeCloseTo((resting.screen.clip!.width + 1) / 2);
  expect(resolveCameraSplitPresentation(scene, clip, 4)).toBeNull();
  const shrink = resolveCameraSplitPresentation(
    scene,
    { ...split, cameraPositions: [{ ...key, transition: { kind: 'shrink', duration: 2 } }] },
    3
  )!;
  expect(shrink.camera.width).toBeCloseTo(middle.camera.width * 0.45);
  const instant = resolveCameraSplitPresentation(
    scene,
    {
      ...base,
      cameraPositions: [
        {
          ...key,
          cameraSplit: 'top',
          cameraScreenBehavior: 'overlay',
          transition: { kind: 'instant', duration: 0 },
        },
      ],
    },
    2
  )!;
  expect(instant.screen.cameraOverlay).toBe(true);
});
