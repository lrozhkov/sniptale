import {
  matchesSequenceMedia,
  retainedSequenceSources,
} from '../review-workspaces/sequence-sources';
import { isSha256Digest } from '@sniptale/platform/security/digest';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import {
  VIDEO_PROJECT_HISTORY_OWNER_KIND,
  type PersistedVideoProjectHistory,
  videoProjectHistoryAssetBindings,
  videoProjectHistoryChangeRefs,
} from '../projects/history-contracts';
import { imageWorkspaceAssetBindings } from '../image-workspaces/assets';
import type { IDBPTransaction } from 'idb';
import type { AssetRef } from './contracts';
import { parseAssetOwner, parseAssetRef } from './guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import * as stores from '../infrastructure/indexed-db/core.stores';
import { parseMediaLibraryEntry, parseMediaThumbnailEntry } from '../media-library/read-guards';
import { parseAggregatePresentationEntry } from '../aggregate-presentations/parser';
import type { EditableAggregateKind } from '../aggregate-presentations/contracts';
import type { MediaLibraryEntry } from '../media-library/contracts';
import { parseImageWorkspaceEntry } from '../image-workspaces/parser';
import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
  withProjectExportMimeType,
  parseVideoProjectEntry,
} from '../projects/read-guards';
import {
  parseScenarioAssetEntry,
  parseScenarioExportEntry,
  parseScenarioProjectEntry,
} from '../scenario/read-guards';
import { parseScenarioStepEditorDocumentEntry } from '../scenario/editor-documents/index.guards';
import { readScenarioStorage } from '../scenario/storage';
import type { ScenarioProjectEntry } from '../scenario/contracts';
import { collectScenarioResourceReferences } from '../scenario/resource-references';
import { freezeMediaInTransaction } from '../sync-capture/freeze';
import { collectCapturedProjectRecordingIds } from '../sync-capture/project-snapshot';
import { collectReviewAssetReferences } from '../review-workspaces/asset-refs';
import { isSequenceWorkspace } from '../review-workspaces/contracts';
import {
  readWorkspaceStorage,
  inspectStoredWorkspace,
  type WorkspaceStorageRead,
} from '../review-workspaces/storage';
import { parseRetainedVideoWorkspaceDraft } from '../review-workspaces/parser';
import { VideoWorkspaceError } from '../review-workspaces/store';
import { sameReviewVideoContainer } from '../../../features/video/review/validation';

/** All stores read directly or by the native metadata collectors. The caller owns the transaction. */
export const NATIVE_EDITING_RESOURCE_STORES = [
  stores.ASSET_REFS_STORE,
  stores.ASSET_OWNERS_STORE,
  stores.MEDIA_LIBRARY_STORE,
  stores.IMAGE_WORKSPACES_STORE,
  stores.PROJECT_ASSETS_STORE,
  stores.PROJECT_EXPORTS_STORE,
  stores.VIDEO_PROJECTS_STORE,
  stores.STORE_NAME,
  stores.RECORDING_TELEMETRY_STORE,
  stores.WEB_SNAPSHOTS_STORE,
  stores.VIDEO_WORKSPACES_STORE,
  stores.VIDEO_WORKSPACE_DRAFTS_STORE,
  stores.VIDEO_WORKSPACE_HISTORY_STORE,
  stores.THUMBNAILS_STORE,
  stores.AGGREGATE_PRESENTATIONS_STORE,
  stores.SCENARIO_PROJECTS_STORE,
  stores.SCENARIO_PROJECT_HISTORY_STORE,
  stores.SCENARIO_PROJECT_UNITS_STORE,
  stores.SCENARIO_ASSETS_STORE,
  stores.SCENARIO_EXPORTS_STORE,
  stores.SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
] as const;

type ReadTransaction = IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>;
interface NativeEditingResources {
  refs: AssetRef[];
  inlineMediaIds: string[];
  repairImages?: Map<string, Blob>;
  repairAttachments?: Map<string, AssetRef>;
  repairScenario?: ScenarioProjectEntry;
}
/** Object IDs are only result keys. Every lookup follows ownership from the local root. */
export interface NativeRepairSelection {
  thumbnails: ReadonlyMap<string, string>;
  presentationThumbnail?: string;
  presentationPreview?: string;
  scenarioPresentationRevision?: number;
  scenarioHistory?: string;
  scenarioHistoryEntry?: Pick<
    ScenarioProjectEntry,
    'id' | 'workspaceRevision' | 'lifecycle' | 'lastAcceptedActionId'
  >;
  recording?: { mediaId: string; cursor?: string; events?: string };
}
export interface NativeEditingRoot {
  rootKind: 'media' | 'image-project' | 'video-review' | 'video-project' | 'scenario-project';
  rootId: string;
}

function requireResource(condition: unknown): asserts condition {
  if (!condition) throw new Error('Native editing resources are unavailable.');
}

function admitVideoWorkspace(stored: WorkspaceStorageRead | null, id: string) {
  if (!stored) throw new VideoWorkspaceError('invalid');
  const { workspace, document, failure } = inspectStoredWorkspace(stored);
  if (!workspace || !document) throw new VideoWorkspaceError('invalid', failure ?? undefined);
  if (workspace.aggregateId !== id) {
    throw new VideoWorkspaceError('invalid', {
      check: 'workspace-identity',
      reason: 'invalid',
    });
  }
  return workspace;
}

/** Project native dependencies for the requested operation without reading original bytes. */
export async function collectNativeEditingResources(
  tx: ReadTransaction,
  root: NativeEditingRoot,
  purpose: 'editing' | 'backup' | 'cache' | 'original' = 'editing',
  repair?: NativeRepairSelection
): Promise<NativeEditingResources> {
  if (repair) requireResource(purpose === 'backup');
  const projection = new EditingResourceProjection(tx, purpose === 'original', repair);
  if (purpose === 'original') {
    requireResource(root.rootKind === 'media');
    await projection.media(root.rootId);
    const original = projection.result();
    requireResource(original.inlineMediaIds.length + original.refs.length === 1);
    return original;
  }
  switch (root.rootKind) {
    case 'media': {
      const media = await projection.media(root.rootId);
      if (repair && (media.kind === 'image' || media.kind === 'screenshot'))
        await projection.presentation('image', media.id, media.workspaceRevision);
      break;
    }
    case 'image-project':
      await projection.imageProject(root.rootId);
      break;
    case 'video-review':
      await projection.review(root.rootId);
      break;
    case 'video-project':
      await projection.project(root.rootId, purpose === 'backup');
      break;
    case 'scenario-project':
      await projection.scenario(root.rootId);
      break;
  }
  if (purpose !== 'editing') await projection.archiveArtifacts(root);
  return projection.result();
}

class EditingResourceProjection {
  private readonly refs = new Map<string, AssetRef>();
  private readonly inline = new Set<string>();
  private readonly mediaIds = new Set<string>();
  private readonly assetIds = new Set<string>();
  private readonly reviewIds = new Set<string>();
  private readonly mediaOriginals = new Map<string, AssetRef>();
  private readonly repairImages = new Map<string, Blob>();
  private readonly repairAttachments = new Map<string, AssetRef>();
  private repairScenario?: ScenarioProjectEntry;

  constructor(
    private readonly tx: ReadTransaction,
    private readonly originalOnly: boolean,
    private readonly repair?: NativeRepairSelection
  ) {}

  result(): NativeEditingResources {
    return {
      refs: [...this.refs.values()],
      inlineMediaIds: [...this.inline],
      ...(this.repairImages.size ? { repairImages: this.repairImages } : {}),
      ...(this.repairAttachments.size ? { repairAttachments: this.repairAttachments } : {}),
      ...(this.repairScenario ? { repairScenario: this.repairScenario } : {}),
    };
  }

  private addRef(ref: AssetRef): void {
    const previous = this.refs.get(ref.assetId);
    requireResource(!previous || JSON.stringify(previous) === JSON.stringify(ref));
    this.refs.set(ref.assetId, ref);
  }

  private async ref(assetId: string, binding?: { size: number; mimeType: string }) {
    const ref = parseAssetRef(await this.tx.objectStore(stores.ASSET_REFS_STORE).get(assetId));
    requireResource(ref && ref.assetId === assetId);
    requireResource(!binding || (ref.size === binding.size && ref.mimeType === binding.mimeType));
    this.addRef(ref);
    return ref;
  }

  private async owner(kind: string, id: string, role: string, assetId: string) {
    const owner = parseAssetOwner(
      await this.tx.objectStore(stores.ASSET_OWNERS_STORE).get([kind, id, role])
    );
    requireResource(
      owner &&
        owner.ownerKind === kind &&
        owner.ownerId === id &&
        owner.role === role &&
        owner.assetId === assetId
    );
  }

  async media(id: string): Promise<MediaLibraryEntry> {
    const media = parseMediaLibraryEntry(
      await this.tx.objectStore(stores.MEDIA_LIBRARY_STORE).get(id)
    );
    requireResource(media && media.id === id);
    if (this.mediaIds.has(id)) return media;
    this.mediaIds.add(id);
    if (media.kind === 'image' || media.kind === 'screenshot') {
      await this.image(media);
      return media;
    }
    if (media.source.kind === 'project-asset') {
      requireResource(media.id === `project-asset:${media.source.projectAssetId}`);
      const asset = await this.asset(media.source.projectAssetId);
      requireResource(
        asset.size === media.size && asset.mimeType === media.mimeType && media.blob === undefined
      );
      const ref = await this.ref(asset.assetId, media);
      this.mediaOriginals.set(id, ref);
      await this.optionalReview(id, ref);
      return media;
    }
    const ref = await this.mediaOriginal(media);
    this.mediaOriginals.set(id, ref);
    await this.optionalReview(id, ref);
    return media;
  }

  private async mediaOriginal(media: MediaLibraryEntry): Promise<AssetRef> {
    const attachments = this.repair?.recording;
    if (media.source.kind !== 'recording' || attachments?.mediaId === media.id) {
      const rows = await freezeMediaInTransaction(this.tx, media.id, {
        allowIndependentReview: true,
      });
      this.addRef(rows.ref);
      if (!this.originalOnly && 'screenshotRef' in rows) this.addRef(rows.screenshotRef);
      // The capture owner verifies each immutable snapshot against its recording, role and ref.
      if (attachments && 'recording' in rows) {
        const cursor = rows.telemetry?.cursorTrajectorySnapshot;
        const events = rows.telemetry?.recordingEventsSnapshot;
        if (attachments.cursor && cursor)
          this.repairAttachments.set(attachments.cursor, cursor.ref);
        if (attachments.events && events)
          this.repairAttachments.set(attachments.events, events.ref);
      }
      return rows.ref;
    }
    // Local byte availability does not depend on the sync capture telemetry budget.
    const recording = parseRecordingEntry(
      await this.tx.objectStore(stores.STORE_NAME).get(media.source.recordingId)
    );
    requireResource(
      recording &&
        recording.id === media.source.recordingId &&
        media.id === `recording:${recording.id}` &&
        media.blob === undefined &&
        media.workspaceRevision === 0 &&
        media.imageContentState !== 'edited' &&
        (media.kind === 'recording' || media.kind === 'video' || media.kind === 'audio') &&
        recording.size === media.size &&
        recording.mimeType === media.mimeType &&
        JSON.stringify(recording.recordingGroup) === JSON.stringify(media.recordingGroup) &&
        JSON.stringify(recording.recordingMetadata) === JSON.stringify(media.recordingMetadata)
    );
    await this.owner('recording', recording.id, 'body', recording.assetId);
    return this.ref(recording.assetId, recording);
  }

  private async image(media: MediaLibraryEntry) {
    if (media.source.kind === 'screenshot') {
      requireResource(
        !media.blob ||
          (media.blob.size === media.size &&
            (!media.blob.type || media.blob.type === media.mimeType))
      );
      this.inline.add(media.id);
    } else if (media.source.kind === 'stored-asset') {
      requireResource(media.blob === undefined);
      await this.owner('media-library', media.id, 'source', media.source.assetId);
      this.mediaOriginals.set(media.id, await this.ref(media.source.assetId, media));
    } else {
      requireResource(media.source.kind === 'project-asset');
      const asset = await this.asset(media.source.projectAssetId);
      requireResource(
        media.id === `project-asset:${asset.id}` &&
          asset.size === media.size &&
          asset.mimeType === media.mimeType
      );
      this.mediaOriginals.set(media.id, await this.ref(asset.assetId, media));
    }
    if (this.originalOnly) return;
    const raw: unknown = await this.tx.objectStore(stores.IMAGE_WORKSPACES_STORE).get(media.id);
    if (raw === undefined) return;
    const workspace = parseImageWorkspaceEntry(raw);
    requireResource(
      workspace &&
        workspace.aggregateId === media.id &&
        workspace.revision === media.workspaceRevision
    );
    for (const asset of imageWorkspaceAssetBindings(workspace)) await this.ref(asset.assetId);
  }

  async imageProject(id: string): Promise<void> {
    const workspace = parseImageWorkspaceEntry(
      await this.tx.objectStore(stores.IMAGE_WORKSPACES_STORE).get(id)
    );
    requireResource(workspace?.sourceMediaId && workspace.aggregateId === id);
    const original = await this.media(workspace.sourceMediaId);
    requireResource(original.kind === 'image' || original.kind === 'screenshot');
    for (const asset of imageWorkspaceAssetBindings(workspace)) await this.ref(asset.assetId);
    if (this.repair) await this.presentation('image', id, workspace.revision);
  }

  private async sourceAsset(id: string) {
    const asset = parseProjectAssetEntry(
      await this.tx.objectStore(stores.PROJECT_ASSETS_STORE).get(id)
    );
    requireResource(asset && asset.id === id);
    await this.owner('project-asset', id, 'body', asset.assetId);
    return { asset, ref: await this.ref(asset.assetId, asset) };
  }

  private async asset(id: string) {
    const { asset, ref } = await this.sourceAsset(id);
    if (this.originalOnly || this.assetIds.has(id)) return asset;
    this.assetIds.add(id);
    if (asset.originMediaId) await this.media(asset.originMediaId);
    const mirrorId = `project-asset:${id}`;
    const raw: unknown = await this.tx.objectStore(stores.MEDIA_LIBRARY_STORE).get(mirrorId);
    if (raw !== undefined) {
      const mirror = await this.media(mirrorId);
      requireResource(
        mirror.source.kind === 'project-asset' && mirror.source.projectAssetId === id
      );
    } else await this.optionalReview(mirrorId, ref);
    return asset;
  }

  private async optionalReview(
    id: string,
    ref: AssetRef,
    sourceMediaId = id,
    admitted?: ReturnType<typeof admitVideoWorkspace>
  ) {
    if (this.originalOnly || this.reviewIds.has(id)) return;
    const stored = admitted ? null : await readWorkspaceStorage(this.tx, id);
    const rawDraft: unknown = await this.tx
      .objectStore(stores.VIDEO_WORKSPACE_DRAFTS_STORE)
      .get(id);
    if (!admitted && stored?.logical === undefined && rawDraft === undefined) return;
    const workspace = admitted ?? admitVideoWorkspace(stored, id);
    requireResource(
      (workspace.sourceMediaId ?? id) === sourceMediaId &&
        workspace.sourceAssetId === ref.assetId &&
        workspace.source.size === ref.size &&
        ref.mimeType.startsWith('video/') &&
        sameReviewVideoContainer(workspace.source.mimeType, ref.mimeType)
    );
    await this.reviewAttachments(id, workspace, rawDraft);
  }

  private async reviewAttachments(
    id: string,
    workspace: ReturnType<typeof admitVideoWorkspace>,
    rawDraft: unknown
  ) {
    const draft =
      rawDraft === undefined ? null : parseRetainedVideoWorkspaceDraft(rawDraft, workspace);
    if (rawDraft !== undefined && (!draft || draft.aggregateId !== id)) {
      throw new VideoWorkspaceError('invalid', { check: 'draft', reason: 'invalid' });
    }
    this.reviewIds.add(id);
    for (const reference of collectReviewAssetReferences(workspace)) {
      requireResource(reference.startsWith('project-asset:'));
      await this.asset(reference.slice('project-asset:'.length));
    }
  }

  async review(id: string) {
    const stored = await readWorkspaceStorage(this.tx, id);
    if (stored.logical === undefined) {
      await this.media(id);
      return;
    }
    const workspace = admitVideoWorkspace(stored, id);
    if (this.repair) await this.thumbnail(id);
    if (isSequenceWorkspace(workspace)) {
      for (const item of retainedSequenceSources(workspace)) {
        requireResource(item.mediaId);
        const media = parseMediaLibraryEntry(
          await this.tx.objectStore(stores.MEDIA_LIBRARY_STORE).get(item.mediaId)
        );
        requireResource(media && media.id === item.mediaId && media.blob === undefined);
        const ref = await this.borrowOriginal(media);
        requireResource(matchesSequenceMedia(item, media, ref));
      }
      const draft: unknown = await this.tx.objectStore(stores.VIDEO_WORKSPACE_DRAFTS_STORE).get(id);
      await this.reviewAttachments(id, workspace, draft);
      return;
    }
    const sourceId = workspace.sourceMediaId ?? id;
    const media = parseMediaLibraryEntry(
      await this.tx.objectStore(stores.MEDIA_LIBRARY_STORE).get(sourceId)
    );
    if (!media) {
      let ref: AssetRef;
      if (sourceId.startsWith('export:')) {
        const entry = parseProjectExportEntry(
          await this.tx
            .objectStore(stores.PROJECT_EXPORTS_STORE)
            .get(sourceId.slice('export:'.length))
        );
        requireResource(entry && sourceId === `export:${entry.id}`);
        await this.owner('project-export', entry.id, 'body', entry.assetId);
        ref = await this.ref(entry.assetId);
        requireResource(
          ref.size === entry.size && ref.mimeType === withProjectExportMimeType(entry).mimeType
        );
      } else {
        requireResource(sourceId.startsWith('project-asset:'));
        ref = (await this.sourceAsset(sourceId.slice('project-asset:'.length))).ref;
      }
      this.mediaIds.add(sourceId);
      this.mediaOriginals.set(sourceId, ref);
      await this.optionalReview(id, ref, sourceId, workspace);
      return;
    }
    requireResource(media.id === sourceId && media.blob === undefined);
    const ref = await this.borrowOriginal(media);
    await this.optionalReview(id, ref, sourceId, workspace);
  }

  private async borrowOriginal(media: MediaLibraryEntry): Promise<AssetRef> {
    const sourceId = media.id;
    const existing = this.mediaOriginals.get(sourceId);
    if (existing) return existing;
    let ref: AssetRef;
    if (media.source.kind === 'project-asset') {
      requireResource(sourceId === `project-asset:${media.source.projectAssetId}`);
      const source = await this.sourceAsset(media.source.projectAssetId);
      requireResource(source.asset.size === media.size && source.asset.mimeType === media.mimeType);
      ref = source.ref;
    } else {
      ref = await this.mediaOriginal(media);
    }
    // An archived Review borrows original bytes, not another Review on the same media.
    this.mediaIds.add(sourceId);
    this.mediaOriginals.set(sourceId, ref);
    return ref;
  }

  async project(id: string, includeHistory: boolean) {
    const entry = parseVideoProjectEntry(
      await this.tx.objectStore(stores.VIDEO_PROJECTS_STORE).get(id)
    );
    requireResource(entry && entry.id === id);
    for (const recordingId of collectCapturedProjectRecordingIds(entry.project))
      await this.media(`recording:${recordingId}`);
    for (const asset of entry.project.assets) {
      const source = asset.source;
      let binding: { size: number; mimeType: string };
      switch (source.kind) {
        case 'project-asset':
          binding = await this.asset(source.projectAssetId);
          if (source.originMediaId) await this.media(source.originMediaId);
          break;
        case 'library-asset':
          binding = await this.media(source.mediaId);
          break;
        case 'recording':
          binding = await this.media(`recording:${source.recordingId}`);
          break;
        case 'scenario-asset':
          binding = await this.scenarioAsset(source.scenarioAssetId);
          break;
      }
      requireResource(
        binding.size === asset.metadata.size &&
          (binding.mimeType === asset.metadata.mimeType ||
            sameReviewVideoContainer(asset.metadata.mimeType, binding.mimeType))
      );
    }
    if (includeHistory && entry.history) await this.projectHistory(id, entry.history);
    if (this.repair) {
      await this.thumbnail(`video-project:${id}`);
      await this.presentation('video-project', id, entry.workspaceRevision);
    }
  }

  private async thumbnail(assetId: string) {
    const key = this.repair?.thumbnails.get(assetId);
    if (!key) return;
    const row = parseMediaThumbnailEntry(
      await this.tx.objectStore(stores.THUMBNAILS_STORE).get(assetId)
    );
    if (row?.assetId === assetId) this.repairImages.set(key, row.blob);
  }

  async presentation(kind: EditableAggregateKind, id: string, revision: number | undefined) {
    if (!this.repair || revision === undefined) return;
    const { presentationThumbnail, presentationPreview, scenarioPresentationRevision } =
      this.repair;
    if (!presentationThumbnail && !presentationPreview) return;
    // Scenario restore keeps the sender's presentation revision while advancing the project.
    const expected = kind === 'scenario' ? scenarioPresentationRevision : revision;
    if (expected === undefined || expected > revision) return;
    const row = parseAggregatePresentationEntry(
      await this.tx.objectStore(stores.AGGREGATE_PRESENTATIONS_STORE).get([kind, id])
    );
    if (
      row?.aggregateKind !== kind ||
      row.aggregateId !== id ||
      row.presentationRevision !== expected
    )
      return;
    if (presentationThumbnail) this.repairImages.set(presentationThumbnail, row.thumbnailBlob);
    if (presentationPreview && row.previewBlob)
      this.repairImages.set(presentationPreview, row.previewBlob);
  }

  private async projectHistory(id: string, history: PersistedVideoProjectHistory) {
    for (const { role, assetId } of videoProjectHistoryAssetBindings(history)) {
      await this.owner(VIDEO_PROJECT_HISTORY_OWNER_KIND, id, role, assetId);
      const ref = await this.ref(assetId);
      requireResource(
        ref.mimeType === 'application/json' && isSha256Digest(`sha256:${ref.sha256}`)
      );
    }
    let bytes = 0;
    for (const { assetId } of videoProjectHistoryChangeRefs(history)) {
      bytes += this.refs.get(assetId)!.size;
      requireResource(bytes <= EDITOR_HISTORY_LIMITS.maxBytes);
    }
    for (const source of history.sources) {
      switch (source.kind) {
        case 'recording':
          await this.media(`recording:${source.id}`);
          break;
        case 'library-asset':
          await this.media(source.id);
          break;
        case 'project-asset':
          await this.asset(source.id);
          break;
        case 'scenario-asset':
          await this.scenarioAsset(source.id);
          break;
        case 'scenario-project':
          // This identifier links project metadata. Physical children have their own references.
          break;
      }
    }
  }

  async archiveArtifacts(root: NativeEditingRoot): Promise<void> {
    if (root.rootKind === 'video-project') {
      for (const raw of await this.tx
        .objectStore(stores.PROJECT_EXPORTS_STORE)
        .index('projectId')
        .getAll(root.rootId)) {
        const entry = parseProjectExportEntry(raw);
        requireResource(entry && entry.projectId === root.rootId);
        await this.owner('project-export', entry.id, 'body', entry.assetId);
        const ref = await this.ref(entry.assetId);
        requireResource(
          ref.size === entry.size && ref.mimeType === withProjectExportMimeType(entry).mimeType
        );
        if (this.repair) await this.thumbnail(`export:${entry.id}`);
        await this.optionalReview(`export:${entry.id}`, ref);
      }
    }
    if (root.rootKind === 'scenario-project') {
      for (const raw of await this.tx
        .objectStore(stores.SCENARIO_ASSETS_STORE)
        .index('projectId')
        .getAll(root.rootId)) {
        const entry = parseScenarioAssetEntry(raw);
        requireResource(entry && entry.projectId === root.rootId);
        await this.scenarioAsset(entry.id, root.rootId);
      }
      for (const raw of await this.tx
        .objectStore(stores.SCENARIO_STEP_EDITOR_DOCUMENTS_STORE)
        .index('projectId')
        .getAll(root.rootId)) {
        const document = parseScenarioStepEditorDocumentEntry(raw);
        requireResource(document && document.projectId === root.rootId);
        for (const asset of document.document.assets) await this.ref(asset.assetId);
      }
      for (const raw of await this.tx
        .objectStore(stores.SCENARIO_EXPORTS_STORE)
        .index('projectId')
        .getAll(root.rootId)) {
        const entry = parseScenarioExportEntry(raw);
        requireResource(entry && entry.projectId === root.rootId);
        if (this.repair) await this.thumbnail(`scenario-export:${entry.id}`);
        if (!entry.html) continue;
        await this.owner('scenario-export', entry.id, 'body', entry.html.assetId);
        const ref = await this.ref(entry.html.assetId);
        requireResource(
          ref.size === entry.size && /^text\/html(?:;charset=utf-8)?$/iu.test(ref.mimeType)
        );
      }
    }
  }

  private async scenarioAsset(id: string, projectId?: string) {
    const asset = parseScenarioAssetEntry(
      await this.tx.objectStore(stores.SCENARIO_ASSETS_STORE).get(id)
    );
    requireResource(asset && asset.id === id && (!projectId || asset.projectId === projectId));
    await this.owner('scenario-asset', id, 'body', asset.assetId);
    await this.ref(asset.assetId, asset);
    if (asset.galleryAssetId) {
      const media = await this.media(asset.galleryAssetId);
      if (asset.borrowedMediaId) {
        requireResource(
          media.size === asset.size &&
            media.mimeType === asset.mimeType &&
            this.mediaOriginals.get(media.id)?.assetId === asset.assetId
        );
      }
    }
    return asset;
  }

  async scenario(id: string) {
    const entry = parseScenarioProjectEntry((await readScenarioStorage(this.tx, id)).logical);
    requireResource(entry && entry.id === id);
    if (this.repair) {
      if (this.repair.scenarioHistory) this.repairScenario = entry;
      await this.thumbnail(`scenario:${id}`);
      await this.presentation('scenario', id, entry.workspaceRevision);
    }
    const { assets, documents } = collectScenarioResourceReferences(entry);
    for (const asset of assets) await this.scenarioAsset(asset, id);
    for (const stepId of documents) {
      const document = parseScenarioStepEditorDocumentEntry(
        await this.tx.objectStore(stores.SCENARIO_STEP_EDITOR_DOCUMENTS_STORE).get(stepId)
      );
      requireResource(document && document.projectId === id && document.stepId === stepId);
      for (const asset of document.document.assets) await this.ref(asset.assetId);
    }
  }
}
