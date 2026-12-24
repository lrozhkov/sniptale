// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../../../../features/editor/presets/preview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/editor/presets/preview')>()),
  renderEditorPresetPreview: () => null,
}));
vi.mock('../../../../../features/editor/presets/display', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/editor/presets/display')>()),
  getEditorPresetDisplayName: () => 'Pencil',
}));
const state = vi.hoisted(() => ({
  value: {
    selection: { owner: 'pencil', setOwner: vi.fn() },
    collection: { presets: [], defaultPresetId: '' },
    actions: {
      movePreset: vi.fn(),
      togglePreset: vi.fn(),
      makeDefault: vi.fn(),
      deletePreset: vi.fn(),
    },
  } as any,
}));
vi.mock('./controller', () => ({ useToolPresetsController: () => state.value }));
vi.mock('../surface-styles/view', () => ({
  SurfaceStylePresetsSettings: () => <div>surface-style-presets</div>,
}));
import { ToolPresetsSettings } from './view';
it('renders the tool catalog surface', () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  act(() => root.render(<ToolPresetsSettings />));
  expect(node.textContent).toContain('settings.editor.toolPresetsTitle');
  expect(node.textContent).not.toContain('surface-style-presets');
  act(() => root.unmount());
});

it('renders preset capabilities and forwards catalog actions', () => {
  state.value = {
    ...state.value,
    collection: {
      presets: [
        { id: 'system', enabled: true, isSystemDefault: true },
        { id: 'custom', enabled: false, isSystemDefault: false },
      ],
      defaultPresetId: 'system',
    },
  };
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  try {
    act(() => root.render(<ToolPresetsSettings />));
    expect(node.textContent).toContain('settings.editor.createInEditorHint');
    expect(node.textContent).toContain('settings.collection.builtInBadge');
    const handles = node.querySelectorAll<HTMLButtonElement>(
      '[aria-label="settings.collection.dragHandle"]'
    );
    const rows = node.querySelectorAll('[data-settings-collection-item]');
    act(() => {
      (node.querySelector('section > div button') as HTMLElement | null)?.click();
      handles[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    act(() => {
      handles[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    act(() => {
      handles[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    const systemDefaultButton = rows[0]?.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    );
    expect(systemDefaultButton?.getAttribute('aria-label')).toBe(
      'settings.collection.defaultBadge'
    );
    expect(systemDefaultButton?.getAttribute('aria-pressed')).toBe('true');
    expect(systemDefaultButton?.getAttribute('aria-disabled')).toBe('true');
    const customDefaultButton = rows[1]?.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    );
    expect(customDefaultButton?.getAttribute('aria-label')).toBe(
      'settings.collection.actions.setDefault'
    );
    expect(customDefaultButton?.getAttribute('aria-pressed')).toBe('false');
    expect(customDefaultButton?.disabled).toBe(true);
    act(() => {
      rows[1]
        ?.querySelector('button[aria-label="settings.collection.actions.enable"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      customDefaultButton?.click();
    });
    const customMenuTrigger = rows[1]?.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="menu"][aria-label="settings.collection.actions.menu"]'
    );
    expect(customMenuTrigger).not.toBeNull();
    expect(customMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(rows[1]?.querySelector('[role="menu"]')).toBeNull();
    act(() => {
      customMenuTrigger?.click();
    });
    const customMenu = rows[1]?.querySelector('[role="menu"]');
    expect(customMenuTrigger?.getAttribute('aria-expanded')).toBe('true');
    expect(customMenu).not.toBeNull();
    expect(customMenuTrigger?.getAttribute('aria-controls')).toBe(customMenu?.id);
    const deleteMenuItem = customMenu?.querySelector<HTMLButtonElement>(
      '[role="menuitem"][data-ui="settings.collection.delete"]'
    );
    expect(deleteMenuItem).not.toBeNull();
    expect(deleteMenuItem?.disabled).toBe(false);
    expect(deleteMenuItem?.textContent).toContain('settings.collection.actions.delete');
    act(() => {
      deleteMenuItem?.click();
    });
    expect(rows[1]?.querySelector('[role="menu"]')).toBeNull();
    expect(customMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(state.value.actions.movePreset).toHaveBeenCalledWith('custom', 'system');
    expect(state.value.actions.togglePreset).toHaveBeenCalledWith('custom', true);
    expect(state.value.actions.makeDefault).not.toHaveBeenCalledWith('custom');
    expect(state.value.actions.deletePreset).toHaveBeenCalledWith('custom');
  } finally {
    act(() => root.unmount());
    node.remove();
  }
});
