// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../catalog-fixture.test-support';
import type { NativeAppRuntimeStatus } from '../../../../contracts/native-app/runtime';
import { NativeAppSection } from '.';

const mocks = vi.hoisted(() => ({
  contains: vi.fn(),
  request: vi.fn(),
  send: vi.fn(),
  removed: vi.fn(),
}));
vi.mock('@sniptale/platform/browser/permissions', () => ({
  browserPermissions: {
    contains: mocks.contains,
    request: mocks.request,
    subscribeToAdded: () => vi.fn(),
    subscribeToRemoved: (onRemoved: () => void) => {
      mocks.removed(onRemoved);
      return vi.fn();
    },
  },
}));
vi.mock('../../../runtime/messaging', () => ({
  settingsRuntimeMessagingTransport: { sendRuntimeMessage: mocks.send },
}));
let root: Root;
let container: HTMLDivElement;
function status(
  connectionState: NativeAppRuntimeStatus['connectionState'] = 'connected'
): NativeAppRuntimeStatus {
  return {
    appIdentity: { clientId: 'a'.repeat(64), trustVersion: 1 },
    appStatus: null,
    capabilities: null,
    connectionState,
    controllerLease:
      connectionState === 'connected'
        ? {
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
          }
        : null,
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
  };
}
function response(state: NativeAppRuntimeStatus['connectionState']) {
  return { success: true, status: status(state) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.contains.mockResolvedValue(true);
  mocks.request.mockResolvedValue(true);
  mocks.send.mockResolvedValue(response('connected'));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
async function render(view = 'connection') {
  await act(async () => {
    root.render(<NativeAppSection view={view} />);
  });
}
function button(label: string) {
  return [...container.querySelectorAll('button')].find((node) =>
    node.textContent?.includes(label)
  );
}
async function click(label: string) {
  const target = button(label);
  expect(target).toBeDefined();
  await act(async () => {
    target?.click();
  });
}

it('exposes connection only and explains Desktop ownership for retired deep links', async () => {
  await render('capture');
  expect(container.querySelector('[role="tab"]')).toBeNull();
  expect(container.querySelector('[role="switch"]')).toBeNull();
  expect(container.querySelector('input')).toBeNull();
  expect(button('Применить настройки')).toBeUndefined();
  expect(button('Сделать этот браузер активным')).toBeUndefined();
  expect(container.textContent).toContain('настраиваются в Desktop');
  expect(container.textContent).toContain('Подключено');
  expect(button('Проверить подключение')).toBeUndefined();
});

it('binds explicit consent to the displayed Desktop installation identity', async () => {
  mocks.send.mockResolvedValue(response('trust-required'));
  await render();
  expect(container.textContent).toContain('a'.repeat(64));
  await click('Доверять приложению');
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'trust-client', clientId: 'a'.repeat(64) })
  );
});

it('permits explicit revocation without exposing Desktop settings', async () => {
  await render();
  await click('Отозвать доверие');
  expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ operation: 'forget-client' }));
});

it('requires optional native access before connection actions', async () => {
  mocks.contains.mockResolvedValue(false);
  await render();
  expect(button('Проверить подключение')).toBeUndefined();
  await click('Разрешить доступ');
  expect(mocks.request).toHaveBeenCalledWith({ permissions: ['nativeMessaging'] });
  expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ operation: 'reconnect' }));
});

it('keeps connection actions hidden until the initial permission query settles', async () => {
  const permission = deferred<boolean>();
  mocks.contains.mockReturnValue(permission.promise);
  await render();
  expect(button('Проверить подключение')).toBeUndefined();
  await act(async () => {
    permission.resolve(true);
  });
  expect(button('Отозвать доверие')).toBeDefined();
});

it('shows connection deadline feedback and the recovery action', async () => {
  mocks.send.mockResolvedValue({
    success: true,
    status: {
      ...status('error'),
      error: { code: 'unknown', message: 'Native app handshake timed out', recoverable: true },
    },
  });
  await render();
  expect(container.textContent).toContain('Desktop не ответил');
  expect(button('Проверить подключение')).toBeDefined();
});

it('observes connection changes while Settings stays open', async () => {
  vi.useFakeTimers();
  await render();
  mocks.send.mockResolvedValue(response('missing-host'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(container.textContent).toContain('Нет подключения');
});

it('does not apply an older status observation after a newer action', async () => {
  vi.useFakeTimers();
  mocks.send.mockResolvedValueOnce(response('not-connected'));
  await render();
  const pending = deferred<ReturnType<typeof response>>();
  mocks.send.mockReturnValueOnce(pending.promise);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  mocks.send.mockResolvedValueOnce(response('missing-host'));
  await click('Проверить подключение');
  await act(async () => {
    pending.resolve(response('connected'));
  });
  expect(container.textContent).toContain('Нет подключения');
});

it('blocks duplicate attempts and ignores a late failure after permission removal', async () => {
  mocks.send.mockResolvedValueOnce(response('not-connected'));
  await render();
  const pending = deferred<ReturnType<typeof response>>();
  mocks.send.mockReturnValueOnce(pending.promise);
  await click('Проверить подключение');
  expect(button('Проверить подключение')?.disabled).toBe(true);
  await click('Проверить подключение');
  expect(mocks.send).toHaveBeenCalledTimes(2);
  mocks.contains.mockResolvedValue(false);
  await act(async () => mocks.removed.mock.calls[0]?.[0]({ permissions: ['nativeMessaging'] }));
  await act(async () => pending.reject(new Error('stale failure')));
  expect(button('Разрешить доступ')).toBeDefined();
  expect(container.textContent).not.toContain('Не удалось выполнить действие');
});

it('stops showing a live profile at expiry even during a slow observation', async () => {
  vi.useFakeTimers();
  const current = status();
  if (!current.controllerLease) throw new Error('Missing fixture');
  current.controllerLease.expiresAtEpochMs = Date.now() + 1500;
  mocks.send.mockResolvedValueOnce({ success: true, status: current });
  await render();
  expect(container.textContent).toContain('Подключено');
  const pending = deferred<ReturnType<typeof response>>();
  mocks.send.mockReturnValueOnce(pending.promise);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  expect(container.textContent).toContain('Подключение прервано');
  expect(button('Проверить подключение')).toBeDefined();
  await act(async () => pending.resolve(response('connected')));
  expect(container.textContent).toContain('Подключено');
});

it('allows a new permission check without initiating a connection after a read failure', async () => {
  mocks.contains.mockRejectedValueOnce(new Error('access check unavailable'));
  await render();
  expect(container.textContent).toContain('Не удалось загрузить состояние');
  expect(mocks.send).not.toHaveBeenCalled();
  await click('Проверить подключение');
  expect(mocks.contains).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('Подключено');
  expect(mocks.send).toHaveBeenCalledTimes(1);
});

it('keeps access when connecting after the permission grant fails', async () => {
  mocks.contains.mockResolvedValueOnce(false);
  mocks.send.mockRejectedValueOnce(new Error('offline'));
  await render();
  await click('Разрешить доступ');
  expect(button('Разрешить доступ')).toBeUndefined();
  expect(button('Проверить подключение')).toBeDefined();
  expect(container.textContent).toContain('Не удалось выполнить действие');
});

it('shows a translated error after a current action failure', async () => {
  vi.useFakeTimers();
  mocks.send.mockResolvedValueOnce(response('not-connected'));
  await render();
  mocks.send.mockRejectedValueOnce(new Error('failed'));
  await click('Проверить подключение');
  expect(container.textContent).toContain('Не удалось выполнить действие приложения Sniptale.');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(container.textContent).toContain('Не удалось выполнить действие приложения Sniptale.');
});

it('keeps the connection permission gate after explicit denial', async () => {
  mocks.contains.mockResolvedValue(false);
  mocks.request.mockResolvedValue(false);
  await render();
  await click('Разрешить доступ');
  expect(button('Проверить подключение')).toBeUndefined();
  expect(container.textContent).toContain('Доступ к приложению Sniptale не был разрешён.');
});

it('shows a recoverable initial load error when the runtime query fails', async () => {
  mocks.send.mockRejectedValueOnce(new Error('runtime unavailable'));
  await render();
  expect(container.textContent).toContain('Не удалось загрузить состояние приложения Sniptale.');
});

it('preserves the last status when a status observation has no snapshot', async () => {
  vi.useFakeTimers();
  mocks.send.mockResolvedValueOnce(response('missing-host'));
  await render();
  mocks.send.mockResolvedValueOnce({ success: true });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(container.textContent).toContain('Нет подключения');
});

it('does not overlap status observations while the runtime is slow', async () => {
  vi.useFakeTimers();
  await render();
  const pending = deferred<ReturnType<typeof response>>();
  mocks.send.mockReturnValueOnce(pending.promise);
  const count = mocks.send.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(mocks.send).toHaveBeenCalledTimes(count + 1);
  await act(async () => {
    pending.resolve(response('connected'));
  });
});

it('does not query native status while optional access is absent', async () => {
  vi.useFakeTimers();
  mocks.contains.mockResolvedValue(false);
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(mocks.send).not.toHaveBeenCalled();
});

it('shows status observation failures and recovers on the next observation', async () => {
  vi.useFakeTimers();
  await render();
  mocks.send.mockResolvedValueOnce({ success: false, error: 'runtime query failed' });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(container.textContent).toContain('Не удалось загрузить состояние приложения Sniptale.');
  mocks.send.mockRejectedValueOnce(new Error('port unavailable'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).toContain('Подключено');
});

it('checks a disconnected host without a previously observed installation identity', async () => {
  mocks.send.mockResolvedValue({
    success: true,
    status: { ...status('missing-host'), appIdentity: null },
  });
  await render();
  await click('Проверить подключение');
  expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ operation: 'reconnect' }));
});

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));

it.each([
  ['connected', 'selected', true, true],
  ['connected', 'selected', false, false],
  ['connected', 'unselected', true, false],
  ['not-connected', 'selected', true, false],
] as const)(
  'reports background export for %s / %s / profile=%s',
  async (state, selectionStatus, offered, visible) => {
    mocks.send.mockResolvedValue({
      success: true,
      status: {
        ...status(state),
        controllerLease: {
          status: 'granted',
          selectionStatus,
          expiresAtEpochMs: Date.now() + 60_000,
        },
        capabilities: offered ? { renderJobs: { protocol: 'render-jobs-v1' } } : {},
      },
    });
    await render();
    expect(container.textContent?.includes('поддерживает фоновый экспорт')).toBe(visible);
  }
);
