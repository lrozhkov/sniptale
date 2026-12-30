import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HotkeyConfig } from '../../contracts/settings';
import {
  formatHotkey,
  formatPrimaryShortcut,
  primaryAriaShortcut,
  shortcutKeyLabels,
} from './hotkey-format';

function createHotkey(overrides: Partial<HotkeyConfig> = {}): HotkeyConfig {
  return {
    altKey: false,
    ctrlKey: false,
    key: 'k',
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

function setNavigator(platform: string, userAgent = platform) {
  vi.stubGlobal('navigator', { platform, userAgent });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('uses the same platform for primary commands, keycaps and clipboard text', () => {
  setNavigator('MacIntel');
  expect(primaryAriaShortcut('D')).toBe('Meta+D');
  expect(shortcutKeyLabels(primaryAriaShortcut('Shift+Z'))).toEqual(['⌘', '⇧', 'Z']);
  expect(formatPrimaryShortcut('Z', true)).toBe('⌘⇧Z');
  expect(shortcutKeyLabels('Alt+ArrowDown')).toEqual(['⌥', '↓']);
  expect(shortcutKeyLabels('Control')).toEqual(['Ctrl']);

  setNavigator('Linux');
  expect(primaryAriaShortcut('D')).toBe('Control+D');
  expect(shortcutKeyLabels(primaryAriaShortcut('D'))).toEqual(['Ctrl', 'D']);
  expect(formatPrimaryShortcut('D')).toBe('Ctrl+D');
  expect(shortcutKeyLabels('Shift+Enter')).toEqual(['Shift', 'Enter']);
  expect(shortcutKeyLabels('Control+Plus')).toEqual(['Ctrl', '+']);
  expect(shortcutKeyLabels('')).toEqual([]);
});

describe('formatHotkey', () => {
  it('formats hotkeys for mac and non-mac platforms', () => {
    setNavigator('MacIntel', 'Macintosh');
    expect(
      formatHotkey(createHotkey({ altKey: true, key: ' ', metaKey: true, shiftKey: true }))
    ).toBe('⌘⌥⇧Space');

    setNavigator('Win32', 'Windows');
    expect(
      formatHotkey(
        createHotkey({ altKey: true, ctrlKey: true, key: 'a', metaKey: true, shiftKey: true })
      )
    ).toBe('Ctrl+Win+Alt+Shift+A');
  });

  it('normalizes legacy layout keys before formatting', () => {
    setNavigator('Win32', 'Windows');

    expect(formatHotkey(createHotkey({ ctrlKey: true, key: 'ы' }))).toBe('Ctrl+S');
  });

  it('formats mac command hotkeys in display form', () => {
    setNavigator('MacIntel', 'Macintosh');

    expect(formatHotkey(createHotkey({ key: 'tab', metaKey: true }))).toBe('⌘Tab');
  });
});
