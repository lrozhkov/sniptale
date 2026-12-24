// @vitest-environment jsdom

import { act } from 'react';
import { describe, expect, it } from 'vitest';

import { renderPreviewHarness, THEME_SCOPED_PREVIEW_CASES } from './fixtures';

describe('design-system parity fixtures', () => {
  it('keeps range previews in the theme-scoped parity matrix', () => {
    expect(THEME_SCOPED_PREVIEW_CASES).toEqual(
      expect.arrayContaining([
        { previewKey: 'product.ui.form-controls.range', selector: '.sniptale-range' },
        {
          previewKey: 'shared.ui.compact-inspector-controls.slider-input',
          selector: 'input[type=range]',
        },
      ])
    );
  });

  it('rejects missing preview keys before mounting a preview harness', async () => {
    await expect(renderPreviewHarness('missing.preview')).rejects.toThrow(
      'missing.preview should exist'
    );
  });
});

it('mounts a real palette, switches both themes and releases its container', async () => {
  const { container, cleanup } = await renderPreviewHarness('shared.ui.command-palette.default');
  try {
    expect(container.querySelector('.sniptale-compact-palette')).not.toBeNull();
    for (const name of ['dark', 'light']) {
      act(() =>
        container.querySelector<HTMLButtonElement>(`[data-ui="theme-switch.${name}"]`)?.click()
      );
      expect(
        container
          .querySelector('[data-ui="design-system.theme-surface"]')
          ?.getAttribute('data-theme')
      ).toBe(name);
    }
  } finally {
    cleanup();
  }
  expect(container.isConnected).toBe(false);
});
