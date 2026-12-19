import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { attachProjectImage, withBackgroundImage } from './project-images';
import { createVideoReviewSession } from '../../workflows/video-review/session';

const beforeAttach = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/video-review/background-image', () => ({
  async importReviewBackgroundImage({ attach }: { attach(id: string): Promise<void> }) {
    beforeAttach();
    await attach('project-asset:image');
  },
}));

function openSession() {
  return createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
}

it('checks the session again after presentation admission', async () => {
  const session = openSession();
  const save = vi.spyOn(session, 'commitDurable');
  const file = new File(['test'], 'card.png', { type: 'image/png' });
  let active = true;
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => {
    active = false;
    return { width: 50, height: 25, close };
  });
  try {
    await expect(
      attachProjectImage(session, { target: 'intro' }, file, new AbortController().signal, () => {
        if (!active) throw Error('stale');
      })
    ).rejects.toThrow('stale');
    expect(close).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    await session.dispose();
  }
});

it('refuses a stale target before attachment', async () => {
  const session = openSession();
  const save = vi.spyOn(session, 'commitDurable');
  let current = true;
  beforeAttach.mockImplementationOnce(() => {
    current = false;
  });
  await expect(
    attachProjectImage(
      session,
      { target: 'background' },
      new File(['test'], 'image.png'),
      new AbortController().signal,
      () => {
        if (!current) throw Error('stale');
      }
    )
  ).rejects.toThrow('stale');
  expect(save).not.toHaveBeenCalled();
  save.mockResolvedValue(session.getSnapshot().snapshot);
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 200, height: 100, close }));
  try {
    expect(
      await attachProjectImage(
        session,
        { target: 'watermark', originMediaId: 'test' },
        new File(['test'], 'logo.png'),
        new AbortController().signal,
        vi.fn()
      )
    ).toBe('project-asset:logo');
    expect(close).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      after: { watermark: { mode: 'image', image: { width: 200, height: 100 } } },
    });
  } finally {
    vi.unstubAllGlobals();
  }
  await session.dispose();
});

it('does not redirect a deleted source style to the base background', () => {
  const before = createQuickEditAdvancedState();
  expect(() => withBackgroundImage(before, 'project-asset:image', 'removed')).toThrow('stale');
  expect(withBackgroundImage(before, 'project-asset:image').background).toMatchObject({
    enabled: true,
    type: 'image',
    assetId: 'project-asset:image',
  });
});
vi.mock('../../workflows/background-images/static-logo', () => ({
  prepareStaticLogo: async (file: File) => file,
}));
vi.mock('../../workflows/video-review/watermark-image', () => ({
  createReviewWatermarkImageAttachment: ({
    attach,
  }: {
    attach: (id: string) => Promise<void>;
  }) => ({ run: () => attach('project-asset:logo') }),
}));
vi.mock('../../platform/i18n', () => ({ translate: () => 'Logo' }));
