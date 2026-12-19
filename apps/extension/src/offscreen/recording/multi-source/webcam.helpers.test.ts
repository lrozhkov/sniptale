import { expect, it, vi } from 'vitest';
import type { RecordingSidecarRecorder } from '../sidecar/types';
import { stopWebcamRecorderStream } from './webcam';
import { createPreparedRecordingAssetForTest } from '../../../composition/persistence/recordings/staging/test-support';

function createWebcamRecorder(
  overrides: Partial<RecordingSidecarRecorder> = {}
): RecordingSidecarRecorder {
  const file = new File(['webcam'], 'webcam.webm', { type: 'video/webm' });
  return {
    artifact: {
      artifactId: 'rec-webcam',
      asset: createPreparedRecordingAssetForTest(file, 'rec-webcam'),
      filename: file.name,
      mimeType: file.type,
      size: file.size,
    },
    artifactSession: {
      abort: vi.fn(),
      recorder: {} as MediaRecorder,
      setLifecycleCallbacks: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    },
    filenameSuffix: 'webcam',
    kind: 'webcam',
    recorder: {} as MediaRecorder,
    release: vi.fn(),
    recordingId: 'rec-webcam',
    sourceLabel: null,
    stream: {} as MediaStream,
    trackSettings: { height: 720, width: 1280 },
    ...overrides,
  };
}

it('stops webcam recorder streams when rollback owns a created recorder', () => {
  const release = vi.fn();
  const recorder = createWebcamRecorder({
    release,
  });

  stopWebcamRecorderStream(null);
  stopWebcamRecorderStream(recorder);
  expect(release).toHaveBeenCalledOnce();
});
