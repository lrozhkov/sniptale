import { expect, it } from 'vitest';
import {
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
