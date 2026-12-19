// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewAgent } from '../../composition/video-review/review-agent';
import { galleryReviewHost } from './review-host';

const pages = vi.hoisted(() => ({ openGalleryPage: vi.fn(), openVideoEditorPage: vi.fn() }));
vi.mock('../../platform/navigation/extension-pages', () => pages);

it('keeps extension navigation separate from window settings and command ownership', async () => {
  const extension = galleryReviewHost('extension');
  const source = { aggregateId: 'p', createdAt: 1, revision: 3, sourceAssetId: 'a' };
  await extension.openMontage!(source);
  await extension.openResult!('export');
  expect(pages.openVideoEditorPage).toHaveBeenCalledWith(null, null, source);
  expect(pages.openGalleryPage).toHaveBeenCalledWith({ mediaId: 'export' });
  expect(extension.bindAgent).toBeUndefined();
  expect(extension.SettingsButton).toBeUndefined();
  for (const mode of ['local', 'connected', 'managed'] as const) {
    const host = galleryReviewHost(mode);
    expect(host.openMontage).toBeUndefined();
    expect(host.SettingsButton).toBeTypeOf('function');
    expect(host.openDeliveryLog).toBeTypeOf('function');
    expect(!!host.managed).toBe(mode === 'managed');
    expect(!!host.bindAgent).toBe(mode !== 'connected');
  }
});

it('ignores a late import and releases the active session on exit', async () => {
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const bind = galleryReviewHost('managed').bindAgent!;
  const mount = () =>
    bind(
      session,
      () => true,
      () => {
        throw Error('unexpected command');
      },
      createReviewAgent(session)
    );
  const changed = vi.fn();
  const ready = new Promise<void>((resolve) => {
    window.addEventListener('sniptale-session-change', () => resolve(), { once: true });
  });
  window.addEventListener('sniptale-session-change', changed);
  try {
    mount()();
    const exit = mount();
    await ready;
    expect(changed).toHaveBeenCalledOnce();
    expect(Reflect.get(window, 'sniptaleGalleryCommand')).toBeTypeOf('function');
    exit();
    expect(Reflect.has(window, 'sniptaleGalleryCommand')).toBe(false);
  } finally {
    window.removeEventListener('sniptale-session-change', changed);
    await session.dispose();
  }
});
