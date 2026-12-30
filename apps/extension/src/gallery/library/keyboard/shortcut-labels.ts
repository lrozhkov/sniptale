import {
  formatPrimaryShortcut,
  primaryAriaShortcut,
} from '../../../features/keyboard-shortcuts/hotkey-format';

export function getGalleryPrimaryShortcut(key: 'A' | 'F') {
  return { aria: primaryAriaShortcut(key), keys: formatPrimaryShortcut(key) };
}
