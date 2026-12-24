// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

import { translate } from '../../../../../platform/i18n';
import { buildAppearanceContextMenuOptions } from '../copy';
import { ContextMenuControls } from './context-menu-controls';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState() {
  return {
    contextMenu: {
      enabled: true,
      showExport: true,
      showGallery: true,
      showPageLinkCopy: true,
      showWindowResize: true,
      showImageEditor: true,
      showScreenshots: true,
      showSettings: true,
      showVideo: true,
      showVideoEditor: true,
    },
    contextMenuOptions: buildAppearanceContextMenuOptions('ru'),
    contextMenuCatalogStatus: 'ready',
    contextMenuSettingsStatus: 'ready',
    contextMenuQuickActions: [],
    contextMenuViewportPresets: [],
    retryContextMenuCatalog: vi.fn(),
    retryContextMenuSettings: vi.fn(),
    locale: 'ru',
    updateContextMenu: vi.fn().mockResolvedValue(undefined),
  };
}

async function renderWithState(state: ReturnType<typeof createState>) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<ContextMenuControls state={state as never} />);
  });
}

describe('ContextMenuControls', () => {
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

  it('renders one command tree and routes the global switch', async () => {
    const state = createState();
    await renderWithState(state);
    expect(container?.textContent).toContain('Контекстное меню браузера');
    expect(container?.textContent).not.toContain(
      translate('settings.appearance.contextMenuEnabledDescription', 'ru')
    );
    expect(container?.querySelector('[data-ui="settings.group"]')?.className).not.toContain(
      'max-w-[720px]'
    );
    expect(container?.querySelector('[role="tree"]')).toBeTruthy();
    expect(container?.textContent).toContain('Каталог команд');
    expect(container?.textContent).not.toContain('Предпросмотр меню');
    const labelNode = Array.from(
      container?.querySelectorAll<HTMLElement>('.sniptale-parameter-name') ?? []
    ).find((node) => node.textContent === 'Показывать меню Sniptale');
    const radioGroup = container?.querySelector<HTMLElement>(
      `[role="radiogroup"][aria-labelledby="${labelNode?.id}"]`
    );
    const offChoice = radioGroup?.querySelector<HTMLButtonElement>(
      'button[role="radio"][aria-checked="false"]'
    );
    expect(offChoice).toBeTruthy();
    await act(async () => offChoice?.click());
    expect(state.updateContextMenu).toHaveBeenCalledWith({ enabled: false });
  });

  it('keeps the disabled hint when the browser context menu is turned off', async () => {
    const base = createState();
    await renderWithState({
      ...base,
      contextMenu: { ...base.contextMenu, enabled: false },
    });
    expect(container?.textContent).toContain(
      translate('settings.appearance.contextMenuDisabledHint', 'ru')
    );
    expect(container?.textContent).not.toContain(
      translate('settings.appearance.contextMenuEnabledDescription', 'ru')
    );
  });

  it('disables the master toggle until context menu settings are ready', async () => {
    for (const status of ['loading', 'failed'] as const) {
      const state = { ...createState(), contextMenuSettingsStatus: status };
      await renderWithState(state);
      const radios = [
        ...(container?.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] [role="radio"]') ??
          []),
      ];
      expect(radios.length).toBe(2);
      expect(radios.every((radio) => radio.disabled)).toBe(true);
      await act(async () => radios[0]?.click());
      expect(state.updateContextMenu).not.toHaveBeenCalled();
    }
  });

  it('keeps the master toggle save error inside the browser context menu group', async () => {
    const state = {
      ...createState(),
      updateContextMenu: vi.fn().mockRejectedValue(new Error('storage failed')),
    };
    await renderWithState(state);
    const offChoice = container?.querySelector<HTMLButtonElement>(
      '[role="radiogroup"] button[role="radio"][aria-checked="false"]'
    );
    await act(async () => offChoice?.click());
    const alert = container?.querySelector('[data-ui="settings.group"] [role="alert"]');
    expect(alert?.textContent).toContain(
      translate('settings.appearance.contextMenuSaveFailed', 'ru')
    );
  });
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
