import { beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { batchOperation, withBatchAudio } from './sequence-batch';

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  read: vi.fn(),
  lock: vi.fn(),
  inspect: vi.fn(),
}));
vi.mock('../../composition/persistence/projects/library-asset-binding', () => ({
  prepareLibraryAudioBinding: mocks.prepare,
  readLibraryAudioBindingSource: mocks.read,
}));
vi.mock('../../composition/persistence/projects/voiceover-publication-lock', () => ({
  retainReviewAttachmentLock: mocks.lock,
}));
vi.mock('./audio-import', () => ({ inspectReviewAudio: mocks.inspect }));

const item = { mediaId: 'music', time: 0, lane: 'music' as const, duration: 2 };
const signal = new AbortController().signal;
const publish = vi.fn(),
  cancel = vi.fn(),
  release = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepare.mockResolvedValue({ assetId: 'project-asset:music', publish, cancel });
  mocks.lock.mockResolvedValue(release);
  mocks.read.mockImplementation(async (id: string) => ({ entry: { id }, file: {} }));
  mocks.inspect.mockResolvedValue(2);
});

it('attaches repeated audio once, with separate identities and one edit', async () => {
  const content = createQuickEditAdvancedContent();
  const operation = await withBatchAudio(
    [item, { ...item, time: 2 }],
    'project',
    signal,
    vi.fn(),
    vi.fn(),
    async (audio) => {
      expect(audio[0]!.clipId).not.toBe(audio[1]!.clipId);
      return batchOperation(sequenceFixture(10), content, [], audio);
    }
  );
  expect(operation.target).toBe('advancedContent');
  expect(content.audio.music).toHaveLength(0);
  if (operation.target === 'advancedContent')
    expect(operation.after.audio.music.map((clip) => clip.timelineStart)).toEqual([0, 2]);
  expect(mocks.prepare).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
});

it('releases all locks and cancels prepared bindings when a later preparation fails', async () => {
  mocks.prepare
    .mockResolvedValueOnce({ assetId: 'project-asset:music', publish, cancel })
    .mockRejectedValueOnce(Error('quota'));
  const commit = vi.fn();
  await expect(
    withBatchAudio([item, { ...item, mediaId: 'a' }], 'project', signal, vi.fn(), vi.fn(), commit)
  ).rejects.toThrow('quota');
  expect(mocks.lock.mock.calls.map((call) => call[0])).toEqual([
    'project-asset:a',
    'project-asset:music',
  ]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(2);
  expect(commit).not.toHaveBeenCalled();
});

it.each([true, false])(
  'checks retained audio before cancelling an uncertain commit (%s)',
  async (retained) => {
    const check = vi.fn().mockResolvedValue(retained);
    await expect(
      withBatchAudio([item], 'project', signal, vi.fn(), check, async () => {
        throw Error('response lost');
      })
    ).rejects.toThrow('response lost');
    expect(check).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledTimes(retained ? 0 : 1);
    expect(release).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
  }
);
