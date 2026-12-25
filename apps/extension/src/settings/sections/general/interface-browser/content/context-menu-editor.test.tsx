// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';
import { createRecommendedContextMenuSettings } from '../../../../../contracts/settings/context-menu-layout';
import { translate } from '../../../../../platform/i18n';
import { ContextMenuEditor } from './context-menu-editor';
import { installPersistenceLockManagerForTests } from '../../../../../composition/persistence/infrastructure/mutation-barrier';
import { CONTEXT_MENU_PENDING_DRAFT_KEY } from './context-menu-draft-recovery';
import { createSystemViewportPresetCatalog } from '../../../../../features/viewport-presets/catalog';

let container: HTMLDivElement;
let root: Root;
let editorState: ComponentProps<typeof ContextMenuEditor>['state'];
const update = vi.fn();
const retry = vi.fn();

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.localStorage.removeItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  vi.useFakeTimers();
  update.mockReset().mockResolvedValue(undefined);
  retry.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  editorState = {
    contextMenu: createRecommendedContextMenuSettings(),
    contextMenuCatalogStatus: 'ready',
    contextMenuSettingsStatus: 'ready',
    contextMenuQuickActions: [],
    contextMenuViewportPresets: [],
    retryContextMenuCatalog: retry,
    retryContextMenuSettings: retry,
    locale: 'en',
    updateContextMenu: update,
  };
  await renderEditor();
});
afterEach(() => {
  act(() => root.unmount());
  installPersistenceLockManagerForTests(null);
  container.remove();
  window.localStorage.removeItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function renderEditor() {
  await act(async () => root.render(<ContextMenuEditor state={editorState} />));
}
function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (entry) => entry.getAttribute('aria-label') === label || entry.textContent?.trim() === label
  );
  if (!found) throw new Error(`Button missing: ${label}`);
  return found;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
async function settleDebounce() {
  await act(async () => vi.advanceTimersByTimeAsync(351));
}
async function moveDown(key: string) {
  const target = container.querySelector<HTMLElement>(`[data-tree-key="${key}"]`)!;
  await act(async () =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        altKey: true,
        bubbles: true,
      })
    )
  );
}

it('automatically saves a valid edited tree and exposes a committed result', async () => {
  await click('Add');
  const name = container.querySelector<HTMLInputElement>('input[aria-label="Section name"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(name, 'My tools');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(update).not.toHaveBeenCalled();
  await settleDebounce();
  expect(update).toHaveBeenCalledWith({ layout: expect.objectContaining({ version: 2 }) });
  expect(container.querySelector('.context-menu-editor')?.getAttribute('aria-busy')).toBe('false');
  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(container.textContent).not.toContain('Save menu');
});

it('restores the recommended hierarchy without changing the master switch', async () => {
  editorState = {
    ...editorState,
    contextMenu: { ...editorState.contextMenu, enabled: false },
    contextMenuViewportPresets: createSystemViewportPresetCatalog(),
  };
  await renderEditor();
  const restoreLabel = translate('settings.appearance.contextMenuRestore', 'en');
  const restoreButton = button(restoreLabel);
  expect(restoreButton.getAttribute('title')).toBe(restoreLabel);
  expect(restoreButton.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  await click(restoreLabel);
  await settleDebounce();
  const layout = update.mock.calls[0]?.[0].layout;
  expect(layout.nodes[0]).toMatchObject({ type: 'section', id: 'recommended-screenshots' });
  expect(update.mock.calls[0]?.[0]).not.toHaveProperty('enabled');
  expect(
    layout.nodes.find((node: { id?: string }) => node.id === 'recommended-window')
  ).toMatchObject({
    enabled: true,
    children: expect.arrayContaining([expect.objectContaining({ type: 'command', enabled: true })]),
  });
});

it('offers legacy hidden window commands in the catalog without section switches', async () => {
  editorState = {
    ...editorState,
    contextMenu: { ...editorState.contextMenu, showWindowResize: false },
    contextMenuViewportPresets: createSystemViewportPresetCatalog(),
  };
  await renderEditor();
  expect(container.querySelector('[data-tree-key="section:recommended-window"]')).toBeNull();
  expect(container.querySelector('[role="tree"] [role="switch"]')).toBeNull();
  for (const preset of editorState.contextMenuViewportPresets) {
    expect(
      container.querySelector(
        `[data-command-key="command:sniptale.window-resize.preset.${encodeURIComponent(preset.id)}"]`
      )
    ).not.toBeNull();
  }
});

it('explains an existing empty window section and restores only the explicitly selected catalog command', async () => {
  const presets = createSystemViewportPresetCatalog();
  const children = presets.map((preset) => ({
    type: 'command' as const,
    command: `sniptale.window-resize.preset.${encodeURIComponent(preset.id)}`,
    enabled: false,
  }));
  editorState = {
    ...editorState,
    contextMenuViewportPresets: presets,
    contextMenu: {
      ...editorState.contextMenu,
      layout: {
        version: 2,
        nodes: [{ type: 'section', id: 'window', title: 'Window size', enabled: true, children }],
      },
    },
  };
  await renderEditor();
  const section = container.querySelector<HTMLElement>('[data-tree-key="section:window"]')!;
  await act(async () =>
    section.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  );
  expect(button('Add window sizes')).toBeTruthy();
  expect(
    container.querySelectorAll(
      '[data-context-menu-catalog] button[data-command-key^="command:sniptale.window-resize.preset."]'
    )
  ).toHaveLength(4);
  await settleDebounce();
  expect(update).not.toHaveBeenCalled();
  const command = children[0]!.command;
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>(
        `[data-context-menu-catalog] [data-command-key="command:${command}"]`
      )!
      .click()
  );
  expect(container.querySelector(`[data-tree-key="command:${command}"]`)).not.toBeNull();
  expect(container.textContent).not.toContain('No commands in this section.');
  expect(
    container.querySelectorAll(
      '[data-context-menu-catalog] button[data-command-key^="command:sniptale.window-resize.preset."]'
    )
  ).toHaveLength(3);
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0]?.[0].layout.nodes[0]).toMatchObject({
    id: 'window',
    children: children.map((child, index) => ({ ...child, enabled: index === 0 })),
  });
});

it('fills an empty window section from real presets without resetting unrelated customization', async () => {
  const presets = createSystemViewportPresetCatalog();
  editorState = {
    ...editorState,
    contextMenuViewportPresets: presets,
    contextMenu: {
      ...editorState.contextMenu,
      layout: {
        version: 2,
        nodes: [
          {
            type: 'section',
            id: 'recommended-window',
            title: 'Window size',
            enabled: true,
            children: [],
          },
          { type: 'command', command: 'sniptale.gallery', enabled: true, title: 'My library' },
        ],
      },
    },
  };
  await renderEditor();
  await click('Expand: Window size');
  await click('Add window sizes');
  for (const preset of presets)
    expect(
      container.querySelector(
        `[data-tree-key="command:sniptale.window-resize.preset.${encodeURIComponent(preset.id)}"]`
      )
    ).not.toBeNull();
  expect(container.textContent).toContain('My library');
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(1);
});

it('retains failed edits and retries the current draft', async () => {
  update.mockRejectedValueOnce(new Error('storage unavailable'));
  await moveDown('section:recommended-screenshots');
  await settleDebounce();
  const alert = container.querySelector('[role="alert"]');
  const workspace = container.querySelector('.context-menu-workspace');
  expect(alert?.textContent).toContain('try again');
  expect(
    Boolean(
      alert &&
      workspace &&
      alert.compareDocumentPosition(workspace) & Node.DOCUMENT_POSITION_FOLLOWING
    )
  ).toBe(true);
  await click('Retry saving');
  expect(update).toHaveBeenCalledTimes(2);
});

it('recovers a failed pending write after the editor unmounts and retries the same tree', async () => {
  update.mockRejectedValueOnce(new Error('storage unavailable'));
  await moveDown('section:recommended-screenshots');
  const pending = window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  expect(pending).toContain('recommended-screenshots');
  act(() => root.unmount());
  await act(async () => {
    await Promise.resolve();
  });
  root = createRoot(container);
  await renderEditor();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('try again');
  await click('Retry saving');
  expect(update).toHaveBeenLastCalledWith({ layout: JSON.parse(pending!) });
  expect(window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY)).toBeNull();
});

it('does not clear a newer reopened draft when the prior editor write finishes late', async () => {
  let finishOld: (() => void) | undefined;
  update
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishOld = resolve;
        })
    )
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('new write failed'));
  await moveDown('section:recommended-screenshots');
  await settleDebounce();
  const oldDraft = window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  act(() => root.unmount());
  root = createRoot(container);
  await renderEditor();
  await moveDown('section:recommended-screenshots');
  const newDraft = window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY);
  expect(newDraft).not.toBe(oldDraft);
  await act(async () => finishOld?.());
  expect(window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY)).toBe(newDraft);
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(3);
  act(() => root.unmount());
  root = createRoot(container);
  await renderEditor();
  expect(container.querySelector('[role="alert"]')?.textContent, container.textContent).toContain(
    'try again'
  );
  expect(window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY)).toBe(newDraft);
});

it('serializes a newer edit after an in-flight write and keeps latest order', async () => {
  let finishFirst: (() => void) | undefined;
  update.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishFirst = resolve;
      })
  );
  await moveDown('section:recommended-screenshots');
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(1);
  await moveDown('section:recommended-video');
  await act(async () => finishFirst?.());
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls[0]?.[0].layout.nodes).not.toEqual(
    update.mock.calls[1]?.[0].layout.nodes
  );
  expect(container.querySelector('.context-menu-editor')?.getAttribute('aria-busy')).toBe('false');
  expect(container.querySelector('[role="status"]')).toBeNull();
});

it('waits for stored settings and gives catalog insertion focus to the new tree item', async () => {
  act(() => root.unmount());
  root = createRoot(container);
  editorState = { ...editorState, contextMenuSettingsStatus: 'loading' };
  await renderEditor();
  expect(container.querySelector('[role="tree"]')).toBeNull();
  editorState = {
    ...editorState,
    contextMenuSettingsStatus: 'ready',
    contextMenu: {
      ...editorState.contextMenu,
      layout: {
        version: 2,
        nodes: [{ type: 'command', command: 'sniptale.settings', enabled: true }],
      },
    },
  };
  await renderEditor();
  const add = button('Add command: Library');
  await act(async () => add.click());
  expect(document.activeElement).toBe(
    container.querySelector('[data-tree-key="command:sniptale.gallery"]')
  );
  await settleDebounce();
  expect(update).toHaveBeenCalledTimes(1);
});

it('preserves all dynamic quick actions when an old menu is edited', async () => {
  editorState = {
    ...editorState,
    contextMenuQuickActions: Array.from({ length: 100 }, (_, index) => ({
      id: index === 0 ? 'a'.repeat(513) : `action-${index}`,
      status: true,
      name: `Action ${index}`,
      icon: 'camera',
      screenshotMode: 'visible' as const,
      exitAfterCapture: false,
    })),
  };
  await renderEditor();
  await moveDown('section:recommended-screenshots');
  await settleDebounce();
  const saved = update.mock.calls[0]?.[0].layout;
  const screenshots = saved.nodes.find(
    (node: { id?: string }) => node.id === 'recommended-screenshots'
  );
  expect(
    screenshots.children.filter((node: { command: string }) =>
      node.command.startsWith('sniptale.screenshots.quick-action.')
    )
  ).toHaveLength(100);
});

it('retries loading when saved settings are unavailable', async () => {
  editorState = { ...editorState, contextMenuSettingsStatus: 'failed' };
  await renderEditor();
  expect(container.querySelector('[role="tree"]')).toBeNull();
  await click('Retry loading');
  expect(retry).toHaveBeenCalledOnce();
});

it('protects page exit during delayed admission and journals before a failed unmount save', async () => {
  let admit!: () => void;
  const admission = new Promise<void>((resolve) => {
    admit = resolve;
  });
  installPersistenceLockManagerForTests({
    async request<T>(_name: string, _options: unknown, operation: () => T | Promise<T>) {
      await admission;
      return operation();
    },
  });
  update.mockRejectedValue(new Error('sync unavailable'));
  await moveDown('section:recommended-screenshots');
  const exit = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(exit);
  expect(exit.defaultPrevented).toBe(true);
  act(() => root.unmount());
  expect(update).not.toHaveBeenCalled();
  await act(async () => {
    admit();
    await admission;
  });
  expect(update).toHaveBeenCalledOnce();
  expect(window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY)).not.toBeNull();
  const protectedExit = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(protectedExit);
  expect(protectedExit.defaultPrevented).toBe(false);
  root = createRoot(container);
  await renderEditor();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('try again');
});

it('does not auto-save or flush a draft refused during privacy erasure', async () => {
  installPersistenceLockManagerForTests({
    async request<T>(
      _name: string,
      _options: unknown,
      operation: (lock?: unknown) => T | Promise<T>
    ) {
      return operation(null);
    },
  });
  await moveDown('section:recommended-screenshots');
  await settleDebounce();
  act(() => root.unmount());
  await act(async () => {
    await Promise.resolve();
  });
  expect(update).not.toHaveBeenCalled();
  expect(window.localStorage.getItem(CONTEXT_MENU_PENDING_DRAFT_KEY)).toBeNull();
  root = createRoot(container);
});

it('previews the full tree row during pointer drag and cancels without saving', async () => {
  const row = container.querySelector<HTMLElement>(
    '[data-tree-key="section:recommended-screenshots"]'
  )!;
  const grip = row.querySelector('[aria-label="Drag item"]')!;
  await act(async () => {
    grip.dispatchEvent(
      Object.assign(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }),
        { pointerId: 1, isPrimary: true }
      )
    );
    window.dispatchEvent(
      Object.assign(new MouseEvent('pointermove', { bubbles: true, clientX: 80, clientY: 80 }), {
        pointerId: 1,
      })
    );
  });
  const preview = container.querySelector('.context-menu-drag-preview');
  expect(preview?.textContent).toContain('Screenshots');
  expect(preview?.querySelector('svg')).not.toBeNull();
  await act(async () =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(container.querySelector('.context-menu-drag-preview')).toBeNull();
  await settleDebounce();
  expect(update).not.toHaveBeenCalled();
});

it('returns an entire section to the catalog and Undo restores the saved hierarchy exactly', async () => {
  await click('Expand: Screenshots');
  const originalKeys = [...container.querySelectorAll('[data-tree-key]')].map((node) =>
    node.getAttribute('data-tree-key')
  );
  const section = container.querySelector<HTMLElement>(
    '[data-tree-key="section:recommended-screenshots"]'
  )!;
  const catalog = container.querySelector<HTMLElement>('[data-context-menu-catalog]')!;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => catalog });
  const pointer = (target: EventTarget, type: string, x: number) =>
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: x,
          clientY: 60,
        }),
        { pointerId: 1, isPrimary: true }
      )
    );
  try {
    await act(async () => {
      pointer(section.querySelector('[data-context-menu-source]')!, 'pointerdown', 20);
      pointer(window, 'pointermove', 400);
      pointer(window, 'pointerup', 400);
    });
    expect(container.querySelector('[data-tree-key="section:recommended-screenshots"]')).toBeNull();
    expect(document.activeElement).toBe(catalog);
    expect(container.querySelector('[role="status"]')).toBeNull();
    await settleDebounce();
    const removedTree = update.mock.calls.at(-1)![0].layout;
    expect(JSON.stringify(removedTree)).not.toContain('recommended-screenshots');
    expect(catalog.querySelectorAll('[data-context-menu-source]').length).toBeGreaterThan(0);
    await click('Undo');
    expect(
      [...container.querySelectorAll('[data-tree-key]')].map((node) =>
        node.getAttribute('data-tree-key')
      )
    ).toEqual(originalKeys);
    expect(document.activeElement?.getAttribute('data-tree-key')).toBe(
      'section:recommended-screenshots'
    );
    await settleDebounce();
    expect(update.mock.calls.at(-1)![0].layout.nodes[0]).toMatchObject({
      id: 'recommended-screenshots',
      children: expect.any(Array),
    });
  } finally {
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
});

it('offers safe undo when restoring the recommended configuration over a customized tree', async () => {
  editorState = {
    ...editorState,
    contextMenu: {
      ...editorState.contextMenu,
      layout: {
        version: 2,
        nodes: [
          {
            type: 'section',
            id: 'custom-tools',
            title: 'Custom tools',
            enabled: true,
            children: [{ type: 'command', command: 'sniptale.gallery', enabled: true }],
          },
        ],
      },
    },
  };
  await renderEditor();
  await click('Expand: Custom tools');
  const customizedKeys = [...container.querySelectorAll('[data-tree-key]')].map((node) =>
    node.getAttribute('data-tree-key')
  );
  expect(customizedKeys).toEqual(['section:custom-tools', 'command:sniptale.gallery']);

  await click(translate('settings.appearance.contextMenuRestore', 'en'));
  expect(container.querySelector('[data-tree-key="section:custom-tools"]')).toBeNull();
  const status = container.querySelector('[role="status"]');
  const workspace = container.querySelector('.context-menu-workspace');
  expect(status).not.toBeNull();
  expect(
    Boolean(
      status &&
      workspace &&
      status.compareDocumentPosition(workspace) & Node.DOCUMENT_POSITION_FOLLOWING
    )
  ).toBe(true);
  await settleDebounce();
  expect(update.mock.calls.at(-1)?.[0].layout.nodes[0]).toMatchObject({
    type: 'section',
    id: 'recommended-screenshots',
  });

  await click('Undo');
  expect(container.querySelector('[role="status"]')).toBeNull();
  expect(
    [...container.querySelectorAll('[data-tree-key]')].map((node) =>
      node.getAttribute('data-tree-key')
    )
  ).toEqual(customizedKeys);
  await settleDebounce();
  expect(update.mock.calls.at(-1)?.[0].layout.nodes).toMatchObject([
    {
      type: 'section',
      id: 'custom-tools',
      title: 'Custom tools',
      enabled: true,
      children: [{ type: 'command', command: 'sniptale.gallery', enabled: true }],
    },
  ]);
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('en'));
