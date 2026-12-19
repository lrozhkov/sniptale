import { type FilenameSession } from '../../../workflows/file-naming/index';
import type { VideoRecordingSettings } from '@sniptale/runtime-contracts/video/types/types';
import type { RecordingStagingCoordinator } from '../../../composition/persistence/recordings/staging';
import { createWebcamSidecarRecorder } from '../sidecar';
import type { RecordingSidecarRecorder } from '../sidecar/types';

export function createMultiSourceWebcamRecorder(params: {
  filenameSession?: FilenameSession;
  baseRecordingId: string;
  coordinator: RecordingStagingCoordinator;
  settings: VideoRecordingSettings;
}): Promise<RecordingSidecarRecorder | null> {
  return createWebcamSidecarRecorder(params);
}

export function stopWebcamRecorderStream(source: RecordingSidecarRecorder | null): void {
  source?.release();
}
