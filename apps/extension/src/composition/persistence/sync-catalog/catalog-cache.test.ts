import { beforeEach, expect, it, vi } from 'vitest';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from './limits';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  loadSyncCatalogCache,
  loadSyncCatalogDraft,
  markSyncCatalogIncomplete,
  replaceSyncCatalogCache,
  saveSyncCatalogDraft,
  syncCatalogSnapshotDigest,
} from './catalog-cache';

const io = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', () => ({ initDB: io.database }));
beforeEach(() => vi.clearAllMocks());

function setup() {
  const profile = {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 7,
    enabled: true,
    spaceId: 'space',
    connectionGeneration: 3,
  };
  const rows = new Map<string, Map<string, unknown>>([
    ['sync_capture', new Map([['profile', profile]])],
    ['sync_catalog_cache', new Map()],
  ]);
  let failWrite = false;
  const writes = vi.fn();
  const transactions = vi.fn((names: string[], mode: string) => {
    const pending = structuredClone(rows);
    let aborted = false;
    return {
      abort() {
        aborted = true;
      },
      objectStore(name: string) {
        if (!names.includes(name)) throw new Error('Store outside transaction');
        const store = pending.get(name)!;
        function checkWrite() {
          expect(mode).toBe('readwrite');
          expect(name).toBe('sync_catalog_cache');
          writes();
        }
        return {
          get: async (key: string): Promise<unknown> => structuredClone(store.get(key)),
          delete: async (key: string) => {
            checkWrite();
            store.delete(key);
          },
          clear: async () => {
            checkWrite();
            store.clear();
          },
          put: async (value: unknown) => {
            checkWrite();
            if (failWrite) throw new DOMException('No space', 'QuotaExceededError');
            if (!isRecord(value) || typeof value['key'] !== 'string')
              throw new Error('Missing row key');
            store.set(value['key'], structuredClone(value));
          },
        };
      },
      get done() {
        if (aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
        if (mode === 'readwrite') for (const name of names) rows.set(name, pending.get(name)!);
        return Promise.resolve();
      },
    };
  });
  const database = { transaction: transactions };
  io.database.mockResolvedValue(database);
  return {
    profile,
    rows,
    database,
    writes,
    transactions,
    fail: (value: boolean) => {
      failWrite = value;
    },
  };
}

function manifest(text = '{}', manifestKey = 'manifests/test.json') {
  return { manifestKey, size: new TextEncoder().encode(text).byteLength, text };
}

function packed(manifestKey = 'm/a', text = 'é') {
  const body = new Blob([text]);
  return { manifestKey, text: '', size: body.size, body };
}

it('binds a refresh receipt to the committed snapshot even after replacement', async () => {
  for (const rows of [[], [manifest()], [packed()]]) {
    const f = setup();
    const committed = vi.fn();
    const original = await loadSyncCatalogCache('space', 3);
    await expect(replaceSyncCatalogCache('space', 3, 7, rows, original, committed)).resolves.toBe(
      true
    );
    const first = await loadSyncCatalogCache('space', 3);
    expect(first?.snapshotDigest).toMatch(/^[a-f0-9]{64}$/u);
    expect(committed).toHaveBeenCalledExactlyOnceWith(first?.snapshotDigest);
    await replaceSyncCatalogCache('space', 3, 7, [manifest('later')], first);
    const latest = await loadSyncCatalogCache('space', 3);
    expect(latest?.snapshotDigest).not.toBe(first?.snapshotDigest);
    await expect(replaceSyncCatalogCache('space', 3, 7, rows, first, committed)).resolves.toBe(
      false
    );
    f.fail(true);
    await expect(replaceSyncCatalogCache('space', 3, 7, rows, latest, committed)).resolves.toBe(
      false
    );
    expect(committed).toHaveBeenCalledExactlyOnceWith(first?.snapshotDigest);
  }
});

it('round trips every manifest one byte above 64 MiB through a real segmented snapshot', async () => {
  const f = setup();
  const body = new Blob([new Uint8Array(MAX_CATALOG_MANIFEST_BYTES - 4)]);
  const rows = Array.from({ length: 16 }, (_, index) => {
    const bytes = index === 0 ? body.slice(1) : body;
    return {
      manifestKey: 'm/' + String(index).padStart(2, '0'),
      size: bytes.size,
      text: '',
      body: bytes,
    };
  });
  rows.push(packed('z', 'z'));
  expect(rows.reduce((total, row) => total + row.manifestKey.length + row.size, 0)).toBe(
    MAX_CATALOG_METADATA_BYTES + 1
  );
  expect(await replaceSyncCatalogCache('space', 3, 7, rows)).toBe(true);
  const active = f.rows.get('sync_catalog_cache')!.get('active');
  if (!isRecord(active) || !isRecord(active['archive'])) throw new Error('Expected archive');
  expect(active['archive']['parts']).toHaveLength(2);
  const loaded = await loadSyncCatalogCache('space', 3);
  expect(loaded?.manifests).toHaveLength(rows.length);
  expect(loaded?.manifests.every((row) => row.text === '' && row.body?.size === row.size)).toBe(
    true
  );
  expect(await loaded?.manifests.at(-1)?.body?.text()).toBe('z');
  expect(loaded?.snapshotDigest).toEqual(
    syncCatalogSnapshotDigest(active, {
      spaceId: 'space',
      connectionGeneration: 3,
      profileCreatedAt: 7,
    })
  );
});

it('rejects reordered full blocks of a history part before exposing its rows', async () => {
  const f = setup();
  const a = new Uint8Array(1024 * 1024);
  const b = new Uint8Array(a.length).fill(1);
  const body = new Blob([a, b]);
  const rows = [{ manifestKey: 'm/a', size: body.size, text: '', body }];
  expect(await replaceSyncCatalogCache('space', 3, 7, rows)).toBe(true);
  const active = f.rows.get('sync_catalog_cache')!.get('active');
  if (!isRecord(active) || !isRecord(active['archive'])) throw new Error('Expected archive');
  const parts: unknown = active['archive']['parts'];
  if (!Array.isArray(parts) || !isRecord(parts[0])) throw new Error('Expected one history part');
  parts[0]['body'] = new Blob([b, a]);
  expect(await loadSyncCatalogCache('space', 3)).toMatchObject({
    damaged: true,
    damagedKeys: ['m/a'],
    incomplete: true,
    manifests: [],
  });
});

it('keeps a resumable draft separate until publication and rejects delayed older work', async () => {
  const fixture = setup();
  const read = () => loadSyncCatalogCache('space', 3);
  const start = await read();
  const item = packed();
  const saving = saveSyncCatalogDraft('space', 3, 7, [item], start);
  item.manifestKey = 'm/b';
  item.body = new Blob(['xx']);
  expect(await saving).toBe(true);
  const draft = await loadSyncCatalogDraft('space', 3, 7);
  expect(draft[0]?.manifestKey).toBe('m/a');
  expect(await draft[0]?.body?.text()).toBe('é');
  expect(await read()).toEqual(start);
  const complete = [...draft, packed('m/c', 'ok')];
  expect(await replaceSyncCatalogCache('space', 3, 7, complete, start)).toBe(true);
  expect(await loadSyncCatalogDraft('space', 3, 7)).toEqual([]);
  expect(await saveSyncCatalogDraft('space', 3, 7, draft, start)).toBe(false);
  expect(await replaceSyncCatalogCache('space', 3, 7, draft, start)).toBe(false);
  const active = await read();
  expect(active?.manifests.map((row) => row.manifestKey)).toEqual(['m/a', 'm/c']);
  expect(await active?.manifests[1]?.body?.text()).toBe('ok');
  expect(fixture.rows.get('sync_catalog_cache')!.size).toBe(1);
  expect(await markSyncCatalogIncomplete('space', 3, active)).toBe(true);
  const incomplete = await read();
  expect(incomplete?.incomplete).toBe(true);
  expect(incomplete?.snapshotDigest).toBeUndefined();
  expect(await incomplete?.manifests[0]?.body?.text()).toBe('é');
  expect(await replaceSyncCatalogCache('space', 3, 7, [...complete].reverse(), incomplete)).toBe(
    true
  );
  expect((await read())?.snapshotDigest).toBe(active?.snapshotDigest);
  expect(await markSyncCatalogIncomplete('space', 3, incomplete)).toBe(false);
});

it('never regresses a longer draft for the same scan when a shorter save arrives late', async () => {
  setup();
  const initial = await loadSyncCatalogCache('space', 3);
  const prefix = [packed()];
  expect(await saveSyncCatalogDraft('space', 3, 7, [...prefix, packed('m/b')], initial)).toBe(true);
  expect(await saveSyncCatalogDraft('space', 3, 7, prefix, initial)).toBe(false);
  expect(await loadSyncCatalogDraft('space', 3, 7)).toHaveLength(2);
  expect((await loadSyncCatalogCache('space', 3))?.missing).toBe(true);
});

it('cannot recreate a draft after concurrent publication while its Blob is still being hashed', async () => {
  setup();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hashing!: () => void;
  const entered = new Promise<void>((resolve) => {
    hashing = resolve;
  });
  const read = Blob.prototype.arrayBuffer;
  const barrier = vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementationOnce(async function (
    this: Blob
  ) {
    hashing();
    await pending;
    return read.call(this);
  });
  try {
    const late = saveSyncCatalogDraft('space', 3, 7, [packed()]);
    await entered;
    expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('new')])).toBe(true);
    release();
    expect(await late).toBe(false);
    expect(await loadSyncCatalogDraft('space', 3, 7)).toEqual([]);
    expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual([manifest('new')]);
  } finally {
    release();
    barrier.mockRestore();
  }
});

it('refuses a delayed draft after deletion or recreation of the profile', async () => {
  for (const replacement of [null, { createdAt: 8 }, { connectionGeneration: 4 }]) {
    const f = setup();
    expect(await saveSyncCatalogDraft('space', 3, 7, [packed()])).toBe(true);
    const late = saveSyncCatalogDraft('space', 3, 7, [packed(), packed('m/b')]);
    const profiles = f.rows.get('sync_capture')!;
    if (replacement) profiles.set('profile', { ...f.profile, ...replacement });
    else profiles.delete('profile');
    expect(await late).toBe(false);
    expect(await loadSyncCatalogDraft('space', 3, 7)).toEqual([]);
    if (replacement)
      expect(
        await loadSyncCatalogDraft(
          'space',
          replacement.connectionGeneration ?? 3,
          replacement.createdAt ?? 7
        )
      ).toEqual([]);
  }
});

it('discards a draft when the profile disappears during Blob verification', async () => {
  const f = setup();
  expect(await saveSyncCatalogDraft('space', 3, 7, [packed()])).toBe(true);
  const read = Blob.prototype.arrayBuffer;
  const barrier = vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementationOnce(function (
    this: Blob
  ) {
    f.rows.get('sync_capture')!.delete('profile');
    return read.call(this);
  });
  try {
    expect(await loadSyncCatalogDraft('space', 3, 7)).toEqual([]);
    expect(barrier).toHaveBeenCalledOnce();
  } finally {
    barrier.mockRestore();
  }
});

it('retains both snapshots after a failed publication and clears the draft on retry', async () => {
  const f = setup();
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('old')])).toBe(true);
  const previous = await loadSyncCatalogCache('space', 3);
  expect(await saveSyncCatalogDraft('space', 3, 7, [packed()], previous)).toBe(true);
  f.fail(true);
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()], previous)).toBe(false);
  expect(await loadSyncCatalogCache('space', 3)).toEqual(previous);
  expect(await loadSyncCatalogDraft('space', 3, 7)).toHaveLength(1);
  f.fail(false);
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()], previous)).toBe(true);
  expect(await loadSyncCatalogDraft('space', 3, 7)).toEqual([]);
  expect((await loadSyncCatalogCache('space', 3))?.snapshotDigest).not.toBe(
    previous?.snapshotDigest
  );
});

it('rejects same-size damaged bodies and can replace them from a fresh scan', async () => {
  const f = setup();
  const read = () => loadSyncCatalogCache('space', 3);
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()])).toBe(true);
  const previous = await read();
  const active = f.rows.get('sync_catalog_cache')!.get('active');
  if (!isRecord(active) || !isRecord(active['archive'])) throw new Error('Expected archive');
  const parts: unknown = active['archive']['parts'];
  if (!Array.isArray(parts) || !isRecord(parts[0])) throw new Error('Expected a part');
  parts[0]['body'] = new Blob(['xx']);
  const damaged = await read();
  expect(damaged).toMatchObject({
    damaged: true,
    incomplete: true,
    manifests: [],
    damagedKeys: ['m/a'],
  });
  expect(damaged?.snapshotDigest).toBeUndefined();
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()], damaged)).toBe(true);
  expect((await read())?.snapshotDigest).toBe(previous?.snapshotDigest);
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed('m/a', 'xx')], await read())).toBe(
    true
  );
  expect((await read())?.snapshotDigest).not.toBe(previous?.snapshotDigest);
});

it('retains no invented remote keys when the index itself is damaged', async () => {
  const f = setup();
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()])).toBe(true);
  const active = f.rows.get('sync_catalog_cache')!.get('active');
  if (!isRecord(active) || !isRecord(active['archive'])) throw new Error('Expected archive');
  active['archive']['coverage'] = 'f'.repeat(64);
  const damaged = await loadSyncCatalogCache('space', 3);
  expect(damaged).toMatchObject({ damaged: true, incomplete: true, manifests: [] });
  expect(damaged?.damagedKeys).toBeUndefined();
  expect(damaged?.snapshotDigest).toBeUndefined();
  expect(await replaceSyncCatalogCache('space', 3, 7, [packed()], damaged)).toBe(true);
  expect((await loadSyncCatalogCache('space', 3))?.snapshotDigest).toBeDefined();
});

it('retains every verified key when a history body is truncated or missing', async () => {
  const f = setup();
  const rows = [packed('m/a'), packed('m/b')];
  expect(await replaceSyncCatalogCache('space', 3, 7, rows)).toBe(true);
  const active = f.rows.get('sync_catalog_cache')!.get('active');
  if (!isRecord(active) || !isRecord(active['archive'])) throw new Error('Expected archive');
  const parts: unknown = active['archive']['parts'];
  if (!Array.isArray(parts) || !isRecord(parts[0])) throw new Error('Expected a part');
  for (const body of [new Blob(['x']), undefined]) {
    if (body) parts[0]['body'] = body;
    else delete parts[0]['body'];
    const damaged = await loadSyncCatalogCache('space', 3);
    expect(damaged).toMatchObject({
      damaged: true,
      incomplete: true,
      manifests: [],
      damagedKeys: ['m/a', 'm/b'],
    });
    expect(damaged?.snapshotDigest).toBeUndefined();
  }
});

it('reads a missing cache without writes and persists only exact detached raw entries', async () => {
  const fixture = setup();
  expect(await loadSyncCatalogCache('space', 3)).toEqual({
    profileCreatedAt: 7,
    manifests: [],
    missing: true,
  });
  expect(fixture.writes).not.toHaveBeenCalled();
  const entry = manifest('é');
  const replacement = replaceSyncCatalogCache('space', 3, 7, [entry]);
  entry.text = 'changed';
  expect(await replacement).toBe(true);
  expect(await loadSyncCatalogCache('space', 3)).toEqual({
    profileCreatedAt: 7,
    manifests: [manifest('é')],
    checkedAt: expect.any(Number),
    snapshotDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
  const snapshot = fixture.rows.get('sync_catalog_cache')!;
  expect(snapshot.size).toBe(1);
  expect(snapshot.get('active')).toEqual({
    version: 1,
    key: 'active',
    spaceId: 'space',
    connectionGeneration: 3,
    profileCreatedAt: 7,
    manifests: [manifest('é')],
    checkedAt: expect.any(Number),
  });
  expect(fixture.rows.get('sync_capture')!.get('profile')).toEqual(fixture.profile);
});

it('parallel replacement keeps one complete advisory snapshot and leaves native authority unchanged', async () => {
  const fixture = setup();
  const nativeBefore = structuredClone(fixture.rows.get('sync_capture'));
  let release!: (value: typeof fixture.database) => void;
  io.database.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const first = replaceSyncCatalogCache('space', 3, 7, [manifest('first')]);
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('second')])).toBe(true);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual([manifest('second')]);
  expect(fixture.rows.get('sync_capture')).toEqual(nativeBefore);
  release(fixture.database);
  expect(await first).toBe(true);
  expect(fixture.rows.get('sync_catalog_cache')!.size).toBe(1);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual([manifest('first')]);
  expect(fixture.rows.get('sync_capture')).toEqual(nativeBefore);
});

it.each(['removed', 'disabled', 'space', 'generation', 'recreated'])(
  'refuses delayed replacement after profile is %s',
  async (change) => {
    const fixture = setup();
    let release!: (value: typeof fixture.database) => void;
    io.database.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const late = replaceSyncCatalogCache('space', 3, 7, [manifest('late')]);
    const store = fixture.rows.get('sync_capture')!;
    if (change === 'removed') store.delete('profile');
    else
      store.set('profile', {
        ...fixture.profile,
        ...(change === 'disabled' ? { enabled: false } : {}),
        ...(change === 'space' ? { spaceId: 'other' } : {}),
        ...(change === 'generation' ? { connectionGeneration: 4 } : {}),
        ...(change === 'recreated' ? { createdAt: 8 } : {}),
      });
    release(fixture.database);
    expect(await late).toBe(false);
    expect(fixture.rows.get('sync_catalog_cache')!.size).toBe(0);
    expect(fixture.writes).not.toHaveBeenCalled();
    if (change === 'recreated') {
      expect(await loadSyncCatalogCache('space', 3)).toEqual({
        profileCreatedAt: 8,
        manifests: [],
        missing: true,
      });
      expect(await replaceSyncCatalogCache('space', 3, 8, [manifest('new')])).toBe(true);
    } else expect(await loadSyncCatalogCache('space', 3)).toBeNull();
  }
);

it('failed transaction preserves the previous snapshot and permits an explicit retry', async () => {
  const fixture = setup();
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('old')])).toBe(true);
  fixture.fail(true);
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('new')])).toBe(false);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual([manifest('old')]);
  fixture.fail(false);
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest('new')])).toBe(true);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual([manifest('new')]);
});

it('cache IO refusal remains fail-soft while malformed native authority still fails', async () => {
  const fixture = setup();
  io.database.mockRejectedValueOnce(new Error('Unavailable'));
  expect(await loadSyncCatalogCache('space', 3)).toBeNull();
  io.database.mockRejectedValueOnce(new Error('Unavailable'));
  expect(await replaceSyncCatalogCache('space', 3, 7, [manifest()])).toBe(false);
  fixture.rows.get('sync_capture')!.set('profile', { kind: 'profile', broken: true });
  await expect(loadSyncCatalogCache('space', 3)).rejects.toThrow('Invalid sync capture profile.');
  await expect(replaceSyncCatalogCache('space', 3, 7, [])).rejects.toThrow(
    'Invalid sync capture profile.'
  );
});

it('rejects invalid input scopes and bounded-entry violations before IO', async () => {
  const fixture = setup();
  const oversized = 'x'.repeat(4 * 1024 * 1024 + 1);
  const invalid = [
    [manifest('', '../invalid')],
    [manifest('', 'a//b')],
    [manifest('', 'a?b')],
    ...[0, 31, 127].map((code) => [manifest('', `m/${String.fromCharCode(code)}`)]),
    [manifest('', 'a\\b')],
    [manifest('', 'x'.repeat(2049))],
    [{ ...manifest('é'), size: 1 }],
    [{ ...manifest(), size: Number.NaN }],
    [{ ...manifest(), credentials: 'forbidden' }],
    [manifest(oversized)],
    [manifest(), manifest()],
    new Array<ReturnType<typeof manifest>>(MAX_CATALOG_HISTORY_ENTRIES + 1),
  ];
  for (const entries of invalid)
    expect(await replaceSyncCatalogCache('space', 3, 7, entries)).toBe(false);
  const fullItem = 'x'.repeat(4 * 1024 * 1024);
  expect(
    await replaceSyncCatalogCache(
      'space',
      3,
      7,
      Array.from({ length: 16 }, (_, index) => manifest(fullItem, `m/${index}`))
    )
  ).toBe(false);
  for (const [space, generation, createdAt] of [
    ['', 3, 7],
    ['space', 0, 7],
    ['space', 1.1, 7],
    ['space', 3, -1],
  ] as const) {
    expect(await replaceSyncCatalogCache(space, generation, createdAt, [])).toBe(false);
  }
  expect(await loadSyncCatalogCache('', 3)).toBeNull();
  expect(await loadSyncCatalogCache('space', 0)).toBeNull();
  expect(fixture.transactions).not.toHaveBeenCalled();
});

it('admits the count and item boundaries without retaining previous snapshots', async () => {
  const fixture = setup();
  expect(
    await replaceSyncCatalogCache(
      'space',
      3,
      7,
      Array.from({ length: 10_000 }, (_, index) => manifest('', `m/${index}`))
    )
  ).toBe(true);
  expect(
    await replaceSyncCatalogCache('space', 3, 7, [manifest('x'.repeat(4 * 1024 * 1024))])
  ).toBe(true);
  expect(fixture.rows.get('sync_catalog_cache')!.size).toBe(1);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toHaveLength(1);
});

it('treats unknown malformed or incompatible cache storage as an empty write-free cache', async () => {
  const fixture = setup();
  await replaceSyncCatalogCache('space', 3, 7, [manifest()]);
  const store = fixture.rows.get('sync_catalog_cache')!;
  const valid = store.get('active');
  if (!isRecord(valid)) throw new Error('Expected fixture snapshot');
  const invalid: unknown[] = [
    null,
    'invalid',
    { ...valid, version: 2 },
    { ...valid, key: 'other' },
    { ...valid, spaceId: 'other' },
    { ...valid, connectionGeneration: 4 },
    { ...valid, profileCreatedAt: 8 },
    { ...valid, manifests: [{}] },
    { ...valid, manifests: [{ ...manifest(), size: 99 }] },
    { ...valid, manifests: [manifest(), manifest()] },
    { ...valid, heads: [] },
    { ...valid, checkedAt: Number.POSITIVE_INFINITY },
    { ...valid, incomplete: 'no' },
  ];
  fixture.writes.mockClear();
  for (const raw of invalid) {
    store.set('active', raw);
    expect(await loadSyncCatalogCache('space', 3)).toEqual({
      profileCreatedAt: 7,
      manifests: [],
      missing: true,
    });
    expect(store.get('active')).toEqual(raw);
  }
  expect(fixture.writes).not.toHaveBeenCalled();
});

it('publishes and reloads history beyond 10000 entries without changing native authority', async () => {
  const fixture = setup();
  const before = structuredClone(fixture.rows.get('sync_capture'));
  const payload = JSON.stringify({ description: 'metadata'.repeat(400), version: 1 });
  const entries = Array.from({ length: 10_001 }, (_, index) =>
    manifest(payload, `manifests/${index}.json`)
  );
  expect(await replaceSyncCatalogCache('space', 3, 7, entries)).toBe(true);
  const active = fixture.rows.get('sync_catalog_cache')!.get('active');
  expect(active).toMatchObject({ manifests: entries, checkedAt: expect.any(Number) });
  expect(fixture.rows.get('sync_capture')).toEqual(before);
  expect(fixture.rows.get('sync_catalog_cache')!.size).toBe(1);
  fixture.writes.mockClear();
  expect(
    await replaceSyncCatalogCache('space', 3, 7, [
      ...entries,
      manifest('overflow', entries[0]!.manifestKey),
    ])
  ).toBe(false);
  expect(fixture.writes).not.toHaveBeenCalled();
  expect(fixture.rows.get('sync_catalog_cache')!.get('active')).toEqual(active);
  expect(await loadSyncCatalogCache('space', 3)).toEqual({
    profileCreatedAt: 7,
    manifests: entries,
    checkedAt: expect.any(Number),
    snapshotDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
});

it('parallel replacement rejects obsolete snapshot after another reader published newer keys', async () => {
  setup();
  const first = manifest('old');
  await replaceSyncCatalogCache('space', 3, 7, [first]);
  const start = await loadSyncCatalogCache('space', 3);
  const newer = [first, manifest('new', 'manifests/next.json')];
  expect(await replaceSyncCatalogCache('space', 3, 7, newer, start)).toBe(true);
  expect(await replaceSyncCatalogCache('space', 3, 7, [first], start)).toBe(false);
  expect((await loadSyncCatalogCache('space', 3))?.manifests).toEqual(newer);
});

it('distinguishes no snapshot, checked empty, incomplete and recovered after a retry', async () => {
  const f = setup();
  const read = () => loadSyncCatalogCache('space', 3);
  const digest = () =>
    syncCatalogSnapshotDigest(f.rows.get('sync_catalog_cache')?.get('active'), {
      spaceId: 'space',
      connectionGeneration: 3,
      profileCreatedAt: 7,
    });
  const initial = await read();
  expect(initial?.missing).toBe(true);
  expect(digest()).toBeNull();
  expect(await replaceSyncCatalogCache('space', 3, 7, [], initial)).toBe(true);
  const empty = await read();
  expect(empty?.missing).toBeUndefined();
  expect(digest()).toMatch(/^[a-f0-9]{64}$/u);
  const items = [manifest('one'), manifest('two', 'next.json')];
  expect(await replaceSyncCatalogCache('space', 3, 7, items, empty)).toBe(true);
  const before = digest();
  expect(await markSyncCatalogIncomplete('space', 3, await read())).toBe(true);
  const interrupted = await read();
  expect(interrupted).toMatchObject({
    manifests: items,
    incomplete: true,
    checkedAt: expect.any(Number),
  });
  expect(digest()).toBeNull();
  expect(await replaceSyncCatalogCache('space', 3, 7, [...items].reverse(), await read())).toBe(
    true
  );
  expect(digest()).toBe(before);
  expect(await markSyncCatalogIncomplete('space', 3, empty)).toBe(false);
  expect(digest()).toBe(before);
});
