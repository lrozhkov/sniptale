import { createContext } from 'react';
import type { EffectBundleCatalogListItem } from '../../features/video/project/effect-bundle/catalog';
import type { GallerySavedView } from '../../composition/persistence/gallery-saved-views';
import type { LibraryFilterItem } from '../../features/media-hub/library-filters';
import type { MediaLibraryItem } from '../../composition/persistence/media-library/contracts';
import type { MediaHubBackupExportOptions } from '../../workflows/media-hub-backup';

export type ReviewAudioAsset = { filename: string; duration?: number };
export type PresentationCard = LibraryFilterItem &
  Pick<MediaLibraryItem, 'kind' | 'id' | 'lifecycle'>;

/** A connected backup must use the revision accepted by the owning session. */
export type DownloadReviewBackup = (
  options: MediaHubBackupExportOptions,
  revision: number
) => Promise<void>;
export const ReviewBackupContext = createContext<DownloadReviewBackup | null>(null);

export type ReviewAudioSource = {
  initial: [string, ReviewAudioAsset][];
  assets(): Promise<[string, ReviewAudioAsset][]>;
  preview(id: string): Promise<{ url: string; type: string; size: number }>;
  waveform(): Promise<number[] | null>;
};

/** A remote failure keeps the selected source. Only local sessions use profile storage. */
export const ReviewAudioContext = createContext<ReviewAudioSource | null>(null);
export const ReviewCatalogContext = createContext<
  (() => Promise<EffectBundleCatalogListItem[]>) | null
>(null);
export type ReviewPresentationSource = {
  list(): Promise<[PresentationCard[], GallerySavedView[]]>;
  thumbnail(id: string): Promise<string | null>;
};
export const ReviewPresentationContext = createContext<ReviewPresentationSource | null>(null);
