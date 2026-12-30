import { backupConnection, downloadArchive } from './connected-backup';
import { prepareLibraryBackup } from '../../../workflows/sync-transfer/retained-library';
import { createOutputFilename } from '../../../workflows/file-naming/index';
import { createArchiveWriter, createDirectFileSink } from '../../../composition/archive-transfer';
import {
  acquireAssetResourceSession,
  type AssetResourceSession,
} from '../../../composition/persistence/assets/resource-sessions';
import { galleryZipPaths, type GalleryZipOptions } from '../folders/paths';
import { galleryRevision } from '../folders/connection';
import { galleryFile, galleryFolderTarget } from '../folders/items';
import { createLibraryFileReader } from '../../../workflows/sync-transfer/editing-admission';
import { exportMediaHubBackup } from '../../../workflows/media-hub-backup';
import { translate } from '../../../platform/i18n';
import { isGalleryMediaItem, isGalleryRemoteItem, type GalleryItem } from '../items';
import { usesGalleryImagePresentation } from '../items/types';
import { readGalleryImagePreview } from '../items/image-preview-source';
import type { GalleryDownloadSurface, GallerySelectionController } from './controller-types';
import {
  createGalleryUserFacingActionError,
  createMissingBlobError,
  downloadBlob,
  type GalleryBusyAction,
} from './shared';
import { createSelectedBackupExportOptions } from './backup';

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

async function selectedFile(
  item: GalleryItem,
  read: ReturnType<typeof createLibraryFileReader>,
  version: 'original' | 'preview'
) {
  const filename = version === 'preview' ? item.filename : (item.originalFilename ?? item.filename);
  const original = () => read(galleryFolderTarget(item));
  const blob =
    version === 'preview' && isGalleryMediaItem(item) && usesGalleryImagePresentation(item)
      ? await readGalleryImagePreview(item, undefined, original)
      : await original();
  if (!blob) throw createMissingBlobError(filename);
  return { blob, filename };
}

async function withActiveDownload(
  surface: GalleryDownloadSurface,
  withBusy: GalleryBusyAction,
  action: (signal: AbortSignal) => Promise<void>
) {
  let completed = false;
  await withBusy(async () => {
    const abort = new AbortController();
    surface.replaceActiveBackupExport(abort);
    try {
      await action(abort.signal);
      completed = true;
    } finally {
      surface.releaseActiveBackupExport(abort);
    }
  });
  return completed;
}

/** Download one native selection or preview file and protect its backing bytes through browser cleanup. */
export function downloadGalleryMediaFile(
  surface: GalleryDownloadSurface,
  withBusy: GalleryBusyAction,
  item: GalleryItem,
  version: 'original' | 'preview'
): Promise<boolean> {
  return withActiveDownload(surface, withBusy, async (signal) => {
    const connection = backupConnection();
    if (connection) {
      await connectedFiles(connection, signal, [item], undefined, version);
      return;
    }
    const session = await acquireAssetResourceSession();
    let released: Promise<void> | undefined;
    const release = () => (released ??= session.release());
    try {
      const file = await selectedFile(item, createLibraryFileReader(signal), version);
      signal.throwIfAborted();
      // The browser may still be reading OPFS after the Gallery action returns.
      downloadBlob(file.blob, file.filename, release);
    } catch (error) {
      await release();
      throw error;
    }
  });
}

async function connectedFiles(
  connection: NonNullable<ReturnType<typeof backupConnection>>,
  signal: AbortSignal,
  items: GalleryItem[],
  options?: GalleryZipOptions,
  single?: 'original' | 'preview'
) {
  const ticket = crypto.randomUUID();
  const cancel = () =>
    void connection.read({ kind: 'restore-status', ticket, cancel: true }).catch(() => undefined);
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await connection.read(
      single
        ? {
            kind: 'library-download',
            target: galleryRevision(items[0]!),
            original: single === 'original',
            ticket,
          }
        : {
            kind: 'library-zip',
            targets: items.map(galleryRevision),
            preserve: options?.preserve ?? false,
            relativeTo: options?.relativeTo ?? null,
            revision: options?.snapshot.revision ?? null,
            ticket,
          }
    );
    signal.throwIfAborted();
    if (!result || typeof result.id !== 'string') throw Error('unavailable');
    const anchor = document.createElement('a');
    anchor.href = '/download/' + result.id;
    anchor.download = '';
    anchor.click();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function downloadFilesZip(
  items: GalleryItem[],
  signal: AbortSignal,
  options?: GalleryZipOptions
) {
  const connection = backupConnection();
  if (connection) return connectedFiles(connection, signal, items, options);
  const filename = await createOutputFilename({
    category: 'archives',
    type: 'media-hub-assets',
    extension: 'zip',
  });
  signal.throwIfAborted();
  // Open the picker under user activation before waiting on a reader or the network.
  const sink = await createDirectFileSink({
    description: translate('gallery.app.selectionAssetsArchiveDescription'),
    extension: '.zip',
    filename,
    mimeType: 'application/zip',
  });
  return writeGalleryZip(sink, items, signal, options);
}

/** One ZIP writer, read session and cumulative allowance for the full selection. */
export async function writeGalleryZip(
  sink: Parameters<typeof createArchiveWriter>[0],
  items: GalleryItem[],
  signal: AbortSignal,
  options?: GalleryZipOptions
) {
  const archive = createArchiveWriter(sink);
  let session: AssetResourceSession | undefined;
  try {
    signal.throwIfAborted();
    session = await acquireAssetResourceSession();
    const reserve = galleryZipPaths(options);
    const read = createLibraryFileReader(signal);
    for (const item of items) {
      signal.throwIfAborted();
      try {
        const file = await selectedFile(item, read, 'original');
        await archive.addBlob(reserve(item, file.filename), file.blob, { signal });
      } catch (error) {
        signal.throwIfAborted();
        if (!options) throw error;
        throw Object.assign(
          createGalleryUserFacingActionError(
            translate('gallery.folders.fileFailed').replace('{name}', () => item.filename)
          ),
          { failedItemId: item.id }
        );
      }
    }
    signal.throwIfAborted();
    await archive.close();
  } catch (error) {
    await archive.abort(error);
    throw error;
  } finally {
    await session?.release();
  }
}

export function createSelectionZipAction(controller: GallerySelectionController) {
  return async (withBusy: GalleryBusyAction, options?: GalleryZipOptions) => {
    const mediaItems = (options?.items ?? controller.state.selection.selectedItems).filter(
      galleryFile
    );
    if (mediaItems.length === 0) return;
    const { surface } = controller.actions;
    // The global runner reports failures in a banner. An open dialog also needs the
    // outcome so that it can keep the exact selection and destination for a retry.
    const run: GalleryBusyAction = options
      ? async (action) => {
          let failure: { error: unknown } | undefined;
          await withBusy(async () => {
            try {
              await action();
            } catch (error) {
              failure = { error };
              throw error;
            }
          });
          if (failure) throw failure.error;
        }
      : withBusy;
    if (mediaItems.length === 1 && !options?.preserve) {
      await downloadGalleryMediaFile(surface, run, mediaItems[0]!, 'original');
      return;
    }
    await withActiveDownload(surface, run, (signal) =>
      downloadFilesZip(mediaItems, signal, options)
    );
  };
}
