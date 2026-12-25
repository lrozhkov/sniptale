// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isStillRecordingMediaId } from '../../features/media-hub/media-id';
import type { MediaLibraryEntry, MediaLibraryItem } from '../persistence/media-library/contracts';
import { ReviewPresentationContext, type ReviewPresentationSource } from './review-resources';
import { importSequenceImage } from './sequence-image';
import { importSequenceVideo } from './sequence-import';
import { useSequenceImport } from './use-sequence-import';

const io = vi.hoisted(() => ({
  importLocalMediaFile: vi.fn(),
  saveRecordingsBatchSafely: vi.fn(),
  prepareBackgroundImage: vi.fn(),
  readLibraryBackground: vi.fn(),
  getMediaAssetBlob: vi.fn(),
  getMediaLibraryEntry: vi.fn(),
  listMediaLibrary: vi.fn(),
}));

const codec = vi.hoisted(() => ({
  outputCreated: vi.fn(),
  canvasSourceCreated: vi.fn(),
  addVideoTrack: vi.fn(),
  start: vi.fn(),
  addFrame: vi.fn(),
  closeVideo: vi.fn(),
  finalize: vi.fn(),
  cancel: vi.fn(),
  lastTarget: null as { buffer: ArrayBuffer | null } | null,
}));

vi.mock('../../workflows/media-hub/import-file', () => ({
  importLocalMediaFile: io.importLocalMediaFile,
}));

vi.mock('../../workflows/media-hub/store', () => ({
  saveRecordingsBatchSafely: io.saveRecordingsBatchSafely,
}));

vi.mock('../../workflows/background-images/intake', () => ({
  prepareBackgroundImage: io.prepareBackgroundImage,
}));

vi.mock('../background-resources/acquisition', () => ({
  readLibraryBackground: io.readLibraryBackground,
}));

vi.mock('../persistence/media-library', () => ({
  getMediaAssetBlob: io.getMediaAssetBlob,
  getMediaLibraryEntry: io.getMediaLibraryEntry,
  listMediaLibrary: io.listMediaLibrary,
}));

vi.mock('mediabunny', () => ({
  QUALITY_VERY_HIGH: 'very-high',
  WebMOutputFormat: class {},
  BufferTarget: class {
    buffer: ArrayBuffer | null = null;
    constructor() {
      codec.lastTarget = this;
    }
  },
  CanvasSource: class {
    constructor(canvas: unknown, options: unknown) {
      codec.canvasSourceCreated(canvas, options);
    }
    add = codec.addFrame;
    close = codec.closeVideo;
  },
  Output: class {
    constructor(options: { format: unknown; target: { buffer: ArrayBuffer | null } }) {
      codec.outputCreated(options);
    }
    addVideoTrack = codec.addVideoTrack;
    start = codec.start;
    finalize = codec.finalize;
    cancel = codec.cancel;
  },
}));

const drawImageMock = vi.fn();
const createImageBitmapMock = vi.fn();
let canvasContext: { drawImage: typeof drawImageMock } | null = { drawImage: drawImageMock };
let createdCanvases: { width: number; height: number }[] = [];

class MockOffscreenCanvas {
  constructor(
    public readonly width: number,
    public readonly height: number
  ) {
    createdCanvases.push({ width, height });
  }

  getContext(type: string) {
    return type === '2d' ? canvasContext : null;
  }
}

function makeLibraryEntry(overrides: Partial<MediaLibraryEntry> = {}): MediaLibraryEntry {
  return {
    id: 'recording:existing',
    kind: 'video',
    source: { kind: 'recording', recordingId: 'existing' },
    filename: 'clip.mp4',
    originalFilename: 'clip.mp4',
    createdAt: 1000,
    updatedAt: 1000,
    size: 11,
    mimeType: 'video/mp4',
    width: 1280,
    height: 720,
    duration: 4,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    ...overrides,
  };
}

function makeLibraryItem(overrides: Partial<MediaLibraryItem> = {}): MediaLibraryItem {
  return {
    ...makeLibraryEntry(overrides),
    hasThumbnail: false,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountSequenceImport(
  onSaved: (id: string, filename: string, file: File) => void,
  initialConnection: ReviewPresentationSource | null = null
) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let state!: ReturnType<typeof useSequenceImport>;

  function Probe() {
    state = useSequenceImport(onSaved);
    return null;
  }

  async function render(connection: ReviewPresentationSource | null = initialConnection) {
    await act(async () => {
      root.render(
        connection ? (
          <ReviewPresentationContext.Provider value={connection}>
            <Probe />
          </ReviewPresentationContext.Provider>
        ) : (
          <Probe />
        )
      );
    });
  }

  return {
    get state() {
      return state;
    },
    render,
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  vi.stubGlobal('createImageBitmap', createImageBitmapMock);
  canvasContext = { drawImage: drawImageMock };
  createdCanvases = [];
  codec.lastTarget = null;
  codec.start.mockResolvedValue(undefined);
  codec.addFrame.mockResolvedValue(undefined);
  codec.cancel.mockResolvedValue(undefined);
  codec.finalize.mockImplementation(async () => {
    if (codec.lastTarget) codec.lastTarget.buffer = new Uint8Array([1, 2, 3, 4]).buffer;
  });
  io.listMediaLibrary.mockResolvedValue([]);
  io.getMediaAssetBlob.mockResolvedValue(undefined);
  io.getMediaLibraryEntry.mockResolvedValue(undefined);
  io.importLocalMediaFile.mockResolvedValue('rec-1');
  io.saveRecordingsBatchSafely.mockResolvedValue(undefined);
  io.prepareBackgroundImage.mockImplementation(async (file: File) => file);
  io.readLibraryBackground.mockImplementation(async (id: string) => ({
    file: new File(['still'], `${id}.png`, { type: 'image/png' }),
    originMediaId: id,
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('importSequenceVideo', () => {
  it('rejects non-video and unsupported files before inspecting the library or importing', async () => {
    const signal = new AbortController().signal;
    const image = new File(['png-bytes'], 'frame.png', { type: 'image/png' });
    const text = new File(['plain'], 'notes.txt', { type: 'text/plain' });

    await expect(importSequenceVideo(image, false, signal)).rejects.toThrow('video-required');
    await expect(importSequenceVideo(text, false, signal)).rejects.toThrow(
      'Unsupported media file.'
    );
    expect(io.listMediaLibrary).not.toHaveBeenCalled();
    expect(io.importLocalMediaFile).not.toHaveBeenCalled();
  });

  it('detects identical duplicates, ignores non-matches, and imports when copy is true', async () => {
    const file = new File(['video-bytes'], 'clip.mp4', { type: 'video/mp4' });
    io.listMediaLibrary.mockResolvedValue([
      makeLibraryItem({ id: 'recording:other', filename: 'other.mp4', size: file.size }),
      makeLibraryItem({ id: 'recording:missing', filename: 'CLIP.MP4', size: file.size }),
      makeLibraryItem({ id: 'recording:different', filename: 'clip.mp4', size: file.size }),
      makeLibraryItem({ id: 'recording:exact', filename: 'clip.mp4', size: file.size }),
    ]);
    io.getMediaAssetBlob.mockImplementation(async (id: string) => {
      if (id === 'recording:different') return new Blob(['other-bytes'], { type: 'video/mp4' });
      if (id === 'recording:exact') return new Blob(['video-bytes'], { type: 'video/mp4' });
      return undefined;
    });

    await expect(importSequenceVideo(file, false, new AbortController().signal)).resolves.toBe(
      'duplicate'
    );
    expect(io.getMediaAssetBlob).toHaveBeenCalledTimes(3);
    expect(io.importLocalMediaFile).not.toHaveBeenCalled();

    io.importLocalMediaFile.mockResolvedValueOnce('rec-copy');
    await expect(importSequenceVideo(file, true, new AbortController().signal)).resolves.toBe(
      'recording:rec-copy'
    );
    expect(io.listMediaLibrary).toHaveBeenCalledTimes(1);
    expect(io.importLocalMediaFile).toHaveBeenCalledOnce();
  });

  it('imports a non-duplicate video and rejects when local import returns no recording id', async () => {
    const file = new File(['unique-data'], 'take.webm', { type: 'video/webm' });
    io.listMediaLibrary.mockResolvedValue([
      makeLibraryItem({ id: 'recording:diff', filename: 'take.webm', size: file.size }),
    ]);
    io.getMediaAssetBlob.mockResolvedValue(new Blob(['other-bytes'], { type: 'video/webm' }));
    io.importLocalMediaFile.mockResolvedValueOnce('rec-42');

    await expect(importSequenceVideo(file, false, new AbortController().signal)).resolves.toBe(
      'recording:rec-42'
    );

    io.importLocalMediaFile.mockResolvedValueOnce(undefined);
    await expect(importSequenceVideo(file, true, new AbortController().signal)).rejects.toThrow(
      'video-required'
    );
  });

  it('aborts before work starts, during duplicate scan, and before local import', async () => {
    const file = new File(['video-bytes'], 'clip.mp4', { type: 'video/mp4' });

    const preAborted = new AbortController();
    preAborted.abort(new Error('pre-aborted'));
    await expect(importSequenceVideo(file, false, preAborted.signal)).rejects.toThrow(
      'pre-aborted'
    );
    expect(io.listMediaLibrary).not.toHaveBeenCalled();

    const duringList = new AbortController();
    io.listMediaLibrary.mockImplementationOnce(async () => {
      duringList.abort(new Error('list-aborted'));
      return [makeLibraryItem({ id: 'recording:one', filename: 'clip.mp4', size: file.size })];
    });
    await expect(importSequenceVideo(file, false, duringList.signal)).rejects.toThrow(
      'list-aborted'
    );
    expect(io.getMediaAssetBlob).not.toHaveBeenCalled();

    const afterScan = new AbortController();
    io.listMediaLibrary.mockResolvedValueOnce([
      makeLibraryItem({ id: 'recording:one', filename: 'clip.mp4', size: file.size }),
    ]);
    io.getMediaAssetBlob.mockImplementationOnce(async () => {
      afterScan.abort(new Error('after-scan'));
      return undefined;
    });
    await expect(importSequenceVideo(file, false, afterScan.signal)).rejects.toThrow('after-scan');
    expect(io.importLocalMediaFile).not.toHaveBeenCalled();
  });
});

describe('importSequenceImage', () => {
  it('encodes an uploaded image with bounded even dimensions and saves a temporary still recording', async () => {
    const sourceFile = new File(['raw'], 'poster.svg', { type: 'image/svg+xml' });
    const preparedFile = new File(['png'], 'poster.png', { type: 'image/png' });
    const closeBitmap = vi.fn();
    io.prepareBackgroundImage.mockResolvedValueOnce(preparedFile);
    createImageBitmapMock.mockResolvedValueOnce({
      width: 6000,
      height: 3001,
      close: closeBitmap,
    });

    const controller = new AbortController();
    const mediaId = await importSequenceImage({ file: sourceFile }, controller.signal);

    expect(isStillRecordingMediaId(mediaId)).toBe(true);
    expect(io.prepareBackgroundImage).toHaveBeenCalledWith(sourceFile, controller.signal);
    expect(createdCanvases).toEqual([{ width: 4096, height: 2048 }]);
    expect(drawImageMock).toHaveBeenCalledWith(
      expect.objectContaining({ width: 6000, height: 3001 }),
      0,
      0,
      4096,
      2048
    );
    expect(codec.canvasSourceCreated).toHaveBeenCalledWith(expect.any(MockOffscreenCanvas), {
      codec: 'vp9',
      quality: 'very-high',
      alpha: 'keep',
    });
    expect(codec.addVideoTrack).toHaveBeenCalledWith(expect.anything(), { frameRate: 30 });
    expect(codec.start).toHaveBeenCalledOnce();
    expect(codec.addFrame).toHaveBeenNthCalledWith(1, 0, 1 / 30, { keyFrame: true });
    expect(codec.addFrame).toHaveBeenNthCalledWith(2, 1 / 30, 1 / 30, { keyFrame: true });
    expect(codec.closeVideo).toHaveBeenCalledOnce();
    expect(codec.finalize).toHaveBeenCalledOnce();
    expect(codec.cancel).not.toHaveBeenCalled();
    expect(closeBitmap).toHaveBeenCalledOnce();
    expect(io.saveRecordingsBatchSafely).toHaveBeenCalledWith([
      {
        id: mediaId.replace(/^recording:/, ''),
        filename: 'poster.png.webm',
        storageClass: 'temporary',
        blob: expect.objectContaining({ type: 'video/webm', size: 4 }),
        mimeType: 'video/webm',
        mediaMetadata: { kind: 'video', width: 4096, height: 2048, duration: 2 / 30 },
      },
    ]);
  });

  it('imports an independently saved library image', async () => {
    const signal = new AbortController().signal;
    io.getMediaLibraryEntry.mockResolvedValueOnce(undefined);
    await expect(importSequenceImage({ libraryId: 'missing' }, signal)).rejects.toThrow(
      'unavailable'
    );

    io.getMediaLibraryEntry.mockResolvedValueOnce(
      makeLibraryEntry({ id: 'project-only', kind: 'image', savedIndependently: false })
    );
    await expect(importSequenceImage({ libraryId: 'project-only' }, signal)).rejects.toThrow(
      'unavailable'
    );
    expect(io.readLibraryBackground).not.toHaveBeenCalled();

    const closeBitmap = vi.fn();
    io.getMediaLibraryEntry.mockResolvedValueOnce(
      makeLibraryEntry({ id: 'lib-1', kind: 'image', savedIndependently: true })
    );
    io.readLibraryBackground.mockResolvedValueOnce({
      file: new File(['webp'], 'slide.webp', { type: 'image/webp' }),
      originMediaId: 'lib-1',
    });
    createImageBitmapMock.mockResolvedValueOnce({ width: 1, height: 1, close: closeBitmap });

    const mediaId = await importSequenceImage({ libraryId: 'lib-1' }, signal);
    expect(isStillRecordingMediaId(mediaId)).toBe(true);
    expect(io.readLibraryBackground).toHaveBeenCalledWith('lib-1', signal);
    expect(createdCanvases).toEqual([{ width: 2, height: 2 }]);
    expect(closeBitmap).toHaveBeenCalledOnce();
  });

  it('fails cleanly when 2d context, encoding, or output buffer fails and always closes the bitmap', async () => {
    const file = new File(['png'], 'bad.png', { type: 'image/png' });
    const signal = new AbortController().signal;

    const closeNoContext = vi.fn();
    canvasContext = null;
    createImageBitmapMock.mockResolvedValueOnce({ width: 100, height: 100, close: closeNoContext });
    await expect(importSequenceImage({ file }, signal)).rejects.toThrow('image-unavailable');
    expect(closeNoContext).toHaveBeenCalledOnce();
    expect(codec.start).not.toHaveBeenCalled();

    canvasContext = { drawImage: drawImageMock };
    const closeEncodeFail = vi.fn();
    createImageBitmapMock.mockResolvedValueOnce({
      width: 100,
      height: 100,
      close: closeEncodeFail,
    });
    codec.addFrame.mockRejectedValueOnce(new Error('vp9-encode-failed'));
    codec.cancel.mockRejectedValueOnce(new Error('cancel-ignored'));
    await expect(importSequenceImage({ file }, signal)).rejects.toThrow('vp9-encode-failed');
    expect(codec.cancel).toHaveBeenCalledOnce();
    expect(closeEncodeFail).toHaveBeenCalledOnce();

    const closeNoBuffer = vi.fn();
    createImageBitmapMock.mockResolvedValueOnce({ width: 100, height: 100, close: closeNoBuffer });
    codec.finalize.mockResolvedValueOnce(undefined);
    await expect(importSequenceImage({ file }, signal)).rejects.toThrow('image-unavailable');
    expect(closeNoBuffer).toHaveBeenCalledOnce();
    expect(io.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  });

  it('cancels before decode, after decode, during frame encoding, and before persistence', async () => {
    const file = new File(['png'], 'cancel.png', { type: 'image/png' });

    const preAborted = new AbortController();
    preAborted.abort(new Error('already-cancelled'));
    await expect(importSequenceImage({ file }, preAborted.signal)).rejects.toThrow(
      'already-cancelled'
    );
    expect(io.prepareBackgroundImage).not.toHaveBeenCalled();

    const afterBitmap = new AbortController();
    const closeAfterBitmap = vi.fn();
    createImageBitmapMock.mockImplementationOnce(async () => {
      afterBitmap.abort(new Error('aborted-after-bitmap'));
      return { width: 640, height: 360, close: closeAfterBitmap };
    });
    await expect(importSequenceImage({ file }, afterBitmap.signal)).rejects.toThrow(
      'aborted-after-bitmap'
    );
    expect(closeAfterBitmap).toHaveBeenCalledOnce();
    expect(codec.start).not.toHaveBeenCalled();

    const duringFrames = new AbortController();
    const closeDuringFrames = vi.fn();
    createImageBitmapMock.mockResolvedValueOnce({
      width: 640,
      height: 360,
      close: closeDuringFrames,
    });
    codec.addFrame.mockImplementationOnce(async () => {
      duringFrames.abort(new Error('aborted-in-loop'));
    });
    await expect(importSequenceImage({ file }, duringFrames.signal)).rejects.toThrow(
      'aborted-in-loop'
    );
    expect(codec.cancel).toHaveBeenCalledOnce();
    expect(closeDuringFrames).toHaveBeenCalledOnce();

    const beforeSave = new AbortController();
    const closeBeforeSave = vi.fn();
    createImageBitmapMock.mockResolvedValueOnce({
      width: 640,
      height: 360,
      close: closeBeforeSave,
    });
    codec.finalize.mockImplementationOnce(async () => {
      if (codec.lastTarget) codec.lastTarget.buffer = new Uint8Array([9, 8]).buffer;
      beforeSave.abort(new Error('aborted-before-save'));
    });
    await expect(importSequenceImage({ file }, beforeSave.signal)).rejects.toThrow(
      'aborted-before-save'
    );
    expect(closeBeforeSave).toHaveBeenCalledOnce();
    expect(io.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  });
});

describe('useSequenceImport', () => {
  it('handles local duplicate, copy retry, and failure recovery through importSequenceVideo', async () => {
    const onSaved = vi.fn();
    const harness = mountSequenceImport(onSaved);
    const duplicateFile = new File(['same-bytes'], 'dup.mp4', { type: 'video/mp4' });
    const badFile = new File(['png'], 'not-video.png', { type: 'image/png' });

    io.listMediaLibrary.mockResolvedValue([
      makeLibraryItem({ id: 'recording:dup', filename: 'dup.mp4', size: duplicateFile.size }),
    ]);
    io.getMediaAssetBlob.mockResolvedValue(new Blob(['same-bytes'], { type: 'video/mp4' }));
    io.importLocalMediaFile.mockResolvedValue('rec-copied');

    try {
      await harness.render(null);
      expect(harness.state).toMatchObject({
        available: true,
        busy: false,
        failed: false,
        duplicate: null,
      });

      await act(async () => {
        await harness.state.upload(duplicateFile);
      });
      expect(harness.state).toMatchObject({
        busy: false,
        failed: false,
        duplicate: duplicateFile,
      });
      expect(onSaved).not.toHaveBeenCalled();

      await act(async () => {
        await harness.state.upload(badFile);
      });
      expect(harness.state).toMatchObject({
        busy: false,
        failed: true,
        duplicate: null,
      });

      await act(async () => {
        await harness.state.upload(duplicateFile, true);
      });
      expect(harness.state).toMatchObject({
        busy: false,
        failed: false,
        duplicate: null,
      });
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(
        'recording:rec-copied',
        'dup.mp4',
        duplicateFile
      );
    } finally {
      await harness.unmount();
    }
  });

  it('tracks availability, ignores concurrent uploads, and fails on empty connected results', async () => {
    const onSaved = vi.fn();
    const readonlySource: ReviewPresentationSource = {
      list: async () => [[], []],
      thumbnail: async () => null,
    };
    const pending = createDeferred<string>();
    const importVideo = vi
      .fn<NonNullable<ReviewPresentationSource['importVideo']>>()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValueOnce('');
    const connectedSource: ReviewPresentationSource = {
      importVideo,
      list: async () => [[], []],
      thumbnail: async () => null,
    };
    const harness = mountSequenceImport(onSaved, readonlySource);
    const first = new File(['one'], 'one.mp4', { type: 'video/mp4' });
    const second = new File(['two'], 'two.mp4', { type: 'video/mp4' });

    try {
      await harness.render(readonlySource);
      expect(harness.state.available).toBe(false);

      await act(async () => {
        await harness.state.upload(first);
      });
      expect(harness.state).toMatchObject({ busy: false, failed: true, duplicate: null });

      await harness.render(connectedSource);
      expect(harness.state.available).toBe(true);

      let activeUpload!: Promise<void>;
      await act(async () => {
        activeUpload = harness.state.upload(first);
        await Promise.resolve();
      });
      expect(harness.state.busy).toBe(true);

      await act(async () => {
        await harness.state.upload(second);
      });
      expect(importVideo).toHaveBeenCalledTimes(1);

      await act(async () => {
        pending.resolve('recording:connected-1');
        await activeUpload;
      });
      expect(harness.state).toMatchObject({ busy: false, failed: false, duplicate: null });
      expect(onSaved).toHaveBeenCalledExactlyOnceWith('recording:connected-1', 'one.mp4', first);

      await act(async () => {
        await harness.state.upload(second);
      });
      expect(harness.state).toMatchObject({ busy: false, failed: true, duplicate: null });
      expect(onSaved).toHaveBeenCalledTimes(1);
    } finally {
      await harness.unmount();
    }
  });

  it('aborts in-flight uploads on connection switch and unmount without publishing stale outcomes', async () => {
    const onSaved = vi.fn();
    const file = new File(['stream'], 'live.mp4', { type: 'video/mp4' });
    const firstDeferred = createDeferred<string>();
    const secondDeferred = createDeferred<string>();
    let firstSignal: AbortSignal | undefined;
    let secondSignal: AbortSignal | undefined;

    const firstSource: ReviewPresentationSource = {
      importVideo: (_file, _copy, signal) => {
        firstSignal = signal;
        return firstDeferred.promise;
      },
      list: async () => [[], []],
      thumbnail: async () => null,
    };
    const secondSource: ReviewPresentationSource = {
      importVideo: (_file, _copy, signal) => {
        secondSignal = signal;
        return secondDeferred.promise;
      },
      list: async () => [[], []],
      thumbnail: async () => null,
    };
    const harness = mountSequenceImport(onSaved, firstSource);

    try {
      await harness.render(firstSource);

      let switchedUpload!: Promise<void>;
      await act(async () => {
        switchedUpload = harness.state.upload(file);
        await Promise.resolve();
      });
      expect(firstSignal?.aborted).toBe(false);

      await harness.render(secondSource);
      expect(firstSignal?.aborted).toBe(true);

      await act(async () => {
        firstDeferred.reject(new Error('late-failure'));
        await switchedUpload;
      });
      expect(harness.state.failed).toBe(false);
      expect(onSaved).not.toHaveBeenCalled();

      let unmountedUpload!: Promise<void>;
      await act(async () => {
        unmountedUpload = harness.state.upload(file);
        await Promise.resolve();
      });
      expect(secondSignal?.aborted).toBe(false);

      await harness.unmount();
      expect(secondSignal?.aborted).toBe(true);

      await act(async () => {
        secondDeferred.resolve('recording:stale');
        await unmountedUpload;
      });
      expect(onSaved).not.toHaveBeenCalled();
    } finally {
      await harness.unmount();
    }
  });
});
