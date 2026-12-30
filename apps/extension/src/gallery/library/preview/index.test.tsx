// @vitest-environment jsdom

import { act, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createMediaItem,
  createScenarioExportItem,
  createScenarioItem,
  createVideoProjectItem,
} from '../actions/test-support/index';
import { PreviewPanel } from './index';
import type { PreviewPanelProps } from './types';

const { formatDateMock, translateMock } = vi.hoisted(() => ({
  formatDateMock: vi.fn(() => '31 Mar 2026'),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: translateMock,
}));

vi.mock('../ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ui')>()),
  formatDate: formatDateMock,
}));

vi.mock('../../../composition/video-review', () => ({
  VideoReview({
    aggregateId,
    sourceMediaId,
    route,
    onBack,
  }: {
    aggregateId: string;
    sourceMediaId?: string;
    onBack(): void;
    route?: { publish(id: string): void; clear(id: string): void };
  }) {
    useEffect(() => {
      if (!route) return;
      route.publish(aggregateId);
      return () => route.clear(aggregateId);
    }, [route, aggregateId]);
    return (
      <button
        type="button"
        onClick={onBack}
        data-ui="preview.videoReview"
        data-original={sourceMediaId}
      >
        {aggregateId}
      </button>
    );
  },
}));

let present: PreviewPanelProps['onPresented'];
vi.mock('./media', () => ({
  PreviewMedia: (props: Pick<PreviewPanelProps, 'item' | 'previewUrl' | 'onPresented'>) => {
    present = props.onPresented;
    return (
      <div data-ui="preview.media">
        {props.item.filename}:{props.previewUrl ?? 'no-preview'}
      </div>
    );
  },
}));

vi.mock('./sidebar-sections', () => ({
  PreviewReadFailure: () => null,
  PreviewActions: (
    props: Pick<PreviewPanelProps, 'trashMode' | 'onRestoreTrash'> & { children?: ReactNode }
  ) =>
    props.trashMode ? (
      <section data-ui="preview.actions">
        <button
          type="button"
          data-ui="gallery.preview.restore"
          onClick={() => void props.onRestoreTrash?.()}
        >
          Restore
        </button>
        {props.children}
      </section>
    ) : (
      <div data-ui="preview.actions">
        <button type="button" data-ui="gallery.videoReview.enter">
          Edit
        </button>
        {props.children}
      </div>
    ),
  PreviewMetadataCards: (props: Pick<PreviewPanelProps, 'item'>) => (
    <div data-ui="preview.metadata">{props.item.mimeType}</div>
  ),
  PreviewTagEditor: (props: Pick<PreviewPanelProps, 'tagDraft'>) => (
    <div data-ui="preview.tags">{props.tagDraft}</div>
  ),
  PreviewPromotionAction: () => <div data-ui="preview.promotion" />,
  PreviewProjectUsage: () => <div data-ui="preview.project-usage" />,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProps(overrides: Partial<PreviewPanelProps> = {}): PreviewPanelProps {
  return {
    item: {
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
    },
    previewUrl: 'blob:preview',
    inspectorCollapsed: false,
    filenameDraft: 'preview.png',
    tagDraft: '',
    tagDrafts: [],
    onClose: vi.fn(),
    onInspectorToggle: vi.fn(),
    onFilenameChange: vi.fn(),
    onTagDraftChange: vi.fn(),
    onRemoveTag: vi.fn(),
    onAddTag: vi.fn(),
    onSave: vi.fn(async () => undefined),
    onDownload: vi.fn(async () => undefined),
    onCopy: vi.fn(async () => undefined),
    onEdit: vi.fn(),
    onDelete: vi.fn(async () => undefined),
    ...overrides,
  };
}

function render(props: PreviewPanelProps) {
  act(() => {
    root?.render(<PreviewPanel {...props} />);
  });
}

it('uses the compact dialog radius for the preview workspace', () => {
  render(createProps());

  expect(container?.querySelector('[data-ui="gallery.preview.surface"]')?.className).toContain(
    'rounded-[8px]'
  );
});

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('renders preview shell, updates the filename, and forwards close actions', () => {
  const props = createProps({ item: createMediaItem() });

  render(props);

  expect(container?.textContent).not.toContain('gallery.preview.inspector');
  expect(container?.textContent).toContain('gallery.preview.kindImage');
  expect(container?.textContent).toContain('31 Mar 2026');
  expect(container?.querySelector('[data-ui="preview.promotion"]')).toBeNull();

  const input = container?.querySelector('input');
  const closeButton = container?.querySelector('button[aria-label="common.actions.close"]');

  if (!(input instanceof HTMLInputElement) || !(closeButton instanceof HTMLButtonElement)) {
    throw new Error('Expected preview panel controls');
  }

  setInputValue(input, 'renamed');
  act(() => {
    closeButton.click();
  });

  expect(props.onFilenameChange).toHaveBeenCalledWith('renamed.png');
  expect(props.onClose).toHaveBeenCalledTimes(1);
});

it('clears the filename draft through input and restores focus without accepting it', () => {
  const props = createProps({ item: createMediaItem() });
  render(props);
  const input = container?.querySelector('input');
  const clear = container?.querySelector<HTMLButtonElement>('.sniptale-field-clear');
  if (!input || !clear) throw new Error('Missing filename editor');
  act(() => clear.click());
  expect(props.onFilenameChange).toHaveBeenCalledWith('');
  expect(document.activeElement).toBe(input);
  expect(props.onSave).not.toHaveBeenCalled();
  render({ ...props, filenameDraft: '' });
  expect(container?.querySelector('.sniptale-field-clear')).toBeNull();
});

it('keeps the filename name passive while the input retains direct editing', () => {
  const props = createProps({ item: createMediaItem() });
  render(props);
  const input = container?.querySelector('input');
  const name = container?.querySelector<HTMLElement>('.gallery-preview-section-label');
  if (!input || !name) throw new Error('Missing filename editor');
  act(() => name.click());
  expect(document.activeElement).not.toBe(input);
  act(() => input.focus());
  act(() => name.click());
  expect(document.activeElement).toBe(input);
  setInputValue(input, 'direct-edit');
  expect(props.onFilenameChange).toHaveBeenCalledWith('direct-edit.png');
  expect(props.onSave).not.toHaveBeenCalled();
});

it('shows the translated filename name as an empty draft placeholder', () => {
  render(createProps({ item: createMediaItem(), filenameDraft: '' }));
  const input = container?.querySelector('input');
  expect(input?.placeholder).toBe('gallery.preview.filename');
});

it('renders source link when available and fallback copy when missing', () => {
  render(
    createProps({
      item: {
        ...createProps().item,
        sourceUrl: 'https://example.test/source',
      },
    })
  );

  const sourceLink = container?.querySelector('a[href="https://example.test/source"]');
  expect(sourceLink?.textContent).toBe('https://example.test/source');
  const properties = sourceLink?.closest('details');
  expect(properties?.querySelector('summary')?.textContent).toContain('gallery.preview.properties');
  expect(
    sourceLink?.closest('[data-ui="gallery.preview.source"]')?.querySelector('summary')
  ).toBeNull();

  render(createProps());

  expect(container?.textContent).toContain('gallery.preview.sourceUrlMissing');
});

it('shows Trash source and filename as inert metadata', () => {
  const props = createProps({
    trashMode: true,
    onRestoreTrash: vi.fn(async () => true),
    item: { ...createProps().item, sourceUrl: 'https://example.test/source' },
  });
  render(props);
  expect(container?.textContent).toContain('https://example.test/source');
  expect(container?.querySelector('a[href]')).toBeNull();
  expect(container?.querySelector('input:not([type="range"])')).toBeNull();
  expect(container?.querySelector('[data-ui="preview.promotion"]')).toBeNull();
  expect(container?.querySelector('[data-ui="preview.actions"]')).not.toBeNull();
});

it('renders unsafe source urls as inert text instead of links', () => {
  render(
    createProps({
      item: {
        ...createProps().item,
        sourceUrl: 'javascript:alert(1)',
      },
    })
  );

  expect(container?.textContent).toContain('javascript:alert(1)');
  expect(container?.querySelector('a[href]')).toBeNull();
});

it.each([
  [createMediaItem({ kind: 'screenshot' }), 'kindImage', 'image'],
  [createMediaItem({ kind: 'image' }), 'kindImage', 'image'],
  [createMediaItem({ kind: 'recording' }), 'kindVideo', 'video'],
  [createMediaItem({ kind: 'video' }), 'kindVideo', 'video'],
  [createMediaItem({ kind: 'export' }), 'kindVideo', 'video'],
  [createMediaItem({ kind: 'audio' }), 'kindAudio', 'audio-lines'],
  [createMediaItem({ kind: 'web-archive' }), 'kindWebSnapshot', 'earth'],
  [createScenarioItem(), 'kindScenarioProject', 'book-open'],
  [createScenarioExportItem(), 'kindScenarioExport', 'file-text'],
  [createVideoProjectItem(), 'kindVideoProject', 'clapperboard'],
] as const)('shows the material type and category icon for %j', (item, label, icon) => {
  render(createProps({ item }));
  const heading = container?.querySelector('[data-ui="gallery.preview.inspectorHeader"] h2');
  expect(heading?.textContent).toBe(`gallery.preview.${label}`);
  expect(heading?.querySelector(`svg.lucide-${icon}[aria-hidden="true"]`)).not.toBeNull();
});

it('places draft saving beside the deletion date in the inspector header', () => {
  const baseProps = createProps();

  render(
    createProps({
      item: {
        ...baseProps.item,
        expiresAt: 99,
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2 },
      },
    })
  );

  expect(formatDateMock).toHaveBeenCalledWith(1);
  expect(formatDateMock).toHaveBeenCalledWith(99);
  expect(container?.textContent).toContain('gallery.app.draftExpires 31 Mar 2026');
  expect(
    container?.querySelector(
      '[data-ui="gallery.preview.inspectorHeader"] [data-ui="preview.promotion"]'
    )
  ).not.toBeNull();
});

it('uses project name as the source fallback and keeps non-HTML exports read-only', () => {
  render(
    createProps({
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
    })
  );

  expect(container?.querySelector('input')).toBeNull();
  expect(container?.querySelector('.gallery-preview-filename p')?.textContent).toBe('preview.png');
  expect(container?.textContent).toContain('Quarterly Demo');
  expect(container?.textContent).toContain('gallery.preview.filename');
});

it('surfaces unavailable project recovery state and keeps its identity read-only', () => {
  render(
    createProps({
      item: createVideoProjectItem({
        filename: 'broken-project',
        unavailableReason: 'invalid',
      }),
    })
  );

  expect(container?.querySelector('[role="alert"]')?.textContent).toContain(
    'gallery.preview.unavailableInvalidProject'
  );
  expect(container?.textContent).toContain('gallery.preview.unavailableProjectRecovery');
  expect(container?.querySelector('input')).toBeNull();
  expect(container?.querySelector('.gallery-preview-filename p')?.textContent).toBe('preview.png');
});

it('hides the inspector sidebar when collapsed and closes on Escape', () => {
  const props = createProps({ inspectorCollapsed: true });

  render(props);

  expect(container?.textContent).not.toContain('gallery.preview.inspector');
  expect(container?.querySelector('input')).toBeNull();

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });

  expect(props.onClose).toHaveBeenCalledTimes(1);
});

it('retains external opener and search fallback when the list owns its own preview return', async () => {
  const opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
  const props = createProps({
    trashMode: true,
    listFocusReturn: true,
    inspectorCollapsed: true,
    onRestoreTrash: vi.fn(async () => true),
  });
  render(props);
  expect(document.activeElement?.getAttribute('data-ui')).toBe('gallery.preview.restore');
  expect(container?.querySelector('aside [data-ui="gallery.preview.restore"]')).not.toBeNull();
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
  expect(props.onClose).toHaveBeenCalledOnce();
  await act(async () => root?.render(null));
  await Promise.resolve();
  expect(document.activeElement).toBe(opener);

  const search = document.createElement('input');
  search.setAttribute('data-ui', 'test.search');
  const searchLabel = document.createElement('label');
  searchLabel.setAttribute('data-ui', 'gallery.header.search');
  searchLabel.append(search);
  document.body.append(searchLabel);
  opener.focus();
  render(props);
  opener.remove();
  await act(async () =>
    container?.querySelector<HTMLButtonElement>('[data-ui="gallery.preview.restore"]')?.click()
  );
  expect(props.onRestoreTrash).toHaveBeenCalledOnce();
  await act(async () => root?.render(null));
  await Promise.resolve();
  expect(document.activeElement).toBe(search);
  searchLabel.remove();
});

it('keeps keyboard focus within a Trash preview with the inspector open', () => {
  render(
    createProps({
      trashMode: true,
      inspectorCollapsed: true,
      onRestoreTrash: vi.fn(async () => true),
    })
  );
  const restore = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.restore"]'
  );
  const close = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.close"]'
  );
  close?.focus();
  act(() =>
    close?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    )
  );
  expect(document.activeElement).toBe(restore);
  act(() =>
    restore?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    )
  );
  expect(document.activeElement).toBe(close);
});

it('wraps reverse Tab from the failed preview inspector in Trash', () => {
  render(createProps({ trashMode: true, previewLoadStatus: 'missing', previewUrl: null }));
  const inspector = container?.querySelector<HTMLElement>('[data-ui="gallery.preview.inspector"]');
  const close = container?.querySelector('button[aria-label="common.actions.close"]');
  inspector?.focus();
  const tab = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => inspector?.dispatchEvent(tab));
  expect(tab.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);
});

it('keeps focus on Restore when navigating between Trash previews in one session', async () => {
  const first = createProps({ trashMode: true, onRestoreTrash: vi.fn(async () => true) });
  act(() => root?.render(<PreviewPanel {...first} />));
  const second = createProps({
    ...first,
    item: { ...first.item, id: 'asset-2', filename: 'next.png' },
  });
  await act(async () => root?.render(<PreviewPanel {...second} />));
  await Promise.resolve();
  expect(document.activeElement).toBe(
    container?.querySelector('[data-ui="gallery.preview.restore"]')
  );
});

it.each(['ready', 'changed focus', 'collapsed'])(
  'restores focus on return from review when the inspector is %s',
  async (scenario) => {
    const item = createMediaItem({
      id: 'video-b',
      filename: 'video.webm',
      kind: 'recording',
      mimeType: 'video/webm',
    });
    render(
      createProps({ item, initialMode: 'edit', inspectorCollapsed: scenario === 'collapsed' })
    );
    await act(async () =>
      container!.querySelector<HTMLButtonElement>('[data-ui="preview.videoReview"]')!.click()
    );
    const controls = container!.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.preview.windowControls"] button'
    );
    const edit = container!.querySelector('[data-ui="gallery.videoReview.enter"]');
    if (scenario !== 'collapsed') expect(edit?.closest('[inert]')).not.toBeNull();
    if (scenario === 'changed focus') controls[1]!.focus();
    await act(async () =>
      present!({ requestRevision: 0, url: 'blob:preview', outcome: 'presented' })
    );
    expect(edit?.closest('[inert]')).toBeFalsy();
    expect(document.activeElement).toBe(
      scenario === 'changed focus' ? controls[1] : scenario === 'collapsed' ? controls[0] : edit
    );
  }
);

it('resets video review mode when the unkeyed preview changes items', ({ onTestFinished }) => {
  const icon = document.createElement('link');
  icon.rel = 'icon';
  icon.href = '/icons/library-16.png';
  icon.dataset['galleryIcon'] = '16';
  document.head.append(icon);
  onTestFinished(() => icon.remove());
  const video = createMediaItem({
    id: 'video-a',
    filename: 'first.webm',
    kind: 'recording',
    mimeType: 'video/webm',
  });
  render(createProps({ item: video, initialMode: 'edit' }));
  expect(container?.querySelector('[data-ui="preview.videoReview"]')?.textContent).toBe('video-a');
  expect(icon.getAttribute('href')).toBe('/icons/video-editor-16.png');

  render(createProps({ item: { ...createProps().item, id: 'image-b' } }));
  expect(icon.getAttribute('href')).toBe('/icons/library-16.png');
  expect(container?.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
  expect(container?.querySelector('[data-ui="preview.media"]')).not.toBeNull();

  render(createProps({ item: video }));
  expect(container?.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
});

it('navigates adjacent media with arrow keys but preserves arrow editing inside fields', () => {
  const onPrevious = vi.fn();
  const onNext = vi.fn();
  const props = createProps({
    navigation: {
      current: 2,
      total: 3,
      hasPrevious: true,
      hasNext: true,
      onPrevious,
      onNext,
    },
  });

  render(props);
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  });
  expect(onPrevious).toHaveBeenCalledOnce();
  expect(onNext).toHaveBeenCalledOnce();

  const input = container?.querySelector('input');
  act(() => {
    input?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  });
  expect(onNext).toHaveBeenCalledOnce();
});

it('keeps close and inspector toggle outside the pending metadata boundary', () => {
  const props = createProps({ item: createMediaItem() });
  render(props);
  const header = container?.querySelector('[data-ui="gallery.preview.windowControls"]');
  const close = header?.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.close"]'
  );
  const toggle = header?.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.preview.hideInspector"]'
  );
  expect(close?.closest('[inert]')).toBeNull();
  expect(toggle?.closest('[inert]')).toBeNull();
  expect(
    container?.querySelector('[data-ui="preview.metadata"]')?.closest('[inert]')
  ).not.toBeNull();
  act(() => {
    close?.click();
    toggle?.click();
  });
  expect(props.onClose).toHaveBeenCalledOnce();
  expect(props.onInspectorToggle).toHaveBeenCalledOnce();
});

it.each([
  createMediaItem(),
  createMediaItem({ kind: 'recording', mimeType: 'video/webm' }),
  createMediaItem({ kind: 'audio', mimeType: 'audio/wav' }),
  createMediaItem({ kind: 'web-archive' }),
  createVideoProjectItem(),
  createScenarioItem(),
  createScenarioExportItem(),
])('retains close/toggle nodes and focus for $kind across inspector toggles', async (item) => {
  const props = createProps({ item });
  render(props);
  const close = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.close"]'
  );
  const toggle = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.preview.hideInspector"]'
  );
  expect(close).not.toBeNull();
  expect(toggle).not.toBeNull();
  for (const inspectorCollapsed of [true, false, true, false]) {
    act(() => toggle?.focus());
    render({ ...props, inspectorCollapsed });
    await Promise.resolve();
    expect(container?.querySelector('button[aria-label="common.actions.close"]')).toBe(close);
    expect(
      container?.querySelector(
        `button[aria-label="gallery.preview.${inspectorCollapsed ? 'show' : 'hide'}Inspector"]`
      )
    ).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
  }
});

it('allows editing the selected HTML export filename', () => {
  const item = createScenarioExportItem({ filename: 'saved-guide.html', format: 'html' });
  render(createProps({ item, filenameDraft: item.filename }));
  const input = container?.querySelector('input');
  expect(input).toBeInstanceOf(HTMLInputElement);
  expect(input?.readOnly).toBe(false);
  const name = document.getElementById(input!.getAttribute('aria-labelledby')!);
  expect(name?.textContent).toBe('gallery.preview.filename');
  expect(input?.labels).toHaveLength(0);
});

it('keeps an incompatible edit intact until an explicit new project from its original', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const item = createQuickEditProjectGalleryItem({
    aggregateId: 'recording:quick-project:old',
    legacyOriginalId: 'recording:original',
    name: 'Old edit',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: 'unsupported-version',
  });
  const props = createProps({ item, initialMode: 'edit' });
  render({ ...props, trashMode: true });
  expect(container?.querySelector('[data-ui="gallery.videoReview.newFromOriginal"]')).toBeNull();
  render(props);
  expect(container?.textContent).toContain('gallery.preview.unavailableUnsupportedProject');
  expect(container?.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
  await act(async () =>
    container
      ?.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.newFromOriginal"]')!
      .click()
  );
  const editor = container?.querySelector('[data-ui="preview.videoReview"]');
  expect(editor?.textContent).toMatch(/^recording:quick-project:/);
  expect(editor?.textContent).not.toBe(item.entityId);
  expect(editor?.getAttribute('data-original')).toBe('recording:original');
});

it('edits the active quick-edit project name and makes it read-only in Trash', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const item = createQuickEditProjectGalleryItem({
    aggregateId: 'source',
    name: 'Saved edit',
    createdAt: 1,
    updatedAt: 1,
    revision: 4,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: null,
  });
  const props = createProps({ item, filenameDraft: item.filename });
  render(props);
  const input = container?.querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error('Missing project name input');
  expect(input.disabled).toBe(false);
  setInputValue(input, 'Renamed edit');
  expect(props.onFilenameChange).toHaveBeenCalledWith('Renamed edit');
  render({ ...props, trashMode: true });
  expect(container?.querySelector('input')).toBeNull();
  expect(container?.textContent).toContain('Saved edit');
});

it('shows permanent storage after promotion and omits active draft expiry in Trash', () => {
  const baseProps = createProps();
  render(
    createProps({
      item: { ...baseProps.item, lifecycle: { savedAt: 2, storageClass: 'library', updatedAt: 2 } },
    })
  );
  expect(container?.querySelector('[title="gallery.app.permanentStorage"]')).not.toBeNull();
  render(
    createProps({
      trashMode: true,
      item: {
        ...baseProps.item,
        expiresAt: 99,
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2, trashedAt: 3 },
      },
    })
  );
  expect(container?.textContent).not.toContain('gallery.app.draftExpires');
  expect(container?.textContent).not.toContain('gallery.app.draftNoExpiration');
});

it('edits the file stem while retaining its extension outside the editor', () => {
  const props = createProps({ item: createMediaItem({ filename: 'preview.png' }) });
  render(props);
  const input = container!.querySelector<HTMLInputElement>('input')!;
  expect(input.value).toBe('preview');
  expect(
    container!.querySelector('[data-ui="gallery.preview.filenameExtension"]')?.textContent
  ).toBe('png');
  act(() => setInputValue(input, 'renamed'));
  expect(props.onFilenameChange).toHaveBeenLastCalledWith('renamed.png');
  render({ ...props, filenameDraft: '' });
  act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(props.onFilenameChange).toHaveBeenLastCalledWith('preview.png');
});

it('cancels a whitespace-only file stem without closing the preview', () => {
  let draft = 'preview.png';
  const onClose = vi.fn(() => draft);
  render(
    createProps({
      item: createMediaItem({ filename: 'preview.png' }),
      onFilenameChange: (value) => {
        draft = value;
      },
      onClose,
    })
  );
  const input = container!.querySelector<HTMLInputElement>('input')!;
  input.focus();
  setInputValue(input, '   ');
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.activeElement).not.toBe(input);
  expect(draft).toBe('preview.png');
  expect(onClose).not.toHaveBeenCalled();
});

it.each(['?managed', '?theme=dark'])('preserves standalone navigation for %s', (search) => {
  vi.stubEnv('MODE', 'standalone');
  const previous = location.href;
  const item = createMediaItem({ kind: 'recording', mimeType: 'video/webm' });
  try {
    history.replaceState(null, '', search);
    render(createProps({ item, initialMode: 'edit' }));
    expect(container?.querySelector('[data-ui="preview.videoReview"]')).not.toBeNull();
    if (search === '?managed') expect(location.search).toBe(search);
    else expect(new URLSearchParams(location.search).get('mode')).toBe('edit');
    act(() => root?.render(null));
    expect(location.search).toBe(search);
  } finally {
    history.replaceState(null, '', previous);
    vi.unstubAllEnvs();
  }
});

it('protects unsaved Gallery metadata while a nested review is open', () => {
  vi.stubEnv('MODE', 'standalone');
  const item = createMediaItem({ kind: 'recording', mimeType: 'video/webm' });
  const allowed = () =>
    window.dispatchEvent(new Event('sniptale-before-navigation', { cancelable: true }));
  try {
    render(
      createProps({ item, initialMode: 'edit', hasChanges: true, filenameDraft: 'renamed.webm' })
    );
    expect(container?.querySelector('[data-ui="preview.videoReview"]')).not.toBeNull();
    expect(allowed()).toBe(false);
    render(createProps({ item, initialMode: 'edit', hasChanges: false, tagDraft: 'pending' }));
    expect(allowed()).toBe(false);
    render(createProps({ item, initialMode: 'edit', hasChanges: false, tagDraft: '' }));
    expect(allowed()).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps reset in the rename slot for all editable names without moving inspector actions', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const quick = createQuickEditProjectGalleryItem({
    aggregateId: 'source',
    name: 'Saved edit',
    createdAt: 1,
    updatedAt: 1,
    revision: 4,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: null,
  });
  const button = (key: string) =>
    container!.querySelector<HTMLButtonElement>(
      `[data-ui="gallery.preview.inspectorHeader"] button[aria-label="gallery.preview.${key}"]`
    );
  for (const item of [createMediaItem(), createScenarioExportItem({ format: 'html' }), quick]) {
    const onResetChanges = vi.fn();
    const props = createProps({ item, onResetChanges });
    render(props);
    expect(button('renameItem')?.title).toBe('gallery.preview.renameItem');
    expect(button('renameItem')?.getAttribute('aria-keyshortcuts')).toBe('F2');
    render({ ...props, hasChanges: true });
    expect(button('renameItem')).toBeNull();
    act(() => button('resetChanges')!.click());
    expect(onResetChanges).toHaveBeenCalledOnce();
    render(props);
    expect(button('resetChanges')).toBeNull();
  }
});

it('focuses the preview, traps Tab and preserves focus on navigation', () => {
  const props = createProps({ item: createMediaItem({ id: 'asset-1' }) });
  render(props);
  const dialog = container?.querySelector<HTMLElement>('[role="dialog"]');
  expect(dialog).not.toBeNull();
  expect(document.activeElement).toBe(dialog);

  act(() => present!({ requestRevision: 0, url: 'blob:preview', outcome: 'presented' }));
  const first = container?.querySelector<HTMLInputElement>('input');
  const close = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="common.actions.close"]'
  );
  expect(first).not.toBeNull();
  expect(close).not.toBeNull();

  const tabFromDialog = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  });
  act(() => dialog?.dispatchEvent(tabFromDialog));
  expect(tabFromDialog.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(first);

  const reverseFromFirst = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => first?.dispatchEvent(reverseFromFirst));
  expect(reverseFromFirst.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);

  const forwardFromLast = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
  });
  act(() => close?.dispatchEvent(forwardFromLast));
  expect(forwardFromLast.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(first);

  act(() => dialog?.focus());
  const reverseFromDialog = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  act(() => dialog?.dispatchEvent(reverseFromDialog));
  expect(reverseFromDialog.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);

  render({ ...props, item: createMediaItem({ id: 'asset-2', filename: 'next.png' }) });
  expect(document.activeElement).toBe(close);
});

it('keeps window commands mounted and calls the latest handlers after navigating', () => {
  const first = createProps({ item: createMediaItem({ id: 'first' }) });
  render(first);
  const buttons = () =>
    container!.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.preview.windowControls"] button'
    );
  const original = buttons();
  const next = createProps({ item: createMediaItem({ id: 'next' }) });
  render(next);
  expect(buttons()[0]).toBe(original[0]);
  expect(buttons()[1]).toBe(original[1]);
  act(() => {
    original[0]!.click();
    original[1]!.click();
  });
  expect(first.onInspectorToggle).not.toHaveBeenCalled();
  expect(first.onClose).not.toHaveBeenCalled();
  expect(next.onInspectorToggle).toHaveBeenCalledOnce();
  expect(next.onClose).toHaveBeenCalledOnce();
});
