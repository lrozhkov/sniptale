import { it, expect, vi } from 'vitest';
import { serverSettings } from './server-settings';
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  theme: vi.fn(),
  locale: vi.fn(),
  policy: vi.fn(),
  patch: vi.fn(),
  get: vi.fn(),
}));
vi.mock('../../ui/theme', () => ({ setAppThemePreference: mocks.theme }));
vi.mock('../../platform/i18n', () => ({ setLocalePreference: mocks.locale }));
vi.mock('../../platform/runtime-messaging/standalone', () => ({
  requestEditorConfiguration: mocks.request,
}));
vi.mock('../../composition/persistence/settings', () => ({
  loadSettings: async () => ({
    privateData: 'secret',
    voiceInput: { language: 'ru-RU', microphoneDeviceId: null, mode: 'local-first' },
    exportResourceLimits: {},
    localStoragePolicy: { trashCleanupEnabled: false },
  }),
  patchSettings: mocks.patch,
  StaleLocalStoragePolicyError: class extends Error {},
  patchLocalStoragePolicy: mocks.policy,
}));
vi.mock('../../composition/persistence/infrastructure/browser-storage', () => ({
  browserStorage: { local: { get: mocks.get } },
}));

it('projects only admitted preferences and rejects unknown settings before mutation', async () => {
  expect(await serverSettings({ action: 'preferences' })).toEqual({
    voiceInput: { language: 'ru-RU', microphoneDeviceId: null, mode: 'local-first' },
    exportResourceLimits: {},
    localStoragePolicy: { trashCleanupEnabled: false },
  });
  await expect(serverSettings({ action: 'theme', value: 'dark' })).resolves.toEqual({
    'sniptale-theme-preference': 'dark',
  });
  await expect(serverSettings({ action: 'locale', value: 'ru' })).resolves.toEqual({
    'sniptale-locale-preference': 'ru',
  });
  expect(mocks.locale).toHaveBeenCalledWith('ru');
  await expect(serverSettings({ action: 'appearance' })).resolves.toBeUndefined();
  expect(mocks.get).toHaveBeenCalledWith([
    'sniptale-theme-preference',
    'sniptale-locale-preference',
  ]);
  for (const input of [
    { action: 'theme', value: 'unknown' },
    { action: 'patch', patch: { authenticatedSnapshotAssetsEnabled: true } },
    { action: 'read', key: 'credentials' },
    { action: 'locale', value: 'unknown' },
  ])
    await expect(serverSettings(input)).rejects.toThrow();
  expect(mocks.patch).not.toHaveBeenCalled();
  expect(mocks.theme).toHaveBeenCalledTimes(1);
});

it('refuses a response with unexpected secret fields', async () => {
  const input = { action: 'ai', settings: true, message: {} };
  mocks.request.mockResolvedValueOnce({ success: true, apiKey: 'private' });
  await expect(serverSettings(input)).rejects.toThrow();
  mocks.request.mockResolvedValueOnce({ success: true, result: 'accepted' });
  expect(await serverSettings(input)).toEqual({ success: true, result: 'accepted' });
});

it('checks the observed policy and limits Gallery changes to Trash controls', async () => {
  const input = {
    action: 'retention',
    expected: { trashCleanupEnabled: false },
    patch: { trashRetentionDays: 14 },
  };
  await expect(serverSettings({ ...input, patch: { cleanupEnabled: true } })).rejects.toThrow();
  await expect(serverSettings({ ...input, patch: { trashRetentionDays: 2 } })).rejects.toThrow();
  expect(await serverSettings({ ...input, expected: {} })).toMatchObject({ stale: true });
  expect(mocks.policy).not.toHaveBeenCalled();
  mocks.policy.mockResolvedValue({ localStoragePolicy: input.patch });
  expect(await serverSettings(input)).toMatchObject({ localStoragePolicy: input.patch });
  expect(mocks.policy).toHaveBeenCalledWith(input.patch, input.expected);
});
it('limits preference writes to the requested fields and propagates stale policy conflicts', async () => {
  mocks.patch.mockImplementation(async (value) => ({ ...value, private: 'x' }));
  expect(
    await serverSettings({ action: 'patch', patch: { voiceInput: { language: 'en-US' } } })
  ).toMatchObject({ voiceInput: { language: 'en-US' } });
  expect(mocks.patch).toHaveBeenLastCalledWith({ voiceInput: { language: 'en-US' } });
  await expect(
    serverSettings({ action: 'patch', patch: { voiceInput: { language: 'bad' } } })
  ).rejects.toThrow('invalid');
  await serverSettings({ action: 'patch', patch: {} });
  await serverSettings({ action: 'locale', value: 'en' });
  await serverSettings({ action: 'appearance' });
  expect(mocks.get).toHaveBeenCalledWith([
    'sniptale-theme-preference',
    'sniptale-locale-preference',
  ]);
  const { StaleLocalStoragePolicyError } = await import('../../composition/persistence/settings');
  mocks.policy
    .mockRejectedValueOnce(new StaleLocalStoragePolicyError())
    .mockRejectedValueOnce(Error('failed'));
  const input = {
    action: 'retention',
    expected: { trashCleanupEnabled: false },
    patch: { trashCleanupEnabled: true },
  };
  expect(await serverSettings(input)).toMatchObject({ stale: true });
  await expect(serverSettings(input)).rejects.toThrow('failed');
});
