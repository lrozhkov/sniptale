import { createContext } from 'react';
import type { EffectBundleCatalogListItem } from '../../features/video/project/effect-bundle/catalog';
import type { GallerySavedView } from '../persistence/gallery-saved-views';
import type { LibraryFilterItem } from '../../features/media-hub/library-filters';
import type { MediaLibraryItem } from '../persistence/media-library/contracts';
import type { PickerChoice } from '../library-preview/catalog';
import type { MediaHubBackupExportOptions } from '../../workflows/media-hub-backup';

export type ReviewAudioAsset = { filename: string; duration?: number };
export type PresentationCard = LibraryFilterItem &
  PickerChoice &
  Pick<MediaLibraryItem, 'kind' | 'id' | 'lifecycle' | 'savedIndependently'> & {
    microphone?: true;
  };

type SequenceCard = Pick<
  PresentationCard,
  'kind' | 'mimeType' | 'lifecycle' | 'savedIndependently' | 'microphone'
> &
  Partial<Pick<MediaLibraryItem, 'recordingGroup'>>;

/** Audio-only WebM can have a video MIME label. Only a group microphone is eligible here. */
export function sequenceMicrophoneEntry(item: SequenceCard) {
  return (
    item.savedIndependently !== false &&
    item.lifecycle?.trashedAt === undefined &&
    (item.recordingGroup?.role === 'microphone' || item.microphone === true)
  );
}

/** Only an independently saved, live video can be chosen from the sequence catalogue. */
export function sequenceLibraryEntry(item: SequenceCard) {
  return (
    item.savedIndependently !== false &&
    item.lifecycle?.trashedAt === undefined &&
    !sequenceMicrophoneEntry(item) &&
    (item.kind === 'video' || item.kind === 'recording' || item.kind === 'export') &&
    /^video\//i.test(item.mimeType)
  );
}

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
  importVideo?(
    file: File | import('./sequence-image').StillInput,
    copy: boolean,
    signal: AbortSignal
  ): Promise<string>;
  importAudio?(file: File, copy: boolean, signal: AbortSignal): Promise<string>;
  list(sequence?: true): Promise<[PresentationCard[], GallerySavedView[]]>;
  thumbnail(id: string, sequence?: true): Promise<string | null>;
};
export const ReviewPresentationContext = createContext<ReviewPresentationSource | null>(null);
