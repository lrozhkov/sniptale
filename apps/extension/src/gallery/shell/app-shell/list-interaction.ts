import type { GalleryAppState } from '../../state/types';

/** One admission boundary for Library list commands while a workflow or preview owns input. */
export function isGalleryListInteractionEnabled(
  state: Pick<GalleryAppState, 'folders' | 'storage' | 'preview'>
): boolean {
  return !state.preview.session.item && isGalleryWorkflowIdle(state);
}

export function isGalleryWorkflowIdle(
  state: Pick<GalleryAppState, 'folders' | 'storage'>
): boolean {
  const storage = state.storage;
  return (
    !state.folders?.dialog &&
    !storage.libraryPage &&
    !storage.isBusy &&
    !storage.isLoading &&
    !storage.confirmDialog &&
    !storage.deletionRequest &&
    !storage.pendingImport &&
    !storage.pendingMediaImport &&
    !storage.pendingWebSnapshotImport &&
    !storage.pendingExport &&
    !storage.activeImport
  );
}
