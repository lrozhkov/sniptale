import type { CompactInspectorUnit } from './shared';

type DragScale = {
  min?: number | undefined;
  max?: number | undefined;
  step?: number | undefined;
  unit?: CompactInspectorUnit | undefined;
  getStepValue?: ((value: number, direction: 1 | -1) => number) | undefined;
};

// Keep long timelines and large numeric limits from accelerating ordinary edits.
const unitsPerHundredPixels: Partial<Record<CompactInspectorUnit, number>> = {
  '%': 40,
  px: 25,
  deg: 90,
  s: 1,
  ms: 1000,
  x: 0.5,
  ratio: 0.5,
  count: 10,
};

export function dragStepsPerPixel({ min, max, step = 1, unit = '', getStepValue }: DragScale) {
  // Presets and media boundaries have no fixed numeric distance between adjacent stops.
  if (getStepValue || !(step > 0)) return 0.1;
  const span = min !== undefined && max !== undefined ? max - min : Infinity;
  const rangeRate = Number.isFinite(span) && span > 0 ? span / 250 : Infinity;
  const profile = unitsPerHundredPixels[unit];
  const target =
    profile !== undefined ? profile / 100 : Number.isFinite(rangeRate) ? rangeRate : step / 4;
  // Small discrete ranges should still respond within 10 px. Limit very large jumps.
  return Math.max(0.1, Math.min(10, rangeRate / step, target / step));
}

type MotionPoint = Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'>;

export function createValueDragMotion(start: MotionPoint, stepsPerPixel: number) {
  let x = start.clientX;
  let y = start.clientY;
  let axis: 'x' | 'y' | undefined;
  let cross = 0;
  let position = 0;
  let emitted = 0;

  // Null means the gesture is still a click. Zero is a drag between two steps.
  return (point: MotionPoint): number | null => {
    const dx = point.clientX - x;
    const dy = y - point.clientY;
    if (!axis) {
      const travel = Math.max(Math.abs(dx), Math.abs(dy));
      if (travel < 4 || (travel < 8 && Math.abs(Math.abs(dx) - Math.abs(dy)) < 2)) return null;
      axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }
    x = point.clientX;
    y = point.clientY;
    let distance = axis === 'x' ? dx : dy;
    const perpendicular = axis === 'x' ? dy : dx;
    // A deliberate turn can continue a drag at a screen edge. Ignore diagonal drift.
    cross += perpendicular;
    cross = Math.sign(cross) * Math.max(0, Math.abs(cross) - 2 * Math.abs(distance));
    if (Math.abs(cross) >= 10) {
      axis = axis === 'x' ? 'y' : 'x';
      distance = cross - Math.sign(cross) * 10;
      cross = 0;
    }
    const gain = point.shiftKey ? 0.2 : point.altKey ? 5 : 1;
    position += distance * stepsPerPixel * gain;
    const target = Math.sign(position) * Math.round(Math.abs(position));
    const steps = target - emitted;
    emitted = target;
    return steps;
  };
}
