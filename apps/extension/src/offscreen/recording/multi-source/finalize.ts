import { createLogger } from '@sniptale/platform/observability/logger';
import { saveRecordingsBatchWithCompletionSafely } from '../../../workflows/media-hub/store';
import { loadSettings } from '../../../composition/persistence/settings';
import {
  DEFAULT_LOCAL_STORAGE_POLICY,
  resolveInitialStorageClass,
} from '../../../composition/persistence/library-lifecycle';
import { notifyMultiSourceSaved, notifyMultiSourceStopped } from './messages';
import type { MultiSourceRecorder, MultiSourceSession } from './state';
import { requireRecordingDimensions } from './dimensions';
import type { RecordingGroupMember } from '../../../features/media-hub/recording-groups';

const logger = createLogger({ namespace: 'OffscreenMultiSourceFinalize' });

function requireSourceDimensions(source: MultiSourceRecorder): { height: number; width: number } {
  return requireRecordingDimensions(
    source,
    `Multi-source recording dimensions are unavailable for source ${source.sourceIndex + 1}.`
  );
}

function requireArtifact(source: Pick<MultiSourceRecorder, 'artifact' | 'recordingId'>) {
  if (!source.artifact || source.artifact.size <= 0) {
    throw new Error(`Recording ${source.recordingId} has no finalized media to save.`);
  }
  return source.artifact;
}

function validateSessionForFinalization(session: MultiSourceSession): void {
  if (session.recorders.length === 0) {
    throw new Error('Multi-source recording has no video sources to save.');
  }
  session.recorders.forEach(requireSourceDimensions);
  session.recorders.forEach(requireArtifact);
  if (session.audioRecorder) requireArtifact(session.audioRecorder);
  if (session.webcamRecorder) requireArtifact(session.webcamRecorder);
}

function buildRecordingGroupMember(
  session: MultiSourceSession,
  order: number,
  role: RecordingGroupMember['role'],
  sourceLabel: string | null,
  dimensions?: { height: number; width: number }
): RecordingGroupMember {
  return {
    ...(dimensions ? { dimensions } : {}),
    groupId: session.recordingId,
    order,
    role,
    sourceLabel,
  };
}

function buildRecordingBatchInputs(
  session: MultiSourceSession,
  storageClass: 'temporary' | 'library'
) {
  const sourceInputs = session.recorders.map((source, order) => ({
    source,
    recordingGroup: buildRecordingGroupMember(
      session,
      order,
      'display',
      source.label,
      requireSourceDimensions(source)
    ),
  }));
  const microphoneInput = session.audioRecorder
    ? {
        source: session.audioRecorder,
        recordingGroup: buildRecordingGroupMember(session, sourceInputs.length, 'microphone', null),
      }
    : null;
  const webcamInput = session.webcamRecorder
    ? {
        source: session.webcamRecorder,
        recordingGroup: buildRecordingGroupMember(
          session,
          sourceInputs.length + (microphoneInput ? 1 : 0),
          'webcam',
          session.webcamRecorder.sourceLabel,
          requireRecordingDimensions(
            session.webcamRecorder,
            'Webcam recording dimensions are unavailable.'
          )
        ),
      }
    : null;

  return [...sourceInputs, microphoneInput, webcamInput]
    .filter((input): input is NonNullable<typeof input> => input !== null)
    .map(({ recordingGroup, source }) => {
      const artifact = source.artifact!;
      return {
        filename: artifact.filename,
        id: source.recordingId,
        preparedAsset: artifact.asset,
        ...(artifact.recoverySource ? { recoverySource: artifact.recoverySource } : {}),
        recordingGroup,
        storageClass,
      };
    });
}

export async function finalizeSession(session: MultiSourceSession): Promise<void> {
  validateSessionForFinalization(session);
  const primaryRecordingId = session.recorders[0]?.recordingId;
  if (!primaryRecordingId) throw new Error('Multi-source recording has no saved video source.');
  const completion = {
    primaryRecordingId,
    projectId: null,
    recordingId: session.recordingId,
  };
  const settings = await loadSettings().catch(() => null);
  const storageClass = resolveInitialStorageClass(
    settings ?? { localStoragePolicy: DEFAULT_LOCAL_STORAGE_POLICY },
    'recording'
  );
  await saveRecordingsBatchWithCompletionSafely(
    buildRecordingBatchInputs(session, storageClass),
    completion
  );
  await session.staging.delete().catch((error) => {
    logger.warn('Committed multi-source staging cleanup failed; orphan recovery will retry', {
      errorMessage: error instanceof Error ? error.message : String(error),
      recordingId: session.recordingId,
    });
  });

  await notifyMultiSourceSaved(completion);
  await notifyMultiSourceStopped(session.recordingId);
}
