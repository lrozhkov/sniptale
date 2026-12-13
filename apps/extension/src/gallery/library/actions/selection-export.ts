import { backupConnection, downloadArchive } from './connected-backup';
import { prepareLibraryBackup } from '../../../workflows/sync-transfer/retained-library';
import { createOutputFilename } from '../../../workflows/file-naming/index';
import {
  createArchivePathAllocator,
  createArchiveWriter,
  createDirectFileSink,
} from '../../../composition/archive-transfer';
import { getMediaAssetBlob } from '../../../composition/persistence/media-library/index.library.ts';
import { exportMediaHubBackup } from '../../../workflows/media-hub-backup';
import { translate } from '../../../platform/i18n';
import { isGalleryMediaItem, isGalleryRemoteItem, type GalleryItem } from '../items';
import type { GallerySelectionController } from './controller-types';
import { createMissingBlobError, downloadBlob, type GalleryBusyAction } from './shared';
import { createSelectedBackupExportOptions } from './backup';

function getSelectedMediaItems(controller: GallerySelectionController) {
  return controller.state.selection.selectedItems.filter(isGalleryMediaItem);
}

/** Export only the supplied library identities, through the existing backup workflow. */
export async function exportGalleryItemsBackup(targets: GalleryItem[]) {
  if (targets.some(isGalleryRemoteItem)) return;
  const options = createSelectedBackupExportOptions(targets);
  if (!options) return;
  const connection = backupConnection();
  if (connection) {
    await downloadArchive(connection, options, 'selection');
    return;
  }
  const prepared = await prepareLibraryBackup(options);
  await exportMediaHubBackup(options, {
    ...(prepared ? { requirePreparedNative: true } : {}),
    requireSelected: true,
    filename: await createOutputFilename({
      category: 'archives',
      type: 'media-hub-selection-backup',
      extension: 'zip',
    }),
  });
}

export function createSelectionBackupAction(controller: GallerySelectionController) {
  return async (
    withBusy: GalleryBusyAction,
    targets: GalleryItem[] = controller.state.selection.selectedItems
  ) => {
    await withBusy(() => exportGalleryItemsBackup(targets));
  };
}

export function createSelectionZipAction(controller: GallerySelectionController) {
  return async (withBusy: GalleryBusyAction) => {
    const mediaItems = getSelectedMediaItems(controller);
    if (mediaItems.length === 0) return;

    await withBusy(async () => {
      if (mediaItems.length === 1) {
        const item = mediaItems[0]!;
        const filename = item.originalFilename ?? item.filename;
        const blob = await getMediaAssetBlob(item.entityId ?? item.id);
        if (!blob) throw createMissingBlobError(filename);
        downloadBlob(blob, filename);
        return;
      }

      const sink = await createDirectFileSink({
        description: translate('gallery.app.selectionAssetsArchiveDescription'),
        extension: '.zip',
        filename: await createOutputFilename({
          category: 'archives',
          type: 'media-hub-assets',
          extension: 'zip',
        }),
        mimeType: 'application/zip',
      });
      const archive = createArchiveWriter(sink);
      const paths = createArchivePathAllocator();

      try {
        for (const item of mediaItems) {
          const blob = await getMediaAssetBlob(item.entityId ?? item.id);
          const filename = item.originalFilename ?? item.filename;
          if (!blob) throw createMissingBlobError(filename);
          await archive.addBlob(paths.reserve([filename]), blob);
        }
        await archive.close();
      } catch (error) {
        await archive.abort(error);
        throw error;
      }
    });
  };
}
