import { parseMediaLibraryEntry } from '../../composition/persistence/media-library/read-guards';
import { recordingHistoryBinding } from '../../composition/persistence/recordings/history-snapshot-ref';
import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import { parsePortableScenarioProjectMetadata } from '../media-hub-backup/v6/root-codecs/projects';
import { parseScenarioAssetEntry } from '../../composition/persistence/scenario/read-guards';
import { hashSyncText, type parseSyncOperationText } from './wire-record';

type SyncOperation = Awaited<ReturnType<typeof parseSyncOperationText>>;

interface CompactCatalogOperation {
  operationSha256: string;
  objects: { objectId: string; size: number; filename: string; mimeType: string }[];
  mediaVersion?: string;
  scenarioChildren?: [id: string, version: string][];
}

/** Checked physical attempt. A compact ancestor retains its exact bytes only in body. */
export interface CatalogAttempt {
  operationText: string;
  operation: SyncOperation;
  recordKey: string;
  attemptId: string;
  objects: { objectId: string; remoteKey: string }[];
  compact?: CompactCatalogOperation;
  body?: Blob;
}

/** Physical alternatives belong to one exact logical operation. */
export interface CatalogOperation {
  operation: SyncOperation;
  operationText: string;
  attempts: CatalogAttempt[];
  compact?: CompactCatalogOperation;
}

/** Blocked roots retain inspectable metadata but cannot authorize native admission. */
interface CatalogRoot {
  rootKind: SyncOperation['rootKind'];
  rootId: string;
  heads: string[];
  deleted: boolean;
  conflict: boolean;
  blocked: boolean;
  unavailableDependencies: string[];
}

/** Ready causal state, plus identities that cannot authorize a current root. */
interface SyncCatalogGraph {
  operations: Map<string, CatalogOperation>;
  roots: Map<string, CatalogRoot>;
  quarantined: string[];
  pending: string[];
  invalidOperations: string[];
}

/** Root identities are tuples so delimiter characters cannot cause collisions. */
export function syncCatalogRootKey(rootKind: SyncOperation['rootKind'], rootId: string): string {
  return JSON.stringify([rootKind, rootId]);
}

function operationRootKey(operation: SyncOperation): string {
  return syncCatalogRootKey(operation.rootKind, operation.rootId);
}

function consistentAttempts(first: CatalogAttempt, group: CatalogAttempt[]) {
  if (group.length === 1) return true;
  // Full records still require identical canonical text. Compare mixed records by the verified
  // logical digest and the complete dependency and object projection, never by the empty text.
  let summary: string | undefined;
  let header: string | undefined;
  for (const attempt of group) {
    if (!attempt.compact) {
      if (attempt.operationText !== first.operationText) return false;
      continue;
    }
    summary ??= JSON.stringify(first.compact ?? summarizeCatalogOperation(first));
    header ??= JSON.stringify({ ...first.operation, envelope: null });
    if (JSON.stringify(attempt.compact) !== summary || JSON.stringify(attempt.operation) !== header)
      return false;
  }
  return true;
}

function collectOperations(attempts: readonly CatalogAttempt[]) {
  const groups = new Map<string, CatalogAttempt[]>();
  for (const attempt of attempts) {
    const id = attempt.operation.operationId;
    const group = groups.get(id) ?? [];
    group.push(attempt);
    groups.set(id, group);
  }
  const unique = new Map<string, CatalogOperation>();
  const quarantined: string[] = [];
  for (const id of [...groups.keys()].sort()) {
    const group = groups.get(id)!;
    const first = group.find((attempt) => !attempt.compact) ?? group[0]!;
    if (!consistentAttempts(first, group)) {
      quarantined.push(id);
      continue;
    }
    const physical = new Map(group.map((attempt) => [attempt.recordKey, attempt]));
    unique.set(id, {
      operation: first.operation,
      operationText: first.operationText,
      ...(first.compact ? { compact: first.compact } : {}),
      attempts: [...physical.keys()].sort().map((key) => {
        const row = physical.get(key)!;
        return {
          recordKey: row.recordKey,
          attemptId: row.attemptId,
          objects: row.objects,
          operation: first.operation,
          operationText: first.operationText,
          ...(first.compact ? { compact: first.compact } : {}),
          ...(first.compact && row.body ? { body: row.body } : {}),
        };
      }),
    });
  }
  return { unique, quarantined };
}

function causalOperations(spaceId: string, unique: Map<string, CatalogOperation>) {
  const invalid = new Set<string>();
  const remainingParents = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const [id, entry] of unique) {
    const operation = entry.operation;
    if (
      operation.spaceId !== spaceId ||
      operation.parents.some((parentId) => {
        const parent = unique.get(parentId)?.operation;
        return (
          parent &&
          (parent.spaceId !== spaceId || operationRootKey(parent) !== operationRootKey(operation))
        );
      })
    )
      invalid.add(id);
    remainingParents.set(id, operation.parents.length);
    for (const parentId of operation.parents) {
      const list = children.get(parentId) ?? [];
      list.push(id);
      children.set(parentId, list);
    }
  }
  const queue = [...unique.keys()].filter(
    (id) => !invalid.has(id) && remainingParents.get(id) === 0
  );
  const ready = new Map<string, CatalogOperation>();
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!;
    ready.set(id, unique.get(id)!);
    for (const child of children.get(id) ?? []) {
      const count = remainingParents.get(child)! - 1;
      remainingParents.set(child, count);
      if (count === 0 && !invalid.has(child)) queue.push(child);
    }
  }
  return {
    operations: new Map(
      [...ready].sort(([left], [right]) => (left < right ? -1 : left === right ? 0 : 1))
    ),
    pending: [...unique.keys()].filter((id) => !ready.has(id) && !invalid.has(id)).sort(),
    invalidOperations: [...invalid].sort(),
  };
}

function relatedOperations(start: string, links: Map<string, string[]>): Set<string> {
  const queue = [start];
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    queue.push(...(links.get(current) ?? []));
  }
  return visited;
}

function hasUnresolvedDeletion(
  ids: readonly string[],
  heads: readonly string[],
  operations: Map<string, CatalogOperation>
): boolean {
  const tombstones = ids.filter((id) => operations.get(id)!.operation.kind === 'delete');
  if (!tombstones.length) return false;
  // A single chain has no concurrent tombstones. Only the last explicit delete
  // or restore matters. A merge still needs the branch-aware check below.
  if (heads.length === 1 && ids.every((id) => operations.get(id)!.operation.parents.length <= 1)) {
    let current = heads[0];
    while (current !== undefined) {
      const operation = operations.get(current)!.operation;
      if (operation.kind === 'delete') return true;
      if (operation.kind === 'restore') return false;
      current = operation.parents[0];
    }
    return false;
  }
  const restores = ids.filter((id) => operations.get(id)!.operation.kind === 'restore');
  const unresolved = new Set(tombstones);
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const id of ids) {
    const parentIds = operations.get(id)!.operation.parents;
    parents.set(id, parentIds);
    for (const parent of parentIds) {
      const list = children.get(parent) ?? [];
      list.push(id);
      children.set(parent, list);
    }
  }
  let changed = true;
  while (changed && unresolved.size > 0) {
    changed = false;
    for (const restore of restores) {
      const ancestors = relatedOperations(restore, parents);
      const descendants = relatedOperations(restore, children);
      // Later deletes remain active. Concurrent unresolved deletes prevent restoration.
      if ([...unresolved].some((id) => !ancestors.has(id) && !descendants.has(id))) continue;
      for (const id of unresolved) {
        if (ancestors.has(id)) {
          unresolved.delete(id);
          changed = true;
        }
      }
      if (unresolved.size === 0) break;
    }
  }
  return unresolved.size > 0;
}

function immutableImageVersion(
  operation: SyncOperation,
  metadata: ReturnType<typeof parsePortableMediaMetadata>,
  entry: NonNullable<ReturnType<typeof parseMediaLibraryEntry>>
): string | null {
  if (
    entry.id !== operation.rootId ||
    entry.lifecycle?.storageClass !== 'library' ||
    (entry.kind !== 'image' && entry.kind !== 'screenshot') ||
    !entry.mimeType.startsWith('image/') ||
    metadata.linkedSourceMediaId !== undefined
  )
    return null;
  const { source } = entry;
  let child;
  if (source.kind === 'project-asset') {
    const asset = metadata.projectAsset;
    if (
      !asset ||
      asset.originMediaId !== undefined ||
      asset.id !== source.projectAssetId ||
      entry.id !== `project-asset:${asset.id}` ||
      asset.size !== entry.size ||
      asset.mimeType !== entry.mimeType
    )
      return null;
    child = { id: asset.id, createdAt: asset.createdAt };
  } else if (source.kind !== 'screenshot' && source.kind !== 'stored-asset') {
    return null;
  }
  const object = operation.envelope?.objects.find(
    (item) => item.objectId === metadata.originalObjectId
  );
  const digest = operation.objects.find((item) => item.objectId === metadata.originalObjectId);
  if (
    !object ||
    !digest ||
    object.size !== entry.size ||
    object.mimeType !== entry.mimeType.split(';', 1)[0]!.trim().toLowerCase()
  )
    return null;
  return JSON.stringify({
    id: entry.id,
    kind: entry.kind,
    sourceKind: source.kind,
    createdAt: entry.createdAt,
    mimeType: entry.mimeType,
    size: entry.size,
    width: entry.width,
    height: entry.height,
    duration: entry.duration,
    child,
    sha256: digest.sha256,
  });
}

function immutableRecordingStreams(
  operation: SyncOperation,
  metadata: ReturnType<typeof parsePortableMediaMetadata>
) {
  const ids = new Set([metadata.originalObjectId]);
  const streams = [];
  for (const attachment of [
    metadata.recording?.cursorAttachment,
    metadata.recording?.eventsAttachment,
  ]) {
    if (!attachment) continue;
    const { objectId, recordingId, descriptor } = attachment;
    const object = operation.envelope?.objects.find((item) => item.objectId === objectId);
    const digest = operation.objects.find((item) => item.objectId === objectId);
    if (
      ids.has(objectId) ||
      object?.mimeType !== 'application/octet-stream' ||
      object.size !== descriptor.totalBytes + 4 * descriptor.totalBlocks ||
      digest?.sha256 !== descriptor.streamSha256
    )
      return null;
    ids.add(objectId);
    streams.push(recordingHistoryBinding(recordingId, descriptor, attachment));
  }
  if (operation.envelope?.objects.length !== ids.size || operation.objects.length !== ids.size)
    return null;
  return streams;
}

function originalMediaOwner(
  entry: NonNullable<ReturnType<typeof parseMediaLibraryEntry>>,
  metadata: ReturnType<typeof parsePortableMediaMetadata>
) {
  const { source } = entry;
  switch (source.kind) {
    case 'recording': {
      const recording = metadata.recording?.entry;
      return recording &&
        source.recordingId === recording.id &&
        entry.id === `recording:${recording.id}`
        ? recording
        : null;
    }
    case 'project-asset': {
      const asset = metadata.projectAsset;
      return asset &&
        !asset.originMediaId &&
        entry.id === `project-asset:${asset.id}` &&
        source.projectAssetId === asset.id
        ? asset
        : null;
    }
    case 'project-export': {
      const exported = metadata.projectExport;
      if (
        !exported ||
        entry.kind !== 'export' ||
        entry.id !== `export:${exported.id}` ||
        source.exportId !== exported.id ||
        source.projectId !== exported.projectId ||
        entry.recordingGroup ||
        JSON.stringify(entry.recordingMetadata) !== JSON.stringify(exported.recordingMetadata)
      )
        return null;
      return { ...exported, mimeType: exported.mimeType ?? 'video/webm' };
    }
    case 'stored-asset':
      return (entry.kind === 'video' || entry.kind === 'audio') &&
        !entry.recordingMetadata &&
        !entry.recordingGroup
        ? entry
        : null;
    case 'screenshot':
    case 'web-snapshot':
      return null;
  }
}

function immutableMediaVersion(operation: SyncOperation): string | null {
  if (operation.rootKind !== 'media' || operation.kind === 'delete' || !operation.envelope)
    return null;
  try {
    const metadata = parsePortableMediaMetadata(operation.envelope.metadata, {
      allowLibraryRelationships: operation.version === 4,
    });
    const entry = parseMediaLibraryEntry(
      metadata.entry.source?.kind === 'stored-asset'
        ? { ...metadata.entry, source: { kind: 'stored-asset', assetId: 'portable' } }
        : metadata.entry
    );
    if (
      entry &&
      (entry.kind === 'image' || entry.kind === 'screenshot') &&
      (entry.source.kind === 'screenshot' ||
        entry.source.kind === 'stored-asset' ||
        entry.source.kind === 'project-asset')
    )
      return immutableImageVersion(operation, metadata, entry);
    const recording = metadata.recording?.entry;
    const owner = entry && originalMediaOwner(entry, metadata);
    if (
      !entry ||
      entry.blob ||
      !owner ||
      entry.id !== operation.rootId ||
      entry.workspaceRevision !== 0 ||
      entry.imageContentState === 'edited' ||
      entry.lifecycle?.storageClass !== 'library' ||
      Object.keys(metadata).some(
        (key) =>
          ![
            'entry',
            'projectAsset',
            'projectExport',
            'recording',
            'originalObjectId',
            'savedIndependently',
          ].includes(key)
      )
    )
      return null;
    const object = operation.envelope.objects.find(
      (item) => item.objectId === metadata.originalObjectId
    );
    const digest = operation.objects.find((item) => item.objectId === metadata.originalObjectId);
    const streams = immutableRecordingStreams(operation, metadata);
    if (
      !object ||
      !digest ||
      streams === null ||
      object.size !== entry.size ||
      object.mimeType !== entry.mimeType.split(';', 1)[0]!.trim().toLowerCase() ||
      owner.size !== entry.size ||
      owner.mimeType !== entry.mimeType
    )
      return null;
    const {
      filename: _filename,
      originalFilename: _originalFilename,
      tags: _tags,
      lifecycle: _lifecycle,
      sourceTitle: _sourceTitle,
      sourceUrl: _sourceUrl,
      sourceFavicon: _sourceFavicon,
      updatedAt: _updatedAt,
      recordingMetadata: _recordingMetadata,
      recordingGroup: _recordingGroup,
      ...immutable
    } = entry;
    return JSON.stringify({
      entry: recording
        ? immutable
        : {
            ...immutable,
            source: entry.source.kind === 'stored-asset' ? { kind: 'stored-asset' } : entry.source,
            ...(entry.recordingMetadata ? { recordingMetadata: entry.recordingMetadata } : {}),
            ...(entry.recordingGroup ? { recordingGroup: entry.recordingGroup } : {}),
          },
      asset: {
        id: owner.id,
        createdAt: owner.createdAt,
        mimeType: owner.mimeType,
        size: owner.size,
        ...(recording?.mediaMetadata ? { mediaMetadata: recording.mediaMetadata } : {}),
      },
      object: { sha256: digest.sha256, size: object.size, mimeType: object.mimeType },
      ...(streams.length ? { streams } : {}),
    });
  } catch {
    return null;
  }
}

function mediaDigest(operation: SyncOperation): string | null {
  const identity = immutableMediaVersion(operation);
  return identity === null ? null : hashSyncText(identity);
}

function mediaVersion(entry: CatalogOperation) {
  return entry.compact ? (entry.compact.mediaVersion ?? null) : mediaDigest(entry.operation);
}

/** Checked causal media heads can advance only while the original and its native lifetime remain unchanged. */
export function resolveSyncMediaDependency(
  operations: ReadonlyMap<string, CatalogOperation>,
  mediaId: string,
  requiredBasis: readonly string[],
  admittedBasis: readonly string[]
): boolean {
  if (requiredBasis.length !== 1 || admittedBasis.length !== 1) return false;
  const requiredId = requiredBasis[0]!;
  const admittedId = admittedBasis[0]!;
  const requiredEntry = operations.get(requiredId);
  if (!requiredEntry) return false;
  const required = requiredEntry.operation;
  const admitted = operations.get(admittedId)?.operation;
  if (
    !admitted ||
    required.rootKind !== 'media' ||
    admitted.rootKind !== 'media' ||
    required.rootId !== mediaId ||
    admitted.rootId !== mediaId ||
    required.spaceId !== admitted.spaceId ||
    required.kind === 'delete' ||
    admitted.kind === 'delete'
  )
    return false;
  if (requiredId === admittedId) return true;
  const version = mediaVersion(requiredEntry);
  if (version === null) return false;
  return compatibleDependencyAncestry(
    operations,
    admittedId,
    requiredId,
    (entry) =>
      entry.operation.rootKind === 'media' &&
      entry.operation.rootId === mediaId &&
      entry.operation.spaceId === required.spaceId &&
      mediaVersion(entry) === version,
    false
  );
}

function scenarioChildVersions(
  operation: SyncOperation
): CompactCatalogOperation['scenarioChildren'] {
  if (
    operation.rootKind !== 'scenario-project' ||
    operation.kind === 'delete' ||
    !operation.envelope
  )
    return undefined;
  try {
    const metadata = parsePortableScenarioProjectMetadata(operation.envelope.metadata);
    if (metadata.entry.id !== operation.rootId) return undefined;
    const objects = new Map(operation.envelope.objects.map((item) => [item.objectId, item]));
    const hashes = new Map(operation.objects.map((item) => [item.objectId, item.sha256]));
    const children: [string, string][] = [];
    for (const child of metadata.assets) {
      const entry = parseScenarioAssetEntry({ ...child.entry, assetId: 'portable' });
      const object = objects.get(child.objectId);
      const sha256 = hashes.get(child.objectId);
      if (
        !entry ||
        entry.projectId !== operation.rootId ||
        !object ||
        !sha256 ||
        entry.size !== object.size ||
        entry.mimeType.split(';', 1)[0]!.trim().toLowerCase() !== object.mimeType
      )
        continue;
      const {
        assetId: _physicalAssetId,
        galleryAssetId: _galleryAssetId,
        borrowedMediaId: _borrowedMediaId,
        ...identity
      } = entry;
      const version = JSON.stringify({
        entry: identity,
        object: { sha256, size: object.size, mimeType: object.mimeType },
      });
      children.push([entry.id, hashSyncText(version)]);
    }
    return children;
  } catch {
    return undefined;
  }
}

/** Project only graph comparison facts and the copy descriptors of a checked operation. */
export function summarizeCatalogOperation(
  attempt: CatalogAttempt,
  operationSha256 = hashSyncText(attempt.operationText)
): CompactCatalogOperation {
  const { operation } = attempt;
  const mediaVersion = mediaDigest(operation);
  const scenarioChildren = scenarioChildVersions(operation);
  return {
    operationSha256,
    objects: (operation.envelope?.objects ?? []).map(({ objectId, size, filename, mimeType }) => ({
      objectId,
      size,
      filename,
      mimeType,
    })),
    ...(mediaVersion ? { mediaVersion } : {}),
    ...(scenarioChildren ? { scenarioChildren } : {}),
  };
}

function immutableScenarioChildren(
  entry: CatalogOperation,
  rootId: string,
  childIds: readonly string[]
): string | null {
  const { operation, compact } = entry;
  if (
    operation.rootKind !== 'scenario-project' ||
    operation.rootId !== rootId ||
    operation.kind === 'delete'
  )
    return null;
  const versions = compact ? compact.scenarioChildren : scenarioChildVersions(operation);
  if (!versions) return null;
  const byId = new Map(versions);
  if (!childIds.every((id) => byId.has(id))) return null;
  return JSON.stringify(childIds.map((id) => byId.get(id)));
}

/** A causal Scenario successor is compatible only while every required child's identity and bytes remain unchanged. */
export function resolveSyncScenarioDependency(
  operations: ReadonlyMap<string, CatalogOperation>,
  rootId: string,
  childIds: readonly string[],
  requiredBasis: readonly string[],
  admittedBasis: readonly string[]
): boolean {
  if (
    requiredBasis.length !== 1 ||
    admittedBasis.length !== 1 ||
    new Set(childIds).size !== childIds.length
  )
    return false;
  const requiredId = requiredBasis[0]!;
  const required = operations.get(requiredId);
  if (!required) return false;
  const version = immutableScenarioChildren(required, rootId, childIds);
  if (version === null) return false;
  return compatibleDependencyAncestry(
    operations,
    admittedBasis[0]!,
    requiredId,
    (entry) =>
      entry.operation.spaceId === required.operation.spaceId &&
      immutableScenarioChildren(entry, rootId, childIds) === version,
    true
  );
}

/** Check every causal branch against one immutable dependency identity. */
function compatibleDependencyAncestry(
  operations: ReadonlyMap<string, CatalogOperation>,
  admittedId: string,
  requiredId: string,
  compatible: (entry: CatalogOperation) => boolean,
  refuseUnrelatedRoot: boolean
): boolean {
  const pending = [admittedId];
  const visited = new Set<string>();
  let reachesRequired = false;
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const entry = operations.get(id);
    if (!entry || !compatible(entry)) return false;
    const { operation } = entry;
    if (id === requiredId) reachesRequired = true;
    else {
      if (refuseUnrelatedRoot && operation.parents.length === 0) return false;
      pending.push(...operation.parents);
    }
  }
  return reachesRequired;
}

function fillRootState(roots: Map<string, CatalogRoot>, operations: Map<string, CatalogOperation>) {
  const rootOperations = new Map<string, string[]>();
  const superseded = new Set<string>();
  for (const [id, entry] of operations) {
    const key = operationRootKey(entry.operation);
    const ids = rootOperations.get(key) ?? [];
    ids.push(id);
    rootOperations.set(key, ids);
    for (const parent of entry.operation.parents) superseded.add(parent);
  }
  for (const [key, ids] of rootOperations) {
    const root = roots.get(key)!;
    root.heads = ids.filter((id) => !superseded.has(id)).sort();
    root.conflict = root.heads.length > 1;
    root.deleted = hasUnresolvedDeletion(ids, root.heads, operations);
  }
  for (const root of roots.values()) {
    const unavailable = new Set<string>();
    for (const head of root.heads) {
      for (const dependency of operations.get(head)!.operation.dependencies) {
        const media = roots.get(syncCatalogRootKey('media', dependency.mediaId));
        if (
          !media ||
          media.blocked ||
          media.deleted ||
          media.conflict ||
          !resolveSyncMediaDependency(operations, dependency.mediaId, dependency.basis, media.heads)
        )
          unavailable.add(dependency.mediaId);
      }
      for (const dependency of operations.get(head)!.operation.rootDependencies ?? []) {
        const scenario = roots.get(syncCatalogRootKey(dependency.rootKind, dependency.rootId));
        if (
          !scenario ||
          scenario.blocked ||
          scenario.deleted ||
          scenario.conflict ||
          scenario.unavailableDependencies.length > 0 ||
          !resolveSyncScenarioDependency(
            operations,
            dependency.rootId,
            dependency.childIds,
            dependency.basis,
            scenario.heads
          )
        )
          unavailable.add(`scenario-project:${dependency.rootId}`);
      }
    }
    root.unavailableDependencies = [...unavailable].sort();
  }
}

/** Project checked records without I/O. Incomplete history blocks only its known roots. */
export function projectSyncCatalog(
  spaceId: string,
  attempts: readonly CatalogAttempt[]
): SyncCatalogGraph {
  const { unique, quarantined } = collectOperations(attempts);
  const causal = causalOperations(spaceId, unique);
  const unavailable = new Set([...quarantined, ...causal.pending, ...causal.invalidOperations]);
  const roots = new Map<string, CatalogRoot>();
  for (const attempt of attempts) {
    const operation = attempt.operation;
    if (operation.spaceId !== spaceId) continue;
    const key = operationRootKey(operation);
    const root = roots.get(key) ?? {
      rootKind: operation.rootKind,
      rootId: operation.rootId,
      heads: [],
      deleted: false,
      conflict: false,
      blocked: false,
      unavailableDependencies: [],
    };
    root.blocked ||= unavailable.has(operation.operationId);
    roots.set(key, root);
  }
  const sortedRoots = new Map(
    [...roots].sort(([left], [right]) => (left < right ? -1 : left === right ? 0 : 1))
  );
  fillRootState(sortedRoots, causal.operations);
  return { ...causal, roots: sortedRoots, quarantined };
}
