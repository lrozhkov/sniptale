// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { readReviewPlaybackTime } from './quick-editor-media-fixture';

// The clock reader runs in the page and needs no Playwright worker.
vi.mock('@playwright/test', () => ({ expect: vi.fn() }));

it('reads elapsed time across playback and pause without using the moving glyphs', () => {
  const timer = document.createElement('span');
  timer.textContent = '0123456789:01234567890123456789 / 1:05.00';
  timer.setAttribute('aria-label', '0:59.90 / 1:05.00');
  const start = readReviewPlaybackTime(timer);
  expect(start).toBe(59.9);
  timer.setAttribute('aria-label', '1:01.25 / 1:05.00');
  expect(readReviewPlaybackTime(timer)).toBeGreaterThan(start + 1.2);
  timer.textContent = '1:01.25 / 1:05.00';
  expect(readReviewPlaybackTime(timer)).toBe(61.25);
});

it('rejects missing and malformed playback labels even with a visible duration', () => {
  const timer = document.createElement('span');
  timer.textContent = '0:02.30 / 0:05.00';
  expect(() => readReviewPlaybackTime(timer)).toThrow('Unreadable preview playback clock');
  timer.setAttribute('aria-label', '0:62.00 / 1:05.00');
  expect(() => readReviewPlaybackTime(timer)).toThrow('Unreadable preview playback clock');
});
