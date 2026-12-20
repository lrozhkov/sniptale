// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { createCanvasComment } from '../../features/video/review/comments';
import { VideoReview } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
vi.mock('../../workflows/video-review/source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../persistence/review-workspaces/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  commitVideoWorkspace: integration.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<
      typeof import('../persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));
vi.mock('../../workflows/video-review/audio-import', () => ({
  importReviewAudio: vi.fn(
    async (args: {
      attach(assetId: string, duration: number): Promise<void>;
      assertCurrentTarget(): void;
      signal: AbortSignal;
    }) => {
      args.signal.throwIfAborted();
      args.assertCurrentTarget();
      await args.attach('project-asset:drop', 2);
    }
  ),
  importedAudioClip: (
    assetId: string,
    duration: number,
    atTime: number,
    timelineDuration: number
  ) => ({
    id: `audio-${assetId}`,
    assetId,
    timelineStart: Math.max(0, Math.min(atTime, Math.max(0, timelineDuration - 0.2))),
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }),
}));

vi.mock('../../platform/media-utils/blob-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: integration.download,
}));

it.each([false, true])(
  'keeps canvas comments unavailable in Notes (advanced=%s)',
  async (advanced) => {
    const annotation = {
      id: 'note-a',
      text: 'Saved note',
      anchor: { kind: 'point' as const, time: 1 },
    };
    const fixture = createEditorFixture(integration, {
      history: [
        { id: 'note-op', at: 1, target: 'annotation', before: null, after: annotation },
        {
          id: 'legacy-op',
          at: 2,
          target: 'canvasComment',
          before: null,
          after: {
            ...createCanvasComment({ id: 'legacy', at: 0 }),
            text: 'Old bubble',
            renderToVideo: true,
          },
        },
      ],
    });
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      expect(
        fixture.host.querySelector('[data-ui="gallery.videoReview.commentOverlay"]')
      ).toBeNull();
      if (advanced) {
        await fixture.click('advancedEditing');
        await fixture.click('comments');
      }
      if (!advanced) await fixture.click('comments');
      expect(fixture.host.textContent).toContain('Saved note');
      expect(
        fixture.host.querySelector('[aria-label="gallery.videoReview.showOnVideo"]')
      ).toBeNull();
      expect(
        fixture.host.querySelector('[aria-label="gallery.videoReview.addOverlayComment"]')
      ).toBeNull();
      expect(
        fixture.host.querySelector('[data-ui="gallery.videoReview.canvasComments"]')
      ).toBeNull();
      expect(
        fixture.host.querySelector('[data-ui="gallery.videoReview.canvasCommentEditor"]')
      ).toBeNull();
      await fixture.click('editComment');
      await fixture.fill('Edited note');
      await fixture.click('save');
      expect(
        fixture.snapshot.workspace.history.findLast(
          (operation) => operation.target === 'annotation'
        )
      ).toMatchObject({
        target: 'annotation',
        after: { text: 'Edited note' },
      });
    } finally {
      await fixture.cleanup();
    }
  }
);

it('keeps conflict recovery accessible while a Basic comment is being edited', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('addComment');
    await fixture.fill('Conflicting comment');
    fixture.publication.mockRejectedValueOnce({ code: 'conflict' });
    await fixture.click('save');
    await act(async () => {
      await expect(fixture.flush()).rejects.toMatchObject({ code: 'conflict' });
    });
    const reload = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent?.trim() === 'gallery.videoReview.reload'
    );
    expect(reload?.disabled).toBe(false);
    await act(async () => reload?.click());
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
    ].find((button) => button.textContent?.trim() === 'gallery.videoReview.reload');
    await act(async () => confirm?.click());
    expect(integration.read).toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));
