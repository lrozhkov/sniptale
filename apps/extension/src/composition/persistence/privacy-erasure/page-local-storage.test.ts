// @vitest-environment jsdom

import { beforeEach, expect, it } from 'vitest';

import {
  eraseExtensionPageLocalStorage,
  verifyExtensionPageLocalStorageErased,
} from './page-local-storage';

beforeEach(() => {
  window.localStorage.clear();
});

it('preserves locale and theme preferences in preserve mode', () => {
  window.localStorage.setItem('sniptale-theme-preference', 'dark');
  window.localStorage.setItem('sniptale-palette-paint-hint', 'cached');
  window.localStorage.setItem('sniptale-locale-preference', 'en');
  window.localStorage.setItem('sniptale.popup.trace', '1');
  window.localStorage.setItem('sniptale:trace:namespaces', 'ContentToolbarEventDelivery');
  window.localStorage.setItem('sniptale.gallery.filters', '{"version":1}');
  window.localStorage.setItem('sniptale.gallery.facet-disclosures', '[]');
  window.localStorage.setItem('sniptale.gallery.caption-conflict-dismissed', '1');
  window.localStorage.setItem('sniptale.review.order.active', 'timeline');
  window.localStorage.setItem('sniptale.review.order.done', 'timeline');
  window.localStorage.setItem('sniptale.videoReview.clipPlacement', 'shift');
  window.localStorage.setItem('sniptale.videoReview.speedSpacing', 'overwrite');
  window.localStorage.setItem('sniptale.context-menu.pending-layout', '{"version":2,"nodes":[]}');

  const removed = eraseExtensionPageLocalStorage(window.localStorage, {
    preservePreferences: true,
  });

  expect(removed).toEqual(
    expect.arrayContaining(['sniptale.popup.trace', 'sniptale:trace:namespaces'])
  );
  expect(window.localStorage.getItem('sniptale-theme-preference')).toBe('dark');
  expect(window.localStorage.getItem('sniptale-palette-paint-hint')).toBe('cached');
  expect(window.localStorage.getItem('sniptale-locale-preference')).toBe('en');
  expect(window.localStorage.getItem('sniptale.gallery.filters')).toBe('{"version":1}');
  expect(window.localStorage.getItem('sniptale.gallery.facet-disclosures')).toBe('[]');
  expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBe('1');
  expect(window.localStorage.getItem('sniptale.review.order.active')).toBe('timeline');
  expect(window.localStorage.getItem('sniptale.review.order.done')).toBe('timeline');
  expect(window.localStorage.getItem('sniptale.videoReview.clipPlacement')).toBe('shift');
  expect(window.localStorage.getItem('sniptale.videoReview.speedSpacing')).toBe('overwrite');
  expect(window.localStorage.getItem('sniptale.context-menu.pending-layout')).toBeNull();
  expect(
    verifyExtensionPageLocalStorageErased(window.localStorage, { preservePreferences: true })
  ).toBe(true);
});

it('removes locale and theme preferences in factory reset mode', () => {
  window.localStorage.setItem('sniptale-theme-preference', 'dark');
  window.localStorage.setItem('sniptale-palette-paint-hint', 'cached');
  window.localStorage.setItem('sniptale-locale-preference', 'en');
  window.localStorage.setItem('sniptale.gallery.filters', '{"version":1}');
  window.localStorage.setItem('sniptale.gallery.facet-disclosures', '[]');
  window.localStorage.setItem('sniptale.gallery.caption-conflict-dismissed', '1');
  window.localStorage.setItem('sniptale.review.order.active', 'timeline');
  window.localStorage.setItem('sniptale.review.order.done', 'timeline');
  window.localStorage.setItem('sniptale.videoReview.clipPlacement', 'shift');
  window.localStorage.setItem('sniptale.videoReview.speedSpacing', 'overwrite');

  eraseExtensionPageLocalStorage(window.localStorage, { preservePreferences: false });

  expect(window.localStorage.getItem('sniptale-theme-preference')).toBeNull();
  expect(window.localStorage.getItem('sniptale-palette-paint-hint')).toBeNull();
  expect(window.localStorage.getItem('sniptale-locale-preference')).toBeNull();
  expect(window.localStorage.getItem('sniptale.gallery.filters')).toBeNull();
  expect(window.localStorage.getItem('sniptale.gallery.facet-disclosures')).toBeNull();
  expect(window.localStorage.getItem('sniptale.gallery.caption-conflict-dismissed')).toBeNull();
  expect(window.localStorage.getItem('sniptale.review.order.active')).toBeNull();
  expect(window.localStorage.getItem('sniptale.review.order.done')).toBeNull();
  expect(window.localStorage.getItem('sniptale.videoReview.clipPlacement')).toBeNull();
  expect(window.localStorage.getItem('sniptale.videoReview.speedSpacing')).toBeNull();
  expect(
    verifyExtensionPageLocalStorageErased(window.localStorage, { preservePreferences: false })
  ).toBe(true);
});

it('detects a leftover page-local erasure key', () => {
  window.localStorage.setItem('sniptale:trace:namespaces', 'ContentToolbarEventDelivery');

  expect(
    verifyExtensionPageLocalStorageErased(window.localStorage, { preservePreferences: true })
  ).toBe(false);
});
