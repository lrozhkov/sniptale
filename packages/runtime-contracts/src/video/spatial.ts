/** Stored angles are degrees. The inspector displays fractions as percentages. */
function angle(limit: number, initial: number) {
  return { min: -limit, max: limit, step: 0.1, unit: 'degrees', initial };
}
function fraction(initial: number, min = 0) {
  return { min, max: 1, step: 0.001, unit: 'fraction', initial };
}
/** Preserve the original tilt scale. Full pinhole projection needs the reciprocal strength. */
export const perspectiveScale = 0.7;
export const perspectiveFields = {
  rotateX: angle(60, -12),
  rotateY: angle(60, 18),
  rotateZ: angle(180, 0),
  strength: { ...fraction(0.5), max: 1 / perspectiveScale, unit: 'multiplier' },
};
export const depthFields = {
  x: fraction(0.5),
  y: fraction(0.5),
  width: fraction(0.2),
  softness: fraction(0.3, 0.01),
  strength: fraction(0.5),
};
export const depthModes = ['depth', 'area'] as const;

function distance(initial: number) {
  return { min: 0.65, max: 4, step: 0.01, unit: 'diagonal', initial };
}

/** XYZ are relative to the aim point. All three axes use window diagonals. */
export const cameraPositionFields = {
  x: { ...distance(0), min: -4.25, max: 4.25 },
  y: { ...distance(0), min: -4.25, max: 4.25 },
  z: { ...distance(1), min: 0.1625, max: 4.25 },
};

/** Aim uses window fractions. The eye orbits it at the authored distance. */
export const cameraFields = {
  distance: { ...distance(1), max: 4.25 },
  targetX: fraction(0.5),
  targetY: fraction(0.5),
  fov: {
    min: 24,
    max: 90,
    step: 0.1,
    unit: 'degrees',
    initial: (2 * Math.atan(0.5) * 180) / Math.PI,
  },
  focusDistance: { ...distance(1), min: 0.1, max: 5 },
  focusRange: { ...fraction(0.15), unit: 'diagonal' },
  blur: fraction(0),
};

export const cameraPresets = ['detail', 'shift', 'return'] as const;
export type CameraPreset = (typeof cameraPresets)[number];

export type VirtualCamera = { [K in keyof typeof cameraFields]: number };
