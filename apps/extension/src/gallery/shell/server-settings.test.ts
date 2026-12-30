import { it, expect, vi } from 'vitest';
import { serverSettings } from './server-settings';
import { defaultInterfacePalette } from '../../contracts/settings/interface-palette';
import { paletteAcceptance } from '../../contracts/settings/palette-change';
import {
  createPaletteRecord,
  INTERFACE_PALETTE_KEY,
} from '../../composition/persistence/interface-palette';
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  theme: vi.fn(),
  locale: vi.fn(),
  policy: vi.fn(),
  patch: vi.fn(),
  get: vi.fn().mockResolvedValue({}),
  set: vi.fn(),
}));
vi.mock('../../ui/theme', () => ({ setAppThemePreference: mocks.theme }));
vi.mock('../../platform/i18n', () => ({ setLocalePreference: mocks.locale }));
vi.mock('../../platform/runtime-messaging/standalone', () => ({
  requestEditorConfiguration: mocks.request,
}));
vi.mock('../../composition/persistence/settings', () => ({
  loadSettings: async () => ({
    privateData: 'secret',
    interaction: { hand: false, details: true, keys: false, image: { keys: true } },
    voiceInput: { language: 'ru-RU', microphoneDeviceId: null, mode: 'local-first' },
    exportResourceLimits: {},
    localStoragePolicy: { trashCleanupEnabled: false },
  }),
  patchSettings: mocks.patch,
  StaleLocalStoragePolicyError: class extends Error {},
  patchLocalStoragePolicy: mocks.policy,
}));
vi.mock('../../composition/persistence/infrastructure/browser-storage', () => ({
  browserStorage: { local: { get: mocks.get, set: mocks.set } },
}));
vi.mock('../../composition/persistence/infrastructure/mutation-barrier', () => ({
  tryRunWithPersistenceDomainMutationLock: (_domain: string, run: (permit: unknown) => unknown) =>
    run({}),
}));

it('projects only admitted preferences and rejects unknown settings before mutation', async () => {
  expect(await serverSettings({ action: 'preferences' })).toEqual({
    interaction: { hand: false, details: true, keys: false, image: { keys: true } },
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
  await expect(serverSettings({ action: 'appearance' })).resolves.toEqual({
    [INTERFACE_PALETTE_KEY]: defaultInterfacePalette(),
  });
  expect(mocks.get).toHaveBeenCalledWith([
    'sniptale-theme-preference',
    'sniptale-locale-preference',
    INTERFACE_PALETTE_KEY,
  ]);
  for (const input of [
    { action: 'theme', value: 'unknown' },
    { action: 'patch', patch: { authenticatedSnapshotAssetsEnabled: true } },
    { action: 'patch', patch: { interaction: { hand: 1 } } },
    { action: 'patch', patch: { interaction: { image: { hand: true } } } },
    { action: 'patch', patch: { interaction: { video: { keys: false, private: true } } } },
    { action: 'read', key: 'credentials' },
    { action: 'locale', value: 'unknown' },
  ])
    await expect(serverSettings(input)).rejects.toThrow();
  expect(mocks.patch).not.toHaveBeenCalled();
  expect(mocks.theme).toHaveBeenCalledTimes(1);
});

it('forwards only requested interaction flags and editor resets to the settings owner', async () => {
  const interaction = { hand: false, details: true, keys: false, video: { keys: true } };
  const patch = { interaction: { image: null, video: { keys: true } } };
  mocks.patch.mockResolvedValueOnce({ interaction, privateData: 'excluded' });
  await expect(serverSettings({ action: 'patch', patch })).resolves.toEqual({ interaction });
  expect(mocks.patch).toHaveBeenLastCalledWith(patch);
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
    INTERFACE_PALETTE_KEY,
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

it('reconnect and revoked settings grant', async () => {
  const palettes = defaultInterfacePalette();
  const patch = { accent: '#8DEEC2', legacy: true } as const;
  palettes.dark = {
    selected: 'nature',
    overrides: { nature: patch, neutral: { accent: '#E0E4EA' } },
  };
  const record = createPaletteRecord(palettes);
  const version = { generation: record.generation, revision: 0 };
  const snapshot = { status: 'ready', version, palettes };
  const store = {
    [INTERFACE_PALETTE_KEY]: record,
    'sniptale-theme-preference': { unexpected: true },
    'sniptale-locale-preference': 'invalid',
    unrelated: 'excluded',
  };
  mocks.get.mockResolvedValue(store);
  const projection = {
    ...defaultInterfacePalette(),
    dark: { selected: 'nature', overrides: { nature: patch } },
  };
  const allow = async () => true;
  const deny = async () => false;
  const read = { action: 'palette-read', schemaVersion: 2 };
  const prepare = { action: 'palette-prepare', schemaVersion: 2 };
  expect(await serverSettings({ action: 'appearance' })).toEqual({
    [INTERFACE_PALETTE_KEY]: projection,
  });
  expect(await serverSettings(prepare, allow)).toEqual({ result: snapshot });
  expect(await serverSettings(read, allow)).toEqual({ result: snapshot });
  const change = {
    action: 'apply',
    mode: 'light',
    family: 'warm',
    overrides: {},
  };
  const warm = { selected: 'warm', overrides: {} };
  const apply = { action: 'palette-change', schemaVersion: 2, expected: version, change };
  for (const command of [prepare, read, apply])
    await expect(serverSettings(command)).rejects.toThrow('denied');
  await expect(serverSettings(read, deny)).rejects.toThrow('denied');
  for (const command of [prepare, apply])
    expect(await serverSettings(command, deny)).toEqual({ result: { status: 'unavailable' } });
  for (const command of [
    { action: 'palette-prepare' },
    { action: 'palette-change', expected: version, change },
    { ...apply, schemaVersion: 1 },
    { ...prepare, extra: true },
    { ...apply, expected: { generation: 'not-a-generation', revision: 0 } },
    { ...apply, expected: { ...version, revision: -1 } },
    { ...apply, change: { ...change, mode: 'system' } },
    { ...apply, change: { ...change, profile: warm } },
    { ...apply, change: { action: 'apply', mode: 'light', profile: warm } },
    { ...apply, change: { ...change, overrides: { hidden: {} } } },
    { ...apply, change: { ...change, selected: 'nature' } },
    { ...apply, change: { ...change, action: 'undo' } },
    { ...apply, change: { ...change, contrastAcceptance: true } },
    { ...apply, change: { action: 'reset', profile: warm } },
    { ...apply, change: { action: 'reset', contrastAcceptance: false } },
  ])
    await expect(serverSettings(command, allow)).rejects.toThrow();
  expect(await serverSettings({ ...apply, expected: { ...version, revision: 1 } }, allow)).toEqual({
    result: { status: 'conflict' },
  });
  expect(mocks.set).not.toHaveBeenCalled();
  expect(await serverSettings(apply, allow)).toEqual({
    result: {
      ...snapshot,
      version: { ...version, revision: 1 },
      palettes: { ...palettes, light: warm },
    },
    appearance: { [INTERFACE_PALETTE_KEY]: { ...projection, light: warm } },
  });
  expect(mocks.set).toHaveBeenCalledOnce();
  const reset = await serverSettings({ ...apply, change: { action: 'reset' } }, allow);
  expect(reset).toMatchObject({
    result: { status: 'ready', palettes: defaultInterfacePalette() },
    appearance: { [INTERFACE_PALETTE_KEY]: defaultInterfacePalette() },
  });
  expect(mocks.set).toHaveBeenCalledTimes(2);
});

it('retains accepted overrides across clients', async () => {
  const palettes = defaultInterfacePalette();
  const warning = { accent: '#2A765A', legacy: true } as const;
  const neighbor = { secondary: '#737373' };
  palettes.light.overrides = { nature: warning, warm: neighbor };
  const record = createPaletteRecord(palettes);
  const version = { generation: record.generation, revision: 0 };
  const store = { [INTERFACE_PALETTE_KEY]: record };
  mocks.get.mockResolvedValue(store);
  const save = async (values: Record<string, unknown>) => {
    Object.assign(store, values);
  };
  mocks.set.mockClear().mockImplementationOnce(save).mockImplementationOnce(save);
  const allow = async () => true;
  const read = { action: 'palette-read', schemaVersion: 2 };
  const request = { action: 'palette-change', schemaVersion: 2, expected: version };
  const edit = { action: 'apply', mode: 'light', family: 'nature', overrides: warning } as const;
  const contrastAcceptance = paletteAcceptance(version, palettes.light, edit);
  const change = { ...edit, contrastAcceptance };
  for (const invalid of [
    edit,
    { ...change, overrides: { ...warning, border: '#AABBCC' } },
    { ...edit, overrides: { accent: '#FFFFFF' } },
  ]) {
    expect(await serverSettings({ ...request, change: invalid }, allow)).toEqual({
      result: { status: 'invalid' },
    });
  }
  expect(mocks.set).not.toHaveBeenCalled();
  const selected = { ...palettes.light, selected: 'nature' } as const;
  const next = { ...version, revision: 1 };
  const snapshot = { status: 'ready', version: next, palettes: { ...palettes, light: selected } };
  const projection = {
    [INTERFACE_PALETTE_KEY]: {
      ...palettes,
      light: { selected: 'nature', overrides: { nature: warning } },
    },
  };
  expect(await serverSettings({ ...request, change }, allow)).toEqual({
    result: snapshot,
    appearance: projection,
  });
  expect(await serverSettings(read, allow)).toEqual({ result: snapshot });
  expect(await serverSettings({ action: 'appearance' })).toEqual(projection);
  expect(store[INTERFACE_PALETTE_KEY]).toEqual({ ...next, palettes: snapshot.palettes });
  const restore = { ...edit, action: 'undo', selected: 'sniptale' } as const;
  const undo = { ...request, expected: next, change: restore };
  expect(await serverSettings(undo, allow)).toEqual({ result: { status: 'invalid' } });
  const approved = { ...restore, contrastAcceptance: paletteAcceptance(next, selected, restore) };
  const command = { ...undo, change: approved };
  await expect(serverSettings(command)).rejects.toThrow('denied');
  await expect(
    serverSettings({ ...command, change: { ...approved, profile: palettes.light } }, allow)
  ).rejects.toThrow('invalid');
  expect(mocks.set).toHaveBeenCalledOnce();
  expect(await serverSettings(command, allow)).toEqual({
    result: { status: 'ready', version: { ...next, revision: 2 }, palettes },
    appearance: { [INTERFACE_PALETTE_KEY]: defaultInterfacePalette() },
  });
  expect(await serverSettings(command, allow)).toEqual({ result: { status: 'conflict' } });
  expect(mocks.set).toHaveBeenCalledTimes(2);
  expect(store[INTERFACE_PALETTE_KEY]).toEqual({ ...next, revision: 2, palettes });
});

it('rechecks import and connected access', async () => {
  const palettes = defaultInterfacePalette();
  palettes.light.selected = 'warm';
  palettes.light.overrides.nature = { secondary: '#737373' };
  const record = createPaletteRecord(palettes);
  const expected = { generation: record.generation, revision: record.revision };
  const edit = {
    action: 'undo',
    mode: 'light',
    family: 'warm',
    overrides: {},
    selected: 'nature',
  } as const;
  const change = { ...edit, contrastAcceptance: paletteAcceptance(expected, palettes.light, edit) };
  const command = { action: 'palette-change', schemaVersion: 2, expected, change };
  const store = { [INTERFACE_PALETTE_KEY]: record };
  mocks.get.mockResolvedValue(store);
  mocks.set.mockReset();
  let allowed = true;
  const start = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  mocks.get.mockImplementationOnce(async () => {
    start.resolve();
    await release.promise;
    return store;
  });
  const authorize = vi.fn(async () => allowed);
  const pending = serverSettings(command, authorize);
  await Promise.race([start.promise, pending]);
  expect(authorize).not.toHaveBeenCalled();
  allowed = false;
  release.resolve();
  expect(await pending).toEqual({ result: { status: 'unavailable' } });
  expect(authorize).toHaveBeenCalledOnce();
  const read = { action: 'palette-read', schemaVersion: 2 };
  await expect(serverSettings(read, authorize)).rejects.toThrow('denied');
  expect(mocks.set).not.toHaveBeenCalled();
  allowed = true;
  store[INTERFACE_PALETTE_KEY] = createPaletteRecord(palettes);
  expect(await serverSettings(command, authorize)).toEqual({ result: { status: 'conflict' } });
  expect(mocks.set).not.toHaveBeenCalled();
  const current = { ...expected, generation: store[INTERFACE_PALETTE_KEY].generation };
  const retry = { ...edit, contrastAcceptance: paletteAcceptance(current, palettes.light, edit) };
  expect(
    await serverSettings({ ...command, expected: current, change: retry }, authorize)
  ).toMatchObject({ result: { status: 'ready', version: { ...current, revision: 1 } } });
  expect(mocks.set).toHaveBeenCalledOnce();
});
