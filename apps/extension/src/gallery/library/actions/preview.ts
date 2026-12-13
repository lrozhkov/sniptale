import { connectedLibraryChange } from './connected-library';
import { readGalleryImagePreview } from '../items/image-preview-source';
import {
  runWithNativePublicationResources,
  ensureScenarioHtmlArtifactAvailable,
} from '../../../workflows/sync-transfer/editing-admission';
import { renameQuickEditProject } from '../../../workflows/media-hub/trash';
import {
  canOpenGalleryProject,
  usesGalleryImagePresentation,
  type GalleryScenarioItem,
} from '../items/types';
import { isGalleryScenarioPending } from '../items/scenario-document';
import { openGalleryScenarioRevision } from './scenario-open';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { getMediaAssetBlob } from '../../../composition/persistence/media-library/index.library.ts';
import type { MediaLibraryEntry } from '../../../composition/persistence/media-library/contracts';
import { buildEditorUrl } from '../../../platform/navigation/extension-pages/editor';
import {
  openGalleryPage,
  openVideoEditorPage,
  openWebSnapshotViewerPage,
} from '../../../platform/navigation/extension-pages/index';
import { updateScenarioProjectRecordMetadata } from '../../../composition/persistence/scenario/store/public';
import type { GalleryPreviewController } from './controller-types';
import {
  isGalleryMediaItem,
  isGalleryRemoteItem,
  isGalleryScenarioItem,
  isGalleryVideoProjectAvailable,
  isGalleryVideoProjectItem,
  type GalleryItem,
} from '../items';
import { isImageKind } from '../ui';
import {
  copyImageBlob,
  createMissingBlobError,
  createGalleryUserFacingActionError,
  downloadBlob,
  type GalleryBusyAction,
} from './shared';
import { updateMediaLibraryEntrySafely } from '../../../workflows/media-hub/store';
import {
  copyImageAggregate,
  restoreImageAggregateOriginal,
  StaleImageWorkspaceError,
} from '../../../composition/persistence/image-aggregates';
import { readImageOriginalSource } from '../../../composition/persistence/image-workspaces';
import { createSecureRandomUuid } from '@sniptale/platform/security/secure-random-id';
import { translate } from '../../../platform/i18n';
import { openGalleryConfirmDialog } from './shared';
import { isGalleryScenarioExportItem } from '../items';
import { normalizeHtmlExportFilename } from '../../../features/file-naming/rules';
import { renameScenarioHtmlExportRecord } from '../../../composition/persistence/scenario/store/project-records/exports';
import { readScenarioHtmlArtifact } from '../../../composition/persistence/scenario/export-artifacts';

type PreviewMediaMetadataPatch = Partial<Pick<MediaLibraryEntry, 'filename' | 'tags'>>;

export interface PreviewMetadataSnapshot {
  item: GalleryItem;
  draft: GalleryPreviewController['state']['preview']['draft'];
  baseline: { filename: string; tags: string[] };
}

/** One normalized draft projection is shared by persistence and navigation's saved baseline. */
export function getPreviewMetadataValues(
  item: GalleryItem,
  draft: GalleryPreviewController['state']['preview']['draft']
) {
  const filename = draft.filename.trim() || item.filename;
  return isGalleryScenarioExportItem(item) && item.format === 'html'
    ? { filename: normalizeHtmlExportFilename(filename, item.filename), tags: item.tags }
    : { filename, tags: draft.tags };
}

export function openInEditor(item: GalleryItem) {
  if (isGalleryRemoteItem(item)) return;
  if (item.type === 'image-project') {
    if (canOpenGalleryProject(item))
      void browserTabs.create({ url: buildEditorUrl({ assetId: item.entityId }) });
    return;
  }
  if (item.type === 'quick-edit-project') {
    if (canOpenGalleryProject(item))
      void openGalleryPage({ mediaId: item.entityId, quickEdit: true });
    return;
  }

  if (isGalleryScenarioItem(item)) {
    if (item.lifecycle?.trashedAt !== undefined) return;
    if (canOpenGalleryProject(item) || isGalleryScenarioPending(item))
      return openCommittedScenarioInEditor(item);
    return;
  }

  if (isGalleryVideoProjectItem(item)) {
    if (!isGalleryVideoProjectAvailable(item)) return;
    void openVideoEditorPage(item.entityId, null);
    return;
  }

  if (isGalleryMediaItem(item)) openMediaInEditor(item);
}

async function openCommittedScenarioInEditor(item: GalleryScenarioItem) {
  if (!(await openGalleryScenarioRevision(item.entityId, undefined)))
    throw createGalleryUserFacingActionError(translate('gallery.preview.projectUnavailable'));
}

/** Media routes create recording projects or open the matching asset editor. */
function openMediaInEditor(item: import('../items').GalleryMediaItem) {
  if (item.source.kind === 'recording') {
    void openVideoEditorPage(null, item.source.recordingId);
  } else if (isImageKind(item.kind)) {
    void browserTabs.create({ url: buildEditorUrl({ assetId: item.entityId ?? item.id }) });
  } else if (item.recordingGroupView?.projectId) {
    void openVideoEditorPage(item.recordingGroupView.projectId, null);
  } else if (item.kind === 'web-archive') {
    void openWebSnapshotViewerPage(item.entityId ?? item.id);
  }
}

function resetPreview(controller: GalleryPreviewController) {
  controller.actions.preview.setPreview({ inspectorCollapsed: false, item: null, url: null });
}

async function withPreviewItemBlob(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction,
  effect: (item: GalleryItem, blob: Blob) => Promise<void> | void,
  saveMetadata?: () => Promise<boolean | null>
): Promise<boolean> {
  const previewItem = controller.state.preview.session.item;
  if (
    !previewItem ||
    (!isGalleryMediaItem(previewItem) &&
      !(isGalleryScenarioExportItem(previewItem) && previewItem.format === 'html'))
  ) {
    return false;
  }

  let completed = false;
  await withBusy(async () => {
    if (isGalleryScenarioExportItem(previewItem)) {
      const saved = await (saveMetadata?.() ?? persistPreviewMetadata(controller));
      if (saved === null) return;
      await ensureScenarioHtmlArtifactAvailable({
        projectId: previewItem.exportEntry.projectId,
        exportId: previewItem.entityId,
      });
      const artifact = await readScenarioHtmlArtifact(previewItem.entityId);
      if (!artifact) throw createMissingBlobError(previewItem.filename);
      await effect({ ...previewItem, filename: artifact.entry.filename }, artifact.blob);
      completed = true;
      return;
    }
    const blob = await previewMediaFile(previewItem);
    await effect(previewItem, blob);
    completed = true;
  });
  return completed;
}

export function downloadPreviewItem(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction,
  saveMetadata?: () => Promise<boolean | null>
): Promise<boolean> {
  const item = controller.state.preview.session.item;
  if (item && isGalleryMediaItem(item) && Reflect.get(globalThis, 'sniptaleConnectedGallery'))
    return downloadConnectedItem(item, withBusy, false);
  return withPreviewItemBlob(
    controller,
    withBusy,
    (item, blob) => {
      downloadBlob(blob, item.filename);
    },
    saveMetadata
  );
}

function getPreviewImageAggregate(controller: GalleryPreviewController) {
  const item = controller.state.preview.session.item;
  return item && isGalleryMediaItem(item) && usesGalleryImagePresentation(item) ? item : null;
}

function getEditedPreviewImageAggregate(controller: GalleryPreviewController) {
  const item = getPreviewImageAggregate(controller);
  return item?.imageContentState === 'edited' ? item : null;
}

export async function downloadOriginalPreviewItem(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction
): Promise<boolean> {
  const item = getEditedPreviewImageAggregate(controller);
  if (!item) return false;
  if (Reflect.get(globalThis, 'sniptaleConnectedGallery'))
    return downloadConnectedItem(item, withBusy, true);
  let completed = false;
  await withBusy(async () => {
    const blob = await getMediaAssetBlob(item.entityId ?? item.id);
    if (!blob) throw createMissingBlobError(item.originalFilename ?? item.filename);
    downloadBlob(blob, item.originalFilename ?? item.filename);
    completed = true;
  });
  return completed;
}

export function createRestoreOriginalAction(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction
) {
  return async () => {
    const item = getEditedPreviewImageAggregate(controller);
    if (!item) return;
    await withBusy(async () => {
      const aggregateId = item.entityId ?? item.id;
      const expectedRevision = item.workspaceRevision ?? 0;
      const observed = await readImageOriginalSource(aggregateId, { includeBlob: false });
      if (!observed.asset || (observed.asset.workspaceRevision ?? 0) !== expectedRevision)
        throw new StaleImageWorkspaceError(aggregateId);
      const expectedGeneration = observed.sourceGeneration;
      openGalleryConfirmDialog(controller, {
        title: translate('gallery.preview.restoreOriginalTitle'),
        message: translate('gallery.preview.restoreOriginalMessage'),
        confirmText: translate('gallery.preview.restoreOriginalConfirm'),
        onConfirm: async () => {
          await withBusy(async () => {
            const result = await restoreImageAggregateOriginal(
              aggregateId,
              expectedRevision,
              expectedGeneration
            );
            controller.actions.preview.setPreview((current) => ({
              ...current,
              item: current.item
                ? {
                    ...current.item,
                    imageContentState: 'original',
                    presentationRevision: result.revision,
                    updatedAt: result.updatedAt,
                    workspaceRevision: result.revision,
                  }
                : null,
              url: null,
            }));
            await controller.actions.storage.refresh();
          });
        },
      });
    });
  };
}

export function createSaveImageCopyAction(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction
) {
  return async () => {
    const item = getPreviewImageAggregate(controller);
    if (!item) return false;
    let completed = false;
    await withBusy(async () => {
      await copyImageAggregate({
        aggregateId: item.entityId ?? item.id,
        expectedWorkspaceRevision: item.workspaceRevision ?? 0,
        targetAggregateId: createSecureRandomUuid(),
      });
      await controller.actions.storage.refresh();
      completed = true;
    });
    return completed;
  };
}

export function copyPreviewItem(
  controller: GalleryPreviewController,
  withBusy: GalleryBusyAction
): Promise<boolean> {
  const previewItem = controller.state.preview.session.item;
  if (!previewItem || !isGalleryMediaItem(previewItem) || !isImageKind(previewItem.kind)) {
    return Promise.resolve(false);
  }

  return withPreviewItemBlob(controller, withBusy, (_item, blob) => copyImageBlob(blob));
}

function areTagsEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((tag, index) => tag === right[index]);
}

function buildPreviewMediaMetadataPatch(
  previewItem: Pick<GalleryItem, 'filename' | 'tags'>,
  filename: string,
  tags: string[]
): PreviewMediaMetadataPatch {
  const patch: PreviewMediaMetadataPatch = {};
  if (filename !== previewItem.filename) {
    patch.filename = filename;
  }
  if (!areTagsEqual(tags, previewItem.tags)) {
    patch.tags = tags;
  }
  return patch;
}

export async function persistPreviewMetadata(
  controller: GalleryPreviewController,
  snapshot?: PreviewMetadataSnapshot
): Promise<boolean> {
  const previewItem = snapshot?.item ?? controller.state.preview.session.item;
  const draft = snapshot?.draft ?? controller.state.preview.draft;
  if (!previewItem || isGalleryRemoteItem(previewItem) || (!snapshot && !draft.hasChanges)) {
    return false;
  }

  const { filename: nextFilename, tags: nextTags } = getPreviewMetadataValues(previewItem, draft);
  const baseline = snapshot?.baseline ?? previewItem;
  if (nextFilename === baseline.filename && areTagsEqual(nextTags, baseline.tags)) return false;
  const remote = connectedLibraryChange([previewItem], {
    action: 'rename',
    filename: nextFilename,
    tags: nextTags,
  });
  if (remote) {
    await remote;
    return true;
  }
  return persistLibraryMetadata(previewItem, baseline, nextFilename, nextTags);
}
export async function persistLibraryMetadata(
  previewItem: GalleryItem,
  baseline: Pick<GalleryItem, 'filename' | 'tags'>,
  nextFilename: string,
  nextTags: string[]
) {
  if (previewItem.type === 'quick-edit-project') {
    if (nextFilename === baseline.filename) return false;
    await renameQuickEditProject(previewItem.entityId, previewItem.project.revision, nextFilename);
    return true;
  }

  if (isGalleryScenarioExportItem(previewItem) && previewItem.format === 'html') {
    if (nextFilename === baseline.filename) return false;
    await renameScenarioHtmlExportRecord(previewItem.entityId, nextFilename);
    return true;
  }

  if (isGalleryMediaItem(previewItem)) {
    const patch = buildPreviewMediaMetadataPatch(baseline, nextFilename, nextTags);
    if (Object.keys(patch).length > 0) {
      await updateMediaLibraryEntrySafely(previewItem.entityId ?? previewItem.id, patch);
      return true;
    }
    return false;
  }

  if (isGalleryScenarioItem(previewItem)) {
    if (nextFilename === baseline.filename && areTagsEqual(nextTags, baseline.tags)) return false;
    await runWithNativePublicationResources(
      [{ rootKind: 'scenario-project', rootId: previewItem.entityId }],
      () =>
        updateScenarioProjectRecordMetadata(previewItem.entityId, {
          name: nextFilename,
          tags: nextTags,
        })
    );
    return true;
  }
  return false;
}

function refreshPreviewItemMetadata(controller: GalleryPreviewController, item: GalleryItem) {
  return isGalleryMediaItem(item)
    ? controller.actions.storage.refresh([item.entityId ?? item.id])
    : controller.actions.storage.refresh();
}

export function createSaveMetadataAction(controller: GalleryPreviewController) {
  return async (withBusy: GalleryBusyAction) => {
    const previewItem = controller.state.preview.session.item;
    if (!previewItem) {
      return;
    }

    await withBusy(async () => {
      if (await persistPreviewMetadata(controller)) {
        await refreshPreviewItemMetadata(controller, previewItem);
      }
    });
  };
}

export function createClosePreviewAction(
  controller: GalleryPreviewController,
  canClose: () => boolean = () => true,
  persistMetadata: () => Promise<boolean> = () => persistPreviewMetadata(controller),
  refreshMetadata: (item: GalleryItem) => Promise<void> = (item) =>
    refreshPreviewItemMetadata(controller, item)
) {
  return async (withBusy: GalleryBusyAction) => {
    const previewItem = controller.state.preview.session.item;
    if (!previewItem) {
      resetPreview(controller);
      return;
    }

    await withBusy(async () => {
      const changed = await persistMetadata();
      if (!canClose()) return;
      controller.actions.preview.setPreview((current) =>
        current.item?.id === previewItem.id
          ? { inspectorCollapsed: false, item: null, url: null }
          : current
      );
      if (changed) await refreshMetadata(previewItem);
    });
  };
}

export function resetPreviewChanges(controller: GalleryPreviewController) {
  const previewItem = controller.state.preview.session.item;
  if (!previewItem) {
    return;
  }

  controller.actions.preview.setFilenameDraft(previewItem.filename);
  controller.actions.preview.setTagDraft('');
  controller.actions.preview.setTagDrafts(previewItem.tags);
}

export async function previewMediaFile(
  previewItem: import('../items').GalleryMediaItem,
  original = false
) {
  const assetId = previewItem.entityId ?? previewItem.id;
  const blob =
    !original && usesGalleryImagePresentation(previewItem)
      ? await readGalleryImagePreview(previewItem)
      : await getMediaAssetBlob(assetId);
  if (!blob) {
    throw createMissingBlobError(previewItem.filename);
  }

  return blob;
}

async function downloadConnectedItem(
  item: GalleryItem,
  withBusy: GalleryBusyAction,
  original: boolean
) {
  const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as {
    read(query: {
      kind: 'library-download';
      target: { id: string; revision: string };
      original: boolean;
    }): Promise<{ id: string }>;
  };
  let completed = false;
  await withBusy(async () => {
    const result = await connection.read({
      kind: 'library-download',
      target: { id: item.id, revision: Reflect.get(item, 'libraryRevision') as string },
      original,
    });
    const anchor = document.createElement('a');
    anchor.href = '/download/' + result.id;
    anchor.download = '';
    anchor.click();
    completed = true;
  });
  return completed;
}
