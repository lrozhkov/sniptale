// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  openExtensionShortcutsPage: vi.fn(),
  themeChips: vi.fn(() => <div data-ui="theme-chips" />),
}));

vi.mock('../../../../../platform/navigation/extension-pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/navigation/extension-pages')>()),
  openExtensionShortcutsPage: mocks.openExtensionShortcutsPage,
}));

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('@sniptale/ui/product-form-controls', () => ({
  ProductSelect: (props: {
    'aria-label': string;
    menuWidth?: number;
    onChange: (value: string) => void;
    options: Array<{ label: string; value: string }>;
    value: string;
  }) => (
    <select
      aria-label={props['aria-label']}
      data-menu-width={props.menuWidth === undefined ? '' : String(props.menuWidth)}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      {props.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('./theme-chips', () => ({
  ThemeChips: mocks.themeChips,
}));
import { AppearanceControlsCard } from './controls-card';
import {
  buildAppearanceContextMenuOptions,
  buildAppearanceLocaleOptions,
  buildAppearanceThemeOptions,
  buildPopupStartupOptions,
} from '../copy';
import type { AppearanceSectionState } from './types';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createState(overrides: Partial<AppearanceSectionState> = {}): AppearanceSectionState {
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
      showImageEditor: true,
      showPageLinkCopy: true,
      showWindowResize: true,
      showScreenshots: true,
      showSettings: true,
      showVideo: true,
      showVideoEditor: true,
    },
    contextMenuOptions: buildAppearanceContextMenuOptions('en'),
    contextMenuCatalogStatus: 'ready',
    contextMenuSettingsStatus: 'ready',
    contextMenuQuickActions: [],
    contextMenuViewportPresets: [],
    retryContextMenuCatalog: vi.fn(),
    retryContextMenuSettings: vi.fn(),
    languagePreference: 'ru',
    locale: 'en',
    localeOptions: buildAppearanceLocaleOptions('en'),
    preference: 'system',
    popupStartup: {
      loading: false,
      options: buildPopupStartupOptions('en'),
      selection: 'remember-last',
      updateSelection: vi.fn().mockResolvedValue(undefined),
    },
    resolvedTheme: 'light',
    setLanguagePreference: vi.fn(),
    setPreference: vi.fn(),
    themeOptions: buildAppearanceThemeOptions('en'),
    updateContextMenu: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderCard(state: AppearanceSectionState): void {
  container ??= document.createElement('div');
  root ??= createRoot(container);
  act(() => root?.render(<AppearanceControlsCard state={state} />));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container = null;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('renders appearance owners and routes locale controls', () => {
  const state = createState();
  renderCard(state);

  expect(container?.querySelector('[data-ui="theme-chips"]')).not.toBeNull();
  expect(container?.querySelector('[data-ui="settings.palette.open"]')).not.toBeNull();
  expect(container?.querySelector('[data-ui="context-menu"]')).toBeNull();
  expect(container?.firstElementChild?.className).not.toContain('divide-y');
  expect(container?.firstElementChild?.className).not.toContain('rounded');

  const select = container?.querySelector<HTMLSelectElement>(
    '[aria-label="settings.appearance.languageSelectAriaLabel"]'
  );
  act(() => {
    if (select) {
      select.value = 'en';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  expect(state.setLanguagePreference).toHaveBeenCalledWith('en');

  const startupSelect = container?.querySelector<HTMLSelectElement>(
    '[aria-label="settings.appearance.popupStartupAriaLabel"]'
  );
  expect(startupSelect?.getAttribute('data-menu-width')).toBe('');
  act(() => {
    if (startupSelect) {
      startupSelect.value = 'video:screen';
      startupSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  expect(state.popupStartup.updateSelection).toHaveBeenCalledWith('video:screen');
  expect(mocks.themeChips).toHaveBeenCalledWith(expect.objectContaining({ state }), undefined);

  const shortcutButton = [...(container?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('settings.appearance.keyboardShortcutsButton')
  );
  expect(container?.textContent).not.toContain('settings.appearance.keyboardShortcutsDescription');
  act(() => shortcutButton?.click());
  expect(mocks.openExtensionShortcutsPage).toHaveBeenCalledOnce();
});

it('keeps hover disabled until launcher is accepted and retains values after a failed save', async () => {
  const state = createState();
  renderCard(state);
  const radiosFor = (label: string) => {
    const labelNode = Array.from(
      container!.querySelectorAll<HTMLElement>('.sniptale-parameter-name')
    ).find((node) => node.textContent === label);
    const group = container!.querySelector<HTMLElement>(
      `[role="radiogroup"][aria-labelledby="${labelNode?.id}"]`
    )!;
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    return { off: buttons[0]!, on: buttons[1]! };
  };
  const launcher = () => radiosFor('settings.appearance.pageLauncher');
  const hover = () => radiosFor('settings.appearance.pageLauncherHover');
  expect(hover().off.disabled).toBe(true);
  expect(hover().on.disabled).toBe(true);
  state.updatePageLaunch = vi.fn(async () => {
    throw new Error('Write refused');
  });
  renderCard(state);
  await act(async () => launcher().on.click());
  expect(state.updatePageLaunch).toHaveBeenCalledWith({ enabled: true });
  expect(launcher().off.getAttribute('aria-checked')).toBe('true');
  expect(launcher().on.getAttribute('aria-checked')).toBe('false');
  expect(hover().on.disabled).toBe(true);
  expect(container!.querySelector('[role="alert"]')).not.toBeNull();
  state.updatePageLaunch = vi.fn(async () => undefined);
  renderCard(state);
  await act(async () => launcher().on.click());
  state.pageLaunch.enabled = true;
  renderCard(state);
  expect(hover().on.disabled).toBe(false);
  await act(async () => hover().on.click());
  expect(state.updatePageLaunch).toHaveBeenLastCalledWith({ hoverOnly: true });
});

it('keeps the picker and mode chips available after a failed mode request', () => {
  renderCard(createState({ preferenceFailed: true }));
  expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
    'settings.appearance.palette.modeFailed'
  );
  expect(container!.querySelector('[data-ui="theme-chips"]')).not.toBeNull();
  expect(container!.querySelector('[data-ui="settings.palette.open"]')).not.toBeNull();
});
