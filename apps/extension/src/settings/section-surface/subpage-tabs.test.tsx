// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SettingsSubpageTabs } from './subpage-tabs';
import subpageTabsCss from './subpage-tabs.css?raw';
import settingsInterfaceCss from '../shell/page/interface.css?raw';

it('uses ordinary route-navigation semantics and reports the selected destination', () => {
  const onChange = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <CommandPressScope value={true}>
        <SettingsSubpageTabs
          activeId="image"
          ariaLabel="Media"
          items={[
            { id: 'image', label: 'Images' },
            { id: 'video', label: 'Video' },
          ]}
          onChange={onChange}
        />
      </CommandPressScope>
    )
  );
  const nav = container.querySelector('nav');
  expect(nav?.getAttribute('aria-label')).toBe('Media');
  expect(nav?.className).toContain('sticky');
  expect(nav?.className).toContain('top-0');
  expect(nav?.className).toContain('py-2');
  expect(nav?.className).toContain('-mt-[var(--settings-scroll-inset-top,0px)]');
  expect(nav?.className).not.toContain('pt-[var(--settings-scroll-inset-top,0px)]');
  expect(nav?.className).not.toContain('-top-[var(--settings-scroll-inset-top,0px)]');
  expect(nav?.className).not.toContain('pb-2');
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe('Images');
  expect(nav?.className).toContain('border-b');
  expect(nav?.className).not.toContain('shadow');
  expect(nav?.style.backgroundColor).toBe('var(--sniptale-color-surface-canvas)');
  const activeButton = container.querySelector('[aria-current="page"]');
  const inactiveButton = container.querySelectorAll('button')[1];
  expect(activeButton?.getAttribute('aria-label')).toBe('Images');
  expect(activeButton?.hasAttribute('title')).toBe(false);
  expect(activeButton?.hasAttribute('data-command-press')).toBe(true);
  expect(activeButton?.getAttribute('data-command-property')).toBeNull();
  expect(activeButton?.getAttribute('aria-pressed')).toBeNull();
  expect(inactiveButton?.getAttribute('aria-label')).toBe('Video');
  expect(container.querySelector('[data-property-segments]')).toBeNull();
  expect(container.querySelector('.review-inspector-tabs[data-variant="track"]')).not.toBeNull();
  expect(container.querySelector('nav')?.className).toContain('overflow-x-auto');
  act(() => container.querySelectorAll('button')[1]?.click());
  expect(onChange).toHaveBeenCalledWith('video');
  act(() => root.unmount());
});

it('keeps nested subpage navigation inline without competing for the sticky edge', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <SettingsSubpageTabs
        activeId="required"
        ariaLabel="Permissions"
        items={[{ id: 'required', label: 'Required' }]}
        placement="inline"
      />
    )
  );
  const nav = container.querySelector('nav');
  expect(nav?.className).not.toContain('sticky');
  expect(nav?.className).not.toContain('border-b');
  expect(nav?.className).not.toContain('py-2');
  expect(nav?.className).not.toContain('-mt-');
  expect(nav?.getAttribute('data-sticky')).toBeNull();
  act(() => root.unmount());
});

it('blocks destination changes while its owner has a non-cancellable operation', () => {
  const onChange = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <SettingsSubpageTabs
        activeId="import"
        ariaLabel="Transfer"
        disabled
        items={[
          { id: 'export', label: 'Export' },
          { id: 'import', label: 'Import' },
        ]}
        onChange={onChange}
      />
    )
  );

  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.every((button) => button.disabled)).toBe(true);
  act(() => buttons[0]?.click());
  expect(onChange).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it('overrides track tab padding inside @layer utilities with higher specificity for readable spacing', () => {
  expect(subpageTabsCss).toContain('gap: 6px;');
  expect(subpageTabsCss).toContain('padding: 3px;');
  const layerStart = subpageTabsCss.indexOf('@layer utilities {');
  expect(layerStart).toBeGreaterThanOrEqual(0);
  const utilitiesLayer = subpageTabsCss.slice(layerStart);
  expect(utilitiesLayer).toContain(
    ".sniptale-settings-subpage-tabs[data-ui='settings.subpage-tabs']"
  );
  expect(utilitiesLayer).toContain(
    '.review-inspector-tab.review-command.sniptale-settings-subpage-tab'
  );
  expect(utilitiesLayer).toContain('padding: 0 14px !important;');
  expect(utilitiesLayer).toContain('height: 30px !important;');
  expect(utilitiesLayer).toContain(
    '.review-inspector-tab.review-command.sniptale-settings-subpage-tab:focus-visible'
  );
  expect(utilitiesLayer).toContain(
    'outline: 1px solid var(--sniptale-color-focus-ring) !important;'
  );
  expect(utilitiesLayer).toContain('outline-offset: -1px !important;');
});

it('zeroes scroll container top inset only when sticky subpage tabs are present for equal top/bottom gaps', () => {
  const normalized = settingsInterfaceCss.replace(/\s+/g, ' ');
  const stickyScrollRule = [
    '.sniptale-settings-workspace',
    ".sniptale-settings-page-scroll:has([data-ui='settings.subpage-tabs'][data-sticky='true'])",
    '{ padding-top: 0; --settings-scroll-inset-top: 0px; }',
  ].join(' ');
  expect(normalized).toContain(stickyScrollRule);
});
