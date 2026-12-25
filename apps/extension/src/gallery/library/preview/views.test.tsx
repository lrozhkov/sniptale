// @vitest-environment jsdom
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createScenarioExportItem, createVideoProjectItem } from '../actions/test-support/index';

const { animateMock, formatBytesMock, translateMock } = vi.hoisted(() => ({
  animateMock: vi.fn(() => ({ cancel: vi.fn() })),
  formatBytesMock: vi.fn(() => '2.00 KB'),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  formatDateTime: vi.fn(() => '31 Mar 2026'),
  getCurrentLocale: vi.fn(() => 'en'),
  translate: translateMock,
}));

vi.mock('../../../platform/i18n/format-bytes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n/format-bytes')>()),
  formatBytes: formatBytesMock,
}));

vi.mock('@sniptale/platform/browser/tabs', async (original) => {
  const actual = await original<typeof import('@sniptale/platform/browser/tabs')>();
  return { ...actual, browserTabs: { ...actual.browserTabs, create: vi.fn() } };
});
vi.mock('../../../platform/navigation/extension-pages/editor', () => ({
  buildEditorUrl: vi.fn(() => 'https://example.test/editor'),
}));

vi.mock('../../../composition/persistence/image-workspaces/read', async (original) => ({
  ...(await original()),
  listImageProjectsForEditing: async () => [],
}));

vi.mock('../../../composition/video-review', () => ({
  VideoReview: (props: { aggregateId: string; onBack(): void }) => (
    <button data-test-review={props.aggregateId} onClick={props.onBack}>
      Back
    </button>
  ),
}));

import { PreviewPanel } from './index';
import { PreviewMedia } from './media';
import { PreviewActions, PreviewMetadataCards, PreviewTagEditor } from './sidebar-sections';
import type { PreviewPanelProps } from './types';
import type { GalleryMediaItem } from '../items';

class PreviewResizeObserverStub {
  observe() {}
  disconnect() {}
}

class PreviewImagePreloaderStub {
  static autoLoad = true;
  static instances: PreviewImagePreloaderStub[] = [];
  naturalHeight = 900;
  naturalWidth = 1600;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  constructor() {
    PreviewImagePreloaderStub.instances.push(this);
  }

  set src(_value: string) {
    if (PreviewImagePreloaderStub.autoLoad) {
      this.complete();
    }
  }

  complete() {
    this.onload?.();
  }
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function createItem(overrides: Partial<GalleryMediaItem> = {}): GalleryMediaItem {
  return {
    id: 'asset-1',
    kind: 'screenshot',
    source: { kind: 'screenshot' },
    filename: 'preview.png',
    originalFilename: 'preview.png',
    createdAt: 1,
    updatedAt: 2,
    size: 2048,
    mimeType: 'image/png',
    width: 1280,
    height: 720,
    duration: null,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    hasThumbnail: false,
    type: 'media',
    ...overrides,
  };
}

function createProps(overrides: Partial<PreviewPanelProps> = {}): PreviewPanelProps {
  return {
    item: createItem(),
    previewUrl: 'blob:preview',
    inspectorCollapsed: false,
    hasChanges: false,
    filenameDraft: 'preview.png',
    tagDraft: '',
    tagDrafts: [],
    onClose: vi.fn(),
    onInspectorToggle: vi.fn(),
    onFilenameChange: vi.fn(),
    onTagDraftChange: vi.fn(),
    onRemoveTag: vi.fn(),
    onAddTag: vi.fn(),
    onResetChanges: vi.fn(),
    onDownload: vi.fn(async () => undefined),
    onDownloadOriginal: vi.fn(async () => undefined),
    onCopy: vi.fn(async () => undefined),
    onEdit: vi.fn(),
    onOpenSnapshotScreenshot: vi.fn(async () => undefined),
    onDelete: vi.fn(async () => undefined),
    onRestoreOriginal: vi.fn(),
    onSaveCopy: vi.fn(async () => undefined),
    ...overrides,
  };
}

function renderNode(node: ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(node);
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!valueSetter) {
    throw new Error('Expected native HTMLInputElement value setter');
  }
  act(() => {
    valueSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function renderInteractivePreviewActions(props: Partial<PreviewPanelProps>) {
  renderNode(
    <>
      <PreviewTagEditor
        onAddTag={props.onAddTag ?? vi.fn()}
        onRemoveTag={props.onRemoveTag ?? vi.fn()}
        onTagDraftChange={props.onTagDraftChange ?? vi.fn()}
        tagDraft={props.tagDraft ?? 'draft'}
        tagDrafts={['alpha']}
      />
      <PreviewActions {...createProps({ hasChanges: true, ...props })} />
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', PreviewResizeObserverStub);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  PreviewImagePreloaderStub.autoLoad = true;
  PreviewImagePreloaderStub.instances = [];
  vi.stubGlobal('Image', PreviewImagePreloaderStub);
  Object.defineProperty(HTMLElement.prototype, 'animate', {
    configurable: true,
    value: animateMock,
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderMediaMarkup(node: ReactNode) {
  renderNode(null);
  renderNode(node);
  act(() => container?.querySelector('video')?.dispatchEvent(new Event('loadeddata')));
  return container?.innerHTML ?? '';
}

it('renders media previews for image, video, audio, and empty states', () => {
  const imageMarkup = renderMediaMarkup(
    <PreviewMedia {...createProps({ previewUrl: 'blob:image' })} />
  );
  const videoMarkup = renderMediaMarkup(
    <PreviewMedia
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
        previewUrl: 'blob:video',
      })}
    />
  );
  const audioMarkup = renderMediaMarkup(
    <PreviewMedia
      {...createProps({
        item: createItem({ kind: 'audio', mimeType: 'audio/mpeg' }),
        previewUrl: 'blob:audio',
      })}
    />
  );
  const emptyMarkup = renderMediaMarkup(
    <PreviewMedia
      {...createProps({
        item: createItem(),
        previewUrl: null,
      })}
    />
  );
  const videoProjectMarkup = renderMediaMarkup(
    <PreviewMedia
      {...createProps({
        item: createVideoProjectItem({ id: 'video-project:project-1' }),
        previewUrl: null,
      })}
    />
  );

  expect(imageMarkup).toContain('<img');
  expect(imageMarkup).toContain('data-ui="preview.media.scrollable"');
  expect(imageMarkup).toContain('data-ui="gallery.preview.zoomSlider"');
  expect(imageMarkup).toContain('data-ui="gallery.preview.zoomSliderGroup"');
  expect(imageMarkup).toContain('aria-hidden="true"');
  expect(imageMarkup).not.toContain('rounded-[16px]');
  expect(imageMarkup).toContain('max-h-none max-w-none');
  expect(imageMarkup).not.toContain('max-h-full max-w-full shrink-0 select-none object-contain');
  expect(videoMarkup).toContain('<video');
  expect(videoMarkup).toContain('data-ui="gallery.preview.video-frame"');
  expect(videoMarkup).toContain('data-ui="preview.media.contained"');
  expect(videoMarkup).toContain('preload="metadata"');
  expect(videoMarkup).toContain('class="block h-full w-full bg-transparent object-contain"');
  expect(videoMarkup).toContain('gallery.preview.videoLoading');
  expect(audioMarkup).toContain('<audio');
  expect(videoProjectMarkup).toContain('lucide-clapperboard');
  expect(videoProjectMarkup).toContain('data-ui="gallery.preview.project-thumbnail"');
  expect(videoProjectMarkup).toContain('max-h-[360px]');
  expect(videoProjectMarkup).not.toContain('gallery.preview.openInEditor');
  expect(emptyMarkup).not.toContain('<img');
  expect(emptyMarkup).not.toContain('<video');
  expect(emptyMarkup).not.toContain('<audio');
});

it('keeps Restore as the only Trash item operation across media and project previews', () => {
  for (const item of [
    createItem(),
    createItem({ kind: 'recording', mimeType: 'video/webm' }),
    createItem({ kind: 'audio', mimeType: 'audio/mpeg' }),
    createVideoProjectItem({ id: 'video-project:deleted' }),
    createScenarioExportItem({ id: 'scenario-export:deleted' }),
  ]) {
    renderNode(
      <PreviewPanel
        {...createProps({ item, trashMode: true, onRestoreTrash: vi.fn(async () => true) })}
      />
    );
    const restore = container?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.preview.restore"]'
    );
    expect(restore).not.toBeNull();
    expect(restore?.closest('aside')).not.toBeNull();
    expect(restore?.closest('section')?.textContent).toContain('gallery.preview.actions');
    expect(restore?.className).toContain('gallery-preview-action');
    expect(restore?.closest('[data-ui="gallery.preview.inspectorContent"]')?.className).toContain(
      'overflow-y-auto'
    );
    expect(
      container?.querySelector(
        '[data-ui="gallery.preview.surface"] > div [data-ui="gallery.preview.restore"]'
      )
    ).toBeNull();
    expect(container?.querySelector('[data-ui="gallery.videoReview.enter"]')).toBeNull();
    expect(container?.querySelector('[data-ui="gallery.preview.actions"]')).not.toBeNull();
    expect(container?.querySelector('a[href]')).toBeNull();
    expect(container?.querySelector('input:not([type="range"])')).toBeNull();
  }
});

it('keeps Trash Restore in the inspector with unavailable content and permits retry', async () => {
  let resolveFirst!: (value: boolean) => void;
  const onRestoreTrash = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirst = resolve;
        })
    )
    .mockResolvedValueOnce(true);
  renderNode(
    <PreviewPanel
      {...createProps({
        previewUrl: null,
        inspectorCollapsed: true,
        trashMode: true,
        onRestoreTrash,
      })}
    />
  );
  const restore = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.restore"]'
  );
  expect(restore).not.toBeNull();
  expect(restore?.closest('aside')).not.toBeNull();
  await act(async () => {
    restore?.click();
    restore?.click();
  });
  expect(onRestoreTrash).toHaveBeenCalledTimes(1);
  expect(restore?.disabled).toBe(true);
  expect(restore?.getAttribute('aria-busy')).toBe('true');
  await act(async () => resolveFirst(false));
  expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
    'gallery.app.restoreItemFailed'
  );
  expect(restore?.disabled).toBe(false);
  await act(async () => restore?.click());
  expect(onRestoreTrash).toHaveBeenCalledTimes(2);
  expect(container?.querySelector('[role="alert"]')).toBeNull();
});

it('rejects an initial video edit intent in Trash while retaining video playback', () => {
  renderNode(
    <PreviewPanel
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
        initialMode: 'edit',
        trashMode: true,
        onRestoreTrash: vi.fn(async () => true),
      })}
    />
  );
  expect(container?.querySelector('video')).not.toBeNull();
  expect(container?.querySelector('[data-test-review]')).toBeNull();
  expect(container?.querySelector('[data-ui="gallery.preview.restore"]')).not.toBeNull();
});

it('suppresses native audio download affordances in Trash', () => {
  renderNode(
    <PreviewMedia
      {...createProps({
        item: createItem({ kind: 'audio', mimeType: 'audio/mpeg' }),
        previewUrl: 'blob:audio',
        trashMode: true,
        onRestoreTrash: vi.fn(async () => true),
      })}
    />
  );
  const audio = container?.querySelector('audio');
  expect(audio?.controls).toBe(false);
  expect(container?.querySelector('[data-ui="gallery.audio.transport"]')).not.toBeNull();
  expect(audio?.getAttribute('controlslist')).toBe('nodownload');
  const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  act(() => audio?.dispatchEvent(contextMenu));
  expect(contextMenu.defaultPrevented).toBe(true);
});

it('disables Restore while another Trash storage operation is busy', () => {
  const onRestoreTrash = vi.fn(async () => true);
  renderNode(
    <PreviewPanel
      {...createProps({
        trashMode: true,
        restoreBusy: true,
        onRestoreTrash,
      })}
    />
  );
  const restore = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.restore"]'
  );
  expect(restore?.disabled).toBe(true);
  act(() => restore?.click());
  expect(onRestoreTrash).not.toHaveBeenCalled();
});

it('renders metadata cards, fallback values, and tag editor states', () => {
  const metadataMarkup = renderToStaticMarkup(
    <PreviewMetadataCards item={createItem({ duration: 3.4 })} />
  );
  const fallbackMetadataMarkup = renderToStaticMarkup(
    <PreviewMetadataCards
      item={createItem({
        mimeType: '',
        width: null,
        height: null,
        duration: null,
      })}
    />
  );
  const emptyTagMarkup = renderToStaticMarkup(
    <PreviewTagEditor
      onAddTag={vi.fn()}
      onRemoveTag={vi.fn()}
      onTagDraftChange={vi.fn()}
      tagDraft=""
      tagDrafts={[]}
    />
  );
  const tagMarkup = renderToStaticMarkup(
    <PreviewTagEditor
      onAddTag={vi.fn()}
      onRemoveTag={vi.fn()}
      onTagDraftChange={vi.fn()}
      tagDraft="draft"
      tagDrafts={['alpha', 'beta']}
    />
  );

  expect(metadataMarkup).toContain('gallery.preview.size');
  expect(metadataMarkup).toContain('2.00 KB');
  expect(metadataMarkup).toContain('1280×720');
  expect(metadataMarkup).toContain('3.4 gallery.preview.durationSuffix');
  expect(fallbackMetadataMarkup).toContain('—');
  expect(emptyTagMarkup).toContain('gallery.app.addTags');
  expect(emptyTagMarkup).not.toContain('gallery.preview.tagsEmpty');
  expect(tagMarkup).toContain('title="alpha"');
  expect(tagMarkup).toContain('title="beta"');
});

it('renders image-only actions conditionally', () => {
  const imageMarkup = renderToStaticMarkup(<PreviewActions {...createProps()} />);
  const editedImageMarkup = renderToStaticMarkup(
    <PreviewActions
      {...createProps({ item: createItem({ imageContentState: 'edited', workspaceRevision: 1 }) })}
    />
  );
  const videoMarkup = renderToStaticMarkup(
    <PreviewActions
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
      })}
    />
  );

  expect(imageMarkup).toContain('gallery.preview.openInEditor');
  expect(imageMarkup).toContain('gallery.preview.copy');
  expect(imageMarkup).toContain('gallery.preview.download');
  expect(imageMarkup).not.toContain('gallery.preview.downloadOriginal');
  expect(imageMarkup).not.toContain('gallery.preview.restoreOriginal');
  expect(imageMarkup).toContain('gallery.preview.saveCopy');
  expect(editedImageMarkup).toContain('gallery.preview.downloadOriginal');
  expect(editedImageMarkup).toContain('gallery.preview.restoreOriginal');
  expect(imageMarkup).toContain('gallery.preview.actions');
  expect(imageMarkup).toContain('gallery.preview.fileActions');
  expect(imageMarkup).not.toContain('gallery.preview.changeActions');
  expect(editedImageMarkup).not.toContain('gallery.preview.changeActions');
  expect(imageMarkup).not.toContain('grid-cols-2');
  expect(imageMarkup).toContain('border-none');
  expect(imageMarkup).toContain('h-10 min-h-10');
  expect(videoMarkup).not.toContain('gallery.preview.openInEditor');
  expect(videoMarkup).not.toContain('gallery.preview.copy');
  const backingImageMarkup = renderToStaticMarkup(
    <PreviewActions
      {...createProps({
        item: createItem({ source: { kind: 'project-asset', projectAssetId: 'asset-1' } }),
      })}
    />
  );
  expect(backingImageMarkup).not.toContain('gallery.preview.downloadOriginal');
  expect(backingImageMarkup).not.toContain('gallery.preview.restoreOriginal');
  expect(backingImageMarkup).not.toContain('gallery.preview.saveCopy');
});

it('hides destructive and reset actions for scenario exports without pending changes', () => {
  const previewProps = createProps({
    item: createScenarioExportItem({
      filename: 'scenario-export.pdf',
      format: 'pdf',
      project: {
        availability: 'available' as const,
        id: 'project-1',
        name: 'Quarterly Demo',
        createdAt: 1,
        updatedAt: 1,
      },
    }),
    hasChanges: false,
  });
  const { onResetChanges: _onResetChanges, ...exportProps } = previewProps;
  const exportMarkup = renderToStaticMarkup(<PreviewActions {...exportProps} />);

  expect(exportMarkup).not.toContain('gallery.preview.resetChanges');
  expect(exportMarkup).not.toContain('gallery.preview.download');
});

it('wires interactive preview actions and tag editing handlers', async () => {
  const onAddTag = vi.fn();
  const onRemoveTag = vi.fn();
  const onTagDraftChange = vi.fn();
  const onResetChanges = vi.fn();
  const onDownload = vi.fn(async () => undefined);
  const onCopy = vi.fn(async () => undefined);
  const onEdit = vi.fn();
  const onDelete = vi.fn(async () => undefined);
  renderInteractivePreviewActions({
    onAddTag,
    onCopy,
    onDelete,
    onDownload,
    onEdit,
    onRemoveTag,
    onResetChanges,
    onTagDraftChange,
  });
  act(() => {
    container?.querySelector<HTMLButtonElement>('[aria-label="gallery.app.addTags"]')?.click();
  });
  const input = container?.querySelector('input');
  if (!input) {
    throw new Error('Expected preview tag input');
  }

  setInputValue(input, 'updated');
  renderInteractivePreviewActions({
    onAddTag,
    onCopy,
    onDelete,
    onDownload,
    onEdit,
    onRemoveTag,
    onResetChanges,
    onTagDraftChange,
    tagDraft: 'updated',
  });
  const updatedInput = container?.querySelector('input');
  const updatedButtons = Array.from(container?.querySelectorAll('button') ?? []);
  if (!(updatedInput instanceof HTMLInputElement)) {
    throw new Error('Expected updated preview tag input');
  }
  await act(async () => {
    updatedInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    updatedButtons.forEach((button) => button.click());
  });

  expect(onTagDraftChange).toHaveBeenCalledWith('updated');
  expect(onRemoveTag).toHaveBeenCalledWith('alpha');
  expect(onAddTag).toHaveBeenCalledTimes(1);
  expect(browserTabs.create).toHaveBeenCalledExactlyOnceWith({
    url: 'https://example.test/editor',
  });
  // Reset belongs to the filename slot, exercised through the mounted preview in index.test.tsx.
  expect(onResetChanges).not.toHaveBeenCalled();
  expect(onDownload).toHaveBeenCalledTimes(1);
  expect(onCopy).toHaveBeenCalledTimes(1);
  expect(onDelete).toHaveBeenCalledTimes(2);
  expect(onDelete).toHaveBeenNthCalledWith(1, expect.objectContaining({ intent: 'trash' }));
  expect(onDelete).toHaveBeenNthCalledWith(2, expect.objectContaining({ intent: 'permanent' }));
});

it('offers gallery quick review only for a video media item with an available source', () => {
  const video = createItem({ kind: 'recording', mimeType: 'video/webm', filename: 'clip.webm' });
  expect(renderToStaticMarkup(<PreviewPanel {...createProps({ item: video })} />)).toContain(
    'gallery.videoReview.enter'
  );
  expect(
    renderToStaticMarkup(<PreviewPanel {...createProps({ item: video, previewUrl: null })} />)
  ).not.toContain('gallery.videoReview.enter');
  expect(renderToStaticMarkup(<PreviewPanel {...createProps()} />)).not.toContain(
    'gallery.videoReview.enter'
  );
});

it('offers overlay and new-tab controls in the video inspector', () => {
  const item = createItem({
    kind: 'recording',
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: 'rec-1' },
  });
  const markup = renderToStaticMarkup(<PreviewPanel {...createProps({ item })} />);
  expect(markup.indexOf('preview-actions-heading')).toBeLessThan(
    markup.indexOf('gallery.videoReview.enter')
  );
  expect(markup).toContain('gallery.videoReview.newTab');
});

it('starts a routed video in quick edit and stays in preview after returning', () => {
  const item = createItem({ id: 'recording:rec-1', kind: 'recording', mimeType: 'video/webm' });
  const props = createProps({ item, initialMode: 'edit', previewUrl: null });
  renderNode(<PreviewPanel {...props} />);
  const back = container!.querySelector<HTMLButtonElement>('[data-test-review="recording:rec-1"]')!;
  expect(back).not.toBeNull();
  act(() => back.click());
  renderNode(<PreviewPanel {...props} previewUrl="blob:loaded" />);
  expect(container!.querySelector('[data-test-review]')).toBeNull();
  expect(container!.querySelector('[data-ui="gallery.videoReview.enter"]')).not.toBeNull();
});

it('keeps native-size video scrolling keys inside the player without navigating the gallery', () => {
  const onPrevious = vi.fn();
  const onNext = vi.fn();
  renderNode(
    <PreviewPanel
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
        navigation: { current: 2, total: 3, hasPrevious: true, hasNext: true, onPrevious, onNext },
      })}
    />
  );
  const scale = container!.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.preview.player.scale"]'
  )!;
  act(() => scale.click());
  const original = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
  ].find((option) => option.textContent?.includes('gallery.preview.player.original'));
  act(() => original?.click());
  const viewport = container!.querySelector<HTMLElement>(
    '[data-ui="gallery.preview.player"] [tabindex="0"]'
  )!;
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    act(() => {
      viewport.focus();
      viewport.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
  }
  expect(onPrevious).not.toHaveBeenCalled();
  expect(onNext).not.toHaveBeenCalled();
  act(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(onNext).toHaveBeenCalledOnce();
});

it('keeps video menu arrow keys from navigating adjacent Gallery items', () => {
  const onNext = vi.fn();
  renderNode(
    <PreviewPanel
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
        navigation: {
          current: 1,
          total: 2,
          hasPrevious: false,
          hasNext: true,
          onPrevious: vi.fn(),
          onNext,
        },
      })}
    />
  );
  act(() =>
    container
      ?.querySelector<HTMLButtonElement>('[aria-label="gallery.preview.player.speed"]')
      ?.click()
  );
  const option = document.querySelector<HTMLButtonElement>('[role="listbox"] [role="option"]');
  act(() =>
    option?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(onNext).not.toHaveBeenCalled();
});

it('explains why legacy montage projects are read-only and keeps their thumbnails', () => {
  const props = createProps({ item: createVideoProjectItem() });
  renderNode(<PreviewPanel {...props} />);
  expect(container?.querySelector('[data-ui="gallery.preview.project-thumbnail"]')).toBeTruthy();
  expect(container?.textContent).toContain('gallery.preview.legacyMontage');
  expect(container?.textContent).not.toContain('gallery.preview.openInEditor');
  expect(container?.querySelector('[data-ui="gallery.videoReview.enter"]')).toBeNull();
});

it('opens a saved Review from the inspector by project ID without mounting another Gallery', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const item = createQuickEditProjectGalleryItem({
    aggregateId: 'recording:quick-project:second',
    sourceMediaId: 'recording:source',
    revision: 1,
    name: 'Saved review',
    createdAt: 1,
    updatedAt: 1,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: null,
  });
  const props = createProps({ item });
  renderNode(<PreviewPanel {...props} />);
  const open = container?.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.enter"]');
  expect(open?.closest('aside')).toBeTruthy();
  act(() => open?.click());
  expect(container?.querySelector('[data-test-review]')?.getAttribute('data-test-review')).toBe(
    item.entityId
  );
  expect(props.onEdit).not.toHaveBeenCalled();
});

it('shows the exported file duration in the inspector when the catalogue has none', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  const item = createItem({
    kind: 'export',
    mimeType: 'video/webm',
    duration: null,
    source: { kind: 'project-export', exportId: 'legacy', projectId: 'missing' },
  });
  renderNode(<PreviewPanel {...createProps({ item, previewUrl: 'blob:legacy-export' })} />);
  const video = container!.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 4.25 });
  act(() => {
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('loadeddata'));
  });
  expect(container!.querySelector('[data-ui="gallery.preview.inspector"]')?.textContent).toContain(
    '4.3 gallery.preview.durationSuffix'
  );
});

it('keeps decoded duration with its source and never transfers it to the next export', () => {
  const first = createItem({
    id: 'export:one',
    kind: 'export',
    mimeType: 'video/webm',
    duration: 100,
    source: { kind: 'project-export', exportId: 'one', projectId: 'gone' },
  });
  renderNode(<PreviewPanel {...createProps({ item: first, previewUrl: 'blob:one' })} />);
  const firstVideo = container!.querySelector('video')!;
  Object.defineProperty(firstVideo, 'duration', { configurable: true, value: 4.25 });
  act(() => {
    firstVideo.dispatchEvent(new Event('loadedmetadata'));
    firstVideo.dispatchEvent(new Event('loadeddata'));
  });
  const inspector = () =>
    container!.querySelector('[data-ui="gallery.preview.inspector"]')?.textContent;
  expect(inspector()).toContain('4.3 gallery.preview.durationSuffix');
  const second = createItem({
    id: 'export:two',
    kind: 'export',
    mimeType: 'video/webm',
    duration: null,
    source: { kind: 'project-export', exportId: 'two', projectId: 'gone' },
  });
  renderNode(<PreviewPanel {...createProps({ item: second, previewUrl: 'blob:two' })} />);
  expect(inspector()).not.toContain('4.3 gallery.preview.durationSuffix');
  const secondVideo = [...container!.querySelectorAll('video')].at(-1)!;
  Object.defineProperty(secondVideo, 'duration', { configurable: true, value: 8.5 });
  act(() => {
    secondVideo.dispatchEvent(new Event('loadedmetadata'));
    secondVideo.dispatchEvent(new Event('loadeddata'));
  });
  expect(inspector()).toContain('8.5 gallery.preview.durationSuffix');
  expect(first.duration).toBe(100);
  expect(second.duration).toBeNull();
});

it('uses neutral canvas without permanent navigation rails while keeping edge navigation zones', () => {
  const onPrevious = vi.fn();
  const onNext = vi.fn();
  renderNode(
    <PreviewMedia
      {...createProps({
        item: createItem({ kind: 'recording', mimeType: 'video/webm' }),
        previewUrl: 'blob:video',
        navigation: { current: 2, total: 5, hasPrevious: true, hasNext: true, onPrevious, onNext },
      })}
    />
  );
  const media = container!.querySelector<HTMLElement>('.gallery-preview-media')!;
  expect(media.className).toContain('bg-[var(--sniptale-color-surface-canvas)]');
  expect(media.className).not.toContain('accent-soft');
  expect(
    container!.querySelector('[data-ui="gallery.preview.navigationRail.previous"]')
  ).toBeNull();
  expect(container!.querySelector('[data-ui="gallery.preview.navigationRail.next"]')).toBeNull();
  const prevZone = container!.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.navigationZone.previous"]'
  )!;
  const nextZone = container!.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.navigationZone.next"]'
  )!;
  expect(prevZone).not.toBeNull();
  expect(nextZone).not.toBeNull();
  act(() => prevZone.click());
  act(() => nextZone.click());
  expect(onPrevious).toHaveBeenCalledOnce();
  expect(onNext).toHaveBeenCalledOnce();
});
