import type { RefObject } from 'react';

const COLOR_SELECTOR_FORMAT_MODES = ['hex', 'rgb', 'hsl'] as const;
export type ColorSelectorFormatMode = (typeof COLOR_SELECTOR_FORMAT_MODES)[number];
export type ColorSelectorFloatingPlacement = 'auto' | 'side' | 'anchor';

export function getNextColorSelectorFormatMode(
  currentMode: ColorSelectorFormatMode
): ColorSelectorFormatMode {
  const nextIndex =
    (COLOR_SELECTOR_FORMAT_MODES.indexOf(currentMode) + 1) % COLOR_SELECTOR_FORMAT_MODES.length;
  return COLOR_SELECTOR_FORMAT_MODES[nextIndex] as ColorSelectorFormatMode;
}

/** Opaque palette inputs never admit shorthand, alpha, CSS names or whitespace. */
export function isOpaqueHexInput(text: string): boolean {
  return /^#?[0-9a-f]{6}$/iu.test(text);
}

export interface CompactColorSelectorProps {
  /** Keep picker preferences local to this control and accept only opaque six-digit HEX values. */
  localOnly?: boolean;
  /** Restore unfinished text to the input only. Never use it to render a swatch. */
  initialLocalInput?: string | undefined;
  onLocalInputChange?: ((text: string | null) => void) | undefined;
  /** Override the remembered picker density for a controlled presentation. */
  density?: 'full' | 'compact';
  allowAlpha?: boolean;
  allowTransparent?: boolean;
  className?: string;
  disabled?: boolean;
  layerClassName?: string;
  floatingBoundaryRef?: RefObject<HTMLElement | null>;
  floatingPlacement?: ColorSelectorFloatingPlacement;
  label: string;
  onChange: (value: string) => void;
  onOpenChange?: (open: boolean) => void;
  onPreviewChange?: (value: string) => void;
  onPreviewReset?: (value: string) => void;
  palette?: readonly string[];
  /** Show palette swatches above picker controls for compact drawing tool palettes. */
  paletteInPicker?: boolean;
  pickerOnly?: boolean;
  /** Let a pointer edit the visible hex input directly without selecting its entire value. */
  nativeValuePointerEditing?: boolean;
  recentColors?: readonly string[];
  /** Optional default color that can be restored directly inside the picker footer. */
  resetColor?: string;
  /** Localized accessible label for the picker's reset-to-default button. */
  resetLabel?: string;
  title: string;
  /** Swatch presentation shows the editable formatted value beside the picker swatch. */
  triggerVariant?: 'value' | 'swatch';
  value: string;
}
