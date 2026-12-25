// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import { SettingsTransferTree } from './tree';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('exposes nested checkbox tree semantics and an indeterminate parent', () => {
  const child = node('domain.items.a', 'domain.items', []);
  const collection = node('domain.items', 'domain', [child]);
  const domain = node('domain', null, [collection]);
  const onToggle = vi.fn();
  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[domain]}
        selected={new Set([child.id])}
        onToggle={onToggle}
        onBulkToggle={vi.fn()}
      />
    )
  );

  const treeItems = container.querySelectorAll('[role="treeitem"]');
  expect(treeItems).toHaveLength(3);
  expect(treeItems[0]?.getAttribute('aria-checked')).toBe('mixed');
  expect(treeItems[2]?.getAttribute('aria-level')).toBe('3');
  const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect(checkboxes[0]?.indeterminate).toBe(true);
  expect(checkboxes[0]?.classList.contains('sniptale-parameter-check')).toBe(true);
  act(() => checkboxes[2]?.click());
  expect(onToggle).toHaveBeenCalledWith(child, false);
});

it('dims and disables only dependency-required selections and their collection children', () => {
  const child = node('required.child', 'required', []);
  const required = { ...node('required', null, [child]), requiredBy: ['dependent'] };
  const dependent = node('dependent', null, []);
  const onToggle = vi.fn();
  const renderSelection = (selected: string[]) =>
    act(() =>
      root.render(
        <SettingsTransferTree
          nodes={[required, dependent]}
          selected={new Set(selected)}
          onToggle={onToggle}
          onBulkToggle={vi.fn()}
        />
      )
    );
  renderSelection(['required', 'required.child', 'dependent']);
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect(inputs[0]?.disabled).toBe(true);
  expect(inputs[1]?.disabled).toBe(true);
  expect(inputs[2]?.disabled).toBe(false);
  expect(inputs[0]?.closest('label')?.className).toContain('opacity-50');
  act(() => inputs[0]?.click());
  expect(onToggle).not.toHaveBeenCalled();
  renderSelection(['required', 'required.child']);
  expect(inputs[0]?.disabled).toBe(false);
  expect(inputs[1]?.disabled).toBe(false);
  act(() => inputs[0]?.click());
  expect(onToggle).toHaveBeenCalledWith(required, false);
});

it('collapses branches and keeps the tree in its own scroll container', () => {
  const child = node('domain.items.a', 'domain.items', []);
  const domain = node('domain', null, [child]);
  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[domain]}
        selected={new Set()}
        onToggle={vi.fn()}
        onBulkToggle={vi.fn()}
      />
    )
  );

  const scrollContainers = container.querySelectorAll('.overflow-y-auto');
  expect(scrollContainers).toHaveLength(1);
  const scrollContainer = scrollContainers[0];
  expect(scrollContainer?.classList.contains('max-h-[clamp(10rem,calc(100dvh-23rem),26rem)]')).toBe(
    true
  );
  expect(scrollContainer?.classList.contains('overscroll-contain')).toBe(true);
  expect(container.firstElementChild?.classList.contains('border')).toBe(false);
  expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="settings.settingsTransfer.collapseNode"]')
      ?.click()
  );
  expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(1);
  expect(container.querySelector('[role="treeitem"]')?.getAttribute('aria-expanded')).toBe('false');
});

it('searches by user-facing name and key and bulk-selects only matches', () => {
  const matching = {
    ...node('styles.surfaces.items.surface-a', 'styles.surfaces.items', []),
    labelKey: 'Soft glass',
  };
  const other = {
    ...node('styles.surfaces.items.surface-b', 'styles.surfaces.items', []),
    labelKey: 'Paper',
  };
  const domain = node('styles.surfaces', null, [matching, other]);
  const onBulkToggle = vi.fn();
  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[domain]}
        selected={new Set()}
        onToggle={vi.fn()}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  expect(container.textContent).toContain('Soft glass');
  expect(
    container.querySelector('[title="Soft glass (styles.surfaces.items.surface-a)"]')
  ).not.toBeNull();
  const input = container.querySelector<HTMLInputElement>(
    '[aria-label="settings.settingsTransfer.searchLabel"]'
  );
  expect(input?.type).toBe('search');
  expect(input?.closest('.sniptale-inspector-search')).not.toBeNull();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'glass');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });

  expect(container.textContent).toContain('Soft glass');
  expect(container.textContent).not.toContain('Paper');
  act(() =>
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'settings.settingsTransfer.selectFound')
      ?.click()
  );
  expect(onBulkToggle).toHaveBeenCalledWith([matching], true);
});

it('uses roving focus and supports standard tree keyboard navigation', () => {
  const firstChild = node('domain.items.a', 'domain.items', []);
  const secondChild = node('domain.items.b', 'domain.items', []);
  const collection = node('domain.items', 'domain', [firstChild, secondChild]);
  const domain = node('domain', null, [collection]);
  const onToggle = vi.fn();
  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[domain]}
        selected={new Set()}
        onToggle={onToggle}
        onBulkToggle={vi.fn()}
      />
    )
  );

  const treeItems = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  expect(treeItems.map((item) => item.tabIndex)).toEqual([0, -1, -1, -1]);
  act(() => treeItems[0]?.focus());
  pressKey('ArrowRight');
  expect(document.activeElement).toBe(treeItems[1]);
  pressKey('ArrowDown');
  expect(document.activeElement).toBe(treeItems[2]);
  pressKey('End');
  expect(document.activeElement).toBe(treeItems[3]);
  pressKey('ArrowLeft');
  expect(document.activeElement).toBe(treeItems[1]);
  pressKey('Home');
  expect(document.activeElement).toBe(treeItems[0]);
  pressKey(' ');
  expect(onToggle).toHaveBeenLastCalledWith(domain, true);
  expect(treeItems.map((item) => item.tabIndex)).toEqual([0, -1, -1, -1]);
});

it('groups known domains like left settings navigation with group selection and indeterminate state', () => {
  const imageFormat = node('capture.image.format', 'capture.image', []);
  const imageQuality = node('capture.image.quality', 'capture.image', []);
  const captureImage = {
    ...node('capture.image', null, [imageFormat, imageQuality]),
    labelKey: 'settings.settingsTransfer.domains.captureImage',
  };
  const captureVideo = {
    ...node('capture.video', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureVideo',
  };
  const quickActions = {
    ...node('capture.quick-actions', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureQuickActions',
  };
  const voice = {
    ...node('system.voice', null, []),
    labelKey: 'settings.settingsTransfer.domains.systemVoice',
  };
  const onBulkToggle = vi.fn();

  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[voice, captureVideo, captureImage, quickActions]}
        selected={new Set([captureImage.id, imageFormat.id])}
        onToggle={vi.fn()}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  const treeItems = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const labels = treeItems.map((item) => item.querySelector('label span')?.textContent);
  expect(labels).toEqual([
    'settings.navigation.groups.captureSaving',
    'settings.settingsTransfer.domains.captureQuickActions',
    'settings.navigation.mediaQuality',
    'settings.settingsTransfer.domains.captureImage',
    'settings.settingsTransfer.fields.items',
    'settings.settingsTransfer.fields.items',
    'settings.settingsTransfer.domains.captureVideo',
    'settings.navigation.groups.system',
    'settings.settingsTransfer.domains.systemVoice',
  ]);

  expect(treeItems[0]?.getAttribute('aria-level')).toBe('1');
  expect(treeItems[0]?.getAttribute('aria-checked')).toBe('mixed');
  expect(treeItems[2]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[2]?.getAttribute('aria-checked')).toBe('mixed');
  expect(treeItems[3]?.getAttribute('aria-level')).toBe('3');
  expect(treeItems[3]?.getAttribute('aria-checked')).toBe('mixed');
  expect(treeItems[7]?.getAttribute('aria-checked')).toBe('false');

  const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect(checkboxes[0]?.indeterminate).toBe(true);
  expect(checkboxes[2]?.indeterminate).toBe(true);
  expect(checkboxes[3]?.indeterminate).toBe(true);

  act(() => checkboxes[2]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([captureImage, captureVideo], true);

  act(() => checkboxes[0]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([quickActions, captureImage, captureVideo], true);

  act(() => treeItems[3]?.focus());
  pressKey('ArrowLeft');
  pressKey('ArrowLeft');
  expect(document.activeElement).toBe(treeItems[2]);
  pressKey('ArrowLeft');
  pressKey('ArrowLeft');
  expect(document.activeElement).toBe(treeItems[0]);
});

it('matches navigation group labels in search and bulk-selects only real transfer roots', () => {
  const captureImage = {
    ...node('capture.image', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureImage',
  };
  const voice = {
    ...node('system.voice', null, []),
    labelKey: 'settings.settingsTransfer.domains.systemVoice',
  };
  const onBulkToggle = vi.fn();

  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[captureImage, voice]}
        selected={new Set()}
        onToggle={vi.fn()}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  const input = container.querySelector<HTMLInputElement>(
    '[aria-label="settings.settingsTransfer.searchLabel"]'
  );
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'mediaquality');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });

  expect(container.textContent).toContain('settings.navigation.mediaQuality');
  expect(container.textContent).toContain('settings.settingsTransfer.domains.captureImage');
  expect(container.textContent).not.toContain('settings.settingsTransfer.domains.systemVoice');

  act(() =>
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'settings.settingsTransfer.selectFound')
      ?.click()
  );
  expect(onBulkToggle).toHaveBeenCalledWith([captureImage], true);
});

it('places capture.after-capture next to capture.quick-actions rather than under saving', () => {
  const quickActions = {
    ...node('capture.quick-actions', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureQuickActions',
  };
  const afterCapture = {
    ...node('capture.after-capture', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureAfterCapture',
  };
  const saving = {
    ...node('capture.saving', null, []),
    labelKey: 'settings.settingsTransfer.domains.captureSaving',
  };
  const onBulkToggle = vi.fn();

  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[saving, afterCapture, quickActions]}
        selected={new Set()}
        onToggle={vi.fn()}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  const treeItems = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const labels = treeItems.map((item) => item.querySelector('label span')?.textContent);
  expect(labels).toEqual([
    'settings.navigation.groups.captureSaving',
    'settings.settingsTransfer.domains.captureQuickActions',
    'settings.settingsTransfer.domains.captureAfterCapture',
    'settings.navigation.saving',
    'settings.settingsTransfer.domains.captureSaving',
  ]);
  expect(treeItems[1]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[2]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[3]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[4]?.getAttribute('aria-level')).toBe('3');

  const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  act(() => checkboxes[3]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([saving], true);

  act(() => checkboxes[0]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([quickActions, afterCapture, saving], true);
  expect(afterCapture.id).toBe('capture.after-capture');
});

it('groups styles.audio-effects with styles.video-effects under videoEffects', () => {
  const videoEffects = {
    ...node('styles.video-effects', null, []),
    labelKey: 'settings.settingsTransfer.domains.stylesVideoEffects',
  };
  const audioEffects = {
    ...node('styles.audio-effects', null, []),
    labelKey: 'settings.settingsTransfer.domains.stylesAudioEffects',
  };
  const palettes = {
    ...node('styles.palettes', null, []),
    labelKey: 'settings.settingsTransfer.domains.stylesPalettes',
  };
  const onBulkToggle = vi.fn();

  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[palettes, audioEffects, videoEffects]}
        selected={new Set()}
        onToggle={vi.fn()}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  const treeItems = [...container.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const labels = treeItems.map((item) => item.querySelector('label span')?.textContent);
  expect(labels).toEqual([
    'settings.navigation.groups.stylesTemplates',
    'settings.navigation.videoEffects',
    'settings.settingsTransfer.domains.stylesVideoEffects',
    'settings.settingsTransfer.domains.stylesAudioEffects',
    'settings.navigation.editorResources',
    'settings.settingsTransfer.domains.stylesPalettes',
  ]);
  expect(treeItems[1]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[2]?.getAttribute('aria-level')).toBe('3');
  expect(treeItems[3]?.getAttribute('aria-level')).toBe('3');
  expect(treeItems[4]?.getAttribute('aria-level')).toBe('2');
  expect(treeItems[5]?.getAttribute('aria-level')).toBe('3');

  const checkboxes = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  act(() => checkboxes[1]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([videoEffects, audioEffects], true);

  act(() => checkboxes[4]?.click());
  expect(onBulkToggle).toHaveBeenLastCalledWith([palettes], true);
  expect(videoEffects.id).toBe('styles.video-effects');
  expect(audioEffects.id).toBe('styles.audio-effects');
});

it('disables search, bulk controls, and tree checkboxes when disabled', () => {
  const child = node('domain.items.a', 'domain.items', []);
  const domain = node('domain', null, [child]);
  const onToggle = vi.fn();
  const onBulkToggle = vi.fn();
  act(() =>
    root.render(
      <SettingsTransferTree
        nodes={[domain]}
        selected={new Set([domain.id, child.id])}
        disabled
        onToggle={onToggle}
        onBulkToggle={onBulkToggle}
      />
    )
  );

  const search = container.querySelector<HTMLInputElement>('input[type="search"]');
  expect(search?.disabled).toBe(true);
  const toolbarButtons = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (candidate) =>
      candidate.textContent === 'settings.settingsTransfer.collapseAll' ||
      candidate.textContent === 'settings.settingsTransfer.clearAll'
  );
  expect(toolbarButtons).toHaveLength(2);
  expect(toolbarButtons.every((candidate) => candidate.disabled)).toBe(true);
  const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(checkboxes).toHaveLength(2);
  expect(checkboxes.every((checkbox) => checkbox.disabled)).toBe(true);
  act(() => {
    toolbarButtons.forEach((candidate) => candidate.click());
    checkboxes.forEach((checkbox) => checkbox.click());
  });
  expect(onToggle).not.toHaveBeenCalled();
  expect(onBulkToggle).not.toHaveBeenCalled();
});

function pressKey(key: string) {
  act(() =>
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  );
}

function node(
  id: string,
  parentId: string | null,
  children: SettingsTransferTreeNode[]
): SettingsTransferTreeNode {
  return {
    id,
    parentId,
    domainId: 'domain',
    labelKey: 'settings.settingsTransfer.fields.items',
    descriptionKey: 'settings.settingsTransfer.fieldDescription',
    kind: children.length > 0 ? 'collection' : 'item',
    classification: 'transferable',
    selectable: true,
    requiredBy: [],
    children,
  };
}
