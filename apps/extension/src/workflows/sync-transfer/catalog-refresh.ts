import {
  loadSyncCatalogCache,
  loadSyncCatalogDraft,
  saveSyncCatalogDraft,
  markSyncCatalogIncomplete,
  replaceSyncCatalogCache,
} from '../../composition/persistence/sync-catalog/catalog-cache';
import { checkedSyncCatalogManifest, scanSyncCatalogSnapshot, SyncCatalogError } from './catalog';
import type { SyncRemoteStore } from './remote-store';
import { catalogRowText } from './catalog-history';

async function lostManifest(
  previous: NonNullable<Awaited<ReturnType<typeof loadSyncCatalogCache>>>,
  result: Awaited<ReturnType<typeof scanSyncCatalogSnapshot>>,
  spaceId: string
) {
  const keys = new Set(result.manifests.map((row) => row.manifestKey));
  for (const row of previous.manifests) {
    if (keys.has(row.manifestKey)) continue;
    // A corrupt cache entry cannot veto a checked remote snapshot.
    try {
      await checkedSyncCatalogManifest(await catalogRowText(row), row.manifestKey, spaceId);
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Refresh through a full listing, with advisory raw-manifest reuse for the selected profile.
 * Normal hits assume immutable keys: a same-key, same-size external rewrite needs bypassCache
 * to be observed. Cache reuse supplies no integrity, publication or source-release authority.
 */
export async function refreshPersistedSyncCatalog(
  remote: SyncRemoteStore,
  spaceId: string,
  connectionGeneration: number,
  signal: AbortSignal,
  options: { bypassCache?: boolean; bindFolders?: boolean } = {}
) {
  const bypassCache = options.bypassCache === true;
  signal.throwIfAborted();
  const cached = await loadSyncCatalogCache(spaceId, connectionGeneration).catch(() => null);
  signal.throwIfAborted();
  const markIncomplete = async () => {
    if (cached && !signal.aborted)
      await markSyncCatalogIncomplete(spaceId, connectionGeneration, cached).catch(() => false);
  };
  try {
    const reusable = bypassCache || cached?.incomplete ? [] : (cached?.manifests ?? []);
    const known = reusable.length ? new Set(reusable.map((row) => row.manifestKey)) : null;
    let result = await scanSyncCatalogSnapshot(
      remote,
      spaceId,
      signal,
      reusable,
      cached
        ? {
            ...(!bypassCache
              ? {
                  resume: () =>
                    loadSyncCatalogDraft(
                      spaceId,
                      connectionGeneration,
                      cached.profileCreatedAt
                    ).catch(() => []),
                }
              : {}),
            async checkpoint(rows) {
              signal.throwIfAborted();
              if (known && rows.every((row) => known.has(row.manifestKey))) return;
              await saveSyncCatalogDraft(
                spaceId,
                connectionGeneration,
                cached.profileCreatedAt,
                rows,
                cached
              ).catch(() => false);
              signal.throwIfAborted();
            },
          }
        : {}
    );
    if (cached?.damaged) {
      // A checked index still proves which immutable records must be present even
      // when a part body is unreadable. Without the index, verify the listing twice.
      const expected = cached.damagedKeys ?? result.manifests.map((row) => row.manifestKey);
      const initial = new Set(result.manifests.map((row) => row.manifestKey));
      if (!cached.damagedKeys || expected.some((key) => !initial.has(key))) {
        result = await scanSyncCatalogSnapshot(remote, spaceId, signal);
        const confirmed = new Set(result.manifests.map((row) => row.manifestKey));
        if (
          !confirmed.size ||
          expected.some((key) => !confirmed.has(key)) ||
          [...initial].some((key) => !confirmed.has(key))
        )
          throw new SyncCatalogError('unavailable');
      }
    }
    // This protocol only appends immutable records. Recheck a shrinking listing independently.
    if (cached && !result.catalog.invalid.length && (await lostManifest(cached, result, spaceId))) {
      const initial = result.manifests;
      result = await scanSyncCatalogSnapshot(remote, spaceId, signal);
      const confirmed = new Set(result.manifests.map((row) => row.manifestKey));
      if (
        initial.some((row) => !confirmed.has(row.manifestKey)) ||
        (await lostManifest(cached, result, spaceId))
      )
        throw new SyncCatalogError('unavailable');
    }
    signal.throwIfAborted();
    const { catalog, manifests } = result;
    if (
      catalog.invalid.length ||
      catalog.invalidOperations.length ||
      catalog.quarantined.length ||
      catalog.pending.length
    ) {
      await markIncomplete();
      signal.throwIfAborted();
      return { ...catalog, cacheUpdated: false };
    }
    const publish = async (baseline: NonNullable<typeof cached>, rows: typeof manifests) => {
      let snapshotDigest: string | undefined;
      const capture = (digest: string) => {
        snapshotDigest = digest;
      };
      const cacheUpdated = await replaceSyncCatalogCache(
        spaceId,
        connectionGeneration,
        baseline.profileCreatedAt,
        rows,
        baseline,
        ...(bypassCache || options.bindFolders ? ([capture] as const) : [])
      ).catch(() => false);
      return { cacheUpdated, ...(cacheUpdated && snapshotDigest ? { snapshotDigest } : {}) };
    };
    const published = cached ? await publish(cached, manifests) : { cacheUpdated: false };
    if (!published.cacheUpdated && cached) {
      // A late response can lose a race to another complete snapshot. Only a new
      // listing covering that snapshot can replace it. Do not combine two listings.
      const current = await loadSyncCatalogCache(spaceId, connectionGeneration).catch(() => null);
      signal.throwIfAborted();
      if (
        current &&
        !current.missing &&
        !current.incomplete &&
        current.profileCreatedAt === cached.profileCreatedAt &&
        (current.checkedAt !== cached.checkedAt ||
          current.manifests.length !== cached.manifests.length ||
          current.snapshotDigest !== cached.snapshotDigest)
      ) {
        const checked = await scanSyncCatalogSnapshot(remote, spaceId, signal);
        signal.throwIfAborted();
        const graph = checked.catalog;
        if (
          !graph.invalid.length &&
          !graph.invalidOperations.length &&
          !graph.quarantined.length &&
          !graph.pending.length &&
          !(await lostManifest(current, checked, spaceId)) &&
          !(await lostManifest({ ...current, manifests }, checked, spaceId))
        ) {
          signal.throwIfAborted();
          const saved = await publish(current, checked.manifests);
          signal.throwIfAborted();
          return { ...graph, ...saved };
        }
      } else await markIncomplete();
    }
    signal.throwIfAborted();
    return { ...catalog, ...published };
  } catch (error) {
    await markIncomplete();
    throw error;
  }
}
