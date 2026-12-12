import type { StateDomainAdapter } from '@sniptale/platform/data/state-manager/types';

/** Each standalone area uses one atomic Web Storage record in the dedicated editor profile. */
export function createStandaloneStorageDomain(
  area: 'local' | 'sync' | 'session',
  resolveStorage: () => Storage = () => (area === 'session' ? sessionStorage : localStorage)
): StateDomainAdapter {
  const name = 'sniptale.editor.' + area;
  function read() {
    const raw = resolveStorage().getItem(name);
    if (raw === null) return new Map<string, unknown>();
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid editor storage area.');
    return new Map<string, unknown>(Object.entries(value));
  }

  async function update(entries: [string, unknown][], removed: readonly string[]) {
    const current = read();
    for (const key of removed) current.delete(key);
    for (const [key, value] of entries) current.set(key, value);
    resolveStorage().setItem(name, JSON.stringify(Object.fromEntries(current)));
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
      resolveStorage().removeItem(name);
    },
  };
}
