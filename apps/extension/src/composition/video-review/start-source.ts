import type { RecordingGroupMember } from '../../features/media-hub/recording-groups';
import type { VideoWorkspaceSummary } from '../persistence/review-workspaces/summaries';

export type StartProject = Pick<
  VideoWorkspaceSummary,
  'aggregateId' | 'sourceMediaId' | 'name' | 'updatedAt' | 'source' | 'unavailableReason'
> & { thumbnailId: string };

export interface StartVideo {
  id: string;
  filename: string;
  width: number | null;
  height: number | null;
  recordingGroup?: RecordingGroupMember;
  revision: string;
  incompleteGroup?: boolean;
}

export interface StartCatalog {
  projects: StartProject[];
  videos: StartVideo[];
}

export interface StartOperation {
  signal: AbortSignal;
  /** Call immediately before handing navigation to the host. */
  opening(): void;
}

export type OpenSavedVideo = (operation: StartOperation) => Promise<void>;

export interface ReviewStartSource {
  list(): Promise<StartCatalog>;
  subscribe(refresh: () => void): () => void;
  thumbnail(id: string, signal: AbortSignal): Promise<Blob | undefined>;
  open(id: string): Promise<unknown>;
  create(video: StartVideo, operation: StartOperation): Promise<unknown>;
  importVideo(
    file: File,
    signal: AbortSignal,
    asCopy: boolean
  ): Promise<'duplicate' | OpenSavedVideo>;
}
