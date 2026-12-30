import type { RampFormat } from '../../../../features/video/review/speed-ramp-storage';
import { decodePortableImageHistory, projectImageHistoryMetadata } from './image-history';
import { MAX_EXPANDED_ROOT_METADATA_BYTES } from '../contracts';
import { PAGE_PACKAGE_ARCHIVE_MIME_TYPE } from '@sniptale/runtime-contracts/page-package';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { EDITOR_HISTORY_LIMITS } from '../../../../features/editor-history/policy';
import { portableVideoProjectHistoryPointers } from './video-project-history';
import type { ArchiveReader } from '../../../../composition/archive-transfer';
import { assertSafeScenarioAssetStorageMetadata } from '../../../../composition/persistence/scenario/projects/guards';
import { parseBoundedJson } from '../codec';
import type { MediaHubBackupRootEnvelope, MediaHubBackupSharedObject } from '../contracts';
import { parseEffectBundleMetadata } from './effect-bundle';
import { decodePortableEditorDocument, type PortableEditorDocument } from './editor-document';
import {
  parsePortableMediaMetadata,
  type PortableAggregatePresentation,
  type ArchiveMediaMetadata,
} from './media';
import {
  parsePortableScenarioProjectMetadata,
  parsePortableVideoProjectMetadata,
  decodePortableScenarioHistoryBody,
  MAX_PORTABLE_SCENARIO_HISTORY_BYTES,
  type PortableScenarioProjectMetadata,
  type PortableVideoProjectMetadata,
} from './projects';

function createRoleInventory(
  envelope: MediaHubBackupRootEnvelope,
  sharedObjects: readonly MediaHubBackupSharedObject[]
) {
  const objects = new Map(envelope.objects.map((object) => [object.objectId, object]));
  const shared = new Map(sharedObjects.map((object) => [object.path, object]));
  const required = new Set<string>();
  const nativeMimeTypes = new Map<string, string>();
  const pointer = (id: string) => {
    const object = objects.get(id);
    if (!object) throw new Error('Media backup typed resource is missing.');
    required.add(id);
    return object;
  };
  const body = (id: string, mime: unknown, size: unknown, digest?: unknown) => {
    const object = pointer(id);
    if (
      typeof mime !== 'string' ||
      typeof size !== 'number' ||
      object.mimeType.toLowerCase() !== mime.split(';', 1)[0]!.trim().toLowerCase() ||
      object.size !== size
    )
      throw new Error('Media backup typed resource size or MIME does not match.');
    const previous = nativeMimeTypes.get(id);
    if (previous !== undefined && previous !== mime)
      throw new Error('Media backup native MIME declarations conflict.');
    nativeMimeTypes.set(id, mime);
    if (digest !== undefined) {
      if (
        typeof digest !== 'string' ||
        !/^[a-f0-9]{64}$/.test(digest) ||
        (shared.get(object.path)?.sha256 !== undefined &&
          shared.get(object.path)?.sha256 !== digest)
      )
        throw new Error('Media backup typed resource digest does not match.');
    }
    return object;
  };
  const presentation = (value: PortableAggregatePresentation | undefined) => {
    if (!value) return;
    pointer(value.thumbnailObjectId);
    if (value.previewObjectId !== undefined) pointer(value.previewObjectId);
  };
  const document = (value: PortableEditorDocument) => {
    decodePortableEditorDocument({
      document: value,
      assetsByObjectId: new Map(
        envelope.objects.map((object) => [object.objectId, `archive:${object.objectId}`])
      ),
    });
    for (const asset of value.assets) pointer(asset.objectId);
  };
  return { required, nativeMimeTypes, pointer, body, presentation, document };
}
type RoleInventory = ReturnType<typeof createRoleInventory>;

async function collectMediaRoles(
  metadata: ArchiveMediaMetadata,
  { body, pointer, document, presentation, nativeMimeTypes }: RoleInventory,
  reader: ArchiveReader | null
) {
  body(metadata.originalObjectId, metadata.entry.mimeType, metadata.entry.size);
  for (const source of metadata.reviewSources ?? [])
    body(source.originalObjectId, source.entry.mimeType, source.entry.size);
  for (const attachment of [
    metadata.recording?.cursorAttachment,
    metadata.recording?.eventsAttachment,
  ])
    if (attachment)
      body(
        attachment.objectId,
        'application/octet-stream',
        attachment.descriptor.totalBytes + attachment.descriptor.totalBlocks * 4,
        attachment.descriptor.streamSha256
      );
  for (const asset of metadata.reviewAssets ?? [])
    body(asset.objectId, asset.entry.mimeType, asset.entry.size);
  if (metadata.thumbnail) pointer(metadata.thumbnail.objectId);
  if (metadata.workspace) document(metadata.workspace.document);
  const history = metadata.workspace?.history;
  if (history) {
    const jsonIds = new Set<string>();
    const references = new Map<string, string>();
    const resources = [
      ...history.snapshots.map(({ objectId }) => ({ objectId, mime: 'application/json' })),
      ...history.values.map((unit) => ({
        objectId: unit.objectId,
        mime:
          unit.kind === 'json'
            ? 'application/json'
            : unit.dataUrl.header.split(';', 1)[0]!.toLowerCase(),
      })),
    ];
    let metadataBytes = 0;
    for (const { objectId, mime } of resources) {
      const object = pointer(objectId);
      if (object.mimeType.toLowerCase() !== mime)
        throw new Error('Image history resource MIME does not match.');
      body(objectId, nativeMimeTypes.get(objectId) ?? mime, object.size);
      references.set(objectId, objectId);
      if (mime === 'application/json' && !jsonIds.has(objectId)) {
        jsonIds.add(objectId);
        metadataBytes += object.size;
        if (
          object.size >
            (history.version === 2 ? MAX_EXPANDED_ROOT_METADATA_BYTES : 64 * 1024 * 1024) ||
          metadataBytes > MAX_EXPANDED_ROOT_METADATA_BYTES
        )
          throw new Error('Image history exceeds the archive metadata budget.');
      }
    }
    if (reader) {
      const native = decodePortableImageHistory({ history, assetsByObjectId: references });
      const projected = await projectImageHistoryMetadata({
        history: native,
        readJson: async (id) => {
          const object = pointer(id);
          const entry = reader.entry(object.path);
          if (!entry || entry.size !== object.size)
            throw new Error('Image history resource size does not match.');
          return entry.text(object.size);
        },
        projectSnapshot: (snapshot) => snapshot,
      });
      if (projected.values.length !== history.values.length)
        throw new Error('Image history contains unused resources.');
    }
  }
  presentation(metadata.presentation);
  if (metadata.webSnapshot) {
    const web = metadata.webSnapshot;
    body(web.packageObjectId, PAGE_PACKAGE_ARCHIVE_MIME_TYPE, web.entry.size);
    body(web.screenshotObjectId, web.entry.screenshotMimeType, web.entry.screenshotSize);
  }
}

async function collectScenarioRoles(
  metadata: PortableScenarioProjectMetadata,
  { body, pointer, document, presentation }: RoleInventory,
  reader: ArchiveReader | null
) {
  for (const asset of metadata.assets) {
    const object = body(asset.objectId, asset.entry.mimeType, asset.entry.size);
    assertSafeScenarioAssetStorageMetadata(object.size, object.mimeType);
  }
  for (const item of metadata.exports)
    if (item.html) body(item.html.objectId, 'text/html', item.size);
  for (const item of metadata.exportThumbnails) pointer(item.thumbnail.objectId);
  for (const item of metadata.stepDocuments) document(item.document);
  if (metadata.thumbnail) pointer(metadata.thumbnail.objectId);
  presentation(metadata.presentation);
  if (metadata.historyObjectId !== undefined) {
    const object = pointer(metadata.historyObjectId);
    if (object.mimeType !== 'application/json' || object.size > MAX_PORTABLE_SCENARIO_HISTORY_BYTES)
      throw new Error('Media backup saved history exceeds its metadata profile.');
    if (reader === null) return;
    const entry = reader.entry(object.path);
    if (!entry) throw new Error('Media backup saved history is missing.');
    decodePortableScenarioHistoryBody(
      parseBoundedJson(
        await entry.text(MAX_PORTABLE_SCENARIO_HISTORY_BYTES),
        MAX_PORTABLE_SCENARIO_HISTORY_BYTES
      ),
      metadata.entry.id,
      metadata.entry.project
    );
  }
}

function collectVideoRoles(
  metadata: PortableVideoProjectMetadata,
  { body, pointer, presentation }: RoleInventory
) {
  for (const asset of metadata.projectAssets)
    body(asset.objectId, asset.entry.mimeType, asset.entry.size);
  for (const item of metadata.projectExports) {
    body(item.objectId, item.entry.mimeType ?? 'video/webm', item.entry.size);
    if (item.thumbnail) pointer(item.thumbnail.objectId);
  }
  if (metadata.thumbnail) pointer(metadata.thumbnail.objectId);
  let historyBytes = 0;
  for (const { objectId } of metadata.history
    ? portableVideoProjectHistoryPointers(metadata.history)
    : []) {
    const object = pointer(objectId);
    historyBytes += object.size;
    if (object.mimeType !== 'application/json' || historyBytes > EDITOR_HISTORY_LIMITS.maxBytes)
      throw new Error('Media backup video history exceeds its metadata profile.');
    body(objectId, 'application/json', object.size);
  }
  presentation(metadata.presentation);
  if (metadata.entry.project.effectSnapshots !== undefined) {
    if (!Array.isArray(metadata.entry.project.effectSnapshots))
      throw new Error('Media backup effect resource inventory is invalid.');
    for (const snapshot of metadata.entry.project.effectSnapshots) {
      if (!isRecord(snapshot) || !Array.isArray(snapshot.assets))
        throw new Error('Media backup effect resource inventory is invalid.');
      for (const asset of snapshot.assets) {
        if (
          !isRecord(asset) ||
          typeof asset['objectId'] !== 'string' ||
          typeof asset['sha256'] !== 'string'
        )
          throw new Error('Media backup effect resource is invalid.');
        body(asset['objectId'], asset['mimeType'], asset['byteLength'], asset['sha256']);
      }
    }
  }
}

/** Typed roles bind the exact inventory. A null reader defers history bytes to verified preparation. */
async function collectTypedInventory(
  envelope: MediaHubBackupRootEnvelope,
  reader: ArchiveReader | null,
  sharedObjects: readonly MediaHubBackupSharedObject[],
  reviewReader?: RampFormat
) {
  const inventory = createRoleInventory(envelope, sharedObjects);
  const descriptor = envelope.descriptor;
  if (descriptor.rootKind === 'media' && descriptor.mediaSubtype === 'effect-bundle') {
    const metadata = parseEffectBundleMetadata(envelope.metadata);
    if (metadata.kind === 'animation') {
      for (const source of metadata.entry.documents)
        inventory.body(source.objectId, 'application/json', source.byteLength, source.sha256);
    } else {
      inventory.body(
        metadata.entry.sourceObjectId,
        'application/json',
        metadata.entry.retainedByteLength,
        metadata.entry.sourceSha256
      );
    }
  } else if (descriptor.rootKind === 'media') {
    await collectMediaRoles(
      parsePortableMediaMetadata(envelope.metadata, {
        allowLibraryRelationships: true,
        reader: reviewReader,
      }),
      inventory,
      reader
    );
  } else if (descriptor.rootKind === 'scenario-project') {
    await collectScenarioRoles(
      parsePortableScenarioProjectMetadata(envelope.metadata),
      inventory,
      reader
    );
  } else {
    collectVideoRoles(parsePortableVideoProjectMetadata(envelope.metadata), inventory);
  }
  if (inventory.required.size !== envelope.objects.length)
    throw new Error('Media backup typed resource inventory contains unused objects.');
  return inventory;
}

/** Validates typed roles and the exact inventory without changing authored metadata. */
export async function assertArchiveRootObjectInventory(
  envelope: MediaHubBackupRootEnvelope,
  reader: ArchiveReader | null,
  sharedObjects: readonly MediaHubBackupSharedObject[],
  reviewReader?: RampFormat
): Promise<void> {
  await collectTypedInventory(envelope, reader, sharedObjects, reviewReader);
}

/** Restores full native MIME declarations for newly staged refs from admitted typed roles. */
export async function collectArchiveNativeMimeTypes(
  envelope: MediaHubBackupRootEnvelope,
  reviewReader?: RampFormat
): Promise<ReadonlyMap<string, string>> {
  const inventory = await collectTypedInventory(structuredClone(envelope), null, [], reviewReader);
  return inventory.nativeMimeTypes;
}
