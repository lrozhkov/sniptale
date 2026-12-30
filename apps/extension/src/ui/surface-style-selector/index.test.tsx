// @vitest-environment jsdom

import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createSolidPaint } from '@sniptale/foundation/paint';
import { beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadUiCatalogFixture,
  prepareUiTranslations,
} from '../test-support/translations.test-support';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../compact-inspector-controls/layout';

const paintSelectorProps = vi.hoisted(() => vi.fn());

vi.mock('../paint-selector', async (importOriginal) => ({
  ...(await importOriginal()),
  CompactPaintSelector: (props: {
    onOpenChange?: (open: boolean) => void;
    onPreviewChange?: (paint: ReturnType<typeof createSolidPaint>) => void;
    onPreviewReset?: () => void;
  }) => {
    paintSelectorProps(props);
    const [open, setOpen] = useState(false);
    useEffect(() => {
      if (!open) return;
      const close = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        setOpen(false);
        props.onOpenChange?.(false);
      };
      document.addEventListener('keydown', close, true);
      return () => document.removeEventListener('keydown', close, true);
    }, [open, props]);
    return (
      <div data-floating-ui-owner-id="paint-owner">
        <button
          type="button"
          data-ui="paint-mock"
          onClick={() => {
            setOpen(true);
            props.onOpenChange?.(true);
          }}
        >
          Paint
        </button>
        {open ? <div data-floating-ui-owned-by="paint-owner">Paint layer</div> : null}
      </div>
    );
  },
}));

import { SurfaceStyleSelector } from '.';

const style = (color: string, surfaceCss = '') => ({
  fillPaint: createSolidPaint(color),
  surfaceCss,
});
const presets = [
  {
    id: 'plain',
    name: 'Plain',
    origin: 'system' as const,
    order: 0,
    customized: false,
    enabled: true,
    favorite: false,
    isDefault: true,
    style: style('#fff'),
  },
  {
    id: 'glass',
    name: 'Glass',
    origin: 'user' as const,
    order: 0,
    customized: false,
    enabled: true,
    favorite: true,
    isDefault: false,
    style: style('#ffffff80', 'backdrop-filter: blur(16px);'),
  },
];
const actions = {
  onCreate: vi.fn().mockResolvedValue(true),
  onDelete: vi.fn().mockResolvedValue(true),
  onDuplicate: vi.fn().mockResolvedValue(true),
  onRename: vi.fn().mockResolvedValue(true),
  onReorder: vi.fn().mockResolvedValue(true),
  onToggleFavorite: vi.fn().mockResolvedValue(true),
  onUpdate: vi.fn().mockResolvedValue(true),
};

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '<div id="root"></div>';
});

it('anchors the compact popup outside the inspector and restores focus on Escape', async () => {
  const host = document.querySelector<HTMLElement>('#root')!;
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <InspectorLayout>
        <SurfaceStyleSelector
          actions={actions}
          fieldLabel="Surface style"
          presentation="selection"
          presets={presets}
          value={style('#fff')}
          onChange={vi.fn()}
        />
      </InspectorLayout>
    )
  );
  const anchor = host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!;
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(220, 100, 140, 32));
  await act(async () => anchor.click());
  const popup = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(host.contains(popup)).toBe(false);
  expect(popup.style.top).toBe('137px');
  expect(document.activeElement).toBe(popup);
  await act(async () =>
    popup.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(anchor);
  await act(async () => root.unmount());
});

it('renders the field label and selector on one compact row', async () => {
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        fieldLabel="Surface style"
        presentation="selection"
        presets={presets}
        value={style('#fff')}
        onChange={vi.fn()}
      />
    )
  );
  const selector = document.querySelector('[data-ui="shared.ui.surface-style-selector"]')!;
  expect(selector.firstElementChild?.textContent).toContain('Surface style');
  expect(
    selector.firstElementChild?.querySelector(
      '[data-ui="shared.ui.surface-style-selector.trigger"]'
    )
  ).not.toBeNull();
  await act(async () => root.unmount());
});

it('publishes paint previews live and restores the opening surface on cancel', async () => {
  const onChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presentation="selection"
        presets={presets}
        value={style('#fff')}
        onChange={onChange}
      />
    )
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  await act(async () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === translate('content.callout.surfaceStyle.color'))!
      .click()
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-ui="paint-mock"]')!.click()
  );
  const paint = paintSelectorProps.mock.calls.at(-1)?.[0];
  await act(async () => paint.onPreviewChange?.(createSolidPaint('#123456')));
  expect(onChange).toHaveBeenLastCalledWith(style('#123456'));
  await act(async () => paint.onPreviewReset?.());
  expect(onChange).toHaveBeenLastCalledWith(style('#fff'));
  await act(async () => root.unmount());
});

it('keeps the Color editor active when a picked color matches the Plain surface preset', async () => {
  function StatefulSelector() {
    const [value, setValue] = useState(style('#123456'));
    return (
      <SurfaceStyleSelector
        actions={actions}
        presentation="selection"
        presets={presets}
        value={value}
        onChange={setValue}
      />
    );
  }

  const root = createRoot(document.querySelector('#root')!);
  await act(async () => root.render(<StatefulSelector />));
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-ui="paint-mock"]')!.click()
  );
  const paint = paintSelectorProps.mock.calls.at(-1)?.[0];
  await act(async () => paint.onPreviewChange?.(createSolidPaint('#fff')));

  expect(document.querySelector('[data-ui="paint-mock"]')).not.toBeNull();
  expect(
    [...document.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')].some(
      (button) => button.textContent === translate('content.callout.surfaceStyle.color')
    )
  ).toBe(true);
  await act(async () => root.unmount());
});

it('previews the complete surface and exposes the selected preset state', async () => {
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presentation="selection"
        presets={presets}
        value={style('#ffffff80', 'backdrop-filter: blur(16px);')}
        onChange={vi.fn()}
      />
    )
  );
  const trigger = document.querySelector<HTMLButtonElement>(
    '[data-ui="shared.ui.surface-style-selector.trigger"]'
  )!;
  const preview = trigger.querySelector<HTMLElement>(
    '[data-ui="shared.ui.surface-style-selector.preview"]'
  )!;
  expect(trigger.textContent).toContain('Glass');
  expect(trigger.textContent).not.toContain(translate('content.callout.surfaceStyle.title'));
  expect(preview.style.backdropFilter).toBe('blur(16px)');
  await act(async () => trigger.click());
  const selected = [...document.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')].find(
    (button) => button.textContent?.includes('Glass')
  );
  expect(selected).not.toBeUndefined();
  expect(selected?.className).toContain('focus-visible:outline');
  expect(selected?.querySelector('span span')?.getAttribute('style')).toContain('backdrop-filter');
  expect(selected?.querySelector('.lucide-check')?.getAttribute('aria-hidden')).toBe('true');
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain(
    translate('content.callout.surfaceStyle.backgroundType')
  );
  expect(document.querySelector('[role="dialog"]')?.className).toContain('outline-none');
  await act(async () => root.unmount());
});

it('matches semantically, drafts a preset, and applies only on Apply', async () => {
  const onChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presets={presets}
        value={style('#fff')}
        onChange={onChange}
      />
    )
  );
  expect(document.body.textContent).toContain('Plain');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Glass'))!
      .click()
  );
  expect(onChange).not.toHaveBeenCalled();
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[aria-label="Дублировать"], [aria-label="Duplicate"]')!
      .click()
  );
  expect(actions.onDuplicate).toHaveBeenCalledWith('plain', 'Plain (копия)');
  const apply = document.querySelector<HTMLButtonElement>('[data-ui="surface-style.apply"]')!;
  expect(apply.className).toContain('var(--sniptale-color-accent-fill)');
  expect(apply.className).toContain('var(--sniptale-color-text-on-accent)');
  expect(apply.className).not.toContain('var(--sniptale-color-text-secondary)');
  await act(async () => apply.click());
  expect(onChange).toHaveBeenCalledWith(style('#ffffff80', 'backdrop-filter: blur(16px);'));
});

it('preserves a chosen draft across equivalent parent values before Apply', async () => {
  const onChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  const render = async (color: string) =>
    act(async () =>
      root.render(
        <SurfaceStyleSelector
          actions={actions}
          presets={presets}
          value={style(color)}
          onChange={onChange}
        />
      )
    );
  await render('#fff');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  await act(async () =>
    [...document.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Glass'))!
      .click()
  );
  await render('#ffffff');
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-ui="surface-style.apply"]')!.click()
  );
  expect(onChange).toHaveBeenLastCalledWith(style('#ffffff80', 'backdrop-filter: blur(16px);'));
  await act(async () => root.unmount());
});

it('replaces drafts on external changes and discards cancelled selections', async () => {
  const onChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  const render = async (color: string) =>
    act(async () =>
      root.render(
        <SurfaceStyleSelector
          actions={actions}
          presets={presets}
          value={style(color)}
          onChange={onChange}
        />
      )
    );
  const open = async () =>
    act(async () => document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click());
  const choose = async () =>
    act(async () =>
      [...document.querySelectorAll('button')]
        .find((button) => button.textContent?.includes('Glass'))!
        .click()
    );
  const action = async (name: string) =>
    act(async () =>
      document.querySelector<HTMLButtonElement>(`[data-ui="surface-style.${name}"]`)!.click()
    );
  await render('#fff');
  await open();
  await choose();
  await render('#123456');
  await action('apply');
  expect(onChange).toHaveBeenLastCalledWith(style('#123456'));
  await open();
  await choose();
  await action('cancel');
  expect(onChange).toHaveBeenCalledTimes(1);
  await open();
  await action('apply');
  expect(onChange).toHaveBeenLastCalledWith(style('#123456'));
  await act(async () => root.unmount());
});

it('lets Escape close only the top nested Paint layer before the Surface layer', async () => {
  const onOpenChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presets={presets}
        value={style('#fff')}
        onChange={vi.fn()}
        onOpenChange={onOpenChange}
      />
    )
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-ui="paint-mock"]')!.click()
  );
  await act(async () =>
    document
      .querySelector('[data-ui="shared.ui.surface-style-selector"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
  );
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelector('[data-floating-ui-owned-by]')).toBeNull();
  await act(async () =>
    document
      .querySelector('[data-ui="shared.ui.surface-style-selector"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
});

it('owns outside dismissal, focus containment, restoration, and unmount cleanup', async () => {
  const onOpenChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presets={presets}
        value={style('#fff')}
        onChange={vi.fn()}
        onOpenChange={onOpenChange}
      />
    )
  );
  const trigger = document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!;
  trigger.focus();
  await act(async () => trigger.click());
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(document.activeElement).toBe(dialog);
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }))
  );
  expect(dialog.contains(document.activeElement)).toBe(true);
  const outside = document.body.appendChild(document.createElement('button'));
  await act(async () => outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await act(async () => Promise.resolve());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => trigger.click());
  await act(async () => root.unmount());
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
});

it('selects a surface immediately without management or favorite actions', async () => {
  const onChange = vi.fn();
  const root = createRoot(document.querySelector('#root')!);
  await act(async () =>
    root.render(
      <SurfaceStyleSelector
        actions={actions}
        presentation="selection"
        presets={presets}
        value={style('#fff')}
        onChange={onChange}
      />
    )
  );
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-expanded="false"]')!.click()
  );
  expect(document.querySelector('[aria-label="Favorite"], [aria-label="В избранное"]')).toBeNull();
  expect(document.querySelector('[aria-label="Duplicate"], [aria-label="Дублировать"]')).toBeNull();
  expect(document.querySelector('[data-ui="surface-style.apply"]')).toBeNull();
  const glass = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('Glass')
  )!;
  expect(glass.textContent).not.toContain('★');
  expect(glass.className).toContain('font-normal');
  expect(glass.className).toContain('min-h-7');
  expect(glass.className).toContain('py-1');
  expect(glass.querySelector('span:nth-of-type(2)')?.className).toContain('font-normal');
  expect(glass.querySelector('span:nth-of-type(2)')?.className).not.toContain('font-medium');
  await act(async () => glass.click());
  expect(onChange).toHaveBeenCalledWith(style('#ffffff80', 'backdrop-filter: blur(16px);'));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => root.unmount());
});

it('keeps compact portaled selection clickable and supports keyboard navigation', async () => {
  const host = document.querySelector<HTMLElement>('#root')!;
  const onChange = vi.fn();
  const onOpenChange = vi.fn();
  const parentClick = vi.fn();
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <div onClick={parentClick}>
        <InspectorLayout>
          <SurfaceStyleSelector
            actions={actions}
            fieldLabel="Surface style"
            presentation="selection"
            presets={presets}
            value={style('#fff')}
            onChange={onChange}
            onOpenChange={onOpenChange}
          />
        </InspectorLayout>
      </div>
    )
  );
  const trigger = host.querySelector<HTMLButtonElement>(
    '[data-ui="shared.ui.surface-style-selector.trigger"]'
  )!;
  const owner = host.querySelector<HTMLElement>('[data-ui="shared.ui.surface-style-selector"]')!;
  await act(async () => trigger.click());
  parentClick.mockClear();
  const popup = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(popup.style.pointerEvents).toBe('auto');
  expect(popup.className).toContain('pointer-events-auto');
  expect(popup.className).toContain('sniptale-inspector-surface');
  expect(popup.getAttribute('data-sniptale-activation-bridge')).toBe('defer');
  expect(popup.getAttribute('data-floating-ui-capture-transient')).toBe('true');
  expect(popup.getAttribute('data-floating-ui-owned-by')).toBe(
    owner.getAttribute('data-floating-ui-owner-id')
  );

  const optionButtons = [
    ...popup.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'),
  ].filter(
    (button) => button.textContent?.includes('Plain') || button.textContent?.includes('Glass')
  );
  expect(optionButtons).toHaveLength(2);
  const [plainButton, glassButton] = optionButtons;

  await act(async () => {
    glassButton!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    glassButton!.click();
  });
  expect(onChange).toHaveBeenLastCalledWith(style('#ffffff80', 'backdrop-filter: blur(16px);'));
  expect(onOpenChange).toHaveBeenLastCalledWith(true);
  expect(document.querySelector('[role="dialog"]')).toBe(popup);
  expect(parentClick).not.toHaveBeenCalled();

  plainButton!.focus();
  await act(async () => {
    plainButton!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
  });
  expect(document.activeElement).toBe(glassButton);
  await act(async () => {
    glassButton!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }));
  });
  expect(document.activeElement).toBe(plainButton);
  await act(async () => {
    plainButton!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
  });
  expect(document.activeElement).toBe(glassButton);
  await act(async () => {
    glassButton!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
  });
  expect(document.activeElement).toBe(plainButton);

  await act(async () => root.unmount());
});

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadUiCatalogFixture>[0]) =>
    loadUiCatalogFixture(locale),
}));

beforeAll(() => prepareUiTranslations('content', 'ru'));
