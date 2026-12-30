import { primaryAriaModifier } from '@sniptale/ui/floating-interactions/hints';
import type { HotkeyConfig } from '../../contracts/settings';
import { normalizeHotkeyConfig } from './hotkeys';

export function primaryAriaShortcut(key: string): string {
  return primaryAriaModifier() + '+' + key;
}

export function formatPrimaryShortcut(key: string, shiftKey = false): string {
  const apple = primaryAriaModifier() === 'Meta';
  return formatHotkey({ key, ctrlKey: !apple, metaKey: apple, altKey: false, shiftKey });
}

function shortcutKeyLabel(token: string, apple: boolean): string {
  switch (token) {
    case 'Control':
      return 'Ctrl';
    case 'Meta':
      return apple ? '⌘' : 'Win';
    case 'Alt':
      return apple ? '⌥' : 'Alt';
    case 'Shift':
      return apple ? '⇧' : 'Shift';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'Plus':
      return '+';
    default:
      return token;
  }
}

/** Format one aria-keyshortcuts chord, keeping each key separate for display. */
export function shortcutKeyLabels(ariaChord: string): string[] {
  const apple = primaryAriaModifier() === 'Meta';
  return ariaChord
    .trim()
    .split('+')
    .filter(Boolean)
    .map((key) => shortcutKeyLabel(key, apple));
}

export function formatHotkey(hotkey: HotkeyConfig): string {
  const normalizedHotkey = normalizeHotkeyConfig(hotkey);
  const apple = primaryAriaModifier() === 'Meta';
  const parts: string[] = [];
  if (normalizedHotkey.ctrlKey) parts.push(shortcutKeyLabel('Control', apple));
  if (normalizedHotkey.metaKey) parts.push(shortcutKeyLabel('Meta', apple));
  if (normalizedHotkey.altKey) parts.push(shortcutKeyLabel('Alt', apple));
  if (normalizedHotkey.shiftKey) parts.push(shortcutKeyLabel('Shift', apple));
  parts.push(normalizedHotkey.key);
  return parts.join(apple ? '' : '+');
}
