// @vitest-environment jsdom

import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createMediaItem,
  createVideoProjectItem,
  createScenarioExportItem,
  createScenarioItem,
} from '../actions/test-support';
import {
  PreviewActions,
  PreviewMetadataCards,
  PreviewPromotionAction,
  PreviewReadFailure,
  PreviewTagEditor,
} from './sidebar-sections';
import type { PreviewPanelProps } from './types';
import { PreviewInspectorControls } from './inspector-controls';
import { createImageProjectItem } from '../test-support/items';
import { createQuickEditProjectGalleryItem } from '../items/adapters';
import { openGalleryPage } from '../../../platform/navigation/extension-pages';
import { listVideoProjectsForEditing } from '../../../composition/persistence/review-workspaces/summaries';
import { duplicateReviewProject } from '../../../workflows/video-review/duplicate-project';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';

vi.mock('../../../workflows/video-review/duplicate-project', async (original) => ({
  ...(await original<typeof import('../../../workflows/video-review/duplicate-project')>()),
  duplicateReviewProject: vi.fn(),
}));

vi.mock('../../../platform/navigation/extension-pages', async (original) => ({
  ...(await original<typeof import('../../../platform/navigation/extension-pages')>()),
  openGalleryPage: vi.fn(),
}));

vi.mock('../../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoProjectsForEditing: vi.fn(),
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

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

function createProps(onPromote?: () => Promise<void>): PreviewPanelProps {
  return {
    filenameDraft: 'draft.png',
    inspectorCollapsed: false,
    item: createMediaItem({
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 1 },
    }),
    onAddTag: vi.fn(),
    onClose: vi.fn(),
    onCopy: vi.fn(),
    onDelete: vi.fn(),
    onDownload: vi.fn(),
    onEdit: vi.fn(),
    onFilenameChange: vi.fn(),
    onInspectorToggle: vi.fn(),
    ...(onPromote ? { onPromote } : {}),
    onRemoveTag: vi.fn(),
    onTagDraftChange: vi.fn(),
    previewUrl: null,
    tagDraft: '',
    tagDrafts: [],
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

it('describes a missing or unreadable source in the inspector and focuses it before retry', () => {
  const inspector = document.createElement('aside');
  inspector.dataset['ui'] = 'gallery.preview.inspector';
  inspector.tabIndex = -1;
  document.body.appendChild(inspector);
  const root = createRoot(inspector);
  const onRetryPreview = vi.fn();
  const onDelete = vi.fn();
  act(() =>
    root.render(
      <PreviewReadFailure
        previewLoadStatus="missing"
        onRetryPreview={onRetryPreview}
        onDelete={onDelete}
      />
    )
  );
  expect(inspector.textContent).toContain('gallery.preview.mediaMissing');
  act(() => inspector.querySelector('button')?.click());
  expect(onRetryPreview).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(inspector);
  act(() => root.render(<PreviewReadFailure previewLoadStatus="error" onDelete={onDelete} />));
  expect(inspector.textContent).toContain('gallery.preview.mediaUnavailable');
  const deleteButton = inspector.querySelector('button');
  expect(deleteButton?.textContent).toContain('gallery.app.trashAction');
  act(() => deleteButton?.click());
  expect(onDelete).toHaveBeenCalledWith({ anchor: deleteButton, keyboard: true, intent: 'trash' });
  act(() => root.render(<PreviewReadFailure previewLoadStatus="ready" onDelete={onDelete} />));
  expect(inspector.textContent).toBe('');
  act(() => root.unmount());
});

it('uses the warning control to open a collapsed inspector for a failed preview', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onInspectorToggle = vi.fn();
  act(() =>
    root.render(
      <PreviewInspectorControls
        {...createProps()}
        inspectorCollapsed
        previewLoadStatus="missing"
        onInspectorToggle={onInspectorToggle}
      />
    )
  );
  act(() =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label="gallery.preview.showReadFailure"]')
      ?.click()
  );
  expect(onInspectorToggle).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

it('applies the exact tag selected from the filtered suggestion list', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() =>
    DOMRect.fromRect({ x: 100, y: 100, width: 335, height: 32 })
  );
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onAddTag = vi.fn();

  await act(async () =>
    root.render(
      <PreviewTagEditor
        allTags={['alpha', 'beta']}
        item={createMediaItem()}
        onAddTag={onAddTag}
        onRemoveTag={vi.fn()}
        onTagDraftChange={vi.fn()}
        tagDraft="alp"
        tagDrafts={[]}
      />
    )
  );

  expect(container.querySelector('input')).toBeNull();
  const addTagsButton = [...container.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.addTags'
  );
  await act(async () => addTagsButton?.click());
  const input = container.querySelector('input');
  await act(async () => input?.focus());
  const alphaSuggestion = [...document.querySelectorAll('[role="option"]')].find(
    (button) => button.textContent === 'alpha'
  );
  expect(alphaSuggestion).toBeInstanceOf(HTMLButtonElement);
  expect(container.contains(alphaSuggestion ?? null)).toBe(false);
  await act(async () =>
    alphaSuggestion?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  );

  expect(onAddTag).toHaveBeenCalledWith('alpha');
  expect(container.querySelector('input')).toBeNull();
  const reopenButton = [...container.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.addTags'
  );
  await act(async () => reopenButton?.click());
  expect(container.querySelector('input')).not.toBeNull();
  await act(async () => root.unmount());
});

it('uses compact tag layouts for empty, populated, and editing states', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const commonProps = {
    allTags: ['alpha', 'beta'],
    item: createMediaItem(),
    onAddTag: vi.fn(),
    onRemoveTag: vi.fn(),
    onTagDraftChange: vi.fn(),
    tagDraft: '',
  };

  await act(async () => root.render(<PreviewTagEditor {...commonProps} tagDrafts={[]} />));
  const emptyAction = container.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.app.addTags"]'
  );
  expect(container.textContent).not.toContain('gallery.preview.tagsEmpty');
  expect(
    Array.from(container.querySelectorAll('div')).some((element) =>
      element.className.includes('min-h-[40px]')
    )
  ).toBe(false);
  expect(emptyAction?.className).toContain('gallery-preview-action');
  expect(emptyAction?.className).not.toContain('border-dashed');

  await act(async () => root.render(<PreviewTagEditor {...commonProps} tagDrafts={['alpha']} />));
  const populatedAction = container.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.app.addTags"]'
  );
  expect(container.querySelector('[data-ui="gallery.preview.tags-list"]')?.textContent).toContain(
    'alpha'
  );
  expect(populatedAction?.className).not.toContain('w-full');
  expect(populatedAction?.className).toContain('gallery-preview-tag-add');
  expect(populatedAction?.className).not.toContain('text-[var(--sniptale-color-accent-emphasis)]');
  expect(populatedAction?.textContent).toBe('');
  expect(populatedAction?.getAttribute('title')).toBe('gallery.app.addTags');

  await act(async () => populatedAction?.click());
  expect(container.querySelector('input')).not.toBeNull();
  expect(container.querySelector('[aria-label="gallery.app.addTags"]')).toBeNull();
  expect(container.querySelector('[aria-label="gallery.app.closeTagEditor"]')).not.toBeNull();
  await act(async () => root.unmount());
});

it('renders media and project metadata through their canonical layouts', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  await act(async () =>
    root.render(
      <PreviewMetadataCards item={createMediaItem({ duration: 2.5, height: 720, width: 1280 })} />
    )
  );
  expect(container.querySelector('dl')).not.toBeNull();
  expect(container.querySelector('dt')?.textContent).toBe('gallery.preview.size');
  expect(container.querySelector('dd')?.textContent).not.toBe('');
  expect(container.textContent).toContain('1280×720');
  expect(container.textContent).toContain('2.5 gallery.preview.durationSuffix');

  await act(async () =>
    root.render(
      <PreviewMetadataCards
        item={createMediaItem({ kind: 'recording', mimeType: 'video/webm', duration: null })}
      />
    )
  );
  const duration = [...container.querySelectorAll('dt')].find(
    (node) => node.textContent === 'gallery.preview.duration'
  );
  expect(duration?.nextElementSibling?.textContent).toBe('—');

  for (const sample of [createScenarioItem(), createMediaItem()]) {
    const createdAt = Date.UTC(2026, 1, 1);
    for (const delta of [0, 1, 86400000]) {
      const item = { ...sample, createdAt, updatedAt: createdAt + delta };
      await act(async () => root.render(<PreviewMetadataCards item={item} />));
      expect(container.textContent?.includes('gallery.app.updatedLabel')).toBe(delta === 86400000);
    }
  }
  await act(async () =>
    root.render(
      <PreviewMetadataCards item={{ ...createScenarioItem(), createdAt: 1, updatedAt: 86400001 }} />
    )
  );
  expect(container.textContent).toContain('gallery.app.createdLabel');
  expect(container.textContent).toContain('gallery.app.updatedLabel');
  await act(async () => root.unmount());
});

it('shows the camera role without a legacy project shortcut', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = createProps();
  const item = createMediaItem({
    kind: 'recording',
    recordingGroupView: {
      groupId: 'capture-1',
      memberCount: 3,
      order: 1,
      projectId: 'project-1',
      role: 'webcam',
      sourceLabel: 'HD Camera',
    },
  });

  await act(async () => root.render(<PreviewMetadataCards item={item} />));
  expect(container.textContent).toContain('gallery.preview.recordingRoleWebcam');
  expect(container.textContent).toContain('HD Camera');
  expect(container.textContent).toContain('gallery.preview.recordingGroup3');

  await act(async () => root.render(<PreviewActions {...props} item={item} />));
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes('gallery.preview.openRecordingGroup')
  );
  expect(button).toBeUndefined();
  expect(props.onEdit).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it('shows read-only tags without an input for non-editable exports', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onRemoveTag = vi.fn();

  await act(async () =>
    root.render(
      <PreviewTagEditor
        item={createScenarioExportItem({ tags: ['published'] })}
        onAddTag={vi.fn()}
        onRemoveTag={onRemoveTag}
        onTagDraftChange={vi.fn()}
        tagDraft=""
        tagDrafts={['published']}
      />
    )
  );

  expect(container.querySelector('button')).toBeNull();
  expect(container.querySelector('input')).toBeNull();
  expect(container.textContent).toContain('published');
  await act(async () => root.unmount());
});

it('wires the complete screenshot action set', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = createProps();
  const onDownloadOriginal = vi.fn();
  const onResetChanges = vi.fn();
  const onRestoreOriginal = vi.fn();
  const onSaveCopy = vi.fn();

  await act(async () =>
    root.render(
      <PreviewActions
        {...props}
        hasChanges
        item={createMediaItem({ imageContentState: 'edited', workspaceRevision: 1 })}
        onDownloadOriginal={onDownloadOriginal}
        onResetChanges={onResetChanges}
        onRestoreOriginal={onRestoreOriginal}
        onSaveCopy={onSaveCopy}
      />
    )
  );

  await act(async () => {
    [...container.querySelectorAll('button')].forEach((button) => button.click());
  });
  expect(props.onCopy).toHaveBeenCalledOnce();
  expect(props.onDelete).toHaveBeenNthCalledWith(1, expect.objectContaining({ intent: 'trash' }));
  expect(props.onDelete).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ intent: 'permanent' })
  );
  expect(props.onDownload).toHaveBeenCalledOnce();
  expect(onDownloadOriginal).toHaveBeenCalledOnce();
  expect(onResetChanges).not.toHaveBeenCalled();
  expect(onRestoreOriginal).toHaveBeenCalledOnce();
  expect(onSaveCopy).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});

it('groups preview actions by intent in a single-column hierarchy', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  await act(async () =>
    root.render(
      <PreviewActions
        {...createProps()}
        hasChanges
        item={createMediaItem({ imageContentState: 'edited', workspaceRevision: 1 })}
        onDownloadOriginal={vi.fn()}
        onResetChanges={vi.fn()}
        onRestoreOriginal={vi.fn()}
        onSaveCopy={vi.fn()}
      />
    )
  );

  const text = container.textContent ?? '';
  expect(text.indexOf('gallery.preview.openInEditor')).toBeLessThan(
    text.indexOf('gallery.preview.fileActions')
  );
  expect(text.indexOf('gallery.preview.fileActions')).toBeLessThan(
    text.indexOf('gallery.preview.restoreOriginal')
  );
  expect(text.indexOf('gallery.preview.restoreOriginal')).toBeLessThan(
    text.indexOf('gallery.app.trashAction')
  );
  expect(container.querySelector('.grid-cols-2')).toBeNull();
  expect(container.querySelectorAll('button svg[aria-hidden="true"]')).toHaveLength(8);
  await act(async () => root.unmount());
});

it('disables duplicate promotion and surfaces a recoverable failure', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPromote = vi.fn().mockRejectedValue(new Error('write failed'));

  await act(async () => root.render(<PreviewPromotionAction {...createProps(onPromote)} />));
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes('gallery.preview.saveToLibrary')
  );
  expect(button).toBeDefined();
  await act(async () => button?.click());

  expect(onPromote).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'gallery.preview.saveToLibraryError'
  );
  await act(async () => root.unmount());
});

it('returns to the idle state after a successful promotion', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPromote = vi.fn().mockResolvedValue(undefined);

  await act(async () => root.render(<PreviewPromotionAction {...createProps(onPromote)} />));
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes('gallery.preview.saveToLibrary')
  );
  await act(async () => button?.click());

  expect(onPromote).toHaveBeenCalledOnce();
  expect(button?.hasAttribute('disabled')).toBe(false);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  await act(async () => root.unmount());
});

it('keeps promotion unavailable for library items and without a promotion owner', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = createProps(vi.fn().mockResolvedValue(undefined));

  await act(async () =>
    root.render(
      <PreviewPromotionAction
        {...props}
        item={createMediaItem({
          lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
        })}
      />
    )
  );
  expect(container.textContent).not.toContain('gallery.preview.saveToLibrary');

  await act(async () => root.render(<PreviewPromotionAction {...createProps()} />));
  expect(container.textContent).not.toContain('gallery.preview.saveToLibrary');
  await act(async () => root.unmount());
});

it('can save a project-retained original independently', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPromote = vi.fn(async () => undefined);
  const item = {
    ...createMediaItem({
      lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
    }),
    savedIndependently: false,
  };
  await act(async () =>
    root.render(<PreviewPromotionAction {...createProps(onPromote)} item={item} />)
  );
  const save = container.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.preview.saveInOriginals"]'
  );
  expect(save).not.toBeNull();
  await act(async () => save?.click());
  expect(onPromote).toHaveBeenCalledOnce();

  await act(async () =>
    root.render(
      <PreviewPromotionAction
        {...createProps(onPromote)}
        item={{ ...item, savedIndependently: true }}
      />
    )
  );
  expect(container.querySelector('button')).toBeNull();
  await act(async () => root.unmount());
});

it('disables promotion while the storage mutation is pending', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let resolvePromotion: (() => void) | undefined;
  const onPromote = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolvePromotion = resolve;
      })
  );

  await act(async () => root.render(<PreviewPromotionAction {...createProps(onPromote)} />));
  const button = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes('gallery.preview.saveToLibrary')
  );
  act(() => button?.click());
  expect(button?.hasAttribute('disabled')).toBe(true);

  await act(async () => resolvePromotion?.());
  expect(button?.hasAttribute('disabled')).toBe(false);
  await act(async () => root.unmount());
});

it('uses shared action tones and matching geometry for navigation and file commands', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <CommandPressScope value={true}>
        <PreviewActions {...createProps()} />
      </CommandPressScope>
    )
  );
  const commands = [...container.querySelectorAll('button')].filter(
    (button) => button.textContent !== 'gallery.app.trashAction'
  );
  expect(commands.length).toBeGreaterThan(1);
  for (const command of commands) {
    expect(command.getAttribute('data-command-tone')).toMatch(/^(primary|secondary)$/);
    expect(command.className).toContain('gallery-preview-action');
  }
  await act(async () => root.unmount());
});

it('confirms copy only after success, blocks repeats and clears feedback on selection changes', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  let finish: (value: boolean) => void = () => undefined;
  const onCopy = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const props = { ...createProps(), onCopy };
  await act(async () => root.render(<PreviewActions {...props} />));
  const copyButton = () =>
    [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'gallery.preview.copy'
    )!;
  await act(async () => {
    copyButton().click();
    copyButton().click();
  });
  expect(onCopy).toHaveBeenCalledTimes(1);
  expect(copyButton().disabled).toBe(true);
  expect(copyButton().getAttribute('aria-label')).toBe('gallery.preview.copy');
  expect(container.textContent).not.toContain('gallery.preview.copied');
  await act(async () => finish(true));
  expect(container.textContent).toContain('gallery.preview.copied');
  await act(async () =>
    root.render(<PreviewActions {...props} item={{ ...props.item, id: 'next' }} />)
  );
  expect(container.textContent).not.toContain('gallery.preview.copied');
  await act(async () => copyButton().click());
  await act(async () => finish(false));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'gallery.preview.actionRetry'
  );
  expect(container.textContent).not.toContain('gallery.preview.copied');
  await act(async () => copyButton().click());
  await act(async () =>
    root.render(<PreviewActions {...props} item={{ ...props.item, id: 'third' }} />)
  );
  await act(async () => finish(true));
  expect(container.textContent).not.toContain('gallery.preview.copied');
  await act(async () => root.unmount());
});

it('expires successful feedback and reports rejected actions', async () => {
  vi.useFakeTimers();
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    const props = {
      ...createProps(),
      onCopy: vi.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('failed')),
    };
    await act(async () => root.render(<PreviewActions {...props} />));
    const button = [...container.querySelectorAll('button')].find(
      (entry) => entry.textContent === 'gallery.preview.copy'
    )!;
    await act(async () => button.click());
    expect(button.textContent).toBe('gallery.preview.copied');
    await act(async () => vi.advanceTimersByTime(2000));
    expect(button.textContent).toBe('gallery.preview.copy');
    await act(async () => button.click());
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it('does not offer an editor for a legacy montage in the inspector', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = { ...createProps(), item: createVideoProjectItem() };
  await act(async () => root.render(<PreviewActions {...props} />));
  const open = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'gallery.preview.openInEditor'
  );
  expect(open).toBeUndefined();
  expect(props.onEdit).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it('keeps promotion and independent Delete available for temporary scenario exports', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onPromote = vi.fn(async () => undefined);
  const item = {
    ...createScenarioExportItem(),
    lifecycle: { savedAt: null, storageClass: 'temporary' as const, updatedAt: 1 },
  };
  await act(async () =>
    root.render(
      <>
        <PreviewPromotionAction {...createProps(onPromote)} item={item} />
        <PreviewActions {...createProps(onPromote)} item={item} />
      </>
    )
  );
  const save = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'gallery.preview.saveToLibrary'
  );
  expect(save).toBeDefined();
  expect(
    container
      .querySelector('[data-ui="gallery.preview.lifecycle-actions"]')
      ?.querySelectorAll('button')
  ).toHaveLength(2);
  expect(container.textContent).toContain('gallery.app.permanentDelete');
  expect(container.textContent).toContain('gallery.app.trashAction');
  await act(async () => save?.click());
  expect(onPromote).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

it('keeps HTML name reset out of file commands and export tags read-only', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onResetChanges = vi.fn();
  const item = createScenarioExportItem({ format: 'html', tags: ['project-tag'] });
  await act(async () =>
    root.render(
      <>
        <PreviewActions {...createProps()} item={item} hasChanges onResetChanges={onResetChanges} />
        <PreviewTagEditor
          item={item}
          onAddTag={vi.fn()}
          onRemoveTag={vi.fn()}
          onTagDraftChange={vi.fn()}
          tagDraft=""
          tagDrafts={['project-tag']}
        />
      </>
    )
  );
  const reset = [...container.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'gallery.preview.resetChanges'
  );
  expect(reset).toBeUndefined();
  expect(onResetChanges).not.toHaveBeenCalled();
  expect(container.querySelector('input')).toBeNull();
  await act(async () => root.unmount());
});

it('resets promotion feedback when the inspector switches to another draft', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = createProps(
    vi.fn(async () => {
      throw new Error('write failed');
    })
  );
  await act(async () => root.render(<PreviewPromotionAction {...props} />));
  await act(async () => container.querySelector('button')?.click());
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () =>
    root.render(<PreviewPromotionAction {...props} item={{ ...props.item, id: 'next-draft' }} />)
  );
  expect(container.querySelector('[role="alert"]')).toBeNull();
  act(() => root.unmount());
});

it('omits redundant headings for one file action and distinguishes save-copy from promotion', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const props = createProps();
  await act(async () =>
    root.render(<PreviewActions {...props} item={createMediaItem({ kind: 'audio' })} />)
  );
  expect(container.textContent).not.toContain('gallery.preview.fileActions');
  expect(container.querySelector('#preview-actions-heading')).toBeNull();
  expect(container.textContent).toContain('gallery.preview.download');
  expect(container.textContent).toContain('gallery.app.trashAction');
  await act(async () => root.render(<PreviewActions {...props} onSaveCopy={vi.fn()} />));
  expect(container.querySelector('#preview-actions-heading')?.className).toContain(
    'gallery-preview-section-label'
  );
  const copy = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'gallery.preview.saveCopy'
  );
  expect(copy?.querySelector('.lucide-copy-plus')).not.toBeNull();
  expect(container.textContent).toContain('gallery.preview.fileActions');
  act(() => root.unmount());
});

it('uses the navigation icon on the separate tab controls for images and video', async () => {
  vi.mocked(browserTabs.create).mockClear();
  const container = document.createElement('div');
  const root = createRoot(container);
  const props = createProps();
  await act(async () => root.render(<PreviewActions {...props} item={createMediaItem()} />));
  const image = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'gallery.preview.openInEditor'
  );
  expect(image?.querySelector('.lucide-arrow-up-right')).toBeTruthy();
  await act(async () => image?.click());
  const video = createMediaItem({
    mimeType: 'video/webm',
    source: { kind: 'recording', recordingId: 'r' },
    kind: 'video',
  });
  await act(async () =>
    root.render(
      <PreviewActions {...props} item={video} previewUrl="blob:video" onReview={vi.fn()} />
    )
  );
  expect(
    container.querySelector('[data-ui="gallery.videoReview.newTab"] .lucide-arrow-up-right')
  ).toBeTruthy();
  expect(
    container.querySelector('[data-ui="gallery.videoReview.enter"] .lucide-iris-video-editor')
  ).toBeTruthy();
  expect(browserTabs.create).toHaveBeenCalledExactlyOnceWith({
    url: 'https://example.test/editor',
  });
  act(() => root.unmount());
});

it('keeps quick-edit name reset and file commands out of the action list', async () => {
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
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onResetChanges = vi.fn();
  await act(async () =>
    root.render(
      <PreviewActions {...createProps()} item={item} hasChanges onResetChanges={onResetChanges} />
    )
  );
  const reset = [...container.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'gallery.preview.resetChanges'
  );
  expect(reset).toBeUndefined();
  expect(onResetChanges).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain('gallery.preview.fileActions');
  await act(async () => root.unmount());
});

it('keeps one backup command for each library item type and suppresses duplicate activation', async () => {
  const items = [
    createMediaItem(),
    createScenarioItem(),
    createVideoProjectItem(),
    createScenarioExportItem(),
    createQuickEditProjectGalleryItem({
      aggregateId: 'quick',
      name: 'Quick',
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      source: null,
      unavailableReason: null,
    }),
  ];
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    for (const item of items) {
      let finish!: () => void;
      const onBackup = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          })
      );
      await act(async () =>
        root.render(<PreviewActions {...createProps()} item={item} onBackup={onBackup} />)
      );
      const buttons = host.querySelectorAll<HTMLButtonElement>(
        '[aria-label="gallery.app.selectionBackup"]'
      );
      expect(buttons).toHaveLength(1);
      await act(async () => {
        buttons[0]!.click();
        buttons[0]!.click();
      });
      expect(onBackup).toHaveBeenCalledOnce();
      expect(buttons[0]!.disabled).toBe(true);
      await act(async () => finish());
      expect(buttons[0]!.disabled).toBe(false);
    }
  } finally {
    await act(async () => root.unmount());
  }
});

it('opens the original from image, linked Quick Edit, and legacy Quick Edit project cards', async () => {
  const summary = {
    aggregateId: 'legacy-or-project',
    name: 'Saved edit',
    createdAt: 1,
    updatedAt: 1,
    revision: 4,
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: null,
  };
  const image = createImageProjectItem();
  const linked = createQuickEditProjectGalleryItem({ ...summary, sourceMediaId: 'linked' });
  const legacy = createQuickEditProjectGalleryItem(summary);
  const unavailable = createQuickEditProjectGalleryItem({
    ...summary,
    unavailableReason: 'missing-source',
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  vi.mocked(openGalleryPage).mockClear();
  for (const item of [image, linked, legacy, unavailable]) {
    await act(async () => root.render(<PreviewActions {...createProps()} item={item} />));
    const open = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'gallery.preview.openImageOriginal'
    );
    if (item === unavailable) expect(open).toBeUndefined();
    else {
      expect(open).toBeDefined();
      await act(async () => open?.click());
    }
  }
  expect(vi.mocked(openGalleryPage).mock.calls).toEqual([
    [{ mediaId: image.project.sourceMediaId }],
    [{ mediaId: 'linked' }],
    [{ mediaId: summary.aggregateId }],
  ]);
  const montage = createQuickEditProjectGalleryItem({
    ...summary,
    placements: [
      { mediaId: 'first', clips: 2, sounds: 0, filename: 'one.webm' },
      { mediaId: 'second', clips: 0, sounds: 1, filename: 'two.webm' },
    ],
  });
  await act(async () => root.render(<PreviewActions {...createProps()} item={montage} />));
  const originals = container.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.showSource"]'
  );
  expect(originals).toHaveLength(2);
  expect(originals[0]?.textContent).toContain('one.webm');
  expect(originals[1]?.textContent).toContain('gallery.preview.reviewSounds');
  await act(async () => originals[1]!.click());
  expect(openGalleryPage).toHaveBeenLastCalledWith({ mediaId: 'second' });
  const empty = createQuickEditProjectGalleryItem({ ...summary, placements: [] });
  await act(async () => root.render(<PreviewActions {...createProps()} item={empty} />));
  expect(container.textContent).not.toContain('gallery.preview.openImageOriginal');
  expect(container.querySelector('[data-ui="gallery.videoReview.showSource"]')).toBeNull();
  await act(async () => root.unmount());
});

it('looks up projects by the selected video original and opens a new session when none exist', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const onReview = vi.fn();
  const item = createMediaItem({ id: 'video-original', kind: 'video', mimeType: 'video/webm' });
  vi.mocked(listVideoProjectsForEditing).mockResolvedValueOnce([]);
  await act(async () =>
    root.render(
      <PreviewActions {...createProps()} item={item} previewUrl="blob:video" onReview={onReview} />
    )
  );
  const open = container.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.enter"]');
  expect(open).not.toBeNull();
  await act(async () => open?.click());
  expect(listVideoProjectsForEditing).toHaveBeenCalledWith(item.entityId ?? item.id);
  expect(onReview.mock.calls).toEqual([[]]);
  await act(async () => root.unmount());
});

it('looks up video projects on the connected server before opening Quick edit', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const onReview = vi.fn();
  const item = createMediaItem({ id: 'video-original', kind: 'video', mimeType: 'video/webm' });
  const read = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  try {
    await act(async () =>
      root.render(
        <PreviewActions
          {...createProps()}
          item={item}
          previewUrl="blob:video"
          onReview={onReview}
        />
      )
    );
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.enter"]')?.click()
    );
    expect(read).toHaveBeenCalledWith({ kind: 'projects', id: item.entityId ?? item.id });
    expect(onReview.mock.calls).toEqual([[]]);
  } finally {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
  }
});

it('collapses the tag editor on Escape without closing preview and restores focus to add-tags button', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onAddTag = vi.fn();
  const baseProps = {
    allTags: [],
    item: createMediaItem(),
    onAddTag,
    onRemoveTag: vi.fn(),
    onTagDraftChange: vi.fn(),
    tagDraft: '',
    tagDrafts: [] as string[],
  };
  try {
    await act(async () => root.render(<PreviewTagEditor {...baseProps} />));
    const addButton = () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="gallery.app.addTags"]');

    await act(async () => addButton()?.click());
    const input = container.querySelector<HTMLInputElement>('input');
    expect(input).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => {
      input?.focus();
      input?.dispatchEvent(escape);
    });
    expect(escape.defaultPrevented).toBe(true);
    expect(container.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(addButton());

    await act(async () => addButton()?.click());
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="gallery.app.closeTagEditor"]')
        ?.click()
    );
    expect(container.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(addButton());

    await act(async () => root.render(<PreviewTagEditor {...baseProps} tagDraft="urgent" />));
    await act(async () => addButton()?.click());
    const submitInput = container.querySelector<HTMLInputElement>('input');
    await act(async () => {
      submitInput?.focus();
      submitInput?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(onAddTag).toHaveBeenCalledWith('urgent');
    expect(container.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(addButton());
  } finally {
    await act(async () => root.unmount());
  }
});

it('limits copy to active video projects and supports open and retry', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onReview = vi
    .fn<(projectId?: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('open failed'))
    .mockResolvedValue(undefined);
  const selectedEvents: unknown[] = [];
  const onSelect = (event: Event) => {
    if (event instanceof CustomEvent) selectedEvents.push(event.detail);
  };
  window.addEventListener('sniptale-select-project', onSelect);

  const activeProject = createQuickEditProjectGalleryItem({
    generation: 'gen-original',
    aggregateId: 'recording:quick-project:orig',
    sourceMediaId: 'recording:source-1',
    name: 'Demo',
    createdAt: 1,
    updatedAt: 2,
    revision: 4,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    source: null,
    unavailableReason: null,
  });
  const unavailableProject = createQuickEditProjectGalleryItem({
    aggregateId: 'recording:quick-project:broken',
    sourceMediaId: 'recording:source-1',
    name: 'Broken',
    createdAt: 1,
    updatedAt: 2,
    revision: 2,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    source: null,
    unavailableReason: 'missing-source',
  });

  try {
    // Hidden for original media, images, scenarios, and Trash.
    for (const item of [
      createMediaItem({ kind: 'video', mimeType: 'video/webm' }),
      createMediaItem({ kind: 'screenshot', mimeType: 'image/png' }),
      createScenarioItem(),
    ]) {
      await act(async () =>
        root.render(<PreviewActions {...createProps()} item={item} onReview={onReview} />)
      );
      expect(
        container.querySelector('[data-ui="gallery.videoReview.duplicateProject"]')
      ).toBeNull();
    }
    await act(async () =>
      root.render(
        <PreviewActions {...createProps()} item={activeProject} trashMode onReview={onReview} />
      )
    );
    expect(container.querySelector('[data-ui="gallery.videoReview.duplicateProject"]')).toBeNull();

    // Unavailable project shows disabled button and explicit reason.
    await act(async () =>
      root.render(
        <PreviewActions {...createProps()} item={unavailableProject} onReview={onReview} />
      )
    );
    const disabledBtn = container.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.duplicateProject"]'
    );
    expect(disabledBtn?.disabled).toBe(true);
    expect(
      container.querySelector('[data-ui="gallery.videoReview.duplicateUnavailableReason"]')
        ?.textContent
    ).toBe('gallery.videoReview.projectDuplicateSourceUnavailable');

    // Active project: failure -> Retry reuses newProjectId -> success -> direct Open + Open again on open failure.
    vi.mocked(duplicateReviewProject)
      .mockReset()
      .mockRejectedValueOnce(new Error('QuotaExceededError'))
      .mockImplementationOnce(async (req) => ({
        snapshot: {
          workspace: {
            aggregateId: req.newProjectId!,
            generation: 'gen-copy',
            sourceMediaId: 'recording:source-1',
            formatVersion: 4,
            source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 10 },
            sourceAssetId: 'asset-1',
            revision: 1,
            history: [],
            cursor: 0,
            advanced: createQuickEditAdvancedState(),
            createdAt: 2,
            updatedAt: 2,
            project: {
              name: 'Demo — copy',
              lifecycle: { storageClass: 'library', savedAt: 2, updatedAt: 2 },
            },
          },
          draft: null,
        },
        aggregateId: req.newProjectId!,
        name: 'Demo — copy',
        sourceMediaId: 'recording:source-1',
      }));

    await act(async () =>
      root.render(<PreviewActions {...createProps()} item={activeProject} onReview={onReview} />)
    );
    const copyBtn = container.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.duplicateProject"]'
    );
    expect(copyBtn).not.toBeNull();
    await act(async () => copyBtn!.click());
    expect(
      container.querySelector('[data-ui="gallery.videoReview.duplicateError"]')
    ).not.toBeNull();
    const retryBtn = container.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.retryDuplicate"]'
    );
    expect(retryBtn).not.toBeNull();
    expect(vi.mocked(duplicateReviewProject).mock.calls[0]![0]).toMatchObject({
      expectedGeneration: 'gen-original',
      expectedRevision: 4,
    });
    const firstId = vi.mocked(duplicateReviewProject).mock.calls[0]![0].newProjectId;

    await act(async () => retryBtn!.click());
    expect(vi.mocked(duplicateReviewProject)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(duplicateReviewProject).mock.calls[1]![0].newProjectId).toBe(firstId);
    expect(selectedEvents).toEqual([{ id: `quick-edit-project:${firstId}`, aggregateId: firstId }]);

    const openBtn = container.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.openDuplicate"]'
    );
    expect(openBtn?.textContent).toBe('gallery.videoReview.projectCopyOpen');

    // First open fails -> switches to "Open again" with the exact created ID.
    await act(async () => openBtn!.click());
    expect(onReview).toHaveBeenCalledExactlyOnceWith(firstId);
    expect(openBtn?.textContent).toBe('gallery.videoReview.projectCopyOpenAgain');

    // Second open succeeds without duplicating again.
    await act(async () => openBtn!.click());
    expect(onReview).toHaveBeenCalledTimes(2);
    expect(onReview).toHaveBeenLastCalledWith(firstId);
    expect(vi.mocked(duplicateReviewProject)).toHaveBeenCalledTimes(2);

    // A conflict may advance the revision, never the identity. Losing a reply must reuse the ID.
    const duplicate = vi.mocked(duplicateReviewProject);
    duplicate
      .mockRejectedValueOnce({ code: 'conflict' })
      .mockRejectedValueOnce(new Error('Lost reply'))
      .mockRejectedValueOnce({ code: 'conflict' });
    await act(async () => copyBtn!.click());
    const retry = () =>
      container
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.retryDuplicate"]')!
        .click();
    await act(async () => retry());
    await act(async () => retry());
    const latest = duplicate.mock.calls[3]![0];
    expect(latest.expectedGeneration).toBe('gen-original');
    expect(latest.expectedRevision).toBeUndefined();
    expect(latest.newProjectId).toBeTruthy();
    expect(latest.newProjectId).not.toBe(duplicate.mock.calls[2]![0].newProjectId);
    expect(duplicate.mock.calls[4]![0]).toEqual(latest);
    expect(selectedEvents).toHaveLength(1);
    expect(container.textContent).toContain('gallery.videoReview.projectDuplicateConflict');
  } finally {
    window.removeEventListener('sniptale-select-project', onSelect);
    await act(async () => root.unmount());
    container.remove();
  }
});

it('offers download only when the export records an immutable artifact', async () => {
  vi.spyOn(runtimeInfo, 'getURL').mockImplementation((path) => 'chrome-extension://test/' + path);
  const host = document.createElement('div');
  const root = createRoot(host);
  const item = createScenarioExportItem({ format: 'html' });
  await act(async () => root.render(<PreviewActions {...createProps()} item={item} />));
  expect(host.textContent).not.toContain('gallery.preview.download');
  item.exportEntry.html = { assetId: 'saved', mode: 'tour' };
  await act(async () => root.render(<PreviewActions {...createProps()} item={item} />));
  expect(host.textContent).toContain('gallery.preview.download');
  const link = host.querySelector<HTMLAnchorElement>('a[href*="view=export"]');
  expect(new URL(link!.href).searchParams.get('exportId')).toBe(item.exportEntry.id);
  act(() => root.unmount());
});
