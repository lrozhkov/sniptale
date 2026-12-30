// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

import { translate } from '../../../../../platform/i18n';
import {
  SettingsNavigationLockProvider,
  useSettingsNavigationLock,
} from '../../../../section-surface';
import { buildAppearanceContextMenuOptions, buildPopupStartupOptions } from '../copy';
import { AppearanceSectionContent } from './index';
import { CONTEXT_MENU_PENDING_DRAFT_KEY } from './context-menu-draft-recovery';

type AppearanceSectionContentState = Parameters<typeof AppearanceSectionContent>[0]['state'];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState(
  overrides: Partial<AppearanceSectionContentState> = {}
): AppearanceSectionContentState {
  return {
    pageLaunch: {
      enabled: false,
      hoverOnly: false,
      corner: 'bottom-right',
      quickActionsPopup: true,
      quickActionsCorner: false,
      quickActionsToolbar: false,
    },
    pageLaunchReady: true,
    updatePageLaunch: vi.fn(async () => undefined),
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
    languagePreference: 'ru',
    locale: 'ru',
    localeOptions: [{ label: 'Русский', value: 'ru' }],
    preference: 'system',
    popupStartup: {
      loading: false,
      options: buildPopupStartupOptions('ru'),
      selection: 'remember-last',
      updateSelection: vi.fn().mockResolvedValue(undefined),
    },
    resolvedTheme: 'light',
    setLanguagePreference: vi.fn(),
    setPreference: vi.fn(),
    themeOptions: [
      { description: 'desc', label: 'System', value: 'system' },
      { description: 'desc', label: 'Light', value: 'light' },
      { description: 'desc', label: 'Dark', value: 'dark' },
    ],
    updateContextMenu: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

async function renderWithState(state: AppearanceSectionContentState, view = 'interface') {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<AppearanceSectionContent state={state} view={view} />);
  });
}

describe('AppearanceSectionContent', () => {
  beforeEach(setupAppearanceContentTest);

  afterEach(cleanupAppearanceContentTest);

  it('renders the context menu controls including the settings toggle', verifyContextMenuControls);
  it('removes an action and adds it back from the catalog', verifyContextMenuToggle);
  it('does not expose retired raw diagnostics as a settings toggle', verifyRawDiagnosticsHidden);
  it('preserves a section draft when history switches views', verifyEditorViewSwitch);
  it('keeps a failed save draft and never focuses hidden editor controls', verifyHiddenSave);
});

function setupAppearanceContentTest(): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.removeItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
}

function cleanupAppearanceContentTest(): void {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  window.localStorage.removeItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  vi.unstubAllGlobals();
}

async function verifyContextMenuControls(): Promise<void> {
  const state = createState();

  await renderWithState(state);

  expect(container?.querySelector('section:not([hidden])')?.className).toContain('max-w-[720px]');
  expect(container?.textContent).toContain(
    translate('settings.appearance.themePreferenceLabel', 'ru')
  );
  expect(container?.textContent).toContain(
    translate('settings.appearance.languagePreferenceLabel', 'ru')
  );
  expect(container?.querySelector('section[hidden]')?.textContent).toContain(
    'Контекстное меню браузера'
  );
  expect(container?.querySelector('section:not([hidden])')?.textContent).not.toContain(
    'Контекстное меню браузера'
  );
  await renderWithState(state, 'context-menu');
  expect(container?.querySelector('section:not([hidden])')?.textContent).toContain(
    'Контекстное меню браузера'
  );
  expect(container?.textContent).toContain('Каталог команд');
  expect(container?.textContent).toContain('Настройки');
  expectContextMenuButtons();
}

function expectContextMenuButtons(): void {
  const label = Array.from(
    container?.querySelectorAll('section:not([hidden]) .sniptale-parameter-name') ?? []
  ).find((element) => element.textContent === 'Показывать меню Sniptale');
  expect(
    container?.querySelector(`[role="radiogroup"][aria-labelledby="${label?.id}"]`)
  ).toBeTruthy();
  expect(container?.querySelector('[role="tree"]')).toBeTruthy();
  expect(container?.textContent).toContain('Каталог команд');
  expect(container?.textContent).not.toContain('Предпросмотр меню');
}

async function verifyContextMenuToggle(): Promise<void> {
  const state = createState();

  await renderWithState(state, 'context-menu');
  const screenshots = container?.querySelector<HTMLElement>(
    '[data-tree-key="section:recommended-screenshots"]'
  );
  await act(async () =>
    screenshots?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );

  const command = container?.querySelector<HTMLElement>(
    '[data-tree-key="command:sniptale.screenshots.prepare"]'
  );
  expect(command).toBeTruthy();
  const remove = command?.querySelector<HTMLButtonElement>(
    'button[aria-label="Удалить команду: Подготовка страницы"]'
  );
  await act(async () => remove?.click());
  const add = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="Добавить команду: Подготовка страницы"]'
  );
  expect(add).toBeTruthy();
  expect(state.updateContextMenu).not.toHaveBeenCalled();
  await act(async () => add?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  expect(state.updateContextMenu).toHaveBeenCalledWith({
    layout: expect.objectContaining({ version: 2 }),
  });
}

async function verifyRawDiagnosticsHidden(): Promise<void> {
  const state = createState();

  await renderWithState(state);

  expect(container?.textContent).not.toContain('Сохранять расширенную диагностику');
}

async function verifyEditorViewSwitch(): Promise<void> {
  const state = createState();
  await renderWithState(state, 'context-menu');
  const addSection = Array.from(
    container?.querySelectorAll<HTMLButtonElement>('button') ?? []
  ).find(
    (button) =>
      button.textContent === translate('settings.appearance.contextMenuCreateSection', 'ru')
  );
  await act(async () => addSection?.click());
  const name = container?.querySelector<HTMLInputElement>(
    `[aria-label="${translate('settings.appearance.contextMenuSectionName', 'ru')}"]`
  );
  expect(name).toBeTruthy();
  await act(async () => {
    if (name) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        name,
        'My menu'
      );
      name.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await renderWithState(state, 'interface');
  expect(container?.querySelector('section[hidden] input:focus')).toBeNull();
  expect(state.updateContextMenu).not.toHaveBeenCalled();

  await renderWithState(state, 'context-menu');
  expect(container?.textContent).toContain('My menu');
}

async function verifyHiddenSave(): Promise<void> {
  let rejectWrite: ((error: Error) => void) | undefined;
  const updateContextMenu = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectWrite = reject;
        })
    )
    .mockResolvedValue(undefined);
  const state = createState({ updateContextMenu });
  await renderWithState(state, 'context-menu');
  const clickText = async (label: string) => {
    const button = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
      (entry) => entry.textContent === label
    );
    await act(async () => {
      button?.focus();
      button?.click();
    });
  };
  await clickText(translate('settings.appearance.contextMenuRestore', 'ru'));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  expect(updateContextMenu).toHaveBeenCalledTimes(1);
  await renderWithState(state, 'interface');
  await act(async () => rejectWrite?.(new Error('write failed')));
  expect(document.activeElement?.getAttribute('aria-current')).toBe('page');
  await renderWithState(state, 'context-menu');
  expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
    translate('settings.appearance.contextMenuSaveFailed', 'ru')
  );
  await clickText(translate('settings.appearance.contextMenuRetrySave', 'ru'));
  expect(updateContextMenu).toHaveBeenCalledTimes(2);
  expect(updateContextMenu).toHaveBeenLastCalledWith({
    layout: expect.objectContaining({ version: 2 }),
  });
}

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));

it('disables the Interface and context menu tabs while the appearance editor owns navigation', async () => {
  const change = vi.fn();
  const state = createState();
  function Surface() {
    const { locked, setLocked } = useSettingsNavigationLock();
    return (
      <>
        <button type="button" onClick={() => setLocked(!locked)}>
          Toggle
        </button>
        <AppearanceSectionContent state={state} onViewChange={change} />
      </>
    );
  }
  setupAppearanceContentTest();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  try {
    await act(async () =>
      root?.render(
        <SettingsNavigationLockProvider>
          <Surface />
        </SettingsNavigationLockProvider>
      )
    );
    const lock = container.querySelector('button')!;
    const tabs = container.querySelectorAll<HTMLButtonElement>(
      '[data-ui="settings.subpage-tabs"] button'
    );
    expect(tabs.length).toBeGreaterThan(1);
    act(() => lock.click());
    expect(Array.from(tabs).every((tab) => tab.disabled)).toBe(true);
    act(() => tabs[1]?.click());
    expect(change).not.toHaveBeenCalled();
    act(() => lock.click());
    expect(tabs[1]?.disabled).toBe(false);
  } finally {
    cleanupAppearanceContentTest();
  }
});
