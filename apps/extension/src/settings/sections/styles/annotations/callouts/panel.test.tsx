// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { createSystemCalloutPresetCatalog } from '../../../../../features/highlighter/callout-presets/catalog';
import { CalloutPresetsPanel } from './panel';
import type { CalloutPresetCatalogController } from './types';

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

function createController(): CalloutPresetCatalogController {
  return {
    catalog: {
      catalogCustomized: false,
      defaultPresetId: 'system-callout-bubble',
      presets: createSystemCalloutPresetCatalog(),
      systemCatalogRevision: 1,
    },
    editor: { isOpen: false },
    error: false,
    isLoading: false,
    isSaving: false,
    actions: {
      add: vi.fn(),
      closeEditor: vi.fn(),
      delete: vi.fn(),
      edit: vi.fn(),
      moveBefore: vi.fn(),
      reset: vi.fn(),
      save: vi.fn(),
      setNewSessionEnabled: vi.fn(),
      setNewSessionTemplateSource: vi.fn(),
      setDefault: vi.fn(),
      toggle: vi.fn(),
    },
  };
}

describe('CalloutPresetsPanel', () => {
  it('renders all fifteen system previews, default state, and catalog controls', () => {
    const markup = renderToStaticMarkup(<CalloutPresetsPanel controller={createController()} />);
    const document = new DOMParser().parseFromString(markup, 'text/html');
    expect(document.body.textContent?.match(/highlighter\.calloutPresets\.system\./g)).toHaveLength(
      15
    );
    expect(document.querySelector('h2')).toBeNull();
    expect(document.querySelectorAll('.sniptale-settings-preview')).toHaveLength(15);
    expect(markup).toContain('settings.collection.defaultBadge');
    expect(markup).toContain('settings.collection.builtInBadge');
    expect(markup).toContain('highlighter.calloutPresets.add');
    expect(markup).toContain('highlighter.calloutPresets.newSession.sectionTitle');
    expect(markup).not.toContain('highlighter.calloutPresets.description');
  });

  it('renders loading and error states without a catalog', () => {
    const loadingMarkup = renderToStaticMarkup(
      <CalloutPresetsPanel controller={{ ...createController(), isLoading: true }} />
    );
    expect(loadingMarkup).toContain('common.states.loading');
    expect(loadingMarkup).not.toContain('highlighter.calloutPresets.newSession.sectionTitle');
    expect(loadingMarkup).not.toContain('highlighter.calloutPresets.add');
    const errorMarkup = renderToStaticMarkup(
      <CalloutPresetsPanel controller={{ ...createController(), catalog: null, error: true }} />
    );
    expect(errorMarkup).toContain('highlighter.calloutPresets.messages.loadError');
    expect(errorMarkup).not.toContain('highlighter.calloutPresets.newSession.sectionTitle');
    expect(errorMarkup).not.toContain('highlighter.calloutPresets.add');
  });

  it('renders reset and delete actions for customized system and user presets', async () => {
    const controller = createController();
    const system = { ...controller.catalog!.presets[0]!, customized: true };
    const user = {
      ...controller.catalog!.presets[1]!,
      id: 'user-one',
      name: 'User preset',
      origin: 'user' as const,
      systemPresetKey: undefined,
    };
    controller.catalog = { ...controller.catalog!, presets: [system, user] };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<CalloutPresetsPanel controller={controller} />));

      const systemRow = container.querySelector<HTMLElement>(
        `[data-settings-collection-item="${system.id}"]`
      );
      const userRow = container.querySelector<HTMLElement>(
        '[data-settings-collection-item="user-one"]'
      );
      expect(systemRow).not.toBeNull();
      expect(userRow).not.toBeNull();

      const systemDefaultButton = systemRow?.querySelector<HTMLButtonElement>(
        '[data-collection-direct-action="set-default"]'
      );
      expect(systemDefaultButton?.getAttribute('aria-label')).toBe(
        'settings.collection.defaultBadge'
      );
      expect(systemDefaultButton?.getAttribute('aria-pressed')).toBe('true');
      expect(systemDefaultButton?.getAttribute('aria-disabled')).toBe('true');
      await act(async () => systemDefaultButton?.click());
      expect(controller.actions.setDefault).not.toHaveBeenCalled();

      const userDefaultButton = userRow?.querySelector<HTMLButtonElement>(
        '[data-collection-direct-action="set-default"]'
      );
      expect(userDefaultButton?.getAttribute('aria-label')).toBe(
        'settings.collection.actions.setDefault'
      );
      expect(userDefaultButton?.getAttribute('aria-pressed')).toBe('false');
      await act(async () => userDefaultButton?.click());
      expect(controller.actions.setDefault).toHaveBeenCalledWith('user-one');

      expect(container.querySelector('[role="menu"]')).toBeNull();
      expect(container.querySelector('[data-ui="settings.collection.reset"]')).toBeNull();
      expect(container.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();

      const systemMenuTrigger = systemRow?.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"]'
      );
      expect(systemMenuTrigger?.getAttribute('aria-label')).toBe(
        'settings.collection.actions.menu'
      );
      expect(systemMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
      await act(async () => systemMenuTrigger?.click());
      expect(systemMenuTrigger?.getAttribute('aria-expanded')).toBe('true');
      const systemMenu = systemRow?.querySelector<HTMLElement>('[role="menu"]');
      expect(systemMenu).not.toBeNull();
      const resetItem = systemMenu?.querySelector<HTMLButtonElement>(
        '[role="menuitem"][data-ui="settings.collection.reset"]'
      );
      expect(resetItem).not.toBeNull();
      expect(resetItem?.disabled).toBe(false);
      expect(resetItem?.textContent?.trim()).toBe('settings.collection.actions.reset');
      expect(systemMenu?.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();
      await act(async () => resetItem?.click());
      expect(systemRow?.querySelector('[role="menu"]')).toBeNull();
      expect(systemMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
      expect(controller.actions.reset).toHaveBeenCalledWith(system.id);

      const userMenuTrigger = userRow?.querySelector<HTMLButtonElement>(
        'button[aria-haspopup="menu"]'
      );
      expect(userMenuTrigger?.getAttribute('aria-label')).toBe('settings.collection.actions.menu');
      expect(userMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
      await act(async () => userMenuTrigger?.click());
      expect(userMenuTrigger?.getAttribute('aria-expanded')).toBe('true');
      const userMenu = userRow?.querySelector<HTMLElement>('[role="menu"]');
      expect(userMenu).not.toBeNull();
      const deleteItem = userMenu?.querySelector<HTMLButtonElement>(
        '[role="menuitem"][data-ui="settings.collection.delete"]'
      );
      expect(deleteItem).not.toBeNull();
      expect(deleteItem?.disabled).toBe(false);
      expect(deleteItem?.textContent?.trim()).toBe('settings.collection.actions.delete');
      expect(userMenu?.querySelector('[data-ui="settings.collection.reset"]')).toBeNull();
      await act(async () => deleteItem?.click());
      expect(userRow?.querySelector('[role="menu"]')).toBeNull();
      expect(userMenuTrigger?.getAttribute('aria-expanded')).toBe('false');
      expect(controller.actions.delete).not.toHaveBeenCalled();

      const confirmDelete = [
        ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
      ].find((button) => button.textContent?.trim() === 'common.actions.delete');
      await act(async () => confirmDelete?.click());
      expect(controller.actions.delete).toHaveBeenCalledWith(user);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('routes row and add interactions through the controller actions', async () => {
    const controller = createController();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(<CalloutPresetsPanel controller={controller} />));
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
    const addButton = buttons.find((button) =>
      button.textContent?.includes('highlighter.calloutPresets.add')
    );
    const editButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="settings.collection.actions.edit"]'
    );
    const newSessionGroup = [
      ...container.querySelectorAll<HTMLElement>('[role="radiogroup"]'),
    ].find((group) => {
      const labelledBy = group.getAttribute('aria-labelledby');
      return (
        (labelledBy ? container.querySelector(`#${CSS.escape(labelledBy)}`)?.textContent : null) ===
        'highlighter.calloutPresets.newSession.enabledLabel'
      );
    });
    const newSessionButton = newSessionGroup?.querySelector<HTMLButtonElement>(
      '[role="radio"][aria-label="shared.ui.stateChoice.on"]'
    );
    await act(async () => {
      addButton?.click();
      editButton?.click();
      newSessionButton?.click();
    });
    expect(controller.actions.add).toHaveBeenCalled();
    expect(controller.actions.edit).toHaveBeenCalled();
    expect(controller.actions.setNewSessionEnabled).toHaveBeenCalledWith(true);
    await act(async () => root.unmount());
    container.remove();
  });
});
