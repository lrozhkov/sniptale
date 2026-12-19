import { it, expect, vi } from 'vitest';
import { saveReviewVoiceoverTake } from './voiceover-save';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
it('requires a published clip before reporting a connected take as saved', async () => {
  const { session } = createTextTakeBatchFixture(1);
  const uploadAudio = vi.fn().mockResolvedValue(1);
  const file = new File(['audio'], 'take.wav');
  const args = {
    file,
    trim: { trimStart: 0.1, trimEnd: 0.9 },
    signal: new AbortController().signal,
    take: file,
    sourceStart: 0,
    segments: [],
    audio: { markImported: vi.fn() },
    session: { ...session, uploadAudio },
    takeIds: new WeakMap<Blob, string>(),
    preparedTakes: new WeakMap(),
    isCurrent: () => true,
    flushAdvanced: vi.fn(),
    onRetained: vi.fn(),
  };
  await expect(saveReviewVoiceoverTake(args)).rejects.toThrow('invalid-placement');
  await expect(saveReviewVoiceoverTake({ ...args, resultStart: 1, resultEnd: 3 })).rejects.toThrow(
    'unknown-result'
  );
  expect(uploadAudio).toHaveBeenCalledWith(
    expect.objectContaining({ at: 1.1, end: 3, lane: 'voiceover' })
  );
  expect(args.onRetained).not.toHaveBeenCalled();
  await session.dispose();
});
