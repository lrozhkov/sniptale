// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from './paint-hint';
import {
  createThemePreferenceService,
  readThemePaintHint,
  reconcileThemePaintHint,
} from './preference-service';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem(THEME_STORAGE_KEY);
});

it('keeps the local theme hint independent from a connected Gallery', async () => {
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  expect(readThemePaintHint()).toBe('light');
  vi.stubGlobal('sniptaleConnectedGallery', {});
  expect(readThemePaintHint()).toBeNull();
  await createThemePreferenceService().setPreference('dark');
  await reconcileThemePaintHint();
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  vi.unstubAllGlobals();
  await createThemePreferenceService().setPreference('dark');
  expect(readThemePaintHint()).toBe('dark');
});
