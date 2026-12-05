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

it('renders catalog, loading, error, reset, and user delete states', () => {
  const base = controller();
  expect(renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />)).toContain(
    'settings.collection.defaultBadge'
  );
  expect(renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />)).toContain(
    'highlighter.stepBadgePresets.newSession.sectionTitle'
  );
  expect(renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />)).not.toContain(
    'highlighter.stepBadgePresets.description'
  );
  expect(
    renderToStaticMarkup(<StepBadgePresetsPanel controller={{ ...base, isLoading: true }} />)
  ).toContain('common.states.loading');
  expect(
    renderToStaticMarkup(
      <StepBadgePresetsPanel controller={{ ...base, catalog: null, error: true }} />
    )
  ).toContain('highlighter.stepBadgePresets.messages.loadError');
  const system = { ...base.catalog!.presets[0]!, customized: true };
  const user = { ...base.catalog!.presets[1]!, id: 'user-1', origin: 'user' as const };
  base.catalog = { ...base.catalog!, presets: [system, user] };
  expect(renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />)).toContain(
    'settings.collection.actions.reset'
  );
  expect(renderToStaticMarkup(<StepBadgePresetsPanel controller={base} />)).toContain(
    'settings.collection.actions.delete'
  );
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
  const deleteButton = userRow?.querySelector<HTMLButtonElement>(
    '[aria-label="settings.collection.actions.delete"]'
  );
  await act(async () => {
    addButton?.click();
    newSessionButton?.click();
    editButton?.click();
    toggleButton?.click();
    deleteButton?.click();
  });
  expect(value.actions.add).toHaveBeenCalled();
  expect(value.actions.setNewSessionEnabled).toHaveBeenCalledWith(true);
  expect(value.actions.edit).toHaveBeenCalled();
  expect(value.actions.toggle).toHaveBeenCalled();
  expect(value.actions.delete).toHaveBeenCalledWith(user);
  await act(async () => root.unmount());
  host.remove();
});
