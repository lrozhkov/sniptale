// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaItem, createScenarioExportItem } from '../actions/test-support/index';

const { translateMock } = vi.hoisted(() => ({
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/i18n')>();
  return {
    ...actual,
    translate: translateMock,
  };
});

import { GalleryFoundResultsBar, GalleryResultActions, GallerySelectionBar } from './selection-bar';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function updateInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) {
    throw new Error('Expected native input value setter');
  }

  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function createProps(overrides: Partial<Parameters<typeof GallerySelectionBar>[0]> = {}) {
  return {
    allTags: ['draft-tag'],
    onApplySelectionTag: vi.fn(),
    onClearSelection: vi.fn(),
    onDeleteMany: vi.fn(),
    onSelectionTagDraftChange: vi.fn(),
    onSelectionBackup: vi.fn(),
    onSelectionZip: vi.fn(),
    selectedItems: [],
    selectedSize: 0,
    selectionTagDraft: '',
    ...overrides,
  };
}

function renderSelectionBar(props: Parameters<typeof GallerySelectionBar>[0]) {
  act(() => {
    root?.render(<GallerySelectionBar {...props} />);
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

it('stays hidden when nothing is selected', () => {
  renderSelectionBar(createProps());
  expect(container?.textContent).toBe('');
});

it('renders selected-state actions and forwards callbacks', () => {
  const selectedItems = [createMediaItem({ id: 'asset-1' }), createMediaItem({ id: 'asset-2' })];
  const props = createProps({
    selectedItems,
    selectedSize: 512,
    selectionTagDraft: 'draft-tag',
  });

  renderSelectionBar(props);

  const buttons = Array.from(container?.querySelectorAll('button') ?? []);
  const addTagsButton = buttons.find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.addTags'
  );
  const backupButton = buttons.find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.selectionBackup'
  );
  const zipButton = buttons.find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.selectionZip'
  );
  const deleteButton = buttons.find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.trashAction'
  );
  const clearButton = buttons.find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.clearSelection'
  );

  if (!addTagsButton || !backupButton || !zipButton || !deleteButton || !clearButton) {
    throw new Error('Expected selection bar controls');
  }

  expect(container?.querySelector('input')).toBeNull();
  act(() => addTagsButton.click());
  const input = container?.querySelector('input');
  if (!(input instanceof HTMLInputElement)) throw new Error('Expected expanded tag input');
  const selectionBar = input.closest('[data-ui="gallery.selection.toolbar"]');
  expect(selectionBar?.getAttribute('role')).toBe('toolbar');
  expect(selectionBar?.getAttribute('aria-label')).toBe('gallery.app.selectionActions');
  expect(selectionBar?.className).toContain('flex-wrap');
  expect(backupButton.className).toContain('!h-8');
  expect(backupButton.className).toContain('!min-h-8');
  expect(backupButton.className).toContain('!rounded-[4px]');
  expect(backupButton.className).toContain('!text-xs');
  expect(deleteButton.className).toContain('!text-xs');
  const summary = container?.querySelector('[data-ui="gallery.selection.summary"]');
  expect(summary?.className).toContain('text-xs');
  expect(summary?.textContent).toContain('gallery.app.selectedPrefix 2');
  expect(summary?.textContent).toContain('·');
  expect(Array.from(selectionBar?.children ?? []).indexOf(clearButton)).toBeLessThan(
    Array.from(selectionBar?.children ?? []).indexOf(backupButton)
  );
  expect(Array.from(selectionBar?.children ?? []).indexOf(zipButton)).toBeLessThan(
    Array.from(selectionBar?.children ?? []).indexOf(backupButton)
  );
  expect(Array.from(selectionBar?.children ?? []).indexOf(backupButton)).toBeLessThan(
    Array.from(selectionBar?.children ?? []).indexOf(deleteButton)
  );

  act(() => updateInputValue(input, 'updated-tag'));
  renderSelectionBar({ ...props, selectionTagDraft: 'updated-tag' });

  const updatedInput = container?.querySelector('input');
  if (!(updatedInput instanceof HTMLInputElement)) {
    throw new Error('Expected updated selection tag input');
  }
  const applyButton = Array.from(container?.querySelectorAll('button') ?? []).find(
    (button) => button.textContent === 'gallery.app.apply'
  );
  if (!(applyButton instanceof HTMLButtonElement)) {
    throw new Error('Expected explicit apply-tag action');
  }

  act(() => {
    updatedInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
  });
  expect(props.onApplySelectionTag).not.toHaveBeenCalled();

  act(() => {
    applyButton.click();
    backupButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    zipButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    deleteButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    clearButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(props.onSelectionTagDraftChange).toHaveBeenCalled();
  expect(props.onApplySelectionTag).toHaveBeenCalledWith('updated-tag');
  expect(container?.querySelector('input')).toBeNull();
  const reopenButton = Array.from(container?.querySelectorAll('button') ?? []).find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.addTags'
  );
  act(() => reopenButton?.click());
  expect(container?.querySelector('input')).not.toBeNull();
  expect(props.onSelectionBackup).toHaveBeenCalledTimes(1);
  expect(props.onSelectionZip).toHaveBeenCalledTimes(1);
  expect(props.onDeleteMany).toHaveBeenCalledWith(selectedItems, {
    anchor: deleteButton,
    keyboard: false,
    intent: 'trash',
  });
  expect(props.onClearSelection).toHaveBeenCalledTimes(1);
  expect(container?.textContent).toContain('gallery.app.selectedPrefix 2');
  expect(container?.textContent).not.toContain('gallery.app.sizePrefix');
});

it('supports missing tag catalog while keeping selection actions available', () => {
  const baseProps = createProps({
    selectedItems: [createMediaItem({ id: 'asset-1' })],
    selectedSize: 128,
  });
  const { allTags: _allTags, ...props } = baseProps;

  renderSelectionBar(props);

  const zipButton = Array.from(container?.querySelectorAll('button') ?? []).find(
    (button) => button.getAttribute('aria-label') === 'gallery.preview.downloadOriginal'
  );

  if (!(zipButton instanceof HTMLButtonElement)) {
    throw new Error('Expected original download action');
  }

  act(() => {
    zipButton.click();
  });

  expect(props.onSelectionZip).toHaveBeenCalledTimes(1);
  expect(container?.querySelector('input')).toBeNull();
  const addTagsButton = Array.from(container?.querySelectorAll('button') ?? []).find(
    (button) => button.getAttribute('aria-label') === 'gallery.app.addTags'
  );
  act(() => addTagsButton?.click());
  expect(container?.querySelector('input')).not.toBeNull();
});

it('offers project backup and catalogue deletion for export-only selection', () => {
  const selectedItems = [createScenarioExportItem()];
  const props = createProps({ selectedItems });
  renderSelectionBar(props);
  const deletion = container?.querySelector('button[aria-label="gallery.app.trashAction"]');
  expect(deletion).toBeInstanceOf(HTMLButtonElement);
  for (const label of [
    'gallery.app.addTags',
    'gallery.app.selectionZip',
    'gallery.preview.downloadOriginal',
  ]) {
    expect(container?.querySelector(`button[aria-label="${label}"]`)).toBeNull();
  }
  const backup = container?.querySelector('button[aria-label="gallery.app.selectionBackup"]');
  expect(backup).toBeInstanceOf(HTMLButtonElement);
  act(() => backup?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(props.onSelectionBackup).toHaveBeenCalledOnce();
  act(() => deletion?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
  expect(props.onDeleteMany).toHaveBeenCalledWith(selectedItems, {
    anchor: deletion,
    keyboard: false,
    intent: 'trash',
  });
});

it('uses current result count and prevents selecting empty or busy results', () => {
  const onSelectAll = vi.fn();
  const render = (count: number, disabled = false) => {
    act(() =>
      root?.render(
        <GalleryFoundResultsBar count={count} disabled={disabled} onSelectAll={onSelectAll} />
      )
    );
    return container?.querySelector('button');
  };
  const enabled = render(3);
  expect(container?.querySelector('[role="toolbar"]')?.getAttribute('aria-label')).toBe(
    'gallery.app.facetResults'
  );
  expect(container?.textContent).toContain('gallery.app.facetResults: 3');
  expect(enabled?.textContent).toBe('gallery.app.selectAllResults');
  expect(enabled?.getAttribute('aria-keyshortcuts')).toBe('Control+A');
  expect(enabled?.title).toBe('');
  act(() => enabled?.click());
  expect(onSelectAll).toHaveBeenCalledOnce();
  const empty = render(0);
  expect(empty?.disabled).toBe(true);
  expect(empty?.hasAttribute('aria-keyshortcuts')).toBe(false);
  act(() => empty?.click());
  const busy = render(3, true);
  expect(busy?.disabled).toBe(true);
  act(() => busy?.click());
  expect(onSelectAll).toHaveBeenCalledOnce();
});

it('disables all selection actions while storage is busy', () => {
  const selectedItems = [createMediaItem({ id: 'asset-1' }), createMediaItem({ id: 'asset-2' })];
  const props = createProps({
    selectedItems,
    selectedSize: 512,
    selectionTagDraft: 'draft-tag',
  });

  act(() => {
    root?.render(
      <GalleryResultActions
        {...props}
        resultActions={{
          count: 2,
          disabled: true,
          onSelectAll: vi.fn(),
          visible: true,
        }}
      />
    );
  });

  const buttonByLabel = (label: string) =>
    container?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  const clearButton = buttonByLabel('gallery.app.clearSelection');
  const addTagsButton = buttonByLabel('gallery.app.addTags');
  const zipButton = buttonByLabel('gallery.app.selectionZip');
  const backupButton = buttonByLabel('gallery.app.selectionBackup');
  const trashButton = buttonByLabel('gallery.app.trashAction');
  const permanentButton = buttonByLabel('gallery.app.permanentDelete');

  if (
    !clearButton ||
    !addTagsButton ||
    !zipButton ||
    !backupButton ||
    !trashButton ||
    !permanentButton
  ) {
    throw new Error('Expected all selection bar buttons');
  }

  expect(clearButton.disabled).toBe(true);
  expect(clearButton.hasAttribute('aria-keyshortcuts')).toBe(false);
  expect(addTagsButton.matches(':disabled')).toBe(true);
  expect(zipButton.disabled).toBe(true);
  expect(backupButton.disabled).toBe(true);
  expect(trashButton.disabled).toBe(true);
  expect(permanentButton.disabled).toBe(true);

  act(() => {
    clearButton.click();
    addTagsButton.click();
    zipButton.click();
    backupButton.click();
    trashButton.click();
    permanentButton.click();
  });

  expect(container?.querySelector('input')).toBeNull();
  expect(props.onClearSelection).not.toHaveBeenCalled();
  expect(props.onSelectionZip).not.toHaveBeenCalled();
  expect(props.onSelectionBackup).not.toHaveBeenCalled();
  expect(props.onDeleteMany).not.toHaveBeenCalled();
  expect(props.onApplySelectionTag).not.toHaveBeenCalled();
});

it('offers the exact original for a saved export while legacy metadata stays unavailable', () => {
  const entry = createScenarioExportItem({ format: 'html' });
  renderSelectionBar(createProps({ selectedItems: [entry] }));
  expect(container?.textContent).toContain('gallery.folders.missing');
  entry.exportEntry.html = { assetId: 'saved', mode: 'tour' };
  const props = createProps({ selectedItems: [entry] });
  renderSelectionBar(props);
  const button = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="gallery.preview.downloadOriginal"]'
  );
  act(() => button?.click());
  expect(props.onSelectionZip).toHaveBeenCalledOnce();
});
