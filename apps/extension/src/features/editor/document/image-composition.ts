/** Fabric stores both properties directly on the image, independently of its filters. */
export interface EditorImageComposition {
  mode: GlobalCompositeOperation;
  opacity: number;
}

export const EDITOR_IMAGE_BLEND_MODES = [
  'source-over',
  'screen',
  'multiply',
  'overlay',
  'difference',
] as const satisfies readonly GlobalCompositeOperation[];

type EditorImageBlendMode = (typeof EDITOR_IMAGE_BLEND_MODES)[number];

export function isEditorImageBlendMode(mode: unknown): mode is EditorImageBlendMode {
  return EDITOR_IMAGE_BLEND_MODES.some((candidate) => candidate === mode);
}

// Earlier Fabric documents can contain any standard Canvas operation. Keep those
// values on read and on opacity-only edits, even when the menu cannot create them.
const legacyOperations = [
  'color',
  'color-burn',
  'color-dodge',
  'copy',
  'darken',
  'destination-atop',
  'destination-in',
  'destination-out',
  'destination-over',
  'exclusion',
  'hard-light',
  'hue',
  'lighten',
  'lighter',
  'luminosity',
  'saturation',
  'soft-light',
  'source-atop',
  'source-in',
  'source-out',
  'xor',
] satisfies GlobalCompositeOperation[];

export function isStoredImageOperation(mode: unknown): boolean {
  return (
    mode === undefined ||
    isEditorImageBlendMode(mode) ||
    legacyOperations.some((candidate) => candidate === mode)
  );
}
