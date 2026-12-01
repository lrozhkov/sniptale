export const referencePickerKeys = {
  compact: 'sniptale.design-reference.picker-compact',
  catalogMode: 'sniptale.design-reference.picker-catalog',
} as const;

export type ReferencePickerFlag = keyof typeof referencePickerKeys;

/** Read the design reference's own browser preferences. */
export function readReferencePickerFlag(flag: ReferencePickerFlag): boolean {
  try {
    return window.localStorage.getItem(referencePickerKeys[flag]) === 'true';
  } catch {
    return false;
  }
}

/** Persist a design reference preference when browser storage is available. */
export function writeReferencePickerFlag(flag: ReferencePickerFlag, value: boolean): void {
  try {
    window.localStorage.setItem(referencePickerKeys[flag], String(value));
  } catch {
    // The current page retains the selected mode.
  }
}
