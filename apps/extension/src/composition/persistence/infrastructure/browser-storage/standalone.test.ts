// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  configureConnectedPalette,
  configureConnectedTheme,
  createStandaloneStorageDomain,
  subscribeStandaloneChanges,
} from './standalone';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it('preserves parallel keys across reloads', async () => {
  const local = createStandaloneStorageDomain('local');
  const sync = createStandaloneStorageDomain('sync');
  const session = createStandaloneStorageDomain('session');
  await Promise.all([
    local.write('view', 'grid'),
    local.write('sort', 1),
    sync.write('view', 'compact'),
    session.write('view', 'recent'),
  ]);
  expect(await createStandaloneStorageDomain('local').hydrate?.()).toEqual({
    view: 'grid',
    sort: 1,
  });
  await local.clear?.();
  expect(await sync.read?.('view')).toBe('compact');
  expect(await session.read?.('view')).toBe('recent');
  expect(await local.hydrate?.()).toEqual({});
});

it('keeps replacement values after removal', async () => {
  const area = createStandaloneStorageDomain('sync');
  await area.writeMany?.({ a: true, b: false, c: null });
  await area.removeMany?.(['a', 'c']);
  await area.remove('b');
  await area.write('a', 'new');
  expect(await area.hydrate?.()).toEqual({ a: 'new' });
});

it('retries failed writes without losing saved values', async () => {
  const area = createStandaloneStorageDomain('local');
  await area.write('saved', true);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('quota');
  });
  await expect(area.writeMany?.({ saved: false, extra: true })).rejects.toThrow('quota');
  expect(await area.hydrate?.()).toEqual({ saved: true });
  await area.writeMany?.({ saved: false, extra: true });
  expect(await area.hydrate?.()).toEqual({ saved: false, extra: true });
});

it('refuses to overwrite a malformed area', async () => {
  localStorage.setItem('sniptale.editor.local', '[]');
  await expect(createStandaloneStorageDomain('local').write('a', 1)).rejects.toThrow('Invalid');
  expect(localStorage.getItem('sniptale.editor.local')).toBe('[]');
});

function queuedStorage() {
  let release!: () => void;
  let queue = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = vi.fn((_key: string, run: () => void) => {
    queue = queue.then(run);
    return queue;
  });
  vi.stubGlobal('navigator', { locks: { request } });
  return {
    release,
    request,
    first: createStandaloneStorageDomain('local'),
    second: createStandaloneStorageDomain('local'),
  };
}

it('serializes two document writers without losing keys', async () => {
  const { release, request, first, second } = queuedStorage();
  try {
    const writes = Promise.all([first.write('x', 1), second.write('y', 2)]);
    expect(request.mock.calls.map(([key]) => key)).toEqual([
      'sniptale.editor.local',
      'sniptale.editor.local',
    ]);
    expect(localStorage.length).toBe(0);
    release();
    await writes;
    expect(await first.hydrate?.()).toEqual({ x: 1, y: 2 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('orders delayed updates before removal and recreation', async () => {
  const { release, first, second } = queuedStorage();
  try {
    const writes = Promise.all([
      first.write('x', 1),
      second.remove('x'),
      first.write('x', 2),
      second.clear?.(),
      first.write('x', 3),
    ]);
    release();
    await writes;
    expect(await second.hydrate?.()).toEqual({ x: 3 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('delivers only changed keys from another document until unsubscribed', async () => {
  vi.stubEnv('MODE', 'standalone');
  try {
    const { browserStorage } = await import('./index');
    const listener = vi.fn();
    expect(browserStorage.canObserveChanges()).toBe(true);
    const stop = browserStorage.subscribeToChanges(listener);
    const emit = (key: string) =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key,
          oldValue: '{"language":"en","unchanged":1}',
          newValue: '{"language":"ru","unchanged":1}',
        })
      );
    emit('other');
    emit('sniptale.editor.sync');
    stop();
    emit('sniptale.editor.local');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ language: { oldValue: 'en', newValue: 'ru' } }, 'sync');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('connected storage never reads or overwrites the legacy profile', async () => {
  const name = 'sniptale.editor.local';
  localStorage.setItem(name, '{"legacy":true}');
  const access = vi.fn(() => localStorage);
  vi.stubGlobal('sniptaleConnectedGallery', {});
  try {
    const area = createStandaloneStorageDomain('local', access);
    expect(await area.hydrate?.()).toEqual({});
    expect(await area.read?.('legacy')).toBeUndefined();
    await expect(area.write?.('legacy', false)).rejects.toThrow('server');
    await expect(area.clear?.()).rejects.toThrow('server');
    expect(access).not.toHaveBeenCalled();
    expect(localStorage.getItem(name)).toBe('{"legacy":true}');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('routes only supported appearance preferences through the connected client', async () => {
  const configure = vi.fn().mockResolvedValue({ 'sniptale-theme-preference': 'dark' });
  vi.stubGlobal('sniptaleConnectedGallery', { configure });
  try {
    const domain = createStandaloneStorageDomain('local');
    expect(await domain.read?.('sniptale-theme-preference')).toBe('dark');
    expect(await domain.read?.('credential')).toBeUndefined();
    await expect(
      domain.writeMany?.({ 'sniptale-locale-preference': 'ru', credential: 'anything' })
    ).rejects.toThrow();
    await domain.writeMany?.({ 'sniptale-locale-preference': 'ru' });
    expect(configure.mock.calls).toEqual([
      [{ action: 'appearance' }],
      [{ action: 'locale', value: 'ru' }],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('reads connected palettes but reserves changes for the Settings operation', async () => {
  const key = 'sniptale-interface-palettes';
  const projection = { schemaVersion: 1, dark: { selected: 'nature' } };
  const configure = vi.fn().mockResolvedValue({ [key]: projection });
  const unsubscribe = vi.fn();
  const onPreference = vi.fn(() => unsubscribe);
  vi.stubEnv('MODE', 'standalone');
  try {
    expect(configureConnectedTheme('light')).toBeNull();
    vi.stubGlobal('sniptaleConnectedGallery', { configure, onPreference });
    const listener = vi.fn();
    const stop = subscribeStandaloneChanges(listener);
    expect(onPreference).toHaveBeenCalledWith(listener);
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
    const domain = createStandaloneStorageDomain('local');
    const value = await domain.read?.(key);
    expect(value).toEqual(projection);
    expect(value).not.toBe(projection);
    expect(await createStandaloneStorageDomain('sync').read?.(key)).toBeUndefined();
    await expect(domain.writeMany?.({ [key]: projection })).rejects.toThrow('server');
    await expect(domain.remove(key)).rejects.toThrow('server');
    expect(configure.mock.calls).toEqual([[{ action: 'appearance' }]]);
    await configureConnectedTheme('dark');
    expect(configure).toHaveBeenLastCalledWith({ action: 'theme', value: 'dark' });
    configure.mockRejectedValueOnce(Error('denied'));
    await expect(configureConnectedTheme('system')).rejects.toThrow('denied');
    vi.stubGlobal('sniptaleConnectedGallery', undefined);
    await expect(configureConnectedTheme('system')).rejects.toThrow('server');
    expect(localStorage.length).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('keeps an undo refusal on the configured channel without falling back to local storage', async () => {
  const expected = { generation: crypto.randomUUID(), revision: 1 };
  const change = {
    action: 'undo',
    mode: 'light',
    family: 'nature',
    selected: 'neutral',
    overrides: {},
  } as const;
  const command = { action: 'palette-change', expected, change } as const;
  const configure = vi.fn().mockRejectedValueOnce(Error('denied'));
  vi.stubEnv('MODE', 'standalone');
  try {
    vi.stubGlobal('sniptaleConnectedGallery', { configure });
    await expect(configureConnectedPalette(command)).rejects.toThrow('denied');
    expect(configure).toHaveBeenCalledExactlyOnceWith({ ...command, schemaVersion: 2 });
    vi.stubGlobal('sniptaleConnectedGallery', undefined);
    await expect(configureConnectedPalette(command)).rejects.toThrow('server');
    expect(localStorage.length).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
