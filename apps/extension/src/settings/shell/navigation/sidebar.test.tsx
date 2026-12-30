// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) =>
    (
      {
        'settings.navigation.sidebarEyebrow': 'Настройки',
        'settings.navigation.footerBrand': 'Sniptale',
      } as Record<string, string>
    )[key] ?? key,
}));

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getManifest: () => ({
      version: '0.0.0-test',
      version_name: '0.0.0-test alpha',
    }),
  },
}));

import { SETTINGS_NAV_ITEMS } from '.';
import { SettingsSidebar } from './sidebar';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderSidebar(
  activeTab: (typeof SETTINGS_NAV_ITEMS)[number]['id'],
  onTabChange = vi.fn()
) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(
      <CommandPressScope value={true}>
        <SettingsSidebar activeTab={activeTab} onTabChange={onTabChange} />
      </CommandPressScope>
    );
  });

  return onTabChange;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('SettingsSidebar', () => {
  it('renders the sidebar chrome, translated labels, and active marker state', () => {
    vi.stubGlobal('__SNIPTALE_BUILD_LABEL__', '#308.2 · 0123456789');
    renderSidebar('interface-browser');

    expect(container?.querySelector('[data-ui="settings.sidebar.header"]')?.textContent).toBe(
      'Настройки'
    );
    expect(container?.querySelector('[data-ui="settings.sidebar.header"] h1')).toBeNull();
    expect(container?.querySelector('[data-ui="settings.sidebar.footer"]')?.textContent).toContain(
      'Sniptale v0.0.0-test alpha'
    );
    expect(container?.querySelector('[data-ui="settings.sidebar.footer"] span')?.textContent).toBe(
      '#308.2 · 0123456789'
    );
    expect(container?.querySelectorAll('button')).toHaveLength(SETTINGS_NAV_ITEMS.length);
    expect(
      container?.querySelector('[data-ui="settings.sidebar.nav-list"]')?.className
    ).not.toContain('overflow-y-hidden');
    expect(container?.querySelector('[data-ui="settings.sidebar.nav-list"]')?.className).toContain(
      'overflow-y-auto'
    );

    const activeButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('settings.navigation.interfaceBrowser')
    );

    expect(activeButton?.getAttribute('aria-current')).toBe('page');
    expect(activeButton?.getAttribute('title')).toBe('settings.navigation.interfaceBrowser');
    expect(activeButton?.hasAttribute('data-command-press')).toBe(true);
    expect(activeButton?.getAttribute('aria-pressed')).toBeNull();
    expect(activeButton?.className).not.toContain('color-accent');
    const activeMarker = container?.querySelector('[data-ui="settings.sidebar.active-marker"]');
    expect(activeMarker).not.toBeNull();
    expect(activeMarker?.closest('button')).toBeNull();
    expect(container?.querySelector('[data-ui="settings.sidebar.header"]')?.className).toContain(
      'border-solid'
    );
  });

  it('routes item clicks through the provided tab change handler', () => {
    const onTabChange = renderSidebar('interface-browser');
    const templatesButton = Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('settings.navigation.aiPrompts')
    );

    expect(templatesButton).toBeTruthy();

    act(() => {
      templatesButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onTabChange).toHaveBeenCalledWith('ai-prompts');
  });
});
