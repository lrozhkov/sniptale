import { describe, expect, it } from 'vitest';
import { mergeRasterPreferences, rasterParameters } from './raster-parameters';

describe('raster editing parameters contract', () => {
  it('exposes bounded parameter ranges and merges preference patches immutably', () => {
    expect(rasterParameters.brushSize.min).toBe(1);
    expect(rasterParameters.brushSize.max).toBe(512);
    expect(rasterParameters.hardness.presets).toEqual([0, 50, 100]);

    const merged = mergeRasterPreferences(
      { values: { brushSize: 16, contiguous: true }, quick: { brushSize: true } },
      { values: { hardness: 80 }, quick: { hardness: false } }
    );
    expect(merged).toEqual({
      values: { brushSize: 16, contiguous: true, hardness: 80 },
      quick: { brushSize: true, hardness: false },
    });
  });
});
