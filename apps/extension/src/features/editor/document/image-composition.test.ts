import { expect, it } from 'vitest';
import { blends } from '../../video/review/annotation-effects/layer-style';
import {
  EDITOR_IMAGE_BLEND_MODES,
  isEditorImageBlendMode,
  isStoredImageOperation,
} from './image-composition';

it('offers the four video blends after normal and preserves read-only Canvas operations', () => {
  expect(EDITOR_IMAGE_BLEND_MODES).toEqual(['source-over', ...blends]);
  for (const mode of EDITOR_IMAGE_BLEND_MODES) {
    expect(isEditorImageBlendMode(mode)).toBe(true);
    expect(isStoredImageOperation(mode)).toBe(true);
  }
  for (const mode of [undefined, 'xor', 'source-in', 'color-burn', 'hue', 'copy']) {
    expect(isEditorImageBlendMode(mode)).toBe(false);
    expect(isStoredImageOperation(mode)).toBe(true);
  }
  for (const mode of [null, 'normal', 'bad', 1, {}, ['overlay']]) {
    expect(isEditorImageBlendMode(mode)).toBe(false);
    expect(isStoredImageOperation(mode)).toBe(false);
  }
});
