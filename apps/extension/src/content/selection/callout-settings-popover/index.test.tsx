// @vitest-environment jsdom

import { hideAllToasts } from '@sniptale/ui/product-feedback/toast-service';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));

vi.mock(
  '../../../composition/surface-style-preset-resources/use-surface-style-preset-catalog',
  () => ({
    useSurfaceStylePresetCatalog: () => ({
      actions: {
        onCreate: vi.fn(),
        onDelete: vi.fn(),
        onDuplicate: vi.fn(),
        onEdit: vi.fn(),
        onRename: vi.fn(),
        onReorder: vi.fn(),
        onReset: vi.fn(),
        onToggleFavorite: vi.fn(),
        onUpdate: vi.fn(),
      },
      catalog: { catalogRevision: 1, unsafeForWrite: false },
      presets: [
        {
          customized: false,
          enabled: true,
          favorite: false,
          id: 'plain',
          isDefault: true,
          name: 'Plain',
          order: 0,
          origin: 'system',
          style: { fillPaint: { kind: 'solid', color: '#ffffffff' }, surfaceCss: '' },
        },
      ],
    }),
  })
);

import { CalloutSettingsPopover } from '.';

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;

  constructor(type: string, init: MouseEventInit & { pointerId: number }) {
    super(type, init);
    this.pointerId = init.pointerId;
  }
}

let anchorEl: HTMLButtonElement | null = null;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  anchorEl = document.createElement('button');
  anchorEl.getBoundingClientRect = () =>
    ({
      bottom: 80,
      height: 40,
      left: 40,
      right: 120,
      top: 40,
      width: 80,
      x: 40,
      y: 40,
    }) as DOMRect;
  container = document.createElement('div');
  document.body.append(container, anchorEl);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
    hideAllToasts();
  });
  expect(document.querySelectorAll('[data-ui="shared.toast.host"]')).toHaveLength(0);
  root = null;
  container?.remove();
  anchorEl?.remove();
  container = null;
  anchorEl = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CalloutSettingsPopover', () => {
  it('drags by its title and closes through the explicit close button', () => {
    const onClose = vi.fn();
    act(() => {
      root?.render(
        <CalloutSettingsPopover
          anchorEl={anchorEl}
          frameId="frame-1"
          frameRect={{ x: 100, y: 100, width: 180, height: 100 }}
          isOpen
          onClose={onClose}
        />
      );
    });
    const popover = document.querySelector<HTMLElement>(
      '[data-ui="content.callout-settings.popover"]'
    )!;
    const header = popover.querySelector<HTMLElement>('.sniptale-settings-popover-header')!;
    expect(header.getAttribute('data-draggable')).toBe('true');
    expect(header.querySelector('.sniptale-toolbar-menu-title > span')?.hasAttribute('title')).toBe(
      false
    );
    header.setPointerCapture = vi.fn();
    header.releasePointerCapture = vi.fn();
    const initialLeft = Number.parseFloat(popover.style.left);
    const initialTop = Number.parseFloat(popover.style.top);

    act(() => {
      header.dispatchEvent(
        new TestPointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          clientX: 20,
          clientY: 20,
          pointerId: 4,
        })
      );
      header.dispatchEvent(
        new TestPointerEvent('pointermove', {
          bubbles: true,
          clientX: 70,
          clientY: 60,
          pointerId: 4,
        })
      );
      header.dispatchEvent(new TestPointerEvent('pointerup', { bubbles: true, pointerId: 4 }));
    });

    expect(Number.parseFloat(popover.style.left)).toBe(initialLeft + 50);
    expect(Number.parseFloat(popover.style.top)).toBe(initialTop + 40);
    const close = popover.querySelector<HTMLButtonElement>('.sniptale-settings-popover-close');
    act(() => close?.click());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays open on outside pointer interaction as a modeless inspector', () => {
    const onClose = vi.fn();

    act(() => {
      root?.render(
        <CalloutSettingsPopover
          anchorEl={anchorEl}
          frameId="frame-1"
          frameRect={{ x: 100, y: 100, width: 180, height: 100 }}
          isOpen
          onClose={onClose}
        />
      );
    });

    const popover = document.querySelector('[data-ui="content.callout-settings.popover"]');
    expect(popover).not.toBeNull();
    expect(popover?.classList.contains('sniptale-content-popover--compact')).toBe(true);
    expect(popover?.classList.contains('sniptale-content-popover--toolbar-menu')).toBe(true);
    expect(popover?.classList.contains('sniptale-content-popover--scroll')).toBe(true);
    expect((popover as HTMLElement | null)?.style.width).toBe('400px');
    expect((popover as HTMLElement | null)?.parentElement?.style.width).toBe('max-content');

    act(() => {
      vi.advanceTimersByTime(150);
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ui="content.callout-settings.popover"]')).not.toBeNull();
  });

  it('keeps comment settings open while applying a color from the floating picker', () => {
    const onClose = vi.fn();

    act(() => {
      root?.render(
        <CalloutSettingsPopover
          anchorEl={anchorEl}
          frameId="frame-1"
          frameRect={{ x: 100, y: 100, width: 180, height: 100 }}
          isOpen
          onClose={onClose}
        />
      );
    });

    const pickerTrigger = document.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.color-selector.picker-trigger"]'
    );
    expect(pickerTrigger).not.toBeNull();

    act(() => {
      pickerTrigger?.click();
    });

    expect(document.querySelector('[data-ui="shared.ui.color-selector.picker"]')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(400);
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 1000, clientY: 1000 })
      );
    });

    const applyButton = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Применить'
    );
    expect(applyButton).toBeDefined();

    act(() => {
      (applyButton as HTMLButtonElement).click();
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 1000, clientY: 1000 })
      );
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ui="content.callout-settings.popover"]')).not.toBeNull();
  });

  it('keeps comment settings open while selecting a font segment', () => {
    const onClose = vi.fn();

    act(() => {
      root?.render(
        <CalloutSettingsPopover
          anchorEl={anchorEl}
          frameId="frame-1"
          frameRect={{ x: 100, y: 100, width: 180, height: 100 }}
          isOpen
          onClose={onClose}
        />
      );
    });

    const textTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="Текст"]'
    );
    expect(textTab).not.toBeNull();
    act(() => textTab?.click());

    const serifOption = document.querySelector<HTMLButtonElement>(
      '[role="group"][aria-label="Шрифт"] button[title="Serif"]'
    );
    expect(serifOption).not.toBeNull();
    act(() => {
      serifOption?.click();
      document.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 1000, clientY: 1000 })
      );
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ui="content.callout-settings.popover"]')).not.toBeNull();
  });

  it('keeps the complete Surface and LNR editors open when interpolation changes', async () => {
    await act(async () => {
      root?.render(
        <CalloutSettingsPopover
          anchorEl={anchorEl}
          frameId="frame-1"
          frameRect={{ x: 100, y: 100, width: 180, height: 100 }}
          isOpen
          onClose={vi.fn()}
        />
      );
      await Promise.resolve();
    });

    const cardTab = document.querySelector<HTMLButtonElement>(
      'button[role="tab"][aria-label="Карточка"]'
    );
    expect(cardTab?.getAttribute('aria-selected')).toBe('true');
    const surfaceTrigger = document.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.surface-style-selector.trigger"]'
    );
    expect(surfaceTrigger).not.toBeNull();
    await act(async () => surfaceTrigger?.click());
    const currentSurfaceTrigger = document.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.surface-style-selector.trigger"]'
    );
    expect(currentSurfaceTrigger).toBe(surfaceTrigger);
    expect(currentSurfaceTrigger?.getAttribute('aria-expanded')).toBe('true');
    const surfaceDialog = document.querySelector<HTMLElement>(
      '[role="dialog"][aria-label="Стиль поверхности"]'
    );
    expect(surfaceDialog).not.toBeNull();
    await act(async () =>
      [...(surfaceDialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        .find((button) => button.textContent === 'Цвет')
        ?.click()
    );
    await act(async () =>
      surfaceDialog
        ?.querySelector<HTMLButtonElement>('[data-ui="shared.ui.paint-selector.trigger"]')
        ?.click()
    );
    const paintPopup = document.querySelector<HTMLElement>(
      '[data-ui="shared.ui.paint-selector.popup"]'
    );
    expect(paintPopup).not.toBeNull();
    await act(async () =>
      paintPopup?.querySelector<HTMLButtonElement>('[aria-label="Градиент"]')?.click()
    );
    await act(async () =>
      paintPopup?.querySelector<HTMLButtonElement>('[aria-label="Дополнительно"]')?.click()
    );
    const interpolation = paintPopup?.querySelector<HTMLButtonElement>(
      '[aria-label="Цветовое пространство"]'
    );
    expect(interpolation).not.toBeNull();
    await act(async () => interpolation?.click());
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (candidate) => candidate.textContent?.includes('OKLCH')
    );
    expect(option).toBeDefined();
    await act(async () => {
      option?.dispatchEvent(new TestPointerEvent('pointerdown', { bubbles: true, pointerId: 9 }));
      option?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      option?.click();
    });

    expect(document.querySelector('[data-ui="shared.ui.paint-selector.popup"]')).toBe(paintPopup);
    expect(document.querySelector('[role="dialog"][aria-label="Стиль поверхности"]')).toBe(
      surfaceDialog
    );
    expect(document.querySelector('[data-ui="content.callout-settings.popover"]')).not.toBeNull();
  });
});
