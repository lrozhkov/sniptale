/** Stored angles are degrees. The inspector displays fractions as percentages. */
function angle(limit: number, initial: number) {
  return { min: -limit, max: limit, step: 0.1, unit: 'degrees', initial };
}
function fraction(initial: number, min = 0) {
  return { min, max: 1, step: 0.001, unit: 'fraction', initial };
}
export const perspectiveFields = {
  rotateX: angle(60, -12),
  rotateY: angle(60, 18),
  rotateZ: angle(180, 0),
  strength: fraction(0.5),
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

/** XY fractions refer to the decorated recording. Optical distances use its diagonal. */
export const cameraFields = {
  x: fraction(0.5),
  y: fraction(0.5),
  z: distance(1),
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
