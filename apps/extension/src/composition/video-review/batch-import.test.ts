// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { STILL_CLIP_SECONDS } from '../../features/video/review/montage/model';
import { UnsupportedAudioFileError } from '../../workflows/video-review/audio-import';
import type { ReviewPresentationSource } from './review-resources';
import {
  classifyBatchFile,
  clearInternalDrag,
  consumePendingStartBatchFiles,
  createBatchEntries,
  dispatchTimelineDrop,
  getInternalDrag,
  MAX_STILL_BATCH_SECONDS,
  MIN_STILL_BATCH_SECONDS,
  moveBatchEntry,
  partitionStartFiles,
  peekPendingStartBatchFiles,
  planBatchPlacement,
  prepareBatchEntry,
  removeBatchEntry,
  setPendingStartBatchFiles,
  startInternalDrag,
  subscribeInternalDrag,
  subscribeTimelineDrop,
  updateBatchEntryAudioLane,
  updateBatchEntryDuration,
  type BatchEntry,
} from './batch-import';

const io = vi.hoisted(() => ({
  importSequenceVideoDetailed: vi.fn(),
  importSequenceAudio: vi.fn(),
  importSequenceImage: vi.fn(),
  inspectReviewAudio: vi.fn(),
}));

vi.mock('./sequence-import', () => ({
  importSequenceVideoDetailed: io.importSequenceVideoDetailed,
  importSequenceAudio: io.importSequenceAudio,
}));

vi.mock('./sequence-image', () => ({
  importSequenceImage: io.importSequenceImage,
}));

vi.mock('../../workflows/video-review/audio-import', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/audio-import')>()),
  inspectReviewAudio: io.inspectReviewAudio,
}));

beforeEach(() => {
  vi.clearAllMocks();
  clearInternalDrag();
  consumePendingStartBatchFiles();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearInternalDrag();
  consumePendingStartBatchFiles();
});

describe('batch-import helpers', () => {
  it('classifies video, image, audio, and unsupported files', () => {
    expect(classifyBatchFile(new File(['v'], 'clip.mp4', { type: 'video/mp4' }))).toBe('video');
    expect(classifyBatchFile(new File(['i'], 'cover.png', { type: 'image/png' }))).toBe('image');
    expect(classifyBatchFile(new File(['a'], 'bgm.mp3', { type: 'audio/mpeg' }))).toBe('audio');
    expect(classifyBatchFile(new File(['t'], 'notes.txt', { type: 'text/plain' }))).toBeNull();
  });

  it('reorders, removes, updates still duration with clamping, and switches audio lane', () => {
    const entries = createBatchEntries([
      { kind: 'file', file: new File(['v'], 'a.mp4', { type: 'video/mp4' }) },
      { kind: 'file', file: new File(['i'], 'b.png', { type: 'image/png' }) },
      { kind: 'file', file: new File(['a'], 'c.wav', { type: 'audio/wav' }) },
    ]);
    const moved = moveBatchEntry(entries, 1, 0);
    expect(moved.map((e) => e.filename)).toEqual(['b.png', 'a.mp4', 'c.wav']);

    const imgId = moved[0]!.id;
    expect(updateBatchEntryDuration(moved, imgId, 0.01)[0]!.duration).toBe(MIN_STILL_BATCH_SECONDS);
    expect(updateBatchEntryDuration(moved, imgId, 999)[0]!.duration).toBe(MAX_STILL_BATCH_SECONDS);
    expect(updateBatchEntryDuration(moved, imgId, 4.5)[0]!.duration).toBe(4.5);

    const audioId = moved[2]!.id;
    expect(updateBatchEntryAudioLane(moved, audioId, 'voiceover')[2]!.audioLane).toBe('voiceover');

    expect(removeBatchEntry(moved, imgId).map((e) => e.filename)).toEqual(['a.mp4', 'c.wav']);
  });

  it('detects in-batch and library duplicates and allows reusing existing without re-saving', async () => {
    const first = new File(['same-bytes'], 'clip.mp4', { type: 'video/mp4' });
    const dup = new File(['same-bytes'], 'clip.mp4', { type: 'video/mp4' });
    const entries = createBatchEntries([
      { kind: 'file', file: first },
      { kind: 'file', file: dup },
    ]);
    const previewSequenceInsert = vi.fn(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 5,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v1',
    }));
    io.importSequenceVideoDetailed.mockResolvedValueOnce({
      kind: 'imported',
      mediaId: 'recording:first',
    });

    const controller = new AbortController();
    const deps = {
      connection: null,
      previewSequenceInsert,
      admission: { signal: controller.signal },
    };

    const readyFirst = await prepareBatchEntry(entries[0]!, entries, deps);
    expect(readyFirst.status).toBe('ready');
    expect(readyFirst.mediaId).toBe('recording:first');
    expect(readyFirst.savedToLibrary).toBe(true);

    const updatedList: BatchEntry[] = [readyFirst, entries[1]!];
    const detectedDup = await prepareBatchEntry(updatedList[1]!, updatedList, deps);
    expect(detectedDup.status).toBe('duplicate');
    expect(detectedDup.duplicate).toMatchObject({
      existingId: 'recording:first',
      inBatch: true,
    });
    expect(io.importSequenceVideoDetailed).toHaveBeenCalledTimes(1);

    // Resolving as 'existing' reuses the mediaId without importing again.
    const reused = await prepareBatchEntry(detectedDup, updatedList, deps, {
      existingId: 'recording:first',
    });
    expect(reused.status).toBe('ready');
    expect(reused.mediaId).toBe('recording:first');
    expect(io.importSequenceVideoDetailed).toHaveBeenCalledTimes(1);
  });

  it('classifies storage quota failure and keeps entry retryable with same attemptId', async () => {
    const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
    const [entry] = createBatchEntries([{ kind: 'file', file }]);
    io.importSequenceVideoDetailed.mockRejectedValueOnce(
      new DOMException('Quota exceeded', 'QuotaExceededError')
    );
    const deps = {
      connection: null,
      previewSequenceInsert: vi.fn(),
      admission: { signal: new AbortController().signal },
    };
    const failed = await prepareBatchEntry(entry!, [entry!], deps);
    expect(failed.status).toBe('error');
    expect(failed.error).toBe('storage');
    expect(failed.attemptId).toBe(entry!.attemptId);
  });

  it('plans sequential visual and audio batch placements including pure-audio batches', () => {
    const sequence = sequenceFixture(10);
    const trackId = sequence.tracks[0]!.id;
    const visualEntries: BatchEntry[] = [
      {
        id: '1',
        attemptId: 'a1',
        source: {
          kind: 'library',
          mediaId: 'recording:v1',
          mediaKind: 'video',
          filename: 'v1.mp4',
        },
        filename: 'v1.mp4',
        mediaKind: 'video',
        status: 'ready',
        mediaId: 'recording:v1',
        duration: 4,
        audioLane: 'music',
        preview: { id: 'src-v1', duration: 4, width: 1280, height: 720, hasAudio: true },
      },
      {
        id: '2',
        attemptId: 'a2',
        source: { kind: 'library', mediaId: 'img-1', mediaKind: 'image', filename: 'card.png' },
        filename: 'card.png',
        mediaKind: 'image',
        status: 'ready',
        mediaId: 'recording:still-1',
        duration: 3,
        audioLane: 'music',
        preview: { id: 'src-img', duration: 2 / 30, width: 1280, height: 720, hasAudio: false },
      },
      {
        id: '3',
        attemptId: 'a3',
        source: {
          kind: 'library',
          mediaId: 'project-asset:m1',
          mediaKind: 'audio',
          filename: 'bgm.wav',
        },
        filename: 'bgm.wav',
        mediaKind: 'audio',
        status: 'ready',
        mediaId: 'project-asset:m1',
        duration: 6,
        audioLane: 'music',
      },
    ];

    const plan = planBatchPlacement({
      sequence,
      entries: visualEntries,
      trackId,
      newTrack: false,
      time: 2,
      mode: 'shift',
      existingAudio: {
        music: [
          createQuickEditAudioClip({
            id: 'existing-m',
            assetId: 'project-asset:old',
            timelineStart: 5,
            duration: 3,
            endMax: 10,
          }),
        ],
        voiceover: [],
      },
    });

    expect(plan.visualItems).toHaveLength(2);
    expect(plan.visualItems[0]).toMatchObject({
      kind: 'insert',
      trackId,
      mediaId: 'recording:v1',
      time: 2,
      ripple: true,
    });
    expect(plan.visualItems[1]).toMatchObject({
      kind: 'insert',
      trackId,
      mediaId: 'recording:still-1',
      time: 6,
      still: true,
      insertRange: { start: 0, end: 3 },
      ripple: true,
    });
    expect(plan.audioItems).toEqual([
      { mediaId: 'project-asset:m1', lane: 'music', time: 2, duration: 6 },
    ]);
    expect(plan.audioConflicts).toHaveLength(1);
    expect(plan.totalVisualDuration).toBe(7);

    // Pure audio batch leaves visualItems empty
    const pureAudio = planBatchPlacement({
      sequence,
      entries: [visualEntries[2]!],
      trackId,
      newTrack: false,
      time: 1,
      mode: 'shift',
    });
    expect(pureAudio.visualItems).toEqual([]);
    expect(pureAudio.audioItems).toHaveLength(1);
    expect(pureAudio.conflict).toBe(false);
    const voice = { ...visualEntries[2]!, audioLane: 'voiceover' as const };
    const placement = (tempo: number) =>
      planBatchPlacement({
        sequence,
        entries: [voice],
        trackId,
        newTrack: false,
        time: 2,
        mode: 'shift',
        existingAudio: {
          music: [],
          voiceover: [
            {
              ...createQuickEditAudioClip({
                id: 'existing',
                assetId: 'old',
                timelineStart: 0,
                duration: 3,
                endMax: 10,
              }),
              tempo,
            },
          ],
        },
      });
    expect(placement(1).audioConflicts).toHaveLength(1);
    expect(placement(1.5).audioConflicts).toHaveLength(0);
    expect(placement(2).audioConflicts).toHaveLength(0);
  });

  it('partitions multi-file start selection and hands off remaining files once', () => {
    const img = new File(['i'], 'intro.png', { type: 'image/png' });
    const vid = new File(['v'], 'main.mp4', { type: 'video/mp4' });
    const aud = new File(['a'], 'bgm.wav', { type: 'audio/wav' });

    const onlyNonVideo = partitionStartFiles([img, aud]);
    expect(onlyNonVideo.primaryVideo).toBeNull();
    expect(onlyNonVideo.remainingFiles).toEqual([img, aud]);

    const mixed = partitionStartFiles([img, vid, aud]);
    expect(mixed.primaryVideo).toBe(vid);
    expect(mixed.remainingFiles).toEqual([img, aud]);

    setPendingStartBatchFiles(mixed.remainingFiles);
    expect(consumePendingStartBatchFiles()).toEqual([img, aud]);
    expect(consumePendingStartBatchFiles()).toEqual([]);
  });

  it('manages internal inspector drag payload and timeline drop subscription cleanly', () => {
    startInternalDrag({
      kind: 'inspector-media',
      items: [{ kind: 'library', mediaId: 'recording:1', mediaKind: 'video', filename: 'a.mp4' }],
      label: 'a.mp4',
    });
    expect(getInternalDrag()?.label).toBe('a.mp4');
    clearInternalDrag();
    expect(getInternalDrag()).toBeNull();

    const received = vi.fn();
    const stop = subscribeTimelineDrop(received);
    expect(dispatchTimelineDrop({ kind: 'files', files: [], trackId: 't1', time: 2.5 })).toBe(true);
    expect(received).toHaveBeenCalledWith({ kind: 'files', files: [], trackId: 't1', time: 2.5 });
    stop();
    expect(dispatchTimelineDrop({ kind: 'files', files: [], trackId: 't1', time: 2.5 })).toBe(
      false
    );

    const dragSeen = vi.fn();
    const stopDrag = subscribeInternalDrag(dragSeen);
    startInternalDrag({
      kind: 'inspector-media',
      items: [{ kind: 'library', mediaId: 'recording:2', mediaKind: 'video', filename: 'b.mp4' }],
      label: 'b.mp4',
    });
    clearInternalDrag();
    clearInternalDrag();
    stopDrag();
    expect(dragSeen).toHaveBeenCalledTimes(2);
    expect(dragSeen).toHaveBeenNthCalledWith(1, expect.objectContaining({ label: 'b.mp4' }));
    expect(dragSeen).toHaveBeenNthCalledWith(2, null);

    const pendingFile = new File(['v'], 'extra.mp4', { type: 'video/mp4' });
    setPendingStartBatchFiles([pendingFile]);
    expect(peekPendingStartBatchFiles()).toEqual([pendingFile]);
    expect(consumePendingStartBatchFiles()).toEqual([pendingFile]);
  });

  it('guards out-of-bounds moves, non-finite durations, and library entry creation', () => {
    const entries = createBatchEntries([
      { kind: 'file', file: new File(['t'], 'notes.txt', { type: 'text/plain' }) },
      {
        kind: 'library',
        mediaId: 'project-asset:a1',
        mediaKind: 'audio',
        filename: 'a.mp3',
        duration: 5,
      },
      {
        kind: 'library',
        mediaId: 'project-asset:a2',
        mediaKind: 'audio',
        filename: 'b.mp3',
        duration: 0,
      },
      { kind: 'library', mediaId: 'img-1', mediaKind: 'image', filename: 'still.png' },
    ]);
    expect(entries[0]).toMatchObject({
      mediaKind: 'unknown',
      status: 'error',
      error: 'unsupported',
    });
    expect(entries[1]).toMatchObject({ status: 'ready', duration: 5 });
    expect(entries[2]).toMatchObject({ status: 'queued', duration: 0 });
    expect(entries[3]).toMatchObject({ status: 'queued', duration: STILL_CLIP_SECONDS });

    expect(moveBatchEntry(entries, -1, 0).map((e) => e.id)).toEqual(entries.map((e) => e.id));
    expect(moveBatchEntry(entries, 0, 99).map((e) => e.id)).toEqual(entries.map((e) => e.id));
    expect(moveBatchEntry(entries, 1, 1).map((e) => e.id)).toEqual(entries.map((e) => e.id));
    expect(updateBatchEntryDuration(entries, entries[3]!.id, Number.NaN)[3]!.duration).toBe(
      STILL_CLIP_SECONDS
    );
  });

  it('retries the same connected choice and never inserts a listing token as an audio id', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ id: 'other' })
      .mockResolvedValueOnce({ id: 'music' });
    vi.stubGlobal('sniptaleConnectedGallery', { read });
    const [entry] = createBatchEntries([
      {
        kind: 'library',
        mediaId: 'token',
        mediaKind: 'audio',
        filename: 'sample.wav',
        duration: 3,
        choice: { id: 'token', folderItem: { kind: 'media', id: 'music' } },
      },
    ]);
    expect(entry?.status).toBe('queued');
    expect(entry?.mediaId).toBeUndefined();
    const deps = { connection: null, previewSequenceInsert: vi.fn(), admission: {} };
    const failed = await prepareBatchEntry(entry!, [], deps);
    expect(failed.status).toBe('error');
    expect(failed.mediaId).toBeUndefined();
    expect(await prepareBatchEntry(failed, [], deps)).toMatchObject({
      status: 'ready',
      mediaId: 'music',
      duration: 3,
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(deps.previewSequenceInsert).not.toHaveBeenCalled();
  });

  it('prepares library audio, image, video, and unknown entries across local and connected sources', async () => {
    const previewSequenceInsert = vi.fn(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 4,
      width: 1280,
      height: 720,
      hasAudio: true,
    }));
    const signal = new AbortController().signal;
    const localDeps = { connection: null, previewSequenceInsert, admission: { signal } };

    const [unknown, audioNoDur, audioOk, libImg, libVid] = createBatchEntries([
      { kind: 'file', file: new File(['x'], 'bad.bin', { type: 'application/octet-stream' }) },
      {
        kind: 'library',
        mediaId: 'project-asset:a0',
        mediaKind: 'audio',
        filename: 'zero.mp3',
        duration: 0,
      },
      {
        kind: 'library',
        mediaId: 'project-asset:a1',
        mediaKind: 'audio',
        filename: 'ok.mp3',
        duration: 3,
      },
      { kind: 'library', mediaId: 'img-1', mediaKind: 'image', filename: 'card.png' },
      { kind: 'library', mediaId: 'recording:v1', mediaKind: 'video', filename: 'clip.mp4' },
    ]);

    expect(await prepareBatchEntry(unknown!, [], localDeps)).toMatchObject({
      status: 'error',
      error: 'unsupported',
    });
    expect(await prepareBatchEntry(audioNoDur!, [], localDeps)).toMatchObject({
      status: 'error',
      error: 'audio-duration',
    });
    expect(await prepareBatchEntry(audioOk!, [], localDeps)).toMatchObject({
      status: 'ready',
      mediaId: 'project-asset:a1',
    });

    io.importSequenceImage.mockResolvedValueOnce('recording:still-local');
    const readyImg = await prepareBatchEntry(libImg!, [], localDeps);
    expect(readyImg).toMatchObject({
      status: 'ready',
      mediaId: 'recording:still-local',
      duration: STILL_CLIP_SECONDS,
    });

    // Re-preparing an already-imported still reuses the existing still mediaId without re-importing.
    const reusedStill = await prepareBatchEntry(
      { ...libImg!, mediaId: 'recording:still-cached' },
      [],
      localDeps
    );
    expect(reusedStill).toMatchObject({ status: 'ready', mediaId: 'recording:still-cached' });
    expect(io.importSequenceImage).toHaveBeenCalledTimes(1);

    // Connected image import failing to return an id maps to error.
    const connection: ReviewPresentationSource = {
      list: async () => [[], []],
      thumbnail: async () => null,
      importVideo: vi.fn(async () => ''),
    };
    const failedImg = await prepareBatchEntry(libImg!, [], {
      connection,
      previewSequenceInsert,
      admission: { signal },
    });
    expect(failedImg).toMatchObject({ status: 'error', error: 'failed' });

    const readyVid = await prepareBatchEntry(libVid!, [], localDeps);
    expect(readyVid).toMatchObject({ status: 'ready', mediaId: 'recording:v1', duration: 4 });
  });

  it('prepares file image, audio, and video entries for local and connected imports with duplicates', async () => {
    const previewSequenceInsert = vi.fn(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 6,
      width: 1280,
      height: 720,
      hasAudio: true,
    }));
    const signal = new AbortController().signal;
    const localDeps = { connection: null, previewSequenceInsert, admission: { signal } };

    const [imgFile, audFile, vidFile] = createBatchEntries([
      { kind: 'file', file: new File(['img'], 'slide.png', { type: 'image/png' }) },
      { kind: 'file', file: new File(['aud'], 'bgm.wav', { type: 'audio/wav' }) },
      { kind: 'file', file: new File(['vid'], 'demo.mp4', { type: 'video/mp4' }) },
    ]);

    // Local image file
    io.importSequenceImage.mockResolvedValueOnce('recording:still-file');
    expect(await prepareBatchEntry(imgFile!, [], localDeps)).toMatchObject({
      status: 'ready',
      mediaId: 'recording:still-file',
      duration: STILL_CLIP_SECONDS,
    });

    // Local audio duplicate & imported
    io.importSequenceAudio.mockResolvedValueOnce({
      kind: 'duplicate',
      existingId: 'project-asset:dup-a',
      existingFilename: 'bgm.wav',
      duration: 9,
    });
    const dupAudio = await prepareBatchEntry(audFile!, [], localDeps);
    expect(dupAudio).toMatchObject({
      status: 'duplicate',
      duration: 9,
      duplicate: { existingId: 'project-asset:dup-a', existingFilename: 'bgm.wav' },
    });

    // Existing audio resolution with known duration vs file inspection vs zero duration
    expect(
      await prepareBatchEntry(dupAudio, [], localDeps, { existingId: 'project-asset:dup-a' })
    ).toMatchObject({ status: 'ready', mediaId: 'project-asset:dup-a', duration: 9 });

    io.inspectReviewAudio.mockResolvedValueOnce(0);
    expect(
      await prepareBatchEntry(audFile!, [], localDeps, { existingId: 'project-asset:dup-a' })
    ).toMatchObject({ status: 'error', error: 'audio-duration' });

    io.inspectReviewAudio.mockResolvedValueOnce(7.5);
    expect(
      await prepareBatchEntry(audFile!, [], localDeps, { existingId: 'project-asset:dup-a' })
    ).toMatchObject({ status: 'ready', mediaId: 'project-asset:dup-a', duration: 7.5 });

    io.importSequenceAudio.mockResolvedValueOnce({
      kind: 'imported',
      mediaId: 'project-asset:new-a',
      duration: 8,
    });
    expect(await prepareBatchEntry(audFile!, [], localDeps, { copy: true })).toMatchObject({
      status: 'ready',
      mediaId: 'project-asset:new-a',
      duration: 8,
      savedToLibrary: true,
    });

    // Local video duplicate
    io.importSequenceVideoDetailed.mockResolvedValueOnce({
      kind: 'duplicate',
      existingId: 'recording:dup-v',
      existingFilename: 'demo.mp4',
      duration: 6,
    });
    expect(await prepareBatchEntry(vidFile!, [], localDeps)).toMatchObject({
      status: 'duplicate',
      duplicate: { existingId: 'recording:dup-v', existingFilename: 'demo.mp4' },
    });

    // Connected audio unavailable, duplicate, and success
    const noAudioConn: ReviewPresentationSource = {
      list: async () => [[], []],
      thumbnail: async () => null,
    };
    expect(
      await prepareBatchEntry(audFile!, [], {
        connection: noAudioConn,
        previewSequenceInsert,
        admission: { signal },
      })
    ).toMatchObject({ status: 'error', error: 'audio-unavailable' });

    const importAudio = vi
      .fn<NonNullable<ReviewPresentationSource['importAudio']>>()
      .mockResolvedValueOnce('duplicate')
      .mockResolvedValueOnce('project-asset:conn-a');
    const importVideo = vi
      .fn<NonNullable<ReviewPresentationSource['importVideo']>>()
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce('duplicate')
      .mockResolvedValueOnce('recording:conn-v');
    const connDeps = {
      connection: { ...noAudioConn, importAudio, importVideo },
      previewSequenceInsert,
      admission: { signal },
    };

    expect(await prepareBatchEntry(audFile!, [], connDeps)).toMatchObject({ status: 'duplicate' });
    io.inspectReviewAudio.mockResolvedValueOnce(11);
    expect(await prepareBatchEntry(audFile!, [], connDeps, { copy: true })).toMatchObject({
      status: 'ready',
      mediaId: 'project-asset:conn-a',
      duration: 11,
      savedToLibrary: true,
    });

    expect(await prepareBatchEntry(vidFile!, [], connDeps)).toMatchObject({
      status: 'error',
      error: 'unsupported',
    });
    expect(await prepareBatchEntry(vidFile!, [], connDeps)).toMatchObject({ status: 'duplicate' });
    expect(await prepareBatchEntry(vidFile!, [], connDeps, { copy: true })).toMatchObject({
      status: 'ready',
      mediaId: 'recording:conn-v',
      duration: 6,
      savedToLibrary: true,
    });
  });

  it.each(['import', 'preview'])('honors cancellation during still %s', async (step) => {
    const file = new File(['img'], 'slide.png', { type: 'image/png' });
    const [entry] = createBatchEntries([{ kind: 'file', file }]);
    const controller = new AbortController();
    const reason = new Error('cancelled');
    const admission = { signal: controller.signal };
    const importVideo = vi.fn(async () => {
      if (step === 'import') controller.abort(reason);
      return 'recording:still-new';
    });
    const previewSequenceInsert = vi.fn(async () => {
      controller.abort(reason);
      return { id: 'preview', width: 10, height: 10, duration: 1, hasAudio: false };
    });
    const connection: ReviewPresentationSource = {
      list: async () => [[], []],
      thumbnail: async () => null,
      importVideo,
    };
    const deps = { admission, connection, previewSequenceInsert };
    await expect(prepareBatchEntry(entry!, [], deps)).rejects.toBe(reason);
    expect(importVideo).toHaveBeenCalledExactlyOnceWith({ file }, false, admission.signal);
    expect(previewSequenceInsert).toHaveBeenCalledTimes(step === 'import' ? 0 : 1);
  });

  it('classifies import error reasons and rethrows abort signals without masking them', async () => {
    const [entry] = createBatchEntries([
      { kind: 'file', file: new File(['v'], 'clip.mp4', { type: 'video/mp4' }) },
    ]);
    const signal = new AbortController().signal;
    const deps = { connection: null, previewSequenceInsert: vi.fn(), admission: { signal } };

    const cases: Array<[unknown, string]> = [
      [new UnsupportedAudioFileError('size'), 'audio-size'],
      [new Error('storage quota reached'), 'storage'],
      [new Error('unsupported codec'), 'unsupported'],
      [new Error('stale workspace'), 'stale'],
      ['unexpected-non-error', 'failed'],
    ];
    for (const [rejection, expectedError] of cases) {
      io.importSequenceVideoDetailed.mockRejectedValueOnce(rejection);
      const result = await prepareBatchEntry(entry!, [], deps);
      expect(result).toMatchObject({ status: 'error', error: expectedError });
    }

    const abortError = new DOMException('Aborted', 'AbortError');
    io.importSequenceVideoDetailed.mockRejectedValueOnce(abortError);
    await expect(prepareBatchEntry(entry!, [], deps)).rejects.toBe(abortError);
  });

  it('tracks skipped, pending, duplicate, error counts and plans overwrite and camera new-track', () => {
    const sequence = sequenceFixture(10);
    const trackId = sequence.tracks[0]!.id;
    const baseVideo: BatchEntry = {
      id: 'v1',
      attemptId: 'a1',
      source: { kind: 'library', mediaId: 'recording:v1', mediaKind: 'video', filename: 'v1.mp4' },
      filename: 'v1.mp4',
      mediaKind: 'video',
      status: 'ready',
      mediaId: 'recording:v1',
      duration: 3,
      audioLane: 'music',
      preview: { id: 'src-v1', duration: 3, width: 1280, height: 720, hasAudio: true },
    };
    const entries: BatchEntry[] = [
      baseVideo,
      { ...baseVideo, id: 's1', status: 'skipped' },
      { ...baseVideo, id: 'q1', status: 'queued' },
      { ...baseVideo, id: 'd1', status: 'duplicate', duplicate: { existingId: 'recording:v1' } },
      { ...baseVideo, id: 'e1', status: 'error', error: 'failed' },
    ];

    const overwritePlan = planBatchPlacement({
      sequence,
      entries,
      trackId,
      newTrack: false,
      time: 2,
      mode: 'overwrite',
    });
    expect(overwritePlan.counts).toMatchObject({
      total: 5,
      ready: 1,
      skipped: 1,
      pending: 1,
      duplicate: 1,
      error: 1,
    });
    expect(overwritePlan.replacing).toBe(true);
    expect(overwritePlan.visualItems[0]).toMatchObject({ overwrite: true, time: 2 });

    const cameraPlan = planBatchPlacement({
      sequence,
      entries: [baseVideo, { ...baseVideo, id: 'v2', mediaId: 'recording:v2' }],
      trackId: 'new-track-1',
      newTrack: true,
      camera: true,
      time: 1,
      mode: 'shift',
    });
    expect(cameraPlan.visualItems[0]).toMatchObject({ newTrack: true, mute: true, camera: true });
    expect(cameraPlan.visualItems[1]).toMatchObject({ newTrack: false, mute: false });
    expect(cameraPlan.visualItems[1]?.camera).toBeUndefined();
  });
});
