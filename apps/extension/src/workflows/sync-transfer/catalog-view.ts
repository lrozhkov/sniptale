import {
  FolderError,
  folderItemKey,
  type FolderCommand,
} from '../../features/media-hub/folders/model';
import type { FolderCatalogEvidence } from '../../composition/persistence/library-folders/binding';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { loadMaterializedCatalogSelections } from '../../composition/persistence/sync-capture/catalog-admission';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import { MAX_CATALOG_ROOTS } from '../../composition/persistence/sync-catalog/limits';
import { loadSyncCatalogCache } from '../../composition/persistence/sync-catalog/catalog-cache';
import type { SyncRemoteCatalogCard } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { checkedSyncCatalogManifest } from './catalog';
import { readCatalogHistory } from './catalog-history';
import { projectSyncCatalog, syncCatalogRootKey, type CatalogAttempt } from './catalog-graph';
import { hashSyncText } from './wire-record';
import { parsePortableSyncRoot } from './prepared-root';

/** Parse one scoped advisory native snapshot without network, credentials or original reads. */
export async function readCheckedPersistedSyncCatalog(
  onUnavailable?: (checkedAt?: number) => void
) {
  const connection = await loadSyncConnection();
  if (!connection) return null;
  const { spaceId, connectionGeneration, profileCreatedAt } = connection.binding;
  const cached = await loadSyncCatalogCache(spaceId, connectionGeneration);
  if (!cached || cached.missing || cached.damaged || cached.profileCreatedAt !== profileCreatedAt) {
    onUnavailable?.();
    return null;
  }
  const attempts: CatalogAttempt[] = [];
  const invalid: { key: string; code: 'invalid-manifest' }[] = [];
  const history = cached.manifests.some((item) => item.body !== undefined);
  if (!history)
    for (const item of cached.manifests) {
      try {
        const parsed = await checkedSyncCatalogManifest(item.text, item.manifestKey, spaceId);
        attempts.push({
          operationText: JSON.stringify(parsed.operation),
          operation: parsed.operation,
          recordKey: parsed.recordKey,
          attemptId: parsed.attemptId,
          objects: parsed.objects,
        });
      } catch {
        invalid.push({ key: item.manifestKey, code: 'invalid-manifest' });
      }
    }
  const graph = history
    ? await readCatalogHistory(spaceId, cached.manifests).catch(() => null)
    : projectSyncCatalog(spaceId, attempts);
  if (!graph || graph.roots.size > MAX_CATALOG_ROOTS) {
    onUnavailable?.();
    return null;
  }
  const incomplete = Boolean(
    cached.incomplete ||
    invalid.length ||
    graph.invalidOperations?.length ||
    graph.pending?.length ||
    graph.quarantined?.length
  );
  if (incomplete) onUnavailable?.(cached.checkedAt);
  return {
    ...graph,
    scope: { spaceId, connectionGeneration, profileCreatedAt },
    snapshotDigest: incomplete ? null : cached.snapshotDigest,
    incomplete,
    invalid,
    metadataBytes: cached.manifests.reduce(
      (total, item) => total + item.size + item.manifestKey.length,
      0
    ),
    pages: 0,
  };
}

/** Rebuild the full retirement requirement from checked storage, including hidden dependencies and Trash. */
export async function readLocalOnlyCatalog() {
  const catalog = await readCheckedPersistedSyncCatalog();
  if (!catalog?.snapshotDigest || catalog.incomplete) return null;
  const selections: SyncRemoteCatalogCard['selection'][] = [];
  const mediaOriginalDigests = new Map<string, string>();
  for (const root of catalog.roots.values()) {
    if (
      root.conflict ||
      root.blocked ||
      root.unavailableDependencies.length ||
      root.heads.length !== 1
    )
      return null;
    const operationId = root.heads[0]!;
    const head = catalog.operations.get(operationId);
    if (
      !head?.operationText ||
      head.operation.operationId !== operationId ||
      head.operation.spaceId !== catalog.scope.spaceId ||
      head.operation.rootKind !== root.rootKind ||
      head.operation.rootId !== root.rootId
    )
      return null;
    // An edit after a tombstone without an explicit restore is not a clean deletion.
    if (root.deleted) {
      if (head.operation.kind !== 'delete') return null;
      continue;
    }
    if (!head.operation.envelope) return null;
    if (root.rootKind === 'media') {
      const { metadata } = head.operation.envelope;
      if (!isRecord(metadata) || typeof metadata['originalObjectId'] !== 'string') return null;
      const original = head.operation.objects.find(
        (object) => object.objectId === metadata['originalObjectId']
      );
      if (!original) return null;
      mediaOriginalDigests.set(root.rootId, original.sha256);
    }
    selections.push({
      rootKind: root.rootKind,
      rootId: root.rootId,
      operationId,
      sourceDigest: hashSyncText(head.operationText),
    });
  }
  const { reviewedFolderCatalog } =
    await import('../../composition/persistence/library-folders/exchange');
  const snapshotDigest = await reviewedFolderCatalog(catalog.scope, catalog.snapshotDigest);
  if (!snapshotDigest) return null;
  return {
    scope: catalog.scope,
    snapshotDigest,
    selections,
    mediaOriginalDigests,
  };
}

/** A completed transfer can have a receipt even after the local head has changed. */
export async function isCurrentCatalogSelection(
  selection: SyncRemoteCatalogCard['selection'],
  options?: { allowPaused?: boolean }
) {
  const connection = await loadSyncConnection();
  if (
    !connection ||
    (connection.phase !== 'active' && !(options?.allowPaused && connection.phase === 'paused'))
  )
    return false;
  const matches = await loadMaterializedCatalogSelections({
    scope: connection.binding,
    selections: [selection],
    forOpening: true,
  });
  return matches.length === 1;
}

/** Return the existing bounded catalog in one pass; Gallery virtualizes display-only cards. */
export async function readPersistedSyncCatalogCards(
  onUnavailable?: (checkedAt?: number) => void
): Promise<SyncRemoteCatalogCard[]> {
  const catalog = await readCheckedPersistedSyncCatalog(onUnavailable);
  return catalog ? projectCatalogCards(catalog, onUnavailable) : [];
}

/** Project only the selected head for admission. The executor rechecks its digest before transfer. */
export async function readCurrentCatalogCard(selection: SyncRemoteCatalogCard['selection']) {
  const catalog = await readCheckedPersistedSyncCatalog();
  if (!catalog?.snapshotDigest || catalog.incomplete) return null;
  const key = syncCatalogRootKey(selection.rootKind, selection.rootId);
  const root = catalog.roots.get(key);
  if (
    !root ||
    root.deleted ||
    root.conflict ||
    root.blocked ||
    root.unavailableDependencies.length ||
    root.heads.length !== 1 ||
    root.heads[0] !== selection.operationId
  )
    return null;
  const [card] = await projectCatalogCards({ ...catalog, roots: new Map([[key, root]]) });
  if (
    !card ||
    card.scenarioExport ||
    card.unavailable ||
    card.selection.rootKind !== selection.rootKind ||
    card.selection.rootId !== selection.rootId ||
    card.selection.operationId !== selection.operationId ||
    card.selection.sourceDigest !== selection.sourceDigest
  )
    return null;
  return card;
}

async function projectCatalogCards(
  catalog: NonNullable<Awaited<ReturnType<typeof readCheckedPersistedSyncCatalog>>>,
  onUnavailable?: (checkedAt?: number) => void
): Promise<SyncRemoteCatalogCard[]> {
  const roots = [...catalog.roots.values()].sort((left, right) =>
    JSON.stringify([left.rootKind, left.rootId]).localeCompare(
      JSON.stringify([right.rootKind, right.rootId])
    )
  );
  const cards: SyncRemoteCatalogCard[] = [];
  for (const root of roots) {
    // A tombstone has no presentation data. Keep the competing file searchable.
    const head =
      (root.conflict && root.heads.find((id) => catalog.operations.get(id)?.operation.envelope)) ||
      root.heads[0];
    const operation = head ? catalog.operations.get(head) : undefined;
    if (!operation) continue;
    const selection = {
      rootKind: root.rootKind,
      rootId: root.rootId,
      operationId: operation.operation.operationId,
      sourceDigest: hashSyncText(operation.operationText),
    };
    const exports: SyncRemoteCatalogCard[] = [];
    let card: SyncRemoteCatalogCard = {
      source: 'remote',
      selection,
      label: root.rootId,
      tags: [],
      kind:
        root.rootKind === 'media'
          ? 'video'
          : root.rootKind === 'scenario-project'
            ? 'scenario'
            : root.rootKind,
      mimeType: null,
      size: 0,
      createdAt: 0,
      updatedAt: 0,
      conflict: root.conflict,
      unavailable:
        catalog.incomplete ||
        catalog.invalid.length > 0 ||
        root.blocked ||
        root.unavailableDependencies.length > 0,
      deleted: root.deleted,
    };
    if (operation.operation.envelope) {
      const parsed = await parsePortableSyncRoot(
        operation.operation.envelope,
        operation.operation.reviewSourceMediaId
      );
      const lifecycle =
        parsed.kind === 'video-review'
          ? parsed.metadata.videoReview?.workspace.project?.lifecycle
          : parsed.kind === 'video-project'
            ? parsed.entry.lifecycle
            : parsed.metadata.entry.lifecycle;
      // A conflict belongs in the active list until the user chooses the accepted head.
      if (lifecycle && !root.conflict) card.lifecycle = lifecycle;
      if (parsed.kind === 'video-project')
        card = {
          ...card,
          label: parsed.entry.project.name,
          kind: 'video-project',
          size: parsed.envelope.descriptor.totalBytes,
          createdAt: parsed.entry.createdAt,
          updatedAt: parsed.entry.updatedAt,
        };
      else if (parsed.kind === 'scenario-project') {
        if (
          parsed.metadata.entry.lifecycle?.storageClass === 'temporary' ||
          (isRecord(parsed.metadata.entry.project) &&
            parsed.metadata.entry.project['purpose'] === 'step-template')
        )
          continue;
        const project = parsed.metadata.entry.project;
        const tags =
          isRecord(project) && Array.isArray(project['tags'])
            ? project['tags'].filter((value): value is string => typeof value === 'string')
            : [];
        card = {
          ...card,
          tags,
          label: parsed.name,
          scenarioKind: isRecord(project) && project['tour'] ? 'tour' : 'guide',
          kind: 'scenario',
          size: parsed.envelope.descriptor.totalBytes,
          createdAt: parsed.metadata.entry.createdAt,
          updatedAt: parsed.metadata.entry.updatedAt,
        };
        const ids = new Set<string>();
        for (const entry of parsed.metadata.exports ?? []) {
          if (entry.projectId !== root.rootId || ids.has(entry.id))
            throw new FolderError('unavailable');
          ids.add(entry.id);
          const trashedAt = entry.trashState?.trashedAt;
          exports.push({
            ...card,
            scenarioExport: { id: entry.id, projectId: root.rootId, format: entry.format },
            label: entry.filename,
            mimeType:
              entry.format === 'html'
                ? 'text/html'
                : entry.format === 'pdf'
                  ? 'application/pdf'
                  : 'text/markdown',
            unavailable: card.unavailable || !entry.html,
            createdAt: entry.createdAt,
            updatedAt: entry.trashState?.updatedAt ?? entry.createdAt,
            size: entry.size,
            lifecycle: {
              storageClass: 'library',
              savedAt: entry.createdAt,
              updatedAt: entry.trashState?.updatedAt ?? entry.createdAt,
              ...(trashedAt === undefined || root.conflict ? {} : { trashedAt }),
            },
          });
        }
      } else {
        const entry = parsed.metadata.entry;
        const group = root.rootKind === 'media' && entry.recordingGroup;
        if (
          !root.conflict &&
          root.rootKind === 'media' &&
          parsed.metadata.savedIndependently === false
        )
          continue;
        card = {
          ...card,
          ...(group && group.role !== 'display' ? { auxiliaryRecording: true } : {}),
          ...(group ? { recordingGroup: group } : {}),
          ...(root.rootKind === 'media' ? { mediaKind: entry.kind } : {}),
          width: entry.width,
          height: entry.height,
          duration: entry.duration,
          sourceUrl: entry.sourceUrl,
          sourceTitle: entry.sourceTitle,
          originalFilename: entry.originalFilename,
          label: parsed.metadata.workspace?.document.displayName?.trim() || entry.filename,
          tags: [...entry.tags],
          kind:
            root.rootKind === 'image-project'
              ? 'image-project'
              : parsed.kind === 'video-review'
                ? 'video-review'
                : entry.kind === 'web-archive'
                  ? 'web-archive'
                  : entry.kind === 'audio' || entry.mimeType.startsWith('audio/')
                    ? 'audio'
                    : entry.kind === 'image' ||
                        entry.kind === 'screenshot' ||
                        entry.mimeType.startsWith('image/')
                      ? 'image'
                      : 'video',
          mimeType: entry.mimeType,
          size: entry.size,
          createdAt: parsed.metadata.workspace?.createdAt ?? entry.createdAt,
          updatedAt: parsed.metadata.workspace?.updatedAt ?? entry.updatedAt,
        };
      }
    }
    if (root.conflict) {
      const versions: NonNullable<SyncRemoteCatalogCard['versions']> = [];
      for (const id of root.heads) {
        const version = catalog.operations.get(id);
        if (!version) continue;
        let label = root.rootId;
        if (version.operation.envelope) {
          const portable = await parsePortableSyncRoot(
            version.operation.envelope,
            version.operation.reviewSourceMediaId
          );
          label =
            portable.kind === 'video-project'
              ? portable.entry.project.name
              : portable.kind === 'scenario-project'
                ? portable.name
                : portable.metadata.workspace?.document.displayName?.trim() ||
                  portable.metadata.entry.filename;
        }
        versions.push({
          selection: {
            rootKind: root.rootKind,
            rootId: root.rootId,
            operationId: id,
            sourceDigest: hashSyncText(version.operationText),
          },
          label,
          deleted: version.operation.kind === 'delete',
        });
      }
      card = { ...card, versions };
    }
    cards.push(card);
    for (const child of exports) cards.push(child);
  }
  const connection = await loadSyncConnection();
  if (
    !connection ||
    connection.binding.spaceId !== catalog.scope.spaceId ||
    connection.binding.connectionGeneration !== catalog.scope.connectionGeneration ||
    connection.binding.profileCreatedAt !== catalog.scope.profileCreatedAt
  ) {
    onUnavailable?.();
    return [];
  }
  const materialized = await loadMaterializedCatalogSelections({
    scope: connection.binding,
    selections: cards.filter((card) => !card.scenarioExport).map((card) => card.selection),
  });
  const proven = new Set(materialized.map((selection) => JSON.stringify(selection)));
  return cards.map((card) =>
    !card.conflict && proven.has(JSON.stringify(card.selection))
      ? { ...card, materialized: true }
      : card
  );
}

/** Verify the current portable version before the owner compares the native cache digest at commit. */
export async function applyCatalogFolderCommand(command: FolderCommand) {
  const { applyFolderCommand } =
    await import('../../composition/persistence/library-folders/commands');
  if (command.type !== 'place') return applyFolderCommand(command);
  const catalog = await readCheckedPersistedSyncCatalog();
  if (!catalog?.snapshotDigest || catalog.incomplete) {
    if (command.items.some((item) => item.remote)) throw new FolderError('stale');
    return applyFolderCommand(command);
  }
  const conflicts = new Set<string>();
  const selections = new Map<string, SyncRemoteCatalogCard['selection']>();
  const { folderMaterial } = await import('./folder-merge');
  const materials = new Map<string, NonNullable<ReturnType<typeof folderMaterial>>>();
  const evidence: FolderCatalogEvidence = {
    scope: catalog.scope,
    digest: catalog.snapshotDigest,
    selections,
    conflicts,
    materials,
  };
  for (const card of await projectCatalogCards(catalog)) {
    const { selection, scenarioExport } = card;
    const key = folderItemKey(
      scenarioExport
        ? { kind: 'scenario-export', id: scenarioExport.id, projectId: scenarioExport.projectId }
        : { kind: selection.rootKind, id: selection.rootId }
    );
    if (card.conflict || card.deleted) conflicts.add(key);
    else if (
      !card.unavailable &&
      card.lifecycle?.trashedAt === undefined &&
      card.lifecycle?.storageClass !== 'temporary'
    )
      selections.set(key, selection);
  }
  for (const item of command.items) {
    if (!item.remote) continue;
    const anchor = folderMaterial(catalog, item);
    if (!anchor) throw new FolderError('stale');
    materials.set(folderItemKey(item), anchor);
  }
  return applyFolderCommand(command, evidence);
}

/** A local author can also have an unloaded original after catalog maintenance. */
export async function hasActiveCatalogConnection(): Promise<boolean> {
  return (await loadSyncConnection())?.phase === 'active';
}
