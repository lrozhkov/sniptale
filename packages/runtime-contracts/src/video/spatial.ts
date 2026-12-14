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
