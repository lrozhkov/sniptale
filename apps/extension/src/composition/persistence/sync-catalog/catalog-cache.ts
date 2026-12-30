import { textSnapshotDigest } from './catalog-digest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { initDB } from '../infrastructure/indexed-db/core';
import {
  SYNC_CAPTURE_STORE,
  SYNC_CATALOG_CACHE_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { parseSyncCaptureRecord } from '../sync-capture/guards';

import {
  createCatalogParts,
  damagedCatalogKeys,
  isCatalogManifestKey,
  parseCatalogParts,
  readCatalogParts,
  type CatalogParts,
} from './catalog-parts';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from './limits';

const ACTIVE_KEY = 'active';
const DRAFT_KEY = 'draft';
type Slot = typeof ACTIVE_KEY | typeof DRAFT_KEY;

/** Exact remote text or an immutable Blob with empty text. Consumers recheck the wire format. */
export interface CachedSyncManifest {
  manifestKey: string;
  size: number;
  text: string;
  body?: Blob;
}

interface SnapshotScope {
  spaceId: string;
  connectionGeneration: number;
  profileCreatedAt: number;
}

interface CatalogCacheSnapshot extends SnapshotScope {
  version: 1;
  key: 'active';
  manifests: CachedSyncManifest[];
  incomplete?: true;
  checkedAt?: number;
}

interface ArchiveSnapshot extends SnapshotScope {
  version: 2;
  key: Slot;
  archive: CatalogParts;
  incomplete?: true;
  checkedAt?: number;
}

interface CatalogCacheRead {
  profileCreatedAt: number;
  manifests: CachedSyncManifest[];
  missing?: true;
  incomplete?: true;
  damaged?: true;
  /** A verified index constrains recovery even if one of its bodies cannot be read. */
  damagedKeys?: string[];
  /** CAS evidence for incomplete or damaged archives. This cannot authorize retirement. */
  observedCoverage?: string;
  checkedAt?: number;
  snapshotDigest?: string;
}

class InvalidNativeProfile extends Error {}

function ordinal(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validScope(spaceId: unknown, generation: unknown): spaceId is string {
  return (
    typeof spaceId === 'string' &&
    spaceId.length > 0 &&
    spaceId.length <= 256 &&
    ordinal(generation) &&
    generation > 0
  );
}

function parseManifests(value: unknown): CachedSyncManifest[] | null {
  if (!Array.isArray(value) || value.length > MAX_CATALOG_HISTORY_ENTRIES) return null;
  const entries: unknown[] = value;
  const manifests: CachedSyncManifest[] = [];
  const keys = new Set<string>();
  const encoder = new TextEncoder();
  let total = 0;
  for (const item of entries) {
    if (
      !isRecord(item) ||
      Object.keys(item).length !== 3 ||
      !isCatalogManifestKey(item['manifestKey']) ||
      !ordinal(item['size']) ||
      item['size'] > MAX_CATALOG_MANIFEST_BYTES ||
      typeof item['text'] !== 'string' ||
      item['text'].length > MAX_CATALOG_MANIFEST_BYTES ||
      keys.has(item['manifestKey'])
    )
      return null;
    const size = encoder.encode(item['text']).byteLength;
    total += size + encoder.encode(item['manifestKey']).byteLength;
    if (
      size !== item['size'] ||
      size > MAX_CATALOG_MANIFEST_BYTES ||
      total > MAX_CATALOG_METADATA_BYTES
    )
      return null;
    keys.add(item['manifestKey']);
    manifests.push({ manifestKey: item['manifestKey'], size, text: item['text'] });
  }
  return manifests;
}

function inScope(value: unknown, scope: SnapshotScope) {
  return (
    isRecord(value) &&
    value['spaceId'] === scope.spaceId &&
    value['connectionGeneration'] === scope.connectionGeneration &&
    value['profileCreatedAt'] === scope.profileCreatedAt
  );
}

function scopedSnapshot(
  value: unknown,
  scope: SnapshotScope,
  key: Slot = ACTIVE_KEY
): CatalogCacheSnapshot | ArchiveSnapshot | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !==
      6 + Number('incomplete' in value) + Number('checkedAt' in value) ||
    ('checkedAt' in value &&
      (!ordinal(value['checkedAt']) || value['checkedAt'] > 8640000000000000)) ||
    ('incomplete' in value && value['incomplete'] !== true) ||
    !inScope(value, scope) ||
    value['key'] !== key ||
    !validScope(value['spaceId'], value['connectionGeneration']) ||
    !ordinal(value['connectionGeneration']) ||
    !ordinal(value['profileCreatedAt'])
  )
    return null;
  const identity = {
    spaceId: value['spaceId'],
    connectionGeneration: value['connectionGeneration'],
    profileCreatedAt: value['profileCreatedAt'],
  };
  if (value['version'] === 2) {
    if (!ordinal(value['checkedAt']) || (key === DRAFT_KEY && 'incomplete' in value)) return null;
    const archive = parseCatalogParts(identity, key, value['archive']);
    return archive
      ? {
          ...identity,
          version: 2,
          key,
          archive,
          checkedAt: value['checkedAt'],
          ...(value['incomplete'] === true ? { incomplete: true } : {}),
        }
      : null;
  }
  if (key !== ACTIVE_KEY || value['version'] !== 1) return null;
  const manifests = parseManifests(value['manifests']);
  if (!manifests) return null;
  return {
    version: 1,
    key: ACTIVE_KEY,
    ...identity,
    manifests,
    ...(value['incomplete'] === true ? { incomplete: true } : {}),
    ...(ordinal(value['checkedAt']) ? { checkedAt: value['checkedAt'] } : {}),
  };
}

function fingerprint(snapshot: CatalogCacheSnapshot | ArchiveSnapshot): string {
  if (snapshot.version === 2) return snapshot.archive.coverage;
  return textSnapshotDigest(snapshot);
}

/** Compare the index in a transaction after loadSyncCatalogCache checked all Blob contents. */
export function syncCatalogSnapshotDigest(raw: unknown, scope: SnapshotScope): string | null {
  const snapshot = scopedSnapshot(raw, scope);
  return snapshot && !snapshot.incomplete ? fingerprint(snapshot) : null;
}

function matchingProfile(raw: unknown, spaceId: string, connectionGeneration: number) {
  if (raw === undefined) return null;
  const profile = parseSyncCaptureRecord(raw);
  if (!profile || profile.kind !== 'profile')
    throw new InvalidNativeProfile('Invalid sync capture profile.');
  return profile.enabled &&
    profile.spaceId === spaceId &&
    profile.connectionGeneration === connectionGeneration
    ? profile
    : null;
}

async function readSlot(
  spaceId: string,
  connectionGeneration: number,
  key: Slot,
  createdAt?: number
) {
  try {
    const db = await initDB();
    const tx = db.transaction([SYNC_CAPTURE_STORE, SYNC_CATALOG_CACHE_STORE], 'readonly');
    const profile = matchingProfile(
      await tx.objectStore(SYNC_CAPTURE_STORE).get('profile'),
      spaceId,
      connectionGeneration
    );
    if (!profile || (createdAt !== undefined && createdAt !== profile.createdAt)) {
      await tx.done;
      return null;
    }
    const raw: unknown = await tx.objectStore(SYNC_CATALOG_CACHE_STORE).get(key);
    await tx.done;
    const scope = { spaceId, connectionGeneration, profileCreatedAt: profile.createdAt };
    const snapshot = scopedSnapshot(raw, scope, key);
    const damaged =
      !snapshot &&
      isRecord(raw) &&
      raw['version'] === 2 &&
      raw['key'] === key &&
      ('archive' in raw || !('manifests' in raw)) &&
      inScope(raw, scope);
    const damagedKeys =
      damaged && isRecord(raw) ? damagedCatalogKeys(scope, key, raw['archive']) : undefined;
    return { scope, snapshot, damaged, damagedKeys };
  } catch (error) {
    if (error instanceof InvalidNativeProfile) throw error;
    return null;
  }
}

async function verifiedArchive(snapshot: ArchiveSnapshot) {
  const manifests = await readCatalogParts(snapshot.archive).catch(() => null);
  // Blob IO must finish outside the transaction. Recheck the selected profile and publication.
  const current = (
    await readSlot(
      snapshot.spaceId,
      snapshot.connectionGeneration,
      snapshot.key,
      snapshot.profileCreatedAt
    )
  )?.snapshot;
  if (
    current?.version !== 2 ||
    snapshot.archive.coverage !== current.archive.coverage ||
    snapshot.checkedAt !== current.checkedAt ||
    snapshot.incomplete !== current.incomplete
  )
    return null;
  return { manifests };
}

/** Read without repair. Cache refusal is advisory. Malformed native authority still fails. */
export async function loadSyncCatalogCache(
  spaceId: string,
  connectionGeneration: number
): Promise<CatalogCacheRead | null> {
  if (!validScope(spaceId, connectionGeneration)) return null;
  const slot = await readSlot(spaceId, connectionGeneration, ACTIVE_KEY);
  if (!slot) return null;
  const { profileCreatedAt } = slot.scope;
  const cache = slot.snapshot;
  if (!cache)
    return slot.damaged
      ? {
          profileCreatedAt,
          manifests: [],
          damaged: true,
          incomplete: true,
          ...(slot.damagedKeys ? { damagedKeys: slot.damagedKeys } : {}),
        }
      : { profileCreatedAt, manifests: [], missing: true };
  const stamp = cache.checkedAt !== undefined ? { checkedAt: cache.checkedAt } : {};
  if (cache.version === 2) {
    const verified = await verifiedArchive(cache);
    if (!verified) return null;
    return {
      profileCreatedAt,
      ...stamp,
      manifests: verified.manifests ?? [],
      ...(!verified.manifests
        ? {
            damaged: true,
            damagedKeys: cache.archive.parts.flatMap((part) =>
              part.entries.map(([manifestKey]) => manifestKey)
            ),
          }
        : {}),
      ...(cache.incomplete || !verified.manifests
        ? { incomplete: true, observedCoverage: cache.archive.coverage }
        : { snapshotDigest: cache.archive.coverage }),
    };
  }
  return {
    profileCreatedAt,
    ...stamp,
    manifests: cache.manifests,
    ...(cache.incomplete ? { incomplete: true } : { snapshotDigest: fingerprint(cache) }),
  };
}

/** A draft offers candidates for a fresh listing only. It never authorizes offline reads. */
export async function loadSyncCatalogDraft(
  spaceId: string,
  connectionGeneration: number,
  profileCreatedAt: number
): Promise<CachedSyncManifest[]> {
  if (!validScope(spaceId, connectionGeneration) || !ordinal(profileCreatedAt)) return [];
  const slot = await readSlot(spaceId, connectionGeneration, DRAFT_KEY, profileCreatedAt);
  if (slot?.snapshot?.version !== 2) return [];
  return (await verifiedArchive(slot.snapshot))?.manifests ?? [];
}

function unchanged(
  current: CatalogCacheSnapshot | ArchiveSnapshot | null,
  expected: CatalogCacheRead
) {
  if (!current)
    return expected.missing === true || (expected.damaged === true && !expected.observedCoverage);
  if (
    expected.missing ||
    current.checkedAt !== expected.checkedAt ||
    (!expected.damaged && current.incomplete !== expected.incomplete)
  )
    return false;
  if (current.version === 2)
    return (expected.snapshotDigest ?? expected.observedCoverage) === current.archive.coverage;
  if (expected.damaged || expected.observedCoverage) return false;
  return (
    current.manifests.length === expected.manifests.length &&
    current.manifests.every((item, index) => {
      const earlier = expected.manifests[index];
      return (
        !earlier?.body && earlier?.manifestKey === item.manifestKey && earlier.text === item.text
      );
    })
  );
}

function isShorterDraft(current: CatalogParts, incoming: CatalogParts) {
  const count = (index: CatalogParts) =>
    index.parts.reduce((sum, part) => sum + part.entries.length, 0);
  if (count(incoming) >= count(current)) return false;
  const earlier = new Map(current.parts.flatMap((part) => part.entries));
  return incoming.parts.every((part) =>
    part.entries.every(([key, size]) => earlier.get(key) === size)
  );
}

/** Preserve the last complete rows on an interrupted scan. A newer refresh wins. */
export async function markSyncCatalogIncomplete(
  spaceId: string,
  connectionGeneration: number,
  expected: CatalogCacheRead | null
): Promise<boolean> {
  if (!expected || expected.missing || expected.incomplete) return false;
  return writeSnapshot(
    spaceId,
    connectionGeneration,
    expected.profileCreatedAt,
    ACTIVE_KEY,
    null,
    expected
  );
}

/** Save a resumable prefix without changing the last checked active snapshot. */
export async function saveSyncCatalogDraft(
  spaceId: string,
  connectionGeneration: number,
  profileCreatedAt: number,
  rows: readonly CachedSyncManifest[],
  expected?: CatalogCacheRead | null
): Promise<boolean> {
  return writeSnapshot(spaceId, connectionGeneration, profileCreatedAt, DRAFT_KEY, rows, expected);
}

/** Atomically replace one advisory snapshot and retire the draft under the current profile. */
export async function replaceSyncCatalogCache(
  spaceId: string,
  connectionGeneration: number,
  profileCreatedAt: number,
  manifests: readonly CachedSyncManifest[],
  expected?: CatalogCacheRead | null,
  onCommitted?: (snapshotDigest: string) => void
): Promise<boolean> {
  return writeSnapshot(
    spaceId,
    connectionGeneration,
    profileCreatedAt,
    ACTIVE_KEY,
    manifests,
    expected,
    onCommitted
  );
}

async function writeSnapshot(
  spaceId: string,
  connectionGeneration: number,
  profileCreatedAt: number,
  key: Slot,
  manifests: readonly CachedSyncManifest[] | null,
  expected?: CatalogCacheRead | null,
  onCommitted?: (snapshotDigest: string) => void
): Promise<boolean> {
  if (!validScope(spaceId, connectionGeneration) || !ordinal(profileCreatedAt)) return false;
  if (expected === null || (expected && expected.profileCreatedAt !== profileCreatedAt))
    return false;
  const scope = { spaceId, connectionGeneration, profileCreatedAt };
  let previous: CatalogCacheRead | undefined = expected && {
    ...expected,
    manifests: expected.manifests.map((item) => ({ ...item })),
  };
  try {
    let proposed: CatalogCacheSnapshot | ArchiveSnapshot | null = null;
    if (manifests !== null) {
      const first: unknown = manifests[0];
      if (key === DRAFT_KEY || (isRecord(first) && 'body' in first)) {
        const [archive, baseline] = await Promise.all([
          createCatalogParts(scope, key, manifests),
          key === DRAFT_KEY && !previous
            ? loadSyncCatalogCache(spaceId, connectionGeneration)
            : undefined,
        ]);
        if (
          !archive ||
          baseline === null ||
          (baseline && baseline.profileCreatedAt !== profileCreatedAt)
        )
          return false;
        previous ??= baseline;
        proposed = { ...scope, version: 2, key, archive, checkedAt: Date.now() };
      } else {
        const detached = parseManifests(manifests);
        if (!detached) return false;
        proposed = {
          ...scope,
          version: 1,
          key: ACTIVE_KEY,
          manifests: detached,
          checkedAt: Date.now(),
        };
      }
    }
    const saved = await runWithIndexedDbMutation(async (db) => {
      const tx = db.transaction([SYNC_CAPTURE_STORE, SYNC_CATALOG_CACHE_STORE], 'readwrite');
      try {
        const profile = matchingProfile(
          await tx.objectStore(SYNC_CAPTURE_STORE).get('profile'),
          spaceId,
          connectionGeneration
        );
        if (!profile || profile.createdAt !== profileCreatedAt) {
          await tx.done;
          return false;
        }
        const store = tx.objectStore(SYNC_CATALOG_CACHE_STORE);
        const current = previous ? scopedSnapshot(await store.get(ACTIVE_KEY), scope) : null;
        if ((previous && !unchanged(current, previous)) || (!proposed && !current)) {
          await tx.done;
          return false;
        }
        if (proposed?.version === 2 && key === DRAFT_KEY) {
          const draft = scopedSnapshot(await store.get(DRAFT_KEY), scope, DRAFT_KEY);
          if (draft?.version === 2 && isShorterDraft(draft.archive, proposed.archive)) {
            await tx.done;
            return false;
          }
        }
        if (proposed) {
          await store.put(proposed);
          if (key === ACTIVE_KEY) await store.delete(DRAFT_KEY);
        } else if (current) await store.put({ ...current, incomplete: true });
        await tx.done;
        return true;
      } catch (error) {
        try {
          tx.abort();
        } catch {
          /* The transaction can already be closed. */
        }
        await tx.done.catch(() => undefined);
        throw error;
      }
    });
    // A later reader can already see a concurrent replacement. Report only this commit.
    if (saved && proposed && onCommitted) onCommitted(fingerprint(proposed));
    return saved;
  } catch (error) {
    if (error instanceof InvalidNativeProfile) throw error;
    return false;
  }
}
