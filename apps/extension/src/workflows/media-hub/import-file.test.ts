// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import { importLocalMediaFile } from './import-file';

const mocks = vi.hoisted(() => ({
  sample: vi.fn(),
  dispose: vi.fn(),
  saveAsset: vi.fn(),
  saveRecordings: vi.fn(),
}));

vi.mock('./store', () => ({
  saveProjectAssetSafely: mocks.saveAsset,
  saveRecordingsBatchSafely: mocks.saveRecordings,
}));

vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  Input: class {
    dispose = mocks.dispose;
    computeDuration = async () => 6;
    getPrimaryVideoTrack = async () => ({
      getFirstTimestamp: async () => 0,
      getDisplayWidth: async () => 640,
      getDisplayHeight: async () => 360,
    });
  },
  VideoSampleSink: class {
    getSample = mocks.sample;
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('rejects revocation during video decode and saves once on retry', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const signal = new AbortController().signal;
  const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
  let allowed = true;
  const options = {
    attemptId: crypto.randomUUID(),
    assertCurrent() {
      if (!allowed) throw new Error('stale');
    },
  };
  const close = vi.fn();
  mocks.sample.mockImplementationOnce(async () => {
    allowed = false;
    return { close };
  });
  await expect(importLocalMediaFile(file, signal, options)).rejects.toThrow('stale');
  expect(mocks.saveRecordings).not.toHaveBeenCalled();
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();

  allowed = true;
  mocks.sample.mockResolvedValueOnce({ close });
  mocks.saveRecordings.mockImplementationOnce(async () => {
    allowed = false;
  });
  const id = await importLocalMediaFile(file, signal, options);
  expect(id).toEqual(expect.any(String));
  await expect(importLocalMediaFile(file, signal, options)).rejects.toThrow('stale');
  allowed = true;
  expect(await importLocalMediaFile(file, signal, options)).toBe(id);
  expect(mocks.saveRecordings).toHaveBeenCalledOnce();
});

it('stops a cancelled decode before publication and returns the saved recording ID on retry', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const controller = new AbortController();
  const close = vi.fn();
  mocks.sample.mockImplementationOnce(async () => {
    controller.abort();
    return { close };
  });
  const file = new File(['video'], 'clip.mp4', { lastModified: 150 });
  await expect(importLocalMediaFile(file, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mocks.saveRecordings).not.toHaveBeenCalled();
  expect(mocks.dispose).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();

  mocks.sample.mockResolvedValueOnce({ close });
  const id = await importLocalMediaFile(file, new AbortController().signal);
  expect(id).toEqual(expect.any(String));
  expect(mocks.saveRecordings).toHaveBeenCalledExactlyOnceWith([
    {
      id,
      createdAt: 150,
      filename: file.name,
      blob: expect.objectContaining({ type: 'video/mp4', size: file.size }),
      mediaMetadata: { kind: 'video', width: 640, height: 360, duration: 6 },
      mimeType: 'video/mp4',
    },
  ]);
  expect(mocks.dispose).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
});

it('rejects unsupported, empty and oversized files before decoding or writing', async () => {
  const signal = new AbortController().signal;
  const unsupported = new File(['text'], 'clip.mp4', { type: 'text/plain' });
  await expect(importLocalMediaFile(unsupported, signal)).rejects.toThrow('Unsupported media');
  const oversized = new File(['x'], 'clip.webm');
  Object.defineProperty(oversized, 'size', { value: Number.MAX_SAFE_INTEGER });
  for (const file of [new File([], 'empty.mp4'), oversized]) {
    await expect(importLocalMediaFile(file, signal)).rejects.toThrow('storage size limit');
  }
  expect(mocks.sample).not.toHaveBeenCalled();
  expect(mocks.saveRecordings).not.toHaveBeenCalled();
  expect(mocks.saveAsset).not.toHaveBeenCalled();
});

it('Повтор не сохраняет готовый файл второй раз', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const close = vi.fn();
  mocks.sample.mockResolvedValue({ close });
  const signal = new AbortController().signal;

  const videoFile = new File(['video-bytes'], 'clip.mp4', { type: 'video/mp4', lastModified: 200 });
  const attemptId = 'attempt-' + crypto.randomUUID();
  const firstId = await importLocalMediaFile(videoFile, signal, { attemptId });
  const retriedId = await importLocalMediaFile(videoFile, signal, { attemptId });

  expect(firstId).toEqual(expect.any(String));
  expect(retriedId).toBe(firstId);
  expect(mocks.saveRecordings).toHaveBeenCalledTimes(1);

  const audioFile = new File(['audio-bytes'], 'bgm.wav', { type: 'audio/wav', lastModified: 210 });
  const audioAttempt = 'audio-' + crypto.randomUUID();
  const audioId = await importLocalMediaFile(audioFile, signal, { attemptId: audioAttempt });
  const retriedAudioId = await importLocalMediaFile(audioFile, signal, { attemptId: audioAttempt });

  expect(audioId).toEqual(expect.any(String));
  expect(retriedAudioId).toBe(audioId);
  expect(mocks.saveAsset).toHaveBeenCalledTimes(1);
});
