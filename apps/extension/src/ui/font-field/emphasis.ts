import type { FontStyle } from '../../features/fonts/types';

type Emphasis = { fontStyle: 'normal' | 'italic'; fontWeight: 'normal' | 'bold' };
export type FontWeightChoice = number | Emphasis['fontWeight'];

export function requestedFontWeight(weight: FontWeightChoice) {
  if (typeof weight === 'number') return weight;
  return weight === 'bold' ? 700 : 400;
}

function availableWeight(weight: number, face: FontStyle) {
  return Math.max(face.minWeight, Math.min(face.maxWeight, weight));
}

function selectedWeight(weight: Emphasis['fontWeight'], face: FontStyle) {
  return availableWeight(requestedFontWeight(weight), face) >= 600 ? 'bold' : 'normal';
}

/** A two-state control stores normal or bold. Preview the weight the renderer
 * will request after that choice, including the limits of a variable face.
 */
export function previewFontWeight(weight: FontWeightChoice, face: FontStyle) {
  const choice = typeof weight === 'number' ? weight : selectedWeight(weight, face);
  return availableWeight(requestedFontWeight(choice), face);
}

/** Match the preview for editors that represent emphasis with two toggles. */
export function selectedFontEmphasis(current: Emphasis, face: FontStyle): Partial<Emphasis> {
  const fontWeight = selectedWeight(current.fontWeight, face);
  const fontStyle = face.italic ? 'italic' : 'normal';
  return {
    ...(fontWeight === current.fontWeight ? {} : { fontWeight }),
    ...(fontStyle === current.fontStyle ? {} : { fontStyle }),
  };
}
