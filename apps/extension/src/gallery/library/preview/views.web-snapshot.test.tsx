// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PreviewMedia } from './media';
import { PreviewActions } from './sidebar-sections';
import type { PreviewPanelProps } from './types';
import type { GalleryMediaItem } from '../items';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  formatDateTime: vi.fn(() => '31 Mar 2026'),
  getCurrentLocale: vi.fn(() => 'en'),
  translate: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n/format-bytes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n/format-bytes')>()),
  formatBytes: vi.fn(() => '2.00 KB'),
}));

function createWebSnapshotItem(): GalleryMediaItem {
  return {
    id: 'asset-web',
    kind: 'web-archive',
    source: { kind: 'web-snapshot', snapshotId: 'snapshot-1' },
    filename: 'snapshot.sniptale-page-package.zip',
    originalFilename: 'snapshot.sniptale-page-package.zip',
    createdAt: 1,
    updatedAt: 2,
    size: 2048,
    mimeType: 'application/x-sniptale-page-package+zip',
    width: 1280,
    height: 720,
    duration: null,
    sourceUrl: null,
    sourceTitle: null,
    sourceFavicon: null,
    tags: [],
    hasThumbnail: true,
    type: 'media',
  };
}

function createProps(): PreviewPanelProps {
  return {
    item: createWebSnapshotItem(),
    previewUrl: 'blob:snapshot-preview',
    inspectorCollapsed: false,
    hasChanges: false,
    filenameDraft: 'snapshot.sniptale-page-package.zip',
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
    onCopy: vi.fn(async () => undefined),
    onEdit: vi.fn(),
    onOpenSnapshotScreenshot: vi.fn(async () => undefined),
    onDelete: vi.fn(async () => undefined),
  };
}

it('renders the saved page screenshot after the image preparation finishes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1280;
      naturalHeight = 720;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onload?.();
      }
    }
  );
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(<PreviewMedia {...createProps()} />));
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:snapshot-preview');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('renders web snapshot actions without image copy affordances', () => {
  const markup = renderToStaticMarkup(<PreviewActions {...createProps()} />);

  expect(markup).toContain('gallery.preview.openSnapshot');
  expect(markup).toContain('gallery.preview.openSnapshotScreenshotInEditor');
  expect(markup).toContain('gallery.preview.download');
  expect(markup).toContain('gallery.app.trashAction');
  expect(markup).not.toContain('gallery.preview.copy');
  expect(markup).not.toContain('gallery.preview.openInEditor');
});
