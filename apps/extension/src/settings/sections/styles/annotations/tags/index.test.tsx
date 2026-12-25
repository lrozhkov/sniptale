// @vitest-environment jsdom
import type { AnnotationTemplateTagState } from '@sniptale/runtime-contracts/highlighter/annotation-template-tags';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

const controller = vi.hoisted(() => {
  const state: AnnotationTemplateTagState = {
    activeFilterTagIds: [],
    schemaVersion: 1,
    tags: [{ id: 'review', label: 'Review' }],
  };
  return {
    actions: {
      create: vi.fn(async () => true),
      delete: vi.fn(async () => true),
      merge: vi.fn(async () => true),
      rename: vi.fn(async () => true),
      reset: vi.fn(async () => true),
    },
    error: false,
    isLoading: false,
    state,
    usage: new Map([['review', 3]]),
  };
});

vi.mock('./controller', () => ({ useAnnotationTemplateTagsController: () => controller }));
import { AnnotationTemplateTagsSettings } from '.';

it('uses the standard collection and creates and renames tags through its editor', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AnnotationTemplateTagsSettings />));
  expect(host.textContent).toContain('Используется: 3');
  expect(host.querySelector('[data-settings-collection-item="review"]')).not.toBeNull();
  expect(host.querySelector('h2')).toBeNull();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  const create = Array.from(host.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Создать тег')
  );
  await act(async () => create?.click());
  let input = host.querySelector<HTMLInputElement>('#annotation-template-tag-name');
  await act(async () => {
    setValue?.call(input, 'Training');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const submitCreate = host.querySelector<HTMLButtonElement>('button[type="submit"]');
  await act(async () => submitCreate?.click());
  expect(controller.actions.create).toHaveBeenCalledWith('Training');
  const edit = host.querySelector<HTMLButtonElement>('[aria-label="Редактировать"]');
  await act(async () => edit?.click());
  input = host.querySelector<HTMLInputElement>('#annotation-template-tag-name');
  await act(async () => {
    setValue?.call(input, 'Review 2');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const rename = Array.from(host.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Переименовать')
  );
  await act(async () => rename?.click());
  expect(controller.actions.rename).toHaveBeenCalledWith('review', 'Review 2');
  act(() => root.unmount());
  host.remove();
});

it('supports merge and confirmed deletion and renders loading, error, and empty states', async () => {
  controller.state.tags = [
    { id: 'review', label: 'Review' },
    { id: 'training', label: 'Training' },
  ];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<AnnotationTemplateTagsSettings />));

  const edit = host.querySelector<HTMLButtonElement>('[aria-label="Редактировать"]');
  await act(async () => edit?.click());
  const select = host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]');
  await act(async () => select?.click());
  const target = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (option) => option.textContent?.includes('Training')
  );
  await act(async () => target?.click());
  const merge = Array.from(host.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('Объединить')
  );
  await act(async () => merge?.click());
  expect(controller.actions.merge).toHaveBeenCalledWith('review', 'training');

  const remove = host.querySelector<HTMLButtonElement>('[aria-label="Удалить"]');
  await act(async () => remove?.click());
  const confirm = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')
  ).find((button) => button.textContent?.trim() === 'Удалить');
  await act(async () => confirm?.click());
  expect(controller.actions.delete).toHaveBeenCalledWith('review');

  controller.isLoading = true;
  await act(async () => root.render(<AnnotationTemplateTagsSettings />));
  expect(host.textContent).toContain('Загрузка');
  expect(host.textContent).not.toContain('Создать тег');
  controller.isLoading = false;
  controller.error = true;
  await act(async () => root.render(<AnnotationTemplateTagsSettings />));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Создать тег');
  controller.error = false;
  controller.state.tags = [];
  await act(async () => root.render(<AnnotationTemplateTagsSettings />));
  expect(host.textContent).toContain('Теги ещё не созданы');

  act(() => root.unmount());
  host.remove();
  controller.state.tags = [{ id: 'review', label: 'Review' }];
});

it('counts only custom tags against the remaining custom tag limit', async () => {
  controller.state.tags = [
    { id: 'sys-1', label: 'Sniptale', origin: 'system' as const },
    { id: 'sys-2', label: 'Paper', origin: 'system' as const },
    { id: 'sys-3', label: 'Neon', origin: 'system' as const },
    { id: 'sys-4', label: 'Editorial', origin: 'system' as const },
    { id: 'sys-5', label: 'Retro', origin: 'system' as const },
    { id: 'review', label: 'Review', origin: 'user' as const },
  ];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AnnotationTemplateTagsSettings />));
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toContain('1');
    expect(status?.textContent).toContain('32');
    expect(status?.textContent).not.toContain('37');
  } finally {
    act(() => root.unmount());
    host.remove();
    controller.state.tags = [{ id: 'review', label: 'Review' }];
  }
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
