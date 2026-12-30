import { openLibraryTab, type LaunchLibraryPage } from './library-page';
import { translate } from '../../../platform/i18n';
import {
  importWebSnapshotPackage,
  inspectWebSnapshotImport,
} from '../../../workflows/page-package/import';
import type { GalleryImportController } from './controller-types';
import type { GalleryBusyAction } from './shared';
import { createGalleryUserFacingActionError } from './shared';
import { resolveMediaImportMimeType } from '../../../features/media-hub/media-import-profile';

function importErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (/standard Web Snapshot|unsupported|manifest is invalid/iu.test(message)) {
    return translate('gallery.importModal.webSnapshotUnsupported');
  }
  if (/too large|resource profile|too many|byte budget|safe limits/iu.test(message)) {
    return translate('gallery.importModal.webSnapshotLimits');
  }
  return translate('gallery.importModal.webSnapshotInvalid');
}

export function createInspectWebSnapshotImportAction(
  controller: GalleryImportController,
  withBusy: GalleryBusyAction
) {
  return async (file: File | null): Promise<void> => {
    if (!file) return;
    await withBusy(async () => {
      try {
        const inspection = await inspectWebSnapshotImport(file);
        controller.actions.surface.setPendingWebSnapshotImport({ file, inspection });
      } catch (error) {
        throw createGalleryUserFacingActionError(importErrorMessage(error));
      }
    });
    if (controller.refs.webSnapshotImportInputRef.current) {
      controller.refs.webSnapshotImportInputRef.current.value = '';
    }
  };
}

export function createImportDroppedLibraryFilesAction(
  controller: GalleryImportController,
  inspectWebSnapshot: ReturnType<typeof createInspectWebSnapshotImportAction>,
  importMediaFiles: (files: File[]) => Promise<void>
) {
  return async (files: File[]): Promise<void> => {
    if (files.length === 0) return;
    if (files.every((file) => resolveMediaImportMimeType(file) !== null)) {
      await importMediaFiles(files);
      return;
    }
    if (files.length === 1 && files[0]?.name.toLowerCase().endsWith('.sniptale-page-package.zip')) {
      await inspectWebSnapshot(files[0]);
      return;
    }
    controller.actions.surface.setBanner(translate('gallery.importModal.libraryDropUnsupported'));
  };
}

export function createConfirmWebSnapshotImportAction(
  controller: GalleryImportController,
  withBusy: GalleryBusyAction,
  launch: LaunchLibraryPage = openLibraryTab
) {
  return async (): Promise<void> => {
    const pending = controller.state.storage.pendingWebSnapshotImport;
    if (!pending) return;
    await withBusy(async () => {
      let assetId: string;
      try {
        ({ assetId } = await importWebSnapshotPackage(pending.file));
      } catch (error) {
        throw createGalleryUserFacingActionError(importErrorMessage(error));
      }
      controller.actions.surface.setPendingWebSnapshotImport(null);
      let refreshFailed = false;
      try {
        await controller.actions.storage.refresh();
      } catch {
        refreshFailed = true;
      }
      controller.state.folders?.offerImport([assetId]);
      try {
        await launch({ kind: 'archive', snapshotId: assetId });
      } catch {
        controller.actions.surface.setBanner(
          translate('gallery.importModal.webSnapshotImportedOpenFailed')
        );
        return;
      }
      if (refreshFailed) {
        controller.actions.surface.setBanner(
          translate('gallery.importModal.webSnapshotImportedRefreshFailed')
        );
      }
    });
  };
}
