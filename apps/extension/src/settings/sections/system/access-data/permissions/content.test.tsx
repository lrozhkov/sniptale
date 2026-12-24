// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';

import { act } from 'react';
import { Circle } from 'lucide-react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { PermissionsSectionContent } from './content';
import type { PermissionInfo } from './permissions-lib';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createPermission(id: string, state: PermissionInfo['state']): PermissionInfo {
  return {
    id,
    icon: Circle,
    state,
    type:
      id === 'origins'
        ? 'origin'
        : id === 'localFiles'
          ? 'file'
          : id === 'nativeApp'
            ? 'chrome'
            : 'web',
    ...(id === 'nativeApp' ? { chromePermission: 'nativeMessaging' as const } : {}),
  };
}

async function renderContent(
  view: 'optional' | 'required' = 'optional',
  permissions?: PermissionInfo[],
  mediaNavigationFailed = false,
  mediaEnableFailed = false,
  mediaRecordingReady = false,
  mediaSessionFailed = false
) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  const onRefresh = vi.fn();
  const onRequestPermission = vi.fn();
  const onRevokePermission = vi.fn();
  const onOpenMediaSettings = vi.fn();
  const onOpenBrowserSettings = vi.fn();

  await act(async () => {
    root?.render(
      <CommandPressScope value={true}>
        <PermissionsSectionContent
          permissions={
            permissions ?? [
              createPermission('origins', 'prompt'),
              createPermission('localFiles', 'granted'),
              createPermission('nativeApp', 'prompt'),
              createPermission('microphone', 'granted'),
              createPermission('downloads', 'denied'),
              createPermission('clipboard', 'error'),
            ]
          }
          onRefresh={onRefresh}
          onOpenMediaSettings={onOpenMediaSettings}
          onOpenBrowserSettings={onOpenBrowserSettings}
          mediaNavigationFailed={mediaNavigationFailed}
          mediaEnableFailed={mediaEnableFailed}
          mediaRecordingReady={mediaRecordingReady}
          mediaSessionFailed={mediaSessionFailed}
          onRequestPermission={onRequestPermission}
          onRevokePermission={onRevokePermission}
          view={view}
        />
      </CommandPressScope>
    );
  });

  return {
    onRefresh,
    onRequestPermission,
    onRevokePermission,
    onOpenMediaSettings,
    onOpenBrowserSettings,
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

it('offers browser permission settings beside refresh even when media access is granted', async () => {
  const { onOpenBrowserSettings, onRequestPermission } = await renderContent('optional', [
    createPermission('microphone', 'granted'),
    createPermission('camera', 'granted'),
  ]);
  const browserButton = container?.querySelector<HTMLButtonElement>(
    '[data-ui="settings.permissions.open-browser-settings"]'
  );
  expect(browserButton).not.toBeNull();
  expect(browserButton?.parentElement?.textContent).toContain('settings.permissions.refreshButton');
  act(() => browserButton?.click());
  expect(onOpenBrowserSettings).toHaveBeenCalledTimes(1);
  expect(onRequestPermission).not.toHaveBeenCalled();
});

it('uses neutral category icons independently of the permission state', async () => {
  await renderContent();
  const icons = [...container!.querySelectorAll('div.h-7.w-7')];
  expect(icons.length).toBeGreaterThan(0);
  for (const icon of icons) {
    expect(icon.className).toContain('text-[var(--sniptale-color-text-secondary)]');
    expect(icon.className).not.toContain('sniptale-color-success');
  }
});

it('explains the successful popup handoff and temporary permission lifetime only after enable', async () => {
  await renderContent();
  expect(container?.querySelector('[data-ui="settings.permissions.recording-ready"]')).toBeNull();
  await renderContent('optional', [createPermission('camera', 'granted')], false, false, true);
  expect(
    container?.querySelector('[data-ui="settings.permissions.recording-ready"]')?.textContent
  ).toBe('settings.permissions.recordingDeviceReady');
  expect(container?.querySelector('[role="alert"]')).toBeNull();
});

it('shows localized recording enable failure with granted permission intact', async () => {
  await renderContent('optional', [createPermission('microphone', 'granted')], false, true);
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
    'settings.permissions.enableRecordingDeviceFailed'
  );
  expect(container?.textContent).toContain('settings.permissions.statusGranted');
});

it('reports recording access session failure without changing the native grant status', async () => {
  await renderContent(
    'optional',
    [createPermission('microphone', 'granted')],
    false,
    false,
    true,
    true
  );
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
    'settings.permissions.recordingAccessSessionFailed'
  );
  expect(container?.textContent).toContain('settings.permissions.statusGranted');
});

it.each(['microphone', 'camera'])('offers browser recovery for denied %s', async (permission) => {
  const { onOpenMediaSettings, onRequestPermission } = await renderContent('optional', [
    createPermission(permission, 'denied'),
  ]);
  const button = Array.from(container!.querySelectorAll('button')).find(
    (item) => item.textContent === 'settings.permissions.openBrowserSettingsButton'
  );
  expect(button).toBeDefined();
  act(() => button?.click());
  expect(onOpenMediaSettings).toHaveBeenCalledExactlyOnceWith(permission);
  expect(onRequestPermission).not.toHaveBeenCalled();
});

it('shows localized recovery instructions when browser settings cannot open', async () => {
  await renderContent('optional', [createPermission('camera', 'denied')], true);
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
    'settings.permissions.openBrowserSettingsFailed'
  );
  expect(
    container?.querySelector('[data-ui="settings.permissions.camera.open-browser-settings"]')
  ).not.toBeNull();
});

it.each(['prompt', 'unknown', 'error'] as const)(
  'keeps explicit media permission requests available in state %s without requesting on render',
  async (state) => {
    const { onRequestPermission } = await renderContent('optional', [
      createPermission('microphone', state),
      createPermission('camera', state),
    ]);
    expect(onRequestPermission).not.toHaveBeenCalled();
    const buttons = Array.from(container!.querySelectorAll('button')).filter(
      (item) => item.textContent === 'settings.permissions.allowButton'
    );
    expect(buttons).toHaveLength(2);
    act(() => buttons.forEach((button) => button.click()));
    expect(onRequestPermission).toHaveBeenNthCalledWith(1, 'microphone');
    expect(onRequestPermission).toHaveBeenNthCalledWith(2, 'camera');
  }
);

it('renders restrained semantic status badges with icon and text for every permission state', async () => {
  await renderContent('optional', [
    createPermission('localFiles', 'granted'),
    createPermission('nativeApp', 'prompt'),
    createPermission('downloads', 'denied'),
    createPermission('clipboard', 'error'),
    createPermission('camera', 'unknown'),
  ]);
  const badges = Array.from(
    container!.querySelectorAll<HTMLElement>('[data-ui="settings.permissions.status-badge"]')
  );
  expect(badges.map((badge) => badge.getAttribute('data-state'))).toEqual([
    'granted',
    'prompt',
    'denied',
    'error',
    'unknown',
  ]);
  expect(badges[0]?.className).toContain('--sniptale-color-success');
  expect(badges[1]?.className).toContain('--sniptale-color-warning');
  expect(badges[2]?.className).toContain('--sniptale-color-danger');
  expect(badges[3]?.className).toContain('--sniptale-color-danger');
  expect(badges[4]?.className).toContain('--sniptale-color-text-secondary');
  for (const badge of badges) {
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.textContent?.trim().length).toBeGreaterThan(0);
  }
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

it('renders all permission states and wires refresh/request handlers', async () => {
  const { onRefresh, onRequestPermission, onRevokePermission } = await renderContent();
  const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>('button') ?? []);

  expect(container?.textContent).not.toContain('settings.permissions.requiredGrantsTitle');
  expect(container?.textContent).not.toContain('settings.permissions.requiredTabCaptureName');
  expect(
    container?.querySelector('[aria-label="settings.permissions.statusChecksTitle"]')
  ).not.toBeNull();
  expect(container?.textContent).toContain('settings.permissions.statusGranted');
  expect(container?.textContent).toContain('settings.permissions.statusDenied');
  expect(container?.textContent).toContain('settings.permissions.statusError');
  expect(container?.textContent).not.toContain('settings.permissions.requiredGrantPermission');

  expect(container?.querySelector('[data-ui="settings.subpage-tabs"]')).toBeNull();

  const allSitesButton = buttons.find(
    (button) => button.textContent === 'settings.permissions.siteAccessAllSitesMode'
  );
  const askButton = buttons.find(
    (button) => button.textContent === 'settings.permissions.siteAccessAskMode'
  );
  const refreshButton = buttons.find(
    (button) => button.textContent === 'settings.permissions.refreshButton'
  );
  const revokeButton = buttons.find(
    (button) => button.textContent === 'settings.permissions.revokeButton'
  );
  const nativeRequestButton = buttons.find(
    (button) =>
      button.textContent === 'settings.permissions.allowButton' &&
      button
        .closest('.flex-shrink-0')
        ?.parentElement?.textContent?.includes('settings.permissions.nativeAppName')
  );

  expect(
    container?.querySelector(
      '[data-ui="settings.permissions.site-access-mode"] [data-property-segments]'
    )
  ).not.toBeNull();
  expect(askButton?.getAttribute('aria-pressed')).toBe('true');
  expect(allSitesButton?.getAttribute('aria-pressed')).toBe('false');

  act(() => {
    allSitesButton?.click();
    askButton?.click();
    nativeRequestButton?.click();
    revokeButton?.click();
    refreshButton?.click();
  });

  expect(onRequestPermission).toHaveBeenCalledWith('origins');
  expect(onRequestPermission).toHaveBeenCalledWith('nativeApp');
  expect(onRevokePermission).toHaveBeenCalledWith('localFiles');
  expect(onRevokePermission).not.toHaveBeenCalledWith('origins');
  expect(onRefresh).toHaveBeenCalledTimes(1);

  const grantedHandlers = await renderContent('optional', [createPermission('origins', 'granted')]);
  const grantedAskButton = Array.from(
    container?.querySelectorAll<HTMLButtonElement>('button') ?? []
  ).find((button) => button.textContent === 'settings.permissions.siteAccessAskMode');
  const grantedAllSitesButton = Array.from(
    container?.querySelectorAll<HTMLButtonElement>('button') ?? []
  ).find((button) => button.textContent === 'settings.permissions.siteAccessAllSitesMode');
  act(() => {
    grantedAllSitesButton?.click();
    grantedAskButton?.click();
  });
  expect(grantedHandlers.onRequestPermission).not.toHaveBeenCalled();
  expect(grantedHandlers.onRevokePermission).toHaveBeenCalledExactlyOnceWith('origins');

  await renderContent('required');
  expect(container?.textContent).toContain('settings.permissions.requiredTabCaptureName');
  expect(container?.textContent).toContain('settings.permissions.requiredCategoryCapture');
  expect(container?.textContent).not.toContain('settings.permissions.nativeAppName');
});

it.each(['unknown', 'error'] as const)(
  'omits the site access mode selector when origins state is %s while keeping its status badge',
  async (state) => {
    await renderContent('optional', [createPermission('origins', state)]);
    expect(
      container?.querySelector('[data-ui="settings.permissions.site-access-mode"]')
    ).toBeNull();
    expect(
      container
        ?.querySelector('[data-ui="settings.permissions.status-badge"]')
        ?.getAttribute('data-state')
    ).toBe(state);
  }
);
