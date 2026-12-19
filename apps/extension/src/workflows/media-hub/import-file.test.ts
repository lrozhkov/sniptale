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
