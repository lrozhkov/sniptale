// @vitest-environment jsdom

import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settingsPageMocks = vi.hoisted(() => ({
  loadSettingsMock: vi.fn(),
  settingsCommandPaletteMock: vi.fn(),
  settingsSidebarMock: vi.fn(),
  useAppLocaleMock: vi.fn(),
  useCommandPaletteHotkeyMock: vi.fn(),
  useSettingsStoreMock: vi.fn(),
  mediaAccessProviderMock: vi.fn(),
  protectionProviderMountMock: vi.fn(),
  protectionProviderUnmountMock: vi.fn(),
  protectionProviderPropsMock: vi.fn<(props: { onOpenConfiguration: () => void }) => void>(),
}));

vi.mock('../../secret-protection/context', () => ({
  SettingsSecretProtectionProvider: (props: {
    children: ReactNode;
    onOpenConfiguration: () => void;
  }) => {
    settingsPageMocks.protectionProviderPropsMock(props);
    useEffect(() => {
      settingsPageMocks.protectionProviderMountMock();
      return () => settingsPageMocks.protectionProviderUnmountMock();
    }, []);
    return (
      <>
        {props.children}
        <div
          className="sniptale-modal sniptale-settings-workspace"
          data-testid="shared-protection-dialog"
        />
      </>
    );
  },
}));

vi.mock('./welcome', () => ({ WelcomePage: () => <div>welcome-page</div> }));
vi.mock('../../sections/ai/unlock', () => ({
  AISecretUnlockPage: () => <div>request-unlock-page</div>,
}));

vi.mock('../../runtime/recording-media-access/provider', () => ({
  RecordingMediaAccessProvider: ({ children }: { children: ReactNode }) => {
    settingsPageMocks.mediaAccessProviderMock();
    return children;
  },
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useAppLocale: () => settingsPageMocks.useAppLocaleMock(),
  usePageLocaleMetadata: () => settingsPageMocks.useAppLocaleMock(),
}));

vi.mock('../../../ui/command-palette/hotkey', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ui/command-palette/hotkey')>()),
  useCommandPaletteHotkey: (args: unknown) => settingsPageMocks.useCommandPaletteHotkeyMock(args),
}));

vi.mock('@sniptale/ui/skeleton', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/skeleton')>()),
  Skeleton: () => <div data-ui="settings.loading.skeleton" />,
}));

vi.mock('../../runtime/store/useSettingsStore', async (importOriginal) => ({
  ...(await importOriginal()),
  useSettingsStore: () => settingsPageMocks.useSettingsStoreMock(),
}));

function markerComponent(label: string) {
  return () => <div>{label}</div>;
}

vi.mock('../../sections/general/interface-browser', () => ({
  AppearanceSection: markerComponent('appearance-section'),
}));
vi.mock('../../sections/ai/connections', () => {
  return { AIProvidersSection: markerComponent('ai-section') };
});
vi.mock('../../sections/capture/screen-sizes', () => {
  return { PresetsSection: markerComponent('presets-section') };
});
vi.mock('../../sections/capture/saving', () => {
  return { SavePresetsSection: markerComponent('saves-section') };
});
vi.mock('../../sections/ai/prompts', () => {
  return { AIPromptsSection: markerComponent('templates-section') };
});
vi.mock('../../sections/system/access-data', () => {
  return { AccessDataSection: markerComponent('permissions-section') };
});
vi.mock('../../sections/capture/media-quality', () => {
  return { MediaQualitySection: markerComponent('image-section') };
});
vi.mock('../../sections/capture/quick-actions', () => {
  return { QuickActionsSection: markerComponent('quickactions-section') };
});
vi.mock('../../sections/styles/annotations', () => {
  return { AnnotationsSection: markerComponent('highlighter-section') };
});
vi.mock('../../sections/system/settings-transfer', async () => {
  const { useSettingsNavigationLock } = await import('../../section-surface/navigation-lock');
  return {
    SettingsTransferSection: () => {
      const { setLocked } = useSettingsNavigationLock();
      return (
        <button type="button" onClick={() => setLocked(true)}>
          lock-navigation
        </button>
      );
    },
  };
});

vi.mock('../navigation/sidebar', () => ({
  SettingsSidebar: (props: { disabled?: boolean; onTabChange: (tab: string) => void }) => {
    settingsPageMocks.settingsSidebarMock(props);
    return (
      <div data-ui="settings.sidebar">
        {[
          'interface-browser',
          'ai-connections',
          'screen-sizes',
          'saving',
          'annotations',
          'media-quality',
          'ai-prompts',
          'quick-actions',
          'access-data',
          'settings-transfer',
        ].map((tab) => (
          <button
            key={tab}
            type="button"
            disabled={props.disabled}
            onClick={() => props.onTabChange(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
    );
  },
}));

vi.mock('../command-palette', () => ({
  SettingsCommandPalette: (props: {
    isOpen: boolean;
    onClose: () => void;
    onTabChange: (tab: string) => void;
  }) => {
    settingsPageMocks.settingsCommandPaletteMock(props);
    return props.isOpen ? (
      <div data-testid="settings-command-palette">
        <button type="button" onClick={() => props.onTabChange('quick-actions')}>
          palette-quickactions
        </button>
        <button type="button" onClick={props.onClose}>
          palette-close
        </button>
      </div>
    ) : null;
  },
}));

import { SettingsPage } from '.';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderPage() {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<SettingsPage />);
  });
}

async function flushLazySettingsSection() {
  await act(async () => {
    await Promise.resolve();
  });
}

function clickButton(label: string) {
  const button = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
    (item) => item.textContent === label
  );
  button?.click();
}

function expectSettingsPageShell() {
  expect(settingsPageMocks.mediaAccessProviderMock).toHaveBeenCalled();
  expect(container?.querySelector('[data-ui="settings.page.root"]')?.className).toContain(
    'sniptale-settings-workspace'
  );
  expect(
    container?.querySelector('.sniptale-settings-viewport > [data-ui="settings.page.root"]')
  ).not.toBeNull();
  expect(container?.querySelector('[data-ui="settings.page.layout"]')?.className).toContain(
    'min-h-0'
  );
  const contentClassName = container?.querySelector('[data-ui="settings.page.content"]')?.className;
  expect(contentClassName).toContain('overflow-hidden');
  expect(contentClassName).toContain('rounded-[4px]');
  expect(contentClassName).toContain('border-solid');
  expect(contentClassName).toContain('border-[var(--sniptale-color-border-soft)]');
  expect(contentClassName).toContain('var(--sniptale-color-surface-panel)');
  expect(container?.querySelector('[data-ui="settings.page.content-scroll"]')?.className).toContain(
    'overflow-y-auto'
  );
  expect(container?.querySelector('[data-ui="settings.page.content-scroll"]')?.className).toContain(
    '[scrollbar-gutter:stable]'
  );
  expect(container?.querySelector('[data-ui="settings.page.header"]')?.className).toContain(
    'shrink-0'
  );
  expect(container?.querySelector('[data-ui="settings.page.header"] h1')).not.toBeNull();
  expect(container?.querySelector('[data-ui="settings.page.content-scroll"] h1')).toBeNull();
}

async function openPaletteFromHotkey() {
  const hotkeyArgs = settingsPageMocks.useCommandPaletteHotkeyMock.mock.calls[0]?.[0] as {
    onClose: () => void;
    onOpen: () => void;
  };

  await act(async () => {
    hotkeyArgs.onOpen();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/');
  settingsPageMocks.loadSettingsMock.mockReset();
  settingsPageMocks.mediaAccessProviderMock.mockReset();
  settingsPageMocks.protectionProviderMountMock.mockReset();
  settingsPageMocks.protectionProviderUnmountMock.mockReset();
  settingsPageMocks.protectionProviderPropsMock.mockReset();
  settingsPageMocks.settingsCommandPaletteMock.mockReset();
  settingsPageMocks.settingsSidebarMock.mockReset();
  settingsPageMocks.useAppLocaleMock.mockReset();
  settingsPageMocks.useCommandPaletteHotkeyMock.mockReset();
  settingsPageMocks.useSettingsStoreMock.mockReturnValue({
    loadSettings: settingsPageMocks.loadSettingsMock,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SettingsPage', () => {
  it('recovers without relying on edited colors and navigates only on request', async () => {
    window.history.replaceState(null, '', '?section=screen-sizes');
    await renderPage();
    await flushLazySettingsSection();
    const button = (name: string) =>
      container!.querySelector<HTMLButtonElement>(`[data-ui="settings.palette.${name}"]`)!;
    const entry = button('open-standard');
    expect(container?.querySelector('button')).toBe(entry);
    await act(async () => {
      entry.focus();
      entry.click();
    });
    expect(document.activeElement).toBe(button('exit-standard'));
    expect(container?.textContent).toContain('presets-section');
    expect(window.location.search).toBe('?section=screen-sizes');

    await act(async () => button('open-appearance').click());
    expect(window.location.search).toBe('?section=interface-browser&view=interface');
    expect(container?.textContent).toContain('appearance-section');
    await act(async () => button('exit-standard').click());
    expect(button('open-standard')).toBe(entry);
    expect(settingsPageMocks.loadSettingsMock).toHaveBeenCalledOnce();
    expect(settingsPageMocks.protectionProviderMountMock).toHaveBeenCalledOnce();
  });

  it('loads settings on mount, registers the command palette hotkey, and opens/closes the palette', async () => {
    await renderPage();

    expect(settingsPageMocks.loadSettingsMock).toHaveBeenCalledTimes(1);
    expect(settingsPageMocks.loadSettingsMock).toHaveBeenCalledWith();
    expect(settingsPageMocks.useAppLocaleMock).toHaveBeenCalledTimes(1);
    expect(container?.textContent).toContain('appearance-section');
    expectSettingsPageShell();
    expect(
      container
        ?.querySelector('[data-testid="shared-protection-dialog"]')
        ?.closest('[data-ui="settings.page.root"]')
    ).not.toBeNull();
    expect(settingsPageMocks.protectionProviderMountMock).toHaveBeenCalledTimes(1);

    await openPaletteFromHotkey();
    expect(container?.querySelector('[data-testid="settings-command-palette"]')).not.toBeNull();
    const entry = container!.querySelector<HTMLButtonElement>(
      '[data-ui="settings.palette.open-standard"]'
    )!;
    expect(entry.disabled).toBe(true);

    await act(async () => {
      clickButton('palette-close');
    });
    expect(container?.querySelector('[data-testid="settings-command-palette"]')).toBeNull();
    expect(entry.disabled).toBe(false);
  });
});

describe('SettingsPage composition', () => {
  it.each([
    ['?welcome=1', 'welcome-page'],
    ['?aiUnlock=1&requestId=selected', 'request-unlock-page'],
  ])('keeps the ordinary shared protection provider outside %s mode', async (query, marker) => {
    window.history.replaceState(null, '', query);
    await renderPage();

    expect(container?.textContent).toContain(marker);
    expect(container?.querySelector('[data-ui="settings.palette.recovery"]')).toBeNull();
    expect(settingsPageMocks.protectionProviderMountMock).not.toHaveBeenCalled();
    expect(settingsPageMocks.protectionProviderPropsMock).not.toHaveBeenCalled();
    expect(settingsPageMocks.mediaAccessProviderMock).not.toHaveBeenCalled();
    expect(settingsPageMocks.loadSettingsMock).not.toHaveBeenCalled();
  });

  it('keeps one common provider across participant configuration navigation', async () => {
    await renderPage();
    const openConfiguration =
      settingsPageMocks.protectionProviderPropsMock.mock.lastCall?.[0].onOpenConfiguration;
    expect(openConfiguration).toBeTypeOf('function');

    await act(async () => openConfiguration?.());
    await flushLazySettingsSection();

    expect(container?.textContent).toContain('permissions-section');
    expect(window.location.search).toBe('?section=access-data&view=secret-protection');
    expect(settingsPageMocks.protectionProviderMountMock).toHaveBeenCalledTimes(1);
    expect(settingsPageMocks.protectionProviderUnmountMock).not.toHaveBeenCalled();
  });
});

describe('SettingsPage navigation', () => {
  it('opens the presets section from the section query parameter', async () => {
    window.history.replaceState(null, '', '?section=presets');

    await renderPage();
    await flushLazySettingsSection();

    expect(container?.textContent).toContain('presets-section');
  });

  it('renders each settings tab surface through the owner sidebar and command palette', async () => {
    const settingsTabs: Array<[string, string]> = [
      ['ai-connections', 'ai-section'],
      ['screen-sizes', 'presets-section'],
      ['saving', 'saves-section'],
      ['annotations', 'highlighter-section'],
      ['media-quality', 'image-section'],
      ['ai-prompts', 'templates-section'],
      ['quick-actions', 'quickactions-section'],
      ['access-data', 'permissions-section'],
      ['interface-browser', 'appearance-section'],
    ];

    await renderPage();

    for (const [tab, marker] of settingsTabs) {
      await act(async () => {
        clickButton(tab);
      });
      expect(container?.querySelector('[data-ui="settings.loading.skeleton"]')).toBeNull();
      await flushLazySettingsSection();
      expect(container?.textContent).toContain(marker);
      expect(container?.querySelectorAll('[data-ui="settings.page.header"] h1')).toHaveLength(1);
    }

    const hotkeyArgs = settingsPageMocks.useCommandPaletteHotkeyMock.mock.calls[0]?.[0] as {
      onOpen: () => void;
    };
    await act(async () => {
      hotkeyArgs.onOpen();
    });
    await act(async () => {
      clickButton('palette-quickactions');
    });
    await flushLazySettingsSection();

    expect(container?.textContent).toContain('quickactions-section');
  });

  it('keeps the transfer report owner mounted while shell navigation is locked', async () => {
    await renderPage();
    await act(async () => clickButton('settings-transfer'));
    await flushLazySettingsSection();
    const open = container!.querySelector<HTMLButtonElement>(
      '[data-ui="settings.palette.open-standard"]'
    )!;
    await act(async () => open.click());
    await act(async () => clickButton('lock-navigation'));
    const appearance = container!.querySelector<HTMLButtonElement>(
      '[data-ui="settings.palette.open-appearance"]'
    )!;
    expect(appearance.disabled).toBe(true);
    expect(open.disabled).toBe(true);
    await act(async () => appearance.click());

    const sidebarProps = settingsPageMocks.settingsSidebarMock.mock.lastCall?.[0] as {
      disabled?: boolean;
    };
    expect(sidebarProps.disabled).toBe(true);
    await act(async () => clickButton('quick-actions'));
    expect(container?.textContent).toContain('lock-navigation');
    await act(async () =>
      settingsPageMocks.protectionProviderPropsMock.mock.lastCall?.[0].onOpenConfiguration()
    );
    expect(container?.textContent).toContain('lock-navigation');
    expect(window.location.search).toContain('section=settings-transfer');

    const hotkeyArgs = settingsPageMocks.useCommandPaletteHotkeyMock.mock.lastCall?.[0] as {
      onOpen: () => void;
    };
    await act(async () => hotkeyArgs.onOpen());
    expect(container?.querySelector('[data-testid="settings-command-palette"]')).toBeNull();
  });
});
