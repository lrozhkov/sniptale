// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

import type { NativeAppRuntimeStatus } from '../../../../../contracts/native-app/runtime';
import { NativeStatusPanel } from './status-panel';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function renderPanel(status: NativeAppRuntimeStatus | null, onAction = vi.fn()): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<NativeStatusPanel status={status} onAction={onAction} />);
  });
}

it('waits for the selected Desktop recipient before announcing a connection', () => {
  renderPanel(createStatus({ controllerLease: null }));
  expect(container?.textContent).not.toContain('Подключено');
  expect(container?.textContent).toContain('Подключение');
  expect(container?.textContent).not.toContain('Проверить подключение');
  expect(container?.querySelector('[role="alert"]')).toBeNull();
});

const deferredQuality = {
  code: 'deferred-evaluation',
  field: 'video.effectiveQuality',
  message: 'recording quality evaluation is deferred until source geometry is known',
} as const;

it('explains deferred recording quality without a warning after selection', () => {
  renderPanel(createStatus({ warnings: [deferredQuality, deferredQuality] }));
  expect(container?.textContent).not.toContain('Предупреждения');
  expect(container?.textContent?.match(/определит качество записи/g)).toHaveLength(1);
  expect(container?.textContent).not.toContain(deferredQuality.field);
  expect(container?.textContent).not.toContain(deferredQuality.message);
});

it('normalizes generic native status errors into user-facing copy', () => {
  renderPanel(
    createStatus({
      error: {
        code: 'unknown',
        message: 'Native host exited with code 1.',
        recoverable: true,
      },
      warnings: [
        {
          code: 'unknown',
          field: 'nativeHostExitCode',
          message: 'Native host exited with code 1.',
        },
      ],
    })
  );

  expect(container?.textContent).toContain('Не удалось выполнить действие приложения Sniptale.');
  expect(container?.textContent).toContain('Проверьте настройки в Sniptale Desktop.');
  expect(container?.textContent).not.toContain('Native host exited with code 1.');
  expect(container?.textContent).not.toContain('nativeHostExitCode');
});

it('keeps actionable warnings alongside the deferred quality note', () => {
  renderPanel(
    createStatus({
      warnings: [
        deferredQuality,
        { code: 'deferred-evaluation', field: 'other' },
        { code: 'deferred-evaluation' },
        { code: 'permission-denied', field: deferredQuality.field },
        { code: 'clamped', message: 'system diagnostic' },
      ],
    })
  );
  expect(container?.textContent).toContain('определит качество записи');
  expect(container?.textContent).toContain('Предупреждения');
  expect(container?.textContent?.match(/Проверьте настройки в Sniptale Desktop/g)).toHaveLength(1);
  expect(container?.textContent).toContain('Некоторые возможности приложения');
  expect(container?.textContent).toContain('скорректировало часть настроек');
  expect(container?.textContent).not.toContain('system diagnostic');
  expect(container?.textContent).not.toContain(deferredQuality.field);
});

it.each(['connecting', 'reconnecting'] as const)(
  'shows calm progress while %s',
  (connectionState) => {
    renderPanel(
      createStatus({
        connectionState,
        controllerLease: null,
        error: { code: 'unknown', message: 'Native host exited.', recoverable: true },
      })
    );
    expect(container?.querySelector('[role="status"]')?.textContent).toContain('…');
    expect(container?.textContent).not.toContain('Проверить подключение');
    expect(container?.querySelector('[role="alert"]')).toBeNull();
  }
);

it.each([
  ['rejected', 'selection-required', 'Получатель не выбран'],
  ['rejected', 'available', 'Этот профиль не выбран'],
  ['owned-by-other-profile', 'available', 'Выбран другой профиль'],
] as const)('explains Desktop selection for %s / %s', (decision, selectionStatus, label) => {
  const { controllerLease } = createStatus();
  if (!controllerLease) throw new Error('Missing fixture');
  renderPanel(
    createStatus({
      connectionState:
        selectionStatus === 'selection-required'
          ? 'selection-required'
          : 'controlled-by-other-profile',
      controllerLease: { ...controllerLease, status: decision, selectionStatus },
    })
  );
  expect(container?.textContent).toContain(label);
  expect(container?.textContent?.toLowerCase()).toContain(
    'выберите этот профиль в sniptale desktop'
  );
  expect(container?.textContent).not.toContain('Проверить подключение');
  expect(container?.querySelector('[role="alert"]')).toBeNull();
});

it.each([
  ['policy-denied', 'Запрещено политикой'],
  ['incompatible-protocol', 'Несовместимый протокол'],
  ['repair-required', 'Требуется восстановление'],
] as const)('keeps the final refusal visible for %s', (connectionState, label) => {
  renderPanel(createStatus({ connectionState }));
  expect(container?.textContent).toContain(label);
  expect(container?.textContent).not.toContain('Подключено');
});

it.each([
  ['incompatible-protocol', 'Несовместимый протокол', 'Обновите Sniptale Desktop и расширение'],
  ['incompatible-settings', 'Несовместимые настройки', 'Обновите Sniptale Desktop и расширение'],
  ['app-upgrade-required', 'Нужно обновить приложение', 'После обновления'],
  ['extension-upgrade-required', 'Нужно обновить расширение', 'После обновления'],
] as const)(
  'shows a localized reason and a manual retry for %s',
  (connectionState, label, action) => {
    const onAction = vi.fn();
    renderPanel(
      createStatus({
        connectionState,
        appIdentity: null,
        controllerLease: null,
        error: { code: connectionState, message: 'host text', recoverable: false },
      }),
      onAction
    );
    expect(container?.querySelector('[role="status"]')?.textContent).toBe(label);
    expect(container?.textContent).toContain(action);
    expect(container?.textContent).not.toContain('host text');
    const button = container?.querySelector('button');
    expect(button?.textContent).toContain('Проверить подключение');
    act(() => button?.click());
    expect(onAction).toHaveBeenCalledWith('reconnect');
  }
);

it('deduplicates translated native status warnings', () => {
  renderPanel(
    createStatus({
      warnings: [
        { code: 'permission-denied', field: 'camera', message: 'Camera denied' },
        { code: 'policy-denied', field: 'screen', message: 'Screen denied' },
      ],
    })
  );

  expect(
    container?.textContent?.match(/Некоторые возможности приложения сейчас недоступны/g)
  ).toHaveLength(1);
  expect(container?.textContent).not.toContain('Camera denied');
  expect(container?.textContent).not.toContain('Screen denied');
});

it('shows operation-level screenshot failures without changing connection status copy', () => {
  renderPanel(
    createStatus({
      lastOperationError: {
        error: {
          code: 'unsupported-capability',
          message: 'transfer-channel unsupported',
          recoverable: true,
        },
        occurredAtEpochMs: 1,
        operation: 'screenshot',
        operationId: 'screenshot-1',
        phase: 'transfer-channel',
      },
    })
  );

  expect(container?.textContent).toContain('Подключено');
  expect(container?.textContent).toContain('Снимок экрана не сохранён');
  expect(container?.textContent).not.toContain('transfer-channel unsupported');
  expect(container?.textContent).not.toContain('screenshot-1');
});

function createStatus(patch: Partial<NativeAppRuntimeStatus> = {}): NativeAppRuntimeStatus {
  return {
    appIdentity: null,
    appStatus: null,
    capabilities: null,
    connectionState: 'connected',
    controllerLease: {
      type: 'app.controller.lease',
      protocolVersion: 2,
      controllerLeaseId: 'test-lease',
      controller: {
        extensionId: 'ext',
        browserFamily: 'chrome',
        connectionId: 'connection',
        profileKey: 'profile',
      },
      status: 'granted',
      selectionStatus: 'selected',
      expiresAtEpochMs: Date.now() + 60_000,
    },
    effectiveSettings: null,
    error: null,
    hostName: 'com.sniptale.native_host',
    install: null,
    lastHeartbeatAt: null,
    lastOperationError: null,
    platform: null,
    settingsRevision: null,
    trayActions: null,
    warnings: [],
    ...patch,
  };
}

it('shows a disconnected fallback and a connection action before status is available', () => {
  renderPanel(null);
  expect(container?.textContent).toContain('Не подключено');
  expect(container?.textContent).toContain('Проверить подключение');
  expect(container?.textContent).not.toContain('Доверять приложению');
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
