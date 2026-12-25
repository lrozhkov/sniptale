/** Toolbar ranges are narrower than the pixel engine's supported image dimensions. */
export const rasterParameters = {
  brushSize: { min: 1, max: 512, unit: 'px', presets: [8, 32, 96] },
  hardness: { min: 0, max: 100, unit: '%', presets: [0, 50, 100] },
  tolerance: { min: 0, max: 100, unit: '%', presets: [5, 20, 50] },
  grow: { min: 0, max: 32, unit: 'px', presets: [0, 1, 3] },
} as const;

export type RasterParameter = keyof typeof rasterParameters;
export type RasterPreferences = {
  values?: Partial<Record<RasterParameter, number>> & { contiguous?: boolean };
  quick?: Partial<Record<RasterParameter, boolean>>;
};

export function mergeRasterPreferences(base: RasterPreferences, patch: RasterPreferences) {
  return { values: { ...base.values, ...patch.values }, quick: { ...base.quick, ...patch.quick } };
}
