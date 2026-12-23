// @vitest-environment jsdom
import { ReviewHostContext } from './review-host';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import * as zoomPreviewSource from './use-zoom-preview-source';
import { VideoReview } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
  openGallery: vi.fn(async () => undefined),
}));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
vi.mock('../../workflows/video-review/source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../persistence/review-workspaces/store', async (original) => ({
  ...(await original<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  saveVideoWorkspaceSnapshot: integration.snapshot,
  commitVideoWorkspace: integration.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<
      typeof import('../persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));

async function openExportMenuItem(fixture: ReturnType<typeof createEditorFixture>) {
  expect(fixture.button('moreActions').disabled).toBe(false);
  await act(async () => fixture.button('moreActions').click());
  const item = document
    .querySelector('[data-ui="gallery.videoReview.openExport"]')
    ?.closest<HTMLButtonElement>('[role="menuitem"]');
  expect(item).not.toBeNull();
  return item!;
}

async function isExportMenuItemActive(fixture: ReturnType<typeof createEditorFixture>) {
  const item = await openExportMenuItem(fixture);
  const active = item.classList.contains('sniptale-popover-item-selected');
  await act(async () => fixture.button('moreActions').click());
  expect(document.querySelector('[data-ui="gallery.videoReview.utilityMenu"]')).toBeNull();
  return active;
}

async function dragTimePlane(host: HTMLElement, start: number, end?: number) {
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 400, 80)
  );
  Object.assign(plane, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    (type === 'pointerdown'
      ? host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!
      : plane
    ).dispatchEvent(event);
  };
  await act(async () => pointer('pointerdown', start));
  if (end !== undefined) await act(async () => pointer('pointermove', end));
  await act(async () => pointer('pointerup', end ?? start));
}

it('blocks history and destructive shortcuts while the export controls are disabled', async () => {
  const fixture = createEditorFixture(integration);
  vi.spyOn(zoomPreviewSource, 'useZoomPreviewSource').mockReturnValue(async () => ({
    image: document.createElement('canvas'),
    width: 640,
    height: 360,
  }));
  let fail!: (reason: Error) => void;
  integration.export.mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      })
  );
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    processedVideoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('cutMode');
    await dragTimePlane(fixture.host, 0, 100);
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>(
          '[data-ui="gallery.videoReview.sourceLane"] button[aria-label^="gallery.videoReview.cutLabel ·"]'
        )!
        .click()
    );
    await act(async () =>
      fixture.key(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true }))
    );
    await dragTimePlane(fixture.host, 200, 200);
    await fixture.addFocus();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    const target = () => fixture.host.querySelector('[data-ui="gallery.videoReview.zoomTarget"]');
    const preview = fixture.host.querySelector<HTMLCanvasElement>(
      '[data-ui="gallery.videoReview.zoomPreview"] canvas'
    )!;
    expect(target()).not.toBeNull();
    expect(preview.tabIndex).toBe(0);
    await fixture.click('exportSection');
    expect(fixture.button('exportVideo').disabled).toBe(false);
    await fixture.click('exportVideo');
    expect(integration.export).toHaveBeenCalledOnce();
    expect(target()).toBeNull();
    await act(async () =>
      fixture.host
        .querySelector<HTMLElement>(
          '[data-ui="gallery.videoReview.zoomLane"] [role="button"][data-cut-suppressed]'
        )!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomPreview"] canvas')
    ).toBeNull();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')
    ).not.toBeNull();
    expect(target()).toBeNull();
    const exportItem = await openExportMenuItem(fixture);
    expect(exportItem.disabled).toBe(false);
    expect(exportItem.classList.contains('sniptale-popover-item-selected')).toBe(true);
    await act(async () => exportItem.click());
    expect(fixture.button('cancelExport').disabled).toBe(false);
    expect(fixture.button('undo').disabled).toBe(true);
    for (const label of ['trackSettings'])
      expect(fixture.button(label).matches(':disabled')).toBe(true);
    integration.history.mockClear();
    integration.commit.mockClear();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    expect(integration.commit).not.toHaveBeenCalled();
    for (const key of ['z', 'y'])
      await act(async () =>
        window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }))
      );
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' })));
    expect(integration.history).not.toHaveBeenCalled();
    await dragTimePlane(fixture.host, 200, 300);
    expect(integration.commit).not.toHaveBeenCalled();
  } finally {
    await act(async () => fail?.(new Error('Cancelled test export')));
    await fixture.cleanup();
  }
}, 30000);

it('marks the export opener active only while its inspector panel is shown', async () => {
  vi.useFakeTimers();
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await act(async () => vi.advanceTimersByTimeAsync(300));
    vi.useRealTimers();
    await fixture.click('exportSection');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')
    ).not.toBeNull();
    expect(await isExportMenuItemActive(fixture)).toBe(true);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.inspectorNavigation"]')
    ).toBeNull();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"] h3')
    ).toBeNull();
    const history = fixture.snapshot.workspace.history;
    for (const section of ['scene', 'comments', 'exportSection']) {
      await fixture.click(section);
      expect(await isExportMenuItemActive(fixture)).toBe(section === 'exportSection');
    }
    expect(fixture.snapshot.workspace.history).toEqual(history);
    await fixture.addFocus();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')
    ).not.toBeNull();
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')).toBeNull();
    const opener = await openExportMenuItem(fixture);
    expect(opener.classList.contains('sniptale-popover-item-selected')).toBe(false);
    await act(async () => opener.click());
    expect(await isExportMenuItemActive(fixture)).toBe(true);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportSection"]')
    ).not.toBeNull();
  } finally {
    await fixture.cleanup();
    vi.useRealTimers();
  }
}, 30000);

it('opens the completed copy and dismisses feedback on tool or inspector changes', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    processedVideoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  integration.export.mockResolvedValue({ receipt: { mediaId: 'recording:exported-copy' } });
  integration.openGallery.mockClear();
  const progress = () => fixture.host.querySelector('[role="progressbar"]');
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewHostContext value={{ openResult: integration.openGallery }}>
          <VideoReview aggregateId="recording:r" onBack={fixture.back} />
        </ReviewHostContext>
      )
    );
    await fixture.click('advancedEditing');
    await fixture.click('exportSection');
    await fixture.click('exportVideo');
    expect(progress()?.getAttribute('aria-valuenow')).toBe('100');
    await fixture.click('openExportInLibrary');
    expect(integration.openGallery).toHaveBeenCalledWith('recording:exported-copy');
    expect(progress()).not.toBeNull();
    await fixture.click('cutMode');
    expect(progress()).toBeNull();
    await fixture.click('exportVideo');
    expect(progress()).not.toBeNull();
    await fixture.click('scene');
    await fixture.click('exportSection');
    expect(progress()).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));
