import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from '../support/extension-fixture';
import { translate } from '../support/catalog-fixture';

// Only the Settings page sees these synthetic responses. Desktop owns the real host proof.
function installNativeResponses() {
  let phase = 'trust-required';
  window.addEventListener('desktop-test-phase', (event) => {
    if (event instanceof CustomEvent) phase = event.detail;
  });
  const identity = { clientId: 'a'.repeat(64), trustVersion: 1 };
  const platform = { arch: 'x64', kind: 'windows', version: '11' };
  const install = {
    appCacheSchemaVersion: 1,
    appVersion: '0.1.1',
    installerVersion: '0.1.1',
    nativeHostManifestVersion: '0.1.0',
    packageIntegrity: 'valid',
    platform,
    autostart: { enabled: true, method: 'windows-hkcu-run', supported: true },
    rollbackProtected: true,
    signedBinary: true,
    updateChannel: 'stable',
  };
  const lease = {
    type: 'app.controller.lease',
    protocolVersion: 2,
    controllerLeaseId: 'lease-1',
    controller: {
      extensionId: chrome.runtime.id,
      connectionId: 'test',
      profileKey: 'profile',
      browserFamily: 'chrome',
    },
  };
  function snapshot() {
    const selected = phase === 'selected' || phase === 'mixed';
    const other = phase === 'controlled-by-other-profile';
    const deciding = phase === 'selection-required';
    const offline = phase === 'not-connected' || phase === 'error' || phase === 'reconnecting';
    const warnings = [];
    if (selected)
      warnings.push({
        code: 'deferred-evaluation',
        field: 'video.effectiveQuality',
        message: 'recording quality evaluation is deferred until source geometry is known',
      });
    if (phase === 'mixed') warnings.push({ code: 'unsupported-capability', field: 'encoder' });
    return {
      appIdentity: offline ? null : identity,
      appStatus: null,
      capabilities: null,
      connectionState: selected ? 'connected' : phase,
      controllerLease:
        selected || other || deciding
          ? {
              ...lease,
              expiresAtEpochMs: Date.now() + 60_000,
              status: selected ? 'granted' : other ? 'owned-by-other-profile' : 'rejected',
              selectionStatus: selected
                ? 'selected'
                : deciding
                  ? 'selection-required'
                  : 'available',
            }
          : null,
      effectiveSettings: null,
      error:
        phase === 'error' || phase === 'reconnecting'
          ? {
              code: 'unknown',
              recoverable: true,
              message:
                phase === 'error' ? 'Native app handshake timed out' : 'Native host has exited.',
            }
          : null,
      hostName: 'com.sniptale.native_host',
      install,
      lastHeartbeatAt: null,
      lastOperationError: null,
      platform,
      settingsRevision: selected ? 'test' : null,
      trayActions: null,
      warnings,
    };
  }
  const send = chrome.runtime.sendMessage.bind(chrome.runtime);
  Object.defineProperty(chrome.runtime, 'sendMessage', {
    value: (message: unknown, callback?: (value: unknown) => void) => {
      if (
        typeof message === 'object' &&
        message !== null &&
        'type' in message &&
        (message.type === 'NATIVE_APP_QUERY' || message.type === 'NATIVE_APP_MUTATION')
      ) {
        if ('operation' in message) {
          if (
            message.operation === 'trust-client' &&
            'clientId' in message &&
            message.clientId === identity.clientId
          )
            phase = 'connected';
          if (message.operation === 'forget-client') phase = 'not-connected';
          if (message.operation === 'reconnect') phase = 'error';
        }
        const response = { success: true, status: snapshot() };
        callback?.(response);
        return Promise.resolve(response);
      }
      return callback ? send(message, callback) : send(message);
    },
  });
  const contains = chrome.permissions.contains.bind(chrome.permissions);
  Object.defineProperty(chrome.permissions, 'contains', {
    value: (permissions: chrome.permissions.Permissions, callback?: (value: boolean) => void) => {
      if (permissions.permissions?.includes('nativeMessaging')) {
        callback?.(true);
        return Promise.resolve(true);
      }
      return callback ? contains(permissions, callback) : contains(permissions);
    },
  });
}

async function checkWidths(page: Page, info: TestInfo, stage: string) {
  for (const width of [1024, 1279, 1280, 1281, 1920]) {
    await page.setViewportSize({ width, height: width === 1920 ? 900 : 560 });
    if (width >= 1280) {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      ).toBeLessThanOrEqual(1);
    }
    const group = page
      .locator('[data-ui="settings.group"]')
      .filter({ has: page.getByRole('status') })
      .first();
    await expect(group).toBeVisible();
    if (width === 1280 || width === 1920) {
      await page.screenshot({
        path: info.outputPath(stage + '-' + width + '.png'),
        fullPage: false,
      });
    }
  }
}

for (const locale of ['ru', 'en'] as const) {
  test(`Desktop connection consent ${locale}`, async ({ page, extensionId }, info) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    await page.addInitScript(installNativeResponses);
    await page.goto(
      `chrome-extension://${extensionId}/apps/extension/src/settings/index.html?section=native-app&view=capture`
    );
    await page.evaluate(async (selectedLocale) => {
      localStorage.setItem('sniptale-locale-preference', selectedLocale);
      await chrome.storage.local.set({
        'sniptale-locale-preference': selectedLocale,
        'sniptale-theme-preference': selectedLocale === 'ru' ? 'light' : 'dark',
      });
    }, locale);
    await page.reload();
    const t = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const content = page.locator('[data-ui="settings.page.content-scroll"]');
    const text = (key: Parameters<typeof translate>[0]) =>
      content.getByText(t(key), { exact: true });
    const button = (key: Parameters<typeof translate>[0]) =>
      content.getByRole('button', { name: t(key), exact: true });
    const phase = (value: string) =>
      page.evaluate((detail) => {
        window.dispatchEvent(new CustomEvent('desktop-test-phase', { detail }));
      }, value);
    const trust = button('settings.nativeApp.trustClient');
    const recovery = button('settings.nativeApp.reconnect');
    const forget = button('settings.nativeApp.forgetClient');
    const connected = text('settings.nativeApp.connectionStateConnected');
    const quality = text('settings.nativeApp.deferredQuality');
    const warnings = text('settings.nativeApp.warnings');

    await expect(trust).toBeVisible();
    await expect(page).toHaveURL(/view=connection/);
    await expect(page.getByText('a'.repeat(64), { exact: true })).toBeVisible();
    await expect(content.getByRole('switch')).toHaveCount(0);
    await expect(button('settings.nativeApp.syncSettings')).toHaveCount(0);
    await expect(text('settings.nativeApp.desktopSettingsOnly')).toBeVisible();
    await expect(recovery).toHaveCount(0);
    await checkWidths(page, info, 'trust-required');
    await trust.focus();
    await page.keyboard.press('Enter');
    await expect(forget).toBeVisible();
    await expect(text('settings.nativeApp.connectionStateConnecting')).toBeVisible();
    await expect(connected).toHaveCount(0);
    await expect(text('settings.nativeApp.backgroundExport')).toHaveCount(0);

    await phase('selection-required');
    await expect(text('settings.nativeApp.selectProfile')).toBeVisible();
    await expect(recovery).toHaveCount(0);
    await checkWidths(page, info, 'selection');
    await phase('controlled-by-other-profile');
    await expect(text('settings.nativeApp.controlledByOtherProfile')).toBeVisible();
    await expect(text('settings.nativeApp.selectProfile')).toHaveCount(0);
    await phase('reconnecting');
    await expect(text('settings.nativeApp.connectionStateReconnecting')).toBeVisible();
    await expect(content.getByRole('alert')).toHaveCount(0);
    await expect(recovery).toHaveCount(0);
    await checkWidths(page, info, 'retrying');
    await phase('selected');
    await expect(connected).toBeVisible();
    await expect(quality).toBeVisible();
    await expect(content.getByText('video.effectiveQuality')).toHaveCount(0);
    await expect(content.getByText('recording quality evaluation')).toHaveCount(0);
    await expect(warnings).toHaveCount(0);
    await checkWidths(page, info, 'selected');
    await phase('mixed');
    await expect(warnings).toBeVisible();
    await expect(quality).toBeVisible();
    await expect(text('settings.nativeApp.nativeWarningCapabilityUnavailable')).toBeVisible();
    await checkWidths(page, info, 'mixed');

    await forget.click();
    await expect(text('settings.nativeApp.connectionStateNotConnected')).toBeVisible();
    await expect(quality).toHaveCount(0);
    await recovery.click();
    await expect(text('settings.nativeApp.handshakeTimeout')).toBeVisible();
    await expect(content.getByRole('alert')).toHaveCount(1);
    await recovery.scrollIntoViewIfNeeded();
    await expect(recovery).toBeInViewport({ ratio: 1 });
    await checkWidths(page, info, 'connection-timeout');
  });
}
