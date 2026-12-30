import { afterEach, expect, it, vi } from 'vitest';
import { getGalleryPrimaryShortcut } from './shortcut-labels';
afterEach(() => vi.unstubAllGlobals());
it.each([
  ['Win32', 'Ctrl+A', 'Ctrl+F'],
  ['Linux', 'Ctrl+A', 'Ctrl+F'],
  ['MacIntel', '⌘A', '⌘F'],
])('labels actual primary commands on %s', (platform, all, find) => {
  vi.stubGlobal('navigator', { platform });
  const modifier = platform === 'MacIntel' ? 'Meta' : 'Control';
  expect(getGalleryPrimaryShortcut('A')).toEqual({ aria: modifier + '+A', keys: all });
  expect(getGalleryPrimaryShortcut('F')).toEqual({ aria: modifier + '+F', keys: find });
});
