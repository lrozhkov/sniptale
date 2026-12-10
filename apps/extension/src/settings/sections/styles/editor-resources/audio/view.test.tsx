// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';
import type { useAudioPresets } from '../../../../../composition/audio-preset-resources/use-audio-presets';
import { listBuiltInAudioPresets } from '../../../../../features/video/audio/effects/presets';
import { parseAudioPresetCatalog } from '../../../../../composition/persistence/audio-presets/catalog';
import { translate } from '../../../../../platform/i18n';

type Resources = Pick<
  ReturnType<typeof useAudioPresets>,
  | 'records'
  | 'catalog'
  | 'busy'
  | 'canWrite'
  | 'error'
  | 'rename'
  | 'remove'
  | 'setDefault'
  | 'toggle'
  | 'reset'
  | 'exportPreset'
  | 'reload'
  | 'importFile'
>;
let state: Resources;
vi.mock('../../../../../composition/audio-preset-resources/use-audio-presets', () => ({
  useAudioPresets: () => state,
}));
import { AudioPresetsSettings } from './view';
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  const preset = listBuiltInAudioPresets()[0]!.preset;
  state = {
    records: [
      {
        id: 'builtin:speech',
        name: 'Speech',
        preset,
        isUser: false,
        unavailable: false,
        enabled: true,
        isDefault: true,
      },
      {
        id: 'user-a',
        name: 'Custom',
        preset,
        isUser: true,
        unavailable: false,
        enabled: true,
        isDefault: false,
      },
    ],
    catalog: parseAudioPresetCatalog(undefined),
    busy: false,
    canWrite: true,
    error: null,
    rename: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    setDefault: vi.fn(async () => true),
    toggle: vi.fn(async () => true),
    reset: vi.fn(async () => true),
    exportPreset: vi.fn(),
    reload: vi.fn(async () => {}),
    importFile: vi.fn(async () => true),
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});
it('protects the default preset from disabling and allows source-only export', () => {
  act(() => root.render(<AudioPresetsSettings />));
  const builtin = host.querySelector('[data-settings-collection-item="builtin:speech"]')!;
  expect(builtin.querySelector<HTMLButtonElement>('[aria-label="Выключить"]')?.disabled).toBe(true);
  act(() => builtin.querySelector<HTMLButtonElement>('[aria-label="Скачать пресет"]')?.click());
  expect(state.exportPreset).toHaveBeenCalledWith('builtin:speech');
  expect(state.toggle).not.toHaveBeenCalled();
});
it('keeps readable builtins during catalogue load failure and restricts only catalogue mutations', () => {
  state = { ...state, canWrite: false, catalog: null, error: 'load' };
  act(() => root.render(<AudioPresetsSettings />));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).toContain('Speech');
  const user = host.querySelector('[data-settings-collection-item="user-a"]')!;
  expect(user.querySelector<HTMLButtonElement>('[aria-label="Редактировать"]')?.disabled).toBe(
    true
  );
  expect(user.querySelector<HTMLButtonElement>('[aria-label="Выключить"]')?.disabled).toBe(true);
  const download = user.querySelector<HTMLButtonElement>('[aria-label="Скачать пресет"]')!;
  expect(download.disabled).toBe(false);
  act(() => download.click());
  expect(state.exportPreset).toHaveBeenCalledWith('user-a');
});
it('submits an opened rename through its original catalogue basis after an external update', async () => {
  act(() => root.render(<AudioPresetsSettings />));
  const original = state.rename;
  act(() =>
    host
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="user-a"] [aria-label="Редактировать"]'
      )!
      .click()
  );
  const replacement = vi.fn(async () => true);
  state = { ...state, rename: replacement };
  act(() => root.render(<AudioPresetsSettings />));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Сохранить пресет"]')!.click()
  );
  expect(original).toHaveBeenCalledWith('user-a', 'Custom');
  expect(replacement).not.toHaveBeenCalled();
});

it('handles inline rename keyboard shortcuts and ignores IME composition', async () => {
  act(() => root.render(<AudioPresetsSettings />));
  const userSelector = '[data-settings-collection-item="user-a"]';
  const editButton = host.querySelector<HTMLButtonElement>(
    `${userSelector} [aria-label="Редактировать"]`
  );
  expect(editButton).not.toBeNull();
  act(() => editButton?.click());

  const nameInput = host.querySelector<HTMLInputElement>(`${userSelector} input`);
  expect(nameInput).not.toBeNull();
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    valueSetter?.call(nameInput, 'Warm Voice');
    nameInput?.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await act(async () => {
    nameInput?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    );
  });
  expect(state.rename).not.toHaveBeenCalled();

  await act(async () => {
    nameInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(state.rename).toHaveBeenCalledWith('user-a', 'Warm Voice');
  expect(host.querySelector(`${userSelector} input`)).toBeNull();

  act(() =>
    host.querySelector<HTMLButtonElement>(`${userSelector} [aria-label="Редактировать"]`)?.click()
  );
  const reopenedInput = host.querySelector<HTMLInputElement>(`${userSelector} input`);
  expect(reopenedInput).not.toBeNull();
  act(() => {
    reopenedInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(host.querySelector(`${userSelector} input`)).toBeNull();
});

it('confirms deletion of a user preset through the modal dialog', async () => {
  act(() => root.render(<AudioPresetsSettings />));
  const deleteLabel = translate('common.actions.delete');
  const cancelLabel = translate('common.actions.cancel');
  const itemDeleteButton = host.querySelector<HTMLButtonElement>(
    `[data-settings-collection-item="user-a"] [aria-label="${deleteLabel}"]`
  );
  expect(itemDeleteButton).not.toBeNull();

  act(() => itemDeleteButton?.click());
  const dialogSelector = '[role="alertdialog"], [role="dialog"]';
  const dialog = document.body.querySelector(dialogSelector);
  expect(dialog).not.toBeNull();
  expect(dialog?.textContent).toContain('Custom');

  const dialogButtons = Array.from(dialog?.querySelectorAll('button') ?? []);
  const cancelButton = dialogButtons.find((button) => button.textContent?.trim() === cancelLabel);
  act(() => cancelButton?.click());
  expect(state.remove).not.toHaveBeenCalled();
  expect(document.body.querySelector(dialogSelector)).toBeNull();

  act(() => itemDeleteButton?.click());
  const reopenedDialog = document.body.querySelector(dialogSelector);
  const confirmButton = Array.from(reopenedDialog?.querySelectorAll('button') ?? []).find(
    (button) => button.textContent?.trim() === deleteLabel
  );
  await act(async () => confirmButton?.click());
  expect(state.remove).toHaveBeenCalledWith('user-a');
  expect(document.body.querySelector(dialogSelector)).toBeNull();
});

it('renders write error, empty load error with retry, and loading states', () => {
  state = { ...state, error: 'write' };
  act(() => root.render(<AudioPresetsSettings />));
  const writeAlert = host.querySelector('[role="alert"]');
  expect(writeAlert?.textContent).toContain(translate('audioProcessing.presets.writeFailed'));

  state = { ...state, records: [], catalog: null, error: 'load' };
  act(() => root.render(<AudioPresetsSettings />));
  const retryLabel = translate('audioProcessing.presets.retry');
  const retryButton = Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === retryLabel
  );
  expect(retryButton).not.toBeNull();
  act(() => retryButton?.click());
  expect(state.reload).toHaveBeenCalledOnce();

  state = { ...state, records: [], catalog: null, error: null };
  act(() => root.render(<AudioPresetsSettings />));
  expect(host.querySelector('[data-settings-collection-item]')).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('opens the hidden file input from the import action and forwards selected files', async () => {
  act(() => root.render(<AudioPresetsSettings />));
  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]');
  expect(fileInput).not.toBeNull();
  const clickSpy = vi.spyOn(fileInput!, 'click');

  const importLabel = translate('audioProcessing.presets.import');
  const importButton = Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === importLabel
  );
  expect(importButton).not.toBeNull();
  act(() => importButton?.click());
  expect(clickSpy).toHaveBeenCalledOnce();

  const file = new File(['{}'], 'preset.json', { type: 'application/json' });
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  await act(async () => {
    fileInput?.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(state.importFile).toHaveBeenCalledWith(file);
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
