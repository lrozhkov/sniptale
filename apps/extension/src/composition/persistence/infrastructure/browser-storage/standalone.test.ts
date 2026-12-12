// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createStandaloneStorageDomain } from './standalone';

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
