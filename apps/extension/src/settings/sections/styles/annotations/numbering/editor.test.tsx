// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSystemStepBadgePresetCatalog } from '../../../../../features/highlighter/step-badge-presets/catalog';
import { StepBadgePresetEditor } from './editor';
import type { StepBadgePresetCatalogController } from './types';

vi.mock('../../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  translate: (key: string) => key,
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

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

function createController(editing = true): StepBadgePresetCatalogController {
  const presets = createSystemStepBadgePresetCatalog();
  return {
    actions: actions(),
    catalog: {
      catalogCustomized: false,
      defaultPresetId: presets[0]!.id,
      presets,
      systemCatalogRevision: 1,
    },
    editor: { isOpen: true, ...(editing ? { preset: presets[0]! } : {}) },
    error: false,
    isLoading: false,
    isSaving: false,
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('edits positioning, numbering, appearance, and saves a system preset in place', async () => {
  const controller = createController();
  await act(async () => root.render(<StepBadgePresetEditor controller={controller} />));
  expect(document.body.textContent).toContain('highlighter.stepBadgePresets.editor.editTitle');
  expect(document.querySelector('.sniptale-settings-drawer')).not.toBeNull();
  expect(document.body.textContent).toContain('content.stepBadge.autoTitle');
  expect(
    document.querySelector('[data-ui="shared.step-badge-preset-editor.inspector"]')
  ).not.toBeNull();
  expect(
    document.querySelector('[data-ui="shared.step-badge-preset-editor.preview-panel"]')
  ).not.toBeNull();
  expect(document.querySelectorAll('button[aria-pressed]').length).toBeGreaterThanOrEqual(9);
  const anchors = [
    ...document.querySelectorAll<HTMLButtonElement>('.grid.w-24 button[aria-pressed]'),
  ];
  await act(async () => anchors.at(-1)?.click());
  const offset = document.querySelector<HTMLButtonElement>(
    'button[title="content.stepBadge.offsetRight"]'
  );
  await act(async () => offset?.click());
  await act(async () => offset?.click());
  const appearanceSection = document.querySelector<HTMLButtonElement>(
    'button[aria-label="content.stepBadge.appearanceSection"]'
  );
  await act(async () => appearanceSection?.click());
  const customSize = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'content.stepBadge.sizeCustom'
  );
  await act(async () => customSize?.click());
  const name = document.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
  expect(name.value).toBe('highlighter.stepBadgePresets.system.classic');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      name,
      'Changed'
    );
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'common.actions.save'
  );
  await act(async () => save?.click());
  expect(controller.actions.save).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'system-classic', name: 'Changed' })
  );
});

it('starts and saves a named user preset from the current default', async () => {
  const controller = createController(false);
  await act(async () => root.render(<StepBadgePresetEditor controller={controller} />));
  expect(document.body.textContent).toContain('highlighter.stepBadgePresets.editor.newTitle');
  const name = document.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
  expect(name.value).toBe('');
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'common.actions.save'
  );
  expect(save?.disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(name, 'Mine');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => save?.click());
  expect(controller.actions.save).toHaveBeenCalledWith(
    expect.objectContaining({ id: '', name: 'Mine', origin: 'user' })
  );
});

it('protects unsaved drafts in the settings drawer when dismissing with Escape', async () => {
  const controller = createController(false);
  await act(async () => root.render(<StepBadgePresetEditor controller={controller} />));
  const name = document.querySelector<HTMLInputElement>('input[maxlength="64"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(name, 'Draft');
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  expect(controller.actions.closeEditor).not.toHaveBeenCalled();
});

it('wires onReset for customized system numbering presets', async () => {
  const controller = createController();
  controller.editor = {
    isOpen: true,
    preset: { ...controller.catalog!.presets[0]!, origin: 'system', customized: true },
  };
  await act(async () => root.render(<StepBadgePresetEditor controller={controller} />));
  const resetButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('highlighter.stepBadgePresets.reset')
  );
  expect(resetButton).toBeDefined();
  await act(async () => resetButton?.click());
  expect(controller.actions.reset).toHaveBeenCalledWith(controller.catalog!.presets[0]!.id);
  expect(controller.actions.closeEditor).toHaveBeenCalledOnce();
});
