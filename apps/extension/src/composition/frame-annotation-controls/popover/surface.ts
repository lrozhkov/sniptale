export const SETTINGS_POPOVER_WIDTH = 400;

export const SETTINGS_POPOVER_HEIGHT = 440;

export const SETTINGS_POPOVER_MAX_HEIGHT = 480;

export const SETTINGS_POPOVER_MIN_MAX_HEIGHT = 240;

export const POPOVER_MIN_HEIGHT = 240;

/** Caps stretch on ultra-tall monitors (e.g. 1440p/4K) to avoid excess blank. */
export const POPOVER_MAX_STRETCH_HEIGHT = 680;

/** Minimum gain (unscaled CSS px) required to offer Stretch toggle. */
export const POPOVER_MIN_STRETCH_GAIN = 48;

/** Resolve a supported portal root, with the current document body as fallback. */
export function resolvePopoverPortalTarget(
  target: Element | DocumentFragment | undefined
): HTMLElement | ShadowRoot | DocumentFragment {
  return target instanceof HTMLElement ||
    target instanceof ShadowRoot ||
    target instanceof DocumentFragment
    ? target
    : document.body;
}
