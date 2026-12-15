import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { attachProjectAudio } from './project-audio';

const input = {
  kind: 'audio',
  lane: 'music',
  at: 1,
  end: 3,
  clipId: 'audio-' + crypto.randomUUID(),
} as const;
const file = new File(['sample'], 'music.wav', { type: 'audio/wav' });
function setup() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 6, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const commit = vi
    .spyOn(session, 'commitDurable')
    .mockResolvedValue(session.getSnapshot().snapshot);
  return { session, commit };
}
it('checks the session again after decoding', async () => {
  const { session, commit } = setup();
  let current = true;
  await expect(
    attachProjectAudio(
      session,
      input,
      file,
      () => {
        if (!current) throw Error('stale');
      },
      async (args) => {
        current = false;
        await args.attach('project-asset:one', 5);
      }
    )
  ).rejects.toThrow('stale');
  expect(commit).not.toHaveBeenCalled();
  await session.dispose();
});
it('imports a clip once into the accepted track', async () => {
  const { session, commit } = setup();
  const seconds = await attachProjectAudio(
    session,
    { ...input, volume: 0.3, fadeOut: 0.5 },
    file,
    () => {},
    (args) => args.attach('project-asset:one', 5)
  );
  expect(seconds).toBe(5);
  expect(commit).toHaveBeenCalledOnce();
  expect(commit.mock.calls[0]?.[0]).toMatchObject({
    after: {
      audio: {
        music: [
          {
            id: input.clipId,
            assetId: 'project-asset:one',
            binding: 'timeline',
            duration: 2,
            timelineStart: 1,
            volume: 0.3,
            fadeOut: 0.5,
          },
        ],
      },
    },
  });
  await session.dispose();
});
it('preserves a durable asset on ambiguous publication', async () => {
  const { session, commit } = setup();
  vi.spyOn(session, 'hasRetainedAssetReference').mockResolvedValue(true);
  await expect(
    attachProjectAudio(
      session,
      input,
      file,
      () => {},
      async (args) => {
        await args.attach('project-asset:one', 5);
        expect(await args.hasDurableReference?.('project-asset:one')).toBe(true);
        throw Error('publish');
      }
    )
  ).rejects.toThrow('unknown-result');
  expect(commit).toHaveBeenCalledOnce();
  await session.dispose();
});
it('rejects invalid source and placement before committing voiceover', async () => {
  const { session, commit } = setup();
  try {
    for (const change of [
      { at: 5 },
      { drawer: true as const, libraryId: 'duplicate' },
      { libraryId: 'invalid' },
    ]) {
      await expect(
        attachProjectAudio(session, { ...input, ...change }, file, vi.fn())
      ).rejects.toThrow('invalid');
    }
    await expect(attachProjectAudio(session, input, file, vi.fn(), async () => {})).rejects.toThrow(
      'unknown-result'
    );
    expect(commit).not.toHaveBeenCalled();
    await attachProjectAudio(
      session,
      { ...input, lane: 'voiceover' },
      file,
      vi.fn(),
      async (args) => {
        expect(args.requiredReview).toMatchObject({ clipId: input.clipId });
        await args.attach('project-asset:voice', 2);
      }
    );
    expect(commit).toHaveBeenCalledOnce();
  } finally {
    await session.dispose();
  }
});
