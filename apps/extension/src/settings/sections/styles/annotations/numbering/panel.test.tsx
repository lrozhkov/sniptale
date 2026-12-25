// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createSystemStepBadgePresetCatalog } from '../../../../../features/highlighter/step-badge-presets/catalog';
import { StepBadgePresetsPanel } from './panel';
import type { StepBadgePresetCatalogController } from './types';

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

function actions(): StepBadgePresetCatalogController['actions'] {
  return {
    add: vi.fn(),
    closeEditor: vi.fn(),
    delete: vi.fn(async () => undefined),
    edit: vi.fn(),
    moveBefore: vi.fn(),
    reset: vi.fn(async () => undefined),
    save: vi.fn(async () => undefined),
    setNewSessionEnabled: vi.fn(async () => undefined),
    setNewSessionTemplateSource: vi.fn(async () => undefined),
    setDefault: vi.fn(async () => undefined),
    toggle: vi.fn(async () => undefined),
  };
}

function controller(): StepBadgePresetCatalogController {
  return {
    actions: actions(),
    catalog: {
      catalogCustomized: false,
      defaultPresetId: 'system-classic',
      presets: createSystemStepBadgePresetCatalog(),
      systemCatalogRevision: 1,
    },
    editor: { isOpen: false },
    error: false,
    isLoading: false,
    isSaving: false,
  };
}

async function openRowMenu(row: HTMLElement | null) {
  const trigger = row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  expect(trigger).not.toBeNull();
  expect(trigger?.getAttribute('aria-label')).toBe('settings.collection.actions.menu');
  expect(trigger?.getAttribute('aria-expanded')).toBe('false');
  expect(row?.querySelector('[role="menu"]')).toBeNull();

  await act(async () => {
    trigger?.click();
  });

  expect(trigger?.getAttribute('aria-expanded')).toBe('true');
  const menu = row?.querySelector<HTMLElement>('[role="menu"]') ?? null;
  expect(menu).not.toBeNull();
  return { trigger: trigger!, menu: menu! };
}

it('renders catalog, loading, error, reset, and user delete states', async () => {
  const base = controller();
  const readyMarkup = renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />);
  expect(readyMarkup).toContain('settings.collection.defaultBadge');
  expect(readyMarkup).toContain('highlighter.stepBadgePresets.newSession.sectionTitle');
  expect(readyMarkup).not.toContain('<h2');
  expect(readyMarkup).not.toContain('highlighter.stepBadgePresets.description');
  const loadingMarkup = renderToStaticMarkup(
    <StepBadgePresetsPanel controller={{ ...base, isLoading: true }} />
  );
  expect(loadingMarkup).toContain('common.states.loading');
  expect(loadingMarkup).not.toContain('highlighter.stepBadgePresets.newSession.sectionTitle');
  expect(loadingMarkup).not.toContain('highlighter.stepBadgePresets.add');
  const errorMarkup = renderToStaticMarkup(
    <StepBadgePresetsPanel controller={{ ...base, catalog: null, error: true }} />
  );
  expect(errorMarkup).toContain('highlighter.stepBadgePresets.messages.loadError');
  expect(errorMarkup).not.toContain('highlighter.stepBadgePresets.newSession.sectionTitle');
  expect(errorMarkup).not.toContain('highlighter.stepBadgePresets.add');
  const system = { ...base.catalog!.presets[0]!, customized: true };
  const user = { ...base.catalog!.presets[1]!, id: 'user-1', origin: 'user' as const };
  base.catalog = { ...base.catalog!, presets: [system, user] };

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<StepBadgePresetsPanel controller={base} />));

    const systemRow = host.querySelector<HTMLElement>(
      `[data-settings-collection-item="${system.id}"]`
    );
    const userRow = host.querySelector<HTMLElement>('[data-settings-collection-item="user-1"]');
    expect(systemRow).not.toBeNull();
    expect(userRow).not.toBeNull();

    const userDefaultButton = userRow?.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    );
    expect(userDefaultButton?.getAttribute('aria-label')).toBe(
      'settings.collection.actions.setDefault'
    );
    expect(userDefaultButton?.getAttribute('aria-pressed')).toBe('false');

    expect(host.querySelector('[data-ui="settings.collection.reset"]')).toBeNull();
    expect(host.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();

    const { trigger: systemTrigger, menu: systemMenu } = await openRowMenu(systemRow);
    const resetItem = systemMenu.querySelector<HTMLButtonElement>(
      '[role="menuitem"][data-ui="settings.collection.reset"]'
    );
    expect(resetItem).not.toBeNull();
    expect(resetItem?.disabled).toBe(false);
    expect(resetItem?.textContent?.trim()).toBe('settings.collection.actions.reset');
    expect(systemMenu.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();
    await act(async () => resetItem?.click());
    expect(systemRow?.querySelector('[role="menu"]')).toBeNull();
    expect(systemTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(base.actions.reset).toHaveBeenCalledWith(system.id);

    const { trigger: userTrigger, menu: userMenu } = await openRowMenu(userRow);
    const deleteItem = userMenu.querySelector<HTMLButtonElement>(
      '[role="menuitem"][data-ui="settings.collection.delete"]'
    );
    expect(deleteItem).not.toBeNull();
    expect(deleteItem?.disabled).toBe(false);
    expect(deleteItem?.textContent?.trim()).toBe('settings.collection.actions.delete');
    expect(userMenu.querySelector('[data-ui="settings.collection.reset"]')).toBeNull();
    await act(async () => deleteItem?.click());
    expect(userRow?.querySelector('[role="menu"]')).toBeNull();
    expect(userTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('routes enabled row and add interactions through controller actions', async () => {
  const value = controller();
  const user = {
    ...value.catalog!.presets[1]!,
    id: 'user-interactive',
    name: 'Interactive',
    origin: 'user' as const,
  };
  value.catalog = { ...value.catalog!, presets: [...value.catalog!.presets, user] };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<StepBadgePresetsPanel controller={value} />));
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')];
  const addButton = buttons.find((button) =>
    button.textContent?.includes('highlighter.stepBadgePresets.add')
  );
  const newSessionGroup = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find(
    (group) => {
      const labelledBy = group.getAttribute('aria-labelledby');
      return (
        (labelledBy ? host.querySelector(`#${CSS.escape(labelledBy)}`)?.textContent : null) ===
        'highlighter.stepBadgePresets.newSession.enabledLabel'
      );
    }
  );
  const newSessionButton = newSessionGroup?.querySelector<HTMLButtonElement>(
    '[role="radio"][aria-label="shared.ui.stateChoice.on"]'
  );
  const userRow = host.querySelector<HTMLElement>(
    '[data-settings-collection-item="user-interactive"]'
  );
  const editButton = userRow?.querySelector<HTMLButtonElement>(
    '[aria-label="settings.collection.actions.edit"]'
  );
  const toggleButton = userRow?.querySelector<HTMLButtonElement>(
    '[aria-label="settings.collection.actions.disable"]'
  );
  expect(userRow?.querySelector('[data-ui="settings.collection.delete"]')).toBeNull();
  await act(async () => {
    addButton?.click();
    newSessionButton?.click();
    editButton?.click();
    toggleButton?.click();
  });
  const { trigger: userMenuTrigger, menu: userMenu } = await openRowMenu(userRow);
  const deleteItem = userMenu.querySelector<HTMLButtonElement>(
    '[role="menuitem"][data-ui="settings.collection.delete"]'
  );
  expect(deleteItem).not.toBeNull();
  expect(deleteItem?.disabled).toBe(false);
  expect(deleteItem?.textContent?.trim()).toBe('settings.collection.actions.delete');
  await act(async () => {
    deleteItem?.click();
  });
  expect(userRow?.querySelector('[role="menu"]')).toBeNull();
  expect(userMenuTrigger.getAttribute('aria-expanded')).toBe('false');
  expect(value.actions.delete).not.toHaveBeenCalled();
  const confirmDelete = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
  ].find((button) => button.textContent?.trim() === 'common.actions.delete');
  await act(async () => {
    confirmDelete?.click();
  });
  expect(value.actions.add).toHaveBeenCalled();
  expect(value.actions.setNewSessionEnabled).toHaveBeenCalledWith(true);
  expect(value.actions.edit).toHaveBeenCalled();
  expect(value.actions.toggle).toHaveBeenCalled();
  expect(value.actions.delete).toHaveBeenCalledWith(user);
  await act(async () => root.unmount());
  host.remove();
});
