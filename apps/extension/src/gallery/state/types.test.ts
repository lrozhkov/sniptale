import type { RetainedLibraryPlan } from '../../workflows/sync-transfer/retained-library';
import { expectTypeOf, it } from 'vitest';
import type {
  MediaHubBackupExportOptions,
  MediaHubLocalBackupSummary,
} from '../../workflows/media-hub-backup/index';
import type {
  GalleryFolderDialog,
  GalleryFolders,
  PendingExportState as LibraryPendingExportState,
} from '../library/types';
import type {
  GalleryFolderDialog as StateFolderDialog,
  GalleryFolders as StateFolders,
  useGalleryFolders,
} from './useGalleryFolders';
import type { GalleryAppState, PendingExportState } from './types';

it('keeps pending backup export state on the gallery app surface contract', () => {
  expectTypeOf<PendingExportState>().toEqualTypeOf<LibraryPendingExportState>();
  expectTypeOf<PendingExportState>().toEqualTypeOf<{
    options: MediaHubBackupExportOptions;
    summary: MediaHubLocalBackupSummary | null;
    preparation?: RetainedLibraryPlan;
    omittedRootCount?: number;
    selectedVersions?: {
      selection: RetainedLibraryPlan['missing'][number];
      draft: boolean;
      web: boolean;
    }[];
  }>();
  expectTypeOf<
    GalleryAppState['storage']['pendingExport']
  >().toEqualTypeOf<PendingExportState | null>();
});

it('keeps the folder hook and state exports compatible with library consumers', () => {
  expectTypeOf<StateFolderDialog>().toEqualTypeOf<GalleryFolderDialog>();
  expectTypeOf<StateFolders>().toEqualTypeOf<GalleryFolders>();
  expectTypeOf<ReturnType<typeof useGalleryFolders>>().toEqualTypeOf<GalleryFolders>();
});
