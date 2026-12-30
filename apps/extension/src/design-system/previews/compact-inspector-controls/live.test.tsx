// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { buildCompactInspectorControlsSharedPreviews } from './design-system';

async function mountPreview(node: ReactNode, test: (host: HTMLElement) => void | Promise<void>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    act(() => {
      root.render(node);
    });
    await test(host);
  } finally {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  }
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  act(() => {
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

import { prepareTranslations, type AppLocale } from '../../../platform/i18n';
import { catalogFixtureMessages } from '../../../platform/i18n/catalog-fixture.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

beforeAll(async () => {
  await prepareTranslations('design-system', 'en');
});
describe('compact inspector controls live catalog previews', () => {
  const previewByVariant = new Map<string, ReactNode>();
  beforeAll(() => {
    for (const item of buildCompactInspectorControlsSharedPreviews('en'))
      previewByVariant.set(item.variantId, item.preview);
  });

  it('links dimensions until the user unlocks the pair', async () => {
    await mountPreview(previewByVariant.get('dimensions'), (host) => {
      const [width, height] = host.querySelectorAll<HTMLInputElement>('input');
      const commit = (input: HTMLInputElement, value: string) => {
        act(() => input.focus());
        setInputValue(input, value);
        act(() => input.blur());
      };
      commit(width!, '640');
      expect(height?.value).toBe('360');
      const link = host.querySelector<HTMLButtonElement>('button[aria-pressed]');
      act(() => link?.click());
      expect(link?.getAttribute('aria-pressed')).toBe('false');
      commit(height!, '250');
      expect(width?.value).toBe('640');
      expect(height?.value).toBe('250');
    });
  });
  it('edits input, text-field, and range previews with local state', async () => {
    await mountPreview(previewByVariant.get('input'), (host) => {
      const input = host.querySelector<HTMLInputElement>('input');
      expect(input).not.toBeNull();
      expect(input?.readOnly).toBe(false);
      setInputValue(input!, 'Updated scene');
      expect(input?.value).toBe('Updated scene');
    });

    await mountPreview(previewByVariant.get('text-field'), (host) => {
      const input = host.querySelector<HTMLInputElement>('input');
      expect(input).not.toBeNull();
      expect(input?.readOnly).toBe(false);
      setInputValue(input!, 'Updated title');
      expect(input?.value).toBe('Updated title');
    });

    await mountPreview(previewByVariant.get('slider-input'), (host) => {
      const range = host.querySelector<HTMLInputElement>('input[type="range"]');
      expect(range?.value).toBe('75');
      setInputValue(range!, '48');
      expect(range?.value).toBe('48');
    });
  });

  it('updates select and select-field previews when picking an option', async () => {
    await mountPreview(previewByVariant.get('select'), async (host) => {
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
      expect(trigger?.textContent).toContain('Dark');
      act(() => {
        trigger?.click();
      });
      const lightOption = Array.from(
        document.querySelectorAll<HTMLElement>('[role="option"]')
      ).find((option) => option.textContent?.includes('Light'));
      expect(lightOption).toBeDefined();
      await act(async () => {
        lightOption?.click();
      });
      expect(trigger?.textContent).toContain('Light');
    });

    await mountPreview(previewByVariant.get('select-field'), async (host) => {
      const trigger = host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
      expect(trigger?.textContent).toContain('Dashed');
      act(() => {
        trigger?.click();
      });
      const solidOption = Array.from(
        document.querySelectorAll<HTMLElement>('[role="option"]')
      ).find((option) => option.textContent?.includes('Solid'));
      expect(solidOption).toBeDefined();
      await act(async () => {
        solidOption?.click();
      });
      expect(trigger?.textContent).toContain('Solid');
    });
  });

  it('updates numeric-row dial and stepper variants while keeping disabled row locked', async () => {
    await mountPreview(previewByVariant.get('numeric-row'), (host) => {
      const dialRange = host.querySelector<HTMLInputElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-dial"] input[type="range"]'
      );
      expect(dialRange).not.toBeNull();
      setInputValue(dialRange!, '80');
      expect(dialRange?.value).toBe('80');

      const stepperButtons = host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-stepper"] button'
      );
      const increment = stepperButtons[1];
      expect(increment).toBeDefined();
      const scaleInput = host.querySelector<HTMLInputElement>('input[aria-label="Scale"]');
      expect(scaleInput?.value).toBe('48');
      act(() => {
        increment?.click();
      });
      expect(scaleInput?.value).toBe('49');

      const disabledInput = host.querySelector<HTMLInputElement>('input[aria-label="Opacity"]');
      expect(disabledInput?.disabled).toBe(true);
    });
  });

  it('toggles the whole check row and keeps both text widths in sync', async () => {
    await mountPreview(previewByVariant.get('check-row'), (host) => {
      const row = host.querySelector('button')!;
      expect(row.getAttribute('aria-pressed')).toBe('true');
      act(() => row.click());
      expect(row.getAttribute('aria-pressed')).toBe('false');
      expect(row.querySelector('[data-state="inactive"]')).not.toBeNull();
    });
    await mountPreview(previewByVariant.get('toggle-row'), (host) => {
      const radios = host.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      expect(radios.length).toBe(4);
      expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
      act(() => radios[2]?.click());
      expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
      expect(radios[3]?.getAttribute('aria-checked')).toBe('false');
    });
  });
  it('toggles text formatting and presets', async () => {
    await mountPreview(previewByVariant.get('toggle-grid'), (host) => {
      const italic = host.querySelector<HTMLButtonElement>('button[aria-label="Italic"]');
      expect(italic?.getAttribute('aria-pressed')).toBe('false');
      act(() => {
        italic?.click();
      });
      expect(italic?.getAttribute('aria-pressed')).toBe('true');
    });

    await mountPreview(previewByVariant.get('preset-list'), (host) => {
      const line = host.querySelector<HTMLButtonElement>('[data-preset-row="line"]');
      const accent = host.querySelector<HTMLButtonElement>('[data-preset-row="accent"]');
      expect(line?.getAttribute('aria-pressed')).toBe('true');
      expect(accent?.getAttribute('aria-pressed')).toBe('false');
      act(() => {
        accent?.click();
      });
      expect(line?.getAttribute('aria-pressed')).toBe('false');
      expect(accent?.getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('keeps the curve, accessible value and exact input in sync', async () => {
    await mountPreview(previewByVariant.get('curve'), (host) => {
      const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
      const curve = host.querySelector('.sniptale-inspector-curve path')!;
      const before = curve.getAttribute('d');
      expect(slider.getAttribute('aria-valuenow')).toBe('25');
      act(() => {
        slider.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true })
        );
      });
      expect(slider.getAttribute('aria-valuetext')).toBe('35%');
      expect(curve.getAttribute('d')).not.toBe(before);
      expect(host.querySelector<HTMLInputElement>('input')?.value).toBe('35');
    });
  });

  it('moves the curve only for the captured pointer and clamps it to the track', async () => {
    await mountPreview(previewByVariant.get('curve'), (host) => {
      const handle = host.querySelector<HTMLElement>('[role="slider"]')!;
      const input = host.querySelector<HTMLInputElement>('input')!;
      let captured: number | undefined;
      handle.setPointerCapture = (id) => {
        captured = id;
      };
      handle.hasPointerCapture = (id) => captured === id;
      const track = handle.parentElement!;
      const pointer = (type: string, clientX: number, pointerId = 1, button = 0) =>
        act(() => {
          handle.dispatchEvent(
            new PointerEvent(type, { bubbles: true, clientX, pointerId, button })
          );
        });
      pointer('pointerdown', 150, 1, 2);
      expect(captured).toBeUndefined();
      pointer('pointerdown', 150);
      pointer('pointermove', 220);
      expect(input.value).toBe('25');
      track.getBoundingClientRect = () => new DOMRect(100, 0, 200, 32);
      pointer('pointermove', 220, 2);
      expect(input.value).toBe('25');
      pointer('pointermove', 220);
      expect(input.value).toBe('60');
      expect(handle.getAttribute('aria-valuetext')).toBe('60%');
      pointer('pointermove', 45);
      expect(input.value).toBe('0');
      pointer('pointermove', 350);
      expect(input.value).toBe('100');
    });
  });

  it('restores the curve to the typed value when a step is cancelled', async () => {
    await mountPreview(previewByVariant.get('curve'), (host) => {
      const input = host.querySelector<HTMLInputElement>('input')!;
      const slider = host.querySelector('[role="slider"]')!;
      act(() => input.focus());
      setInputValue(input, '42');
      act(() => input.blur());
      expect(slider.getAttribute('aria-valuetext')).toBe('42%');
      const increase = host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-stepper"] button'
      )[1]!;
      act(() => {
        increase.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 }));
      });
      expect(slider.getAttribute('aria-valuetext')).toBe('43%');
      act(() => {
        window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 7 }));
      });
      expect(slider.getAttribute('aria-valuetext')).toBe('42%');
      expect(input.value).toBe('42');
    });
  });

  it('updates reference-panel numeric dial preview interactively', async () => {
    await mountPreview(previewByVariant.get('reference-panel'), (host) => {
      const dialRanges = host.querySelectorAll<HTMLInputElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-dial"] input[type="range"]'
      );
      expect(dialRanges.length).toBe(2);
      setInputValue(dialRanges[0]!, '16');
      expect(dialRanges[0]?.value).toBe('16');
      for (const range of Array.from(dialRanges)) {
        const original = range.value;
        const key = (value: string) =>
          act(() => {
            range.dispatchEvent(
              new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
            );
          });
        key('ArrowLeft');
        expect(Number(range.value)).toBe(Number(original) - 1);
        key('Escape');
        expect(range.value).toBe(original);
      }
    });
  });
});
