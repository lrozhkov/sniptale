import type { SyncCacheRepairResult, SyncCacheRepairTarget } from '../../contracts/sync-cache';
import type {
  NativeEditingRoot,
  NativeRepairSelection,
} from '../../composition/persistence/assets/editing-resources';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import {
  sameSyncConnectionIdentity,
  type SyncConnectionBinding,
  type SyncConnectionIdentity,
} from '../../composition/persistence/remote-connection/model';
import { loadMaterializedCatalogSelections } from '../../composition/persistence/sync-capture/catalog-admission';
import { MAX_CATALOG_HISTORY_ENTRIES } from '../../composition/persistence/sync-catalog/limits';
import { digestBackupObject } from '../media-hub-backup/v6/shared-objects';
import { SyncCatalogError, type scanSyncCatalog } from './catalog';
import { assertCatalogAppend } from './catalog-history';
import { syncCatalogRootKey, type CatalogOperation } from './catalog-graph';
import { readNativeRepairSources } from './native-cache';
import { createSyncDownloadAllowance, type SyncDownloadAllowance } from './native-residency';
import { parsePortableSyncRoot } from './prepared-root';
import { verifyRemoteObject, writeVerifiedRemoteFile } from './remote-object-integrity';
import type { SyncRemoteStore } from './remote-store';
import {
  assignPhysicalCopy,
  checkedPhysicalBindings,
  createPhysicalCopyVerifier,
  type PhysicalFileCopies,
} from './physical-copies';
import { createSyncAttempt, hashSyncText } from './wire-record';

type Catalog = Awaited<ReturnType<typeof scanSyncCatalog>>;
type PhysicalAttempt = Awaited<ReturnType<typeof createSyncAttempt>>;
interface RepairInput extends SyncCacheRepairTarget {
  root: NativeEditingRoot;
  binding: SyncConnectionBinding;
  authorization: SyncConnectionIdentity;
  remote: SyncRemoteStore;
  catalog: Catalog;
  refreshCatalog(): Promise<Catalog>;
  assertCurrent(verifyWorkspace?: boolean): Promise<void>;
  signal: AbortSignal;
  downloadAllowance?: SyncDownloadAllowance;
}

function requireCurrent(value: unknown): asserts value {
  if (!value)
    throw Object.assign(new Error('Sync selection changed.'), { code: 'selection-changed' });
}

function selectedHead(catalog: Catalog, args: RepairInput) {
  const { root, binding, operationId } = args;
  const current = catalog.roots.get(syncCatalogRootKey(root.rootKind, root.rootId));
  const selected = catalog.operations.get(operationId);
  requireCurrent(
    !catalog.invalid.length &&
      !catalog.invalidOperations.length &&
      !catalog.pending.length &&
      !catalog.quarantined.length &&
      current &&
      !current.blocked &&
      !current.deleted &&
      !current.conflict &&
      !current.unavailableDependencies.length &&
      current.heads.length === 1 &&
      current.heads[0] === operationId &&
      selected &&
      selected.operation.operationId === operationId &&
      selected.operation.spaceId === binding.spaceId &&
      selected.operation.rootKind === root.rootKind &&
      selected.operation.rootId === root.rootId &&
      selected.operation.kind !== 'delete' &&
      selected.operation.envelope &&
      selected.attempts.length > 0 &&
      JSON.stringify(selected.operation) === selected.operationText
  );
  return selected;
}

async function admit(args: RepairInput, sourceDigest: string, verifyWorkspace = false) {
  args.signal.throwIfAborted();
  requireCurrent(sameSyncConnectionIdentity(args.expected, args.authorization));
  await args.assertCurrent(verifyWorkspace);
  // Both incoming receipts and outgoing publications bind the logical digest and generation.
  const matches = await loadMaterializedCatalogSelections({
    scope: args.binding,
    selections: [{ ...args.root, operationId: args.operationId, sourceDigest }],
    forOpening: true,
  });
  args.signal.throwIfAborted();
  requireCurrent(matches.length === 1);
}

function inventory(selected: CatalogOperation) {
  const hashes = new Map(selected.operation.objects.map((item) => [item.objectId, item.sha256]));
  const objects = selected.compact?.objects ?? selected.operation.envelope?.objects;
  requireCurrent(objects);
  return objects.map((item) => {
    const sha256 = hashes.get(item.objectId);
    requireCurrent(sha256);
    return { ...item, sha256 };
  });
}
type ObjectDescriptor = ReturnType<typeof inventory>[number];

function referenceKey(item: ObjectDescriptor): string {
  return JSON.stringify([item.filename, item.mimeType, item.size, item.sha256]);
}

async function selectCopies(
  args: RepairInput,
  selected: CatalogOperation,
  objects: ObjectDescriptor[],
  allowance: SyncDownloadAllowance
) {
  const check = createPhysicalCopyVerifier(args.remote, args.signal, allowance);
  const choices = objects.map((item) => ({ ...item, keys: new Set<string>() }));
  for (const attempt of selected.attempts) {
    args.signal.throwIfAborted();
    const bindings = await checkedPhysicalBindings(selected, attempt);
    let complete = true;
    for (const [index, item] of choices.entries()) {
      const key = bindings[index]!.remoteKey;
      item.keys.add(key);
      // Once a gap is proven, defer the remaining reads until a binding needs them.
      if (complete && !(await check(item, key))) complete = false;
    }
    if (complete) return null;
  }

  const owners = new Map<string, PhysicalFileCopies>();
  const wanted = new Map<string, PhysicalFileCopies[]>();
  for (const item of choices) {
    if (await assignPhysicalCopy(item, owners, check, args.signal)) continue;
    const key = referenceKey(item);
    const group = wanted.get(key) ?? [];
    group.push(item);
    wanted.set(key, group);
  }
  // A later edit may reference a damaged key. Reuse checked historical bytes only
  // from the same root and with the exact filename, MIME type, size and digest.
  for (const entry of args.catalog.operations.values()) {
    if (owners.size === objects.length) break;
    const { operation } = entry;
    if (
      operation.operationId === args.operationId ||
      operation.spaceId !== args.binding.spaceId ||
      operation.rootKind !== args.root.rootKind ||
      operation.rootId !== args.root.rootId ||
      operation.kind === 'delete' ||
      (!operation.envelope && !entry.compact)
    )
      continue;
    if (!entry.compact) requireCurrent(JSON.stringify(operation) === entry.operationText);
    const previous = inventory(entry);
    for (const attempt of entry.attempts) {
      if (owners.size === objects.length) break;
      args.signal.throwIfAborted();
      let bindings: PhysicalAttempt['objects'] | undefined;
      for (const [index, candidate] of previous.entries()) {
        const group = wanted.get(referenceKey(candidate));
        const item = group?.at(-1);
        if (!item) continue;
        bindings ??= await checkedPhysicalBindings(entry, attempt);
        const key = bindings[index]!.remoteKey;
        if (item.keys.has(key) || !(await check(item, key))) continue;
        item.keys.add(key);
        if (await assignPhysicalCopy(item, owners, check, args.signal)) group?.pop();
      }
    }
  }
  return new Map([...owners].map(([key, item]) => [item.objectId, key]));
}

/** Bind only missing logical objects to roles persisted separately on a receiving device. */
async function repairSelection(
  selected: CatalogOperation,
  missing: ObjectDescriptor[]
): Promise<NativeRepairSelection> {
  const { envelope, reviewSourceMediaId, rootKind, rootId } = selected.operation;
  const parsed = await parsePortableSyncRoot(envelope, reviewSourceMediaId);
  const kind =
    parsed.kind === 'image'
      ? parsed.metadata.linkedSourceMediaId
        ? 'image-project'
        : 'media'
      : parsed.kind;
  requireCurrent(kind === rootKind && parsed.metadata.entry.id === rootId);
  const wanted = new Set(missing.map((item) => item.objectId));
  const thumbnails = new Map<string, string>();
  const thumbnail = (assetId: string, value?: { objectId: string }) => {
    if (value && wanted.has(value.objectId)) thumbnails.set(assetId, value.objectId);
  };
  const selection: NativeRepairSelection = { thumbnails };
  if (parsed.kind === 'media' || parsed.kind === 'video-review') {
    if (parsed.kind === 'video-review') thumbnail(rootId, parsed.metadata.thumbnail);
    const cursor = parsed.metadata.recording?.cursorAttachment?.objectId;
    const events = parsed.metadata.recording?.eventsAttachment?.objectId;
    if ((cursor && wanted.has(cursor)) || (events && wanted.has(events))) {
      selection.recording = {
        mediaId: parsed.kind === 'video-review' ? parsed.sourceMediaId : rootId,
        ...(cursor && wanted.has(cursor) ? { cursor } : {}),
        ...(events && wanted.has(events) ? { events } : {}),
      };
    }
    return selection;
  }
  if (parsed.kind === 'video-project') {
    thumbnail(`video-project:${rootId}`, parsed.metadata.thumbnail);
    for (const item of parsed.metadata.projectExports)
      thumbnail(`export:${item.entry.id}`, item.thumbnail);
  }
  if (parsed.kind === 'scenario-project') {
    thumbnail(`scenario:${rootId}`, parsed.metadata.thumbnail);
    for (const item of parsed.metadata.exportThumbnails)
      thumbnail(`scenario-export:${item.exportId}`, item.thumbnail);
    const historyId = parsed.metadata.historyObjectId;
    if (historyId && wanted.has(historyId)) {
      selection.scenarioHistory = historyId;
      const { id, workspaceRevision, lifecycle, lastAcceptedActionId } = parsed.metadata.entry;
      selection.scenarioHistoryEntry = {
        id,
        workspaceRevision,
        ...(lifecycle ? { lifecycle } : {}),
        ...(lastAcceptedActionId ? { lastAcceptedActionId } : {}),
      };
    }
  }
  const { presentation } = parsed.metadata;
  const aggregateKind = parsed.kind === 'scenario-project' ? 'scenario' : parsed.kind;
  if (
    presentation?.entry.aggregateKind === aggregateKind &&
    presentation.entry.aggregateId === rootId
  ) {
    if (aggregateKind === 'scenario')
      selection.scenarioPresentationRevision = presentation.entry.presentationRevision;
    if (wanted.has(presentation.thumbnailObjectId))
      selection.presentationThumbnail = presentation.thumbnailObjectId;
    if (presentation.previewObjectId && wanted.has(presentation.previewObjectId))
      selection.presentationPreview = presentation.previewObjectId;
  }
  return selection;
}

async function checkedSources(
  args: RepairInput,
  selected: CatalogOperation,
  sourceDigest: string,
  missing: ObjectDescriptor[]
) {
  const sources = new Map<string, Blob>();
  if (!missing.length) return sources;
  const sizes = new Set(missing.map((item) => item.size));
  const selection = await repairSelection(selected, missing);
  for await (const source of readNativeRepairSources({
    root: args.root,
    binding: args.binding,
    operationId: args.operationId,
    sourceDigest,
    sizes,
    selection,
    signal: args.signal,
  })) {
    const { blob } = source;
    const mime = source.mimeType.split(';', 1)[0]!.trim().toLowerCase();
    const matches = missing.filter(
      (item) =>
        (source.objectId === undefined || item.objectId === source.objectId) &&
        !sources.has(item.objectId) &&
        item.size === blob.size &&
        item.mimeType === mime
    );
    if (!matches.length) continue;
    const digest = await digestBackupObject(
      { size: blob.size, pipeTo: (sink) => blob.stream().pipeTo(sink, { signal: args.signal }) },
      args.signal
    );
    for (const item of matches) if (digest === item.sha256) sources.set(item.objectId, blob);
    if (sources.size === missing.length) break;
  }
  return sources;
}

async function checkCapacity(catalog: Catalog, attempt: PhysicalAttempt) {
  let count = 0;
  for (const entry of catalog.operations.values()) count += entry.attempts.length;
  if (count >= MAX_CATALOG_HISTORY_ENTRIES) throw new SyncCatalogError('metadata-limit');
  await assertCatalogAppend(catalog, attempt);
}

async function uploadFiles(
  args: RepairInput,
  selected: CatalogOperation,
  sourceDigest: string,
  retained: Map<string, string>,
  uploads: Map<string, Blob>,
  allowance: SyncDownloadAllowance
) {
  const fresh = await createSyncAttempt(selected.operationText, crypto.randomUUID());
  const hashes = new Map(selected.operation.objects.map((item) => [item.objectId, item.sha256]));
  const source = (objectId: string, size: number) => ({
    repair: true as const,
    operationId: selected.operation.operationId,
    preparedSha256: sourceDigest,
    objectId,
    size,
    sha256: hashes.get(objectId)!,
  });
  if (args.remote.resumeUploadKey) {
    for (const binding of fresh.objects) {
      const blob = uploads.get(binding.objectId);
      if (!blob) continue;
      binding.remoteKey = await args.remote.resumeUploadKey(
        binding.remoteKey,
        source(binding.objectId, blob.size),
        args.signal
      );
    }
  }
  const attempt = await createSyncAttempt(
    selected.operationText,
    fresh.attemptId,
    fresh.objects.map(({ objectId, remoteKey }) => ({
      objectId,
      remoteKey: retained.get(objectId) ?? remoteKey,
    }))
  );
  const manifest = new Blob([attempt.recordText], { type: 'application/json' });
  await checkCapacity(args.catalog, attempt);
  for (const blob of uploads.values()) allowance.reserveObject(blob.size);
  allowance.reserveObject(manifest.size);
  await admit(args, sourceDigest, true);
  for (const { objectId, remoteKey } of attempt.objects) {
    const blob = uploads.get(objectId);
    if (!blob) continue;
    await admit(args, sourceDigest);
    await writeVerifiedRemoteFile(
      args.remote,
      remoteKey,
      blob,
      args.signal,
      source(objectId, blob.size),
      () => admit(args, sourceDigest)
    );
  }
  return { attempt, manifest };
}

async function publish(
  args: RepairInput,
  selected: CatalogOperation,
  sourceDigest: string,
  { attempt, manifest }: Awaited<ReturnType<typeof uploadFiles>>
) {
  args.signal.throwIfAborted();
  const current = await args.refreshCatalog();
  const head = selectedHead(current, args);
  requireCurrent(
    head.operationText === selected.operationText &&
      head.attempts.length === selected.attempts.length &&
      head.attempts.every((item, index) => item.recordKey === selected.attempts[index]!.recordKey)
  );
  await checkCapacity(current, attempt);
  await admit(args, sourceDigest, true);
  await args.remote.write(attempt.recordKey, manifest, args.signal);
  args.signal.throwIfAborted();
  await verifyRemoteObject(
    args.remote,
    attempt.recordKey,
    manifest.size,
    attempt.recordSha256,
    args.signal
  );
  const published = selectedHead(await args.refreshCatalog(), args);
  requireCurrent(
    published.operationText === selected.operationText &&
      published.attempts.some((item) => item.recordKey === attempt.recordKey)
  );
  return attempt.objects.filter(
    (item, index) => item.remoteKey !== selected.attempts[0]!.objects[index]!.remoteKey
  ).length;
}

/** Explicit single-root maintenance preserves every logical receipt, local byte and prior key. */
export async function repairNativeEditingRoot(input: RepairInput): Promise<SyncCacheRepairResult> {
  const args = {
    ...input,
    ...structuredClone({
      root: input.root,
      binding: input.binding,
      authorization: input.authorization,
      expected: input.expected,
    }),
  };
  const selected = structuredClone(selectedHead(args.catalog, args));
  const sourceDigest = hashSyncText(selected.operationText);
  await admit(args, sourceDigest);
  const objects = inventory(selected);
  const allowance = args.downloadAllowance ?? createSyncDownloadAllowance();
  const retained = await selectCopies(args, selected, objects, allowance);
  const result: SyncCacheRepairResult = {
    checked: objects.length,
    restored: 0,
    unavailable: 0,
    firstUnavailable: null,
  };
  if (retained) {
    const ready = await runWithAssetResourceRead(async () => {
      await admit(args, sourceDigest);
      const missing = objects.filter((item) => !retained.has(item.objectId));
      const uploads = await checkedSources(args, selected, sourceDigest, missing);
      for (const [index, item] of objects.entries()) {
        if (retained.has(item.objectId) || uploads.has(item.objectId)) continue;
        result.firstUnavailable ??= index + 1;
        result.unavailable++;
      }
      if (result.unavailable) return;
      return uploadFiles(args, selected, sourceDigest, retained, uploads, allowance);
    });
    // Let catalog refresh acquire its own mutation permit after the local source lease ends.
    if (ready) result.restored = await publish(args, selected, sourceDigest, ready);
  }
  await admit(args, sourceDigest);
  return result;
}
