import type { GalleryZipOptions } from '../folders/paths';
import type { SelectedFolderBackup } from './backup';
import type { GalleryDeletionOpening } from '../deletion/types';
import type {
  MediaHubBackupExportOptions,
  MediaHubImportConflictStrategy,
  MediaHubLocalBackupSummary,
} from '../../../workflows/media-hub-backup/index';
import type { GalleryItem } from '../items';
import type { MediaFileImportConflictStrategy } from '../import-types';

export interface UseGalleryAppActionsResult {
  backup: {
    closePendingExport: () => void;
    confirmExport: (options: MediaHubBackupExportOptions) => Promise<void>;
    exportBackup: (folder?: SelectedFolderBackup) => Promise<void>;
    inspectExport: (options: MediaHubBackupExportOptions) => Promise<MediaHubLocalBackupSummary>;
  };
  importing: {
    cancelActiveImport: () => void;
    closePendingImport: () => void;
    closePendingMediaImport: () => void;
    closePendingWebSnapshotImport: () => void;
    confirmWebSnapshotImport: () => Promise<void>;
    confirmMediaFileImport: (strategy: MediaFileImportConflictStrategy) => Promise<void>;
    dismissActiveImport: () => void;
    importBackup: (strategy: MediaHubImportConflictStrategy) => Promise<void>;
    importSelectedFile: (file: File | null) => Promise<void>;
    importMediaFiles: (files: File[]) => Promise<void>;
    importDroppedFiles: (files: File[]) => Promise<void>;
    inspectWebSnapshot: (file: File | null) => Promise<void>;
  };
  preview: {
    backup: (item: GalleryItem) => Promise<void>;
    close: () => Promise<void>;
    copy: () => Promise<boolean>;
    download: () => Promise<boolean>;
    downloadOriginal: () => Promise<boolean>;
    navigate: (target: GalleryItem) => Promise<void>;
    launchPage?: import('./library-page').LaunchLibraryPage;
    openInEditor: (item: GalleryItem, tab?: boolean) => void;
    openSnapshotScreenshotInEditor: (tab?: boolean) => void;
    resetChanges: () => void;
    restoreOriginal: () => void;
    saveCopy: () => Promise<boolean>;
    saveMetadata: () => Promise<void>;
  };
  selection: {
    restoreTrash?: (targets: GalleryItem[]) => Promise<boolean>;
    applyTag: (tag?: string) => Promise<void>;
    deleteMany: (targets: GalleryItem[], opening?: GalleryDeletionOpening) => Promise<void>;
    downloadBackup: () => Promise<void>;
    downloadZip: (options?: GalleryZipOptions) => Promise<void>;
  };
}
