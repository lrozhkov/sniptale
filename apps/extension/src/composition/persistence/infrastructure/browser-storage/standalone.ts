import type { BrowserStorageChangeListener } from '@sniptale/platform/browser/storage-types';
import type { StateDomainAdapter } from '@sniptale/platform/data/state-manager/types';

function parseArea(raw: string | null): Record<string, unknown> {
  if (raw === null) return {};
  const value: unknown = JSON.parse(raw);
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid editor storage area.');
  return value as Record<string, unknown>;
}

/** Each standalone area uses one atomic Web Storage record in the dedicated editor profile. */
export function createStandaloneStorageDomain(
  area: 'local' | 'sync' | 'session',
  resolveStorage: () => Storage = () => (area === 'session' ? sessionStorage : localStorage)
): StateDomainAdapter {
  const connection = connectedAppearance();
  if (connection) {
    const refuse = async () => {
      throw new Error('Settings require the editor server.');
    };
    const action = (key: string) =>
      area !== 'local'
        ? null
        : key === 'sniptale-theme-preference'
          ? 'theme'
          : key === 'sniptale-locale-preference'
            ? 'locale'
            : null;
    const write = async (key: string, value: unknown) => {
      const kind = action(key);
      if (!kind) return refuse();
      await connection.configure({ action: kind, value });
    };
    return {
      hydrate: async () => ({}),
      read: async (key) =>
        action(key) ? (await connection.configure({ action: 'appearance' }))[key] : undefined,
      write,
      writeMany: (values) => {
        const entries = Object.entries(values);
        if (entries.length !== 1) return refuse();
        const [key, value] = entries[0]!;
        return write(key, value);
      },
      remove: refuse,
      removeMany: refuse,
      clear: refuse,
    };
  }
  const name = 'sniptale.editor.' + area;
  function read() {
    const raw = resolveStorage().getItem(name);
    return new Map<string, unknown>(Object.entries(parseArea(raw)));
  }

  async function exclusive(change: () => void) {
    if (typeof navigator !== 'undefined' && navigator.locks)
      await navigator.locks.request(name, change);
    else change();
  }
  async function update(entries: [string, unknown][], removed: readonly string[]) {
    await exclusive(() => {
      const current = read();
      for (const key of removed) current.delete(key);
      for (const [key, value] of entries) current.set(key, value);
      resolveStorage().setItem(name, JSON.stringify(Object.fromEntries(current)));
    });
  }

  return {
    async hydrate() {
      return Object.fromEntries(read());
    },
    async read(key) {
      return read().get(key);
    },
    write: (key, value) => update([[key, value]], []),
    writeMany: (values) => update(Object.entries(values), []),
    remove: (key) => update([], [key]),
    removeMany: (keys) => update([], keys),
    async clear() {
      await exclusive(() => resolveStorage().removeItem(name));
    },
  };
}

function connectedAppearance() {
  return Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | {
        configure(input: unknown): Promise<Record<string, unknown>>;
        onPreference?: (listener: BrowserStorageChangeListener) => () => void;
      }
    | undefined;
}
export function subscribeStandaloneChanges(listener: BrowserStorageChangeListener) {
  const connection = connectedAppearance();
  if (connection) {
    const remove = connection.onPreference?.(listener) ?? (() => {});
    if (window === window.top) return remove;
    window.addEventListener('pagehide', remove, { once: true });
    return () => {
      window.removeEventListener('pagehide', remove);
      remove();
    };
  }
  function receive(event: StorageEvent) {
    const area = (['local', 'sync', 'session'] as const).find(
      (id) => event.key === 'sniptale.editor.' + id
    );
    if (!area) return;
    const oldValues = parseArea(event.oldValue);
    const next = parseArea(event.newValue);
    const keys = new Set([...Object.keys(oldValues), ...Object.keys(next)]);
    const changed = [...keys].filter(
      (key) => JSON.stringify(oldValues[key]) !== JSON.stringify(next[key])
    );
    if (changed.length)
      listener(
        Object.fromEntries(
          changed.map((key) => [key, { oldValue: oldValues[key], newValue: next[key] }])
        ),
        area
      );
  }
  window.addEventListener('storage', receive);
  return () => window.removeEventListener('storage', receive);
}
