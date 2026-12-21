// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useLoadedReview } from './use-session';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
const harness = vi.hoisted(() => ({
  acquire: vi.fn(),
  load: vi.fn(),
  read: vi.fn(),
  dispose: vi.fn(),
  prepare: vi.fn(async (): Promise<void> => undefined),
}));
vi.mock('../persistence/assets/resource-sessions', () => ({
  acquireAssetResourceSession: harness.acquire,
}));
vi.mock('../../workflows/video-review/source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: harness.load,
  loadVideoReviewSequenceOpening: harness.load,
  readReviewSequenceMaterial: harness.read,
}));
vi.mock('../../workflows/video-review/session', () => ({
  createVideoReviewSession: () => ({ dispose: harness.dispose }),
}));
afterEach(() => vi.unstubAllGlobals());

it('acquires before loading and retains the lease until ordered session disposal drains', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let acquire!: (session: { release(): Promise<void> }) => void;
  let finishDispose!: () => void;
  const ready = new Promise<{ release(): Promise<void> }>((resolve) => {
    acquire = resolve;
  });
  const disposed = new Promise<void>((resolve) => {
    finishDispose = resolve;
  });
  const release = vi.fn(async () => undefined);
  harness.acquire.mockReturnValue(ready);
  harness.dispose.mockReturnValue(disposed);
  harness.load.mockResolvedValue({
    snapshot: {},
    file: new Blob(['source']),
    filename: 'source.webm',
  });
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:source', revokeObjectURL: vi.fn() });
  function Harness() {
    useLoadedReview('recording:source');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness />));
  expect(harness.load).not.toHaveBeenCalled();
  await act(async () => {
    acquire({ release });
    await ready;
  });
  expect(harness.load).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  expect(harness.dispose).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();
  await act(async () => {
    finishDispose();
    await disposed;
  });
  expect(release).toHaveBeenCalledOnce();
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: harness.prepare,
}));

it('retains the editor reader and borrowed URL until an abandoned sequence read drains', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:source', revokeObjectURL: revoke });
  const release = vi.fn(async () => undefined);
  harness.acquire.mockResolvedValue({ release });
  harness.dispose.mockResolvedValue(undefined);
  const sequence = sequenceFixture();
  const source = sequence.sources[0]!;
  const second = { ...source, mediaId: 'other', assetId: 'other-file', id: 'B' };
  const view = { ...sequence, sources: [source, second] };
  const file = new File([new Uint8Array(source.size)], 'video.webm', { type: source.mimeType });
  harness.load.mockResolvedValue({
    snapshot: { workspace: { formatVersion: 5, baseline: { sequence }, history: [] } },
    file,
    filename: file.name,
    sequenceSource: source,
  });
  let finish!: () => void;
  const blocked = new Promise<void>((resolve) => {
    finish = resolve;
  });
  harness.read.mockImplementationOnce(async () => {
    await blocked;
    return { file, source: second };
  });
  let loaded!: ReturnType<typeof useLoadedReview>;
  function Owner() {
    loaded = useLoadedReview('project', undefined, undefined, true, 'sequence');
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Owner />));
  const { signal } = new AbortController();
  const bound = loaded.resource!.sequenceMedia!.bind(view, signal);
  expect((await bound.read(source.id, signal)).url).toBe('blob:source');
  const pending = expect(bound.read('B', signal)).rejects.toMatchObject({ name: 'AbortError' });
  await act(async () => root.unmount());
  await pending;
  expect(revoke).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await blocked;
  });
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:source');
  expect(release).toHaveBeenCalledOnce();
});

it('holds the preparation reader and discards a cancelled opening', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  harness.load.mockClear();
  let finish!: () => void;
  const prepared = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const release = vi.fn(async () => undefined);
  harness.acquire.mockResolvedValue({ release });
  harness.prepare.mockReturnValueOnce(prepared);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Harness() {
    useLoadedReview('recording:r');
    return null;
  }
  await act(async () => root.render(<Harness />));
  expect(harness.prepare).toHaveBeenCalledWith({ rootKind: 'video-review', rootId: 'recording:r' });
  expect(harness.load).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(release).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await prepared;
  });
  expect(harness.load).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});
