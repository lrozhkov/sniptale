import { expect, it } from 'vitest';
import { insertGraphicLayers } from './graphics-layers';

it('moves non-contiguous layers together in paint order at the original drop gap', () => {
  const stack = ['top', 'a', 'middle', 'b', 'bottom'];
  const selected = new Set(['b', 'a']);
  expect(insertGraphicLayers(stack, selected, 0)).toEqual(['a', 'b', 'top', 'middle', 'bottom']);
  expect(insertGraphicLayers(stack, selected, 3)).toEqual(['top', 'middle', 'a', 'b', 'bottom']);
  expect(insertGraphicLayers(stack, selected, 5)).toEqual(['top', 'middle', 'bottom', 'a', 'b']);
  expect(stack).toEqual(['top', 'a', 'middle', 'b', 'bottom']);
});
