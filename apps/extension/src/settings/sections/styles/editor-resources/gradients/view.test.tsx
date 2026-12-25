// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';

const resources = vi.hoisted(() => ({
  value: {
    status: 'ready' as 'loading' | 'ready' | 'error',
    reload: vi.fn(),
    presets: [
      {
        customized: true,
        enabled: true,
        favorite: false,
        gradient: {
          angle: 135,
          interpolation: 'oklab',
          repeat: { enabled: false, span: 1 },
          stops: [
            { color: '#ffffffff', id: 'a', midpoint: 0.5, position: 0 },
            { color: '#000000ff', id: 'b', midpoint: 0.5, position: 1 },
          ],
          type: 'linear',
        },
        id: 'system-sunset',
        isDefault: true,
        name: 'Закат',
        order: 0,
        origin: 'system',
      },
      {
        customized: false,
        enabled: false,
        favorite: false,
        gradient: {
          angle: 135,
          interpolation: 'oklab',
          repeat: { enabled: false, span: 1 },
          stops: [
            { color: '#ffffffff', id: 'a', midpoint: 0.5, position: 0 },
            { color: '#000000ff', id: 'b', midpoint: 0.5, position: 1 },
          ],
          type: 'linear',
        },
        id: 'user-gradient',
        isDefault: false,
        name: 'Пользовательский',
        order: 1,
        origin: 'user',
      },
      {
        customized: false,
        enabled: true,
        favorite: false,
        gradient: {
          angle: 135,
          interpolation: 'oklab',
          repeat: { enabled: false, span: 1 },
          stops: [
            { color: '#ffffffff', id: 'c', midpoint: 0.5, position: 0 },
            { color: '#000000ff', id: 'd', midpoint: 0.5, position: 1 },
          ],
          type: 'linear',
        },
        id: 'user-enabled',
        isDefault: false,
        name: 'Включённый',
        order: 2,
        origin: 'user',
      },
    ],
    actions: {
      onDelete: vi.fn(),
      onEdit: vi.fn(),
      onReorder: vi.fn(),
      onResetPreset: vi.fn(),
      onSave: vi.fn(),
      onSetDefault: vi.fn(),
      onToggleEnabled: vi.fn(),
    },
  } as any,
}));

vi.mock('../../../../../composition/gradient-preset-resources/use-gradient-preset-catalog', () => ({
  useGradientPresetCatalog: () => resources.value,
}));
vi.mock('./editor', () => ({
  GradientPresetEditor: (props: {
    onClose(): void;
    onSave(name: string, gradient: unknown): void;
    open: boolean;
    preset: { gradient: unknown; id: string } | null;
  }) =>
    props.open ? (
      <div data-editor={props.preset?.id ?? 'new'}>
        <button data-editor-close type="button" onClick={props.onClose} />
        <button
          data-editor-save
          type="button"
          onClick={() =>
            props.onSave(
              'Saved',
              props.preset?.gradient ?? {
                angle: 90,
                interpolation: 'oklab',
                repeat: { enabled: false, span: 1 },
                stops: [],
                type: 'linear',
              }
            )
          }
        />
      </div>
    ) : null,
}));

import { GradientPresetsSettings } from './view';

beforeEach(() => vi.clearAllMocks());

it('renders managed markers and routes table actions through the catalog owner', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  act(() => root.render(<GradientPresetsSettings />));
  expect(node.textContent).not.toContain('Шаблоны градиентов');
  expect(node.textContent).not.toContain('Многоразовые шаблоны градиентов');
  expect(node.textContent).toContain('Предустановленный');
  expect(node.textContent).toContain('По умолчанию');
  expect(node.textContent).toContain('Изменён');
  const userRow = node.querySelector('[data-settings-collection-item="user-gradient"]')!;
  act(() =>
    userRow
      .querySelector<HTMLButtonElement>('[aria-label="Включить"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  );
  expect(resources.value.actions.onToggleEnabled).toHaveBeenCalledWith('user-gradient');
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="system-sunset"] [aria-label="Редактировать"]'
      )
      ?.click()
  );
  expect(node.querySelector('[data-editor="system-sunset"]')).not.toBeNull();
  act(() => node.querySelector<HTMLButtonElement>('[data-editor-save]')?.click());
  expect(resources.value.actions.onEdit).toHaveBeenCalledWith(
    'system-sunset',
    'Saved',
    expect.any(Object)
  );
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="system-sunset"] [aria-label="Действия"]'
      )
      ?.click()
  );
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="system-sunset"] [data-ui="settings.collection.reset"]'
      )
      ?.click()
  );
  expect(resources.value.actions.onResetPreset).toHaveBeenCalledWith('system-sunset');
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="user-enabled"] [aria-label="Сделать по умолчанию"]'
      )
      ?.click()
  );
  expect(resources.value.actions.onSetDefault).toHaveBeenCalledWith('user-enabled');
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="user-gradient"] [aria-label="Действия"]'
      )
      ?.click()
  );
  act(() =>
    node
      .querySelector<HTMLButtonElement>(
        '[data-settings-collection-item="user-gradient"] [data-ui="settings.collection.delete"]'
      )
      ?.click()
  );
  expect(resources.value.actions.onDelete).not.toHaveBeenCalled();
  const confirmDelete = [
    ...node.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
  ].find((button) => button.textContent?.trim() === 'Удалить');
  expect(confirmDelete).toBeDefined();
  await act(async () => confirmDelete?.click());
  expect(resources.value.actions.onDelete).toHaveBeenCalledWith('user-gradient');
  const handle = node.querySelector<HTMLButtonElement>(
    '[data-settings-collection-item="user-enabled"] [aria-label="Изменить позицию"]'
  );
  act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
  act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })));
  act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
  expect(resources.value.actions.onReorder).toHaveBeenCalledOnce();
  act(() => node.querySelector<HTMLButtonElement>('[data-editor-close]')?.click());
  act(() =>
    [...node.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Добавить градиент'))
      ?.click()
  );
  expect(node.querySelector('[data-editor="new"]')).not.toBeNull();
  act(() => node.querySelector<HTMLButtonElement>('[data-editor-save]')?.click());
  expect(resources.value.actions.onSave).toHaveBeenCalledWith('Saved', expect.any(Object));
  act(() => root.unmount());
});

it('renders empty and error states with retry from explicit catalog status', () => {
  const originalPresets = resources.value.presets;
  resources.value.presets = [];
  resources.value.status = 'ready';
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    act(() => root.render(<GradientPresetsSettings />));
    expect(node.querySelector('[data-testid="settings-card-loading"]')).toBeNull();
    resources.value.status = 'error';
    act(() => root.render(<GradientPresetsSettings />));
    expect(node.querySelector('[role="alert"]')).not.toBeNull();
    const retry = [...node.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Повторить')
    );
    expect(retry).toBeDefined();
    act(() => retry?.click());
    expect(resources.value.reload).toHaveBeenCalledOnce();
  } finally {
    resources.value.presets = originalPresets;
    resources.value.status = 'ready';
    act(() => root.unmount());
  }
});

it('ignores stale reorder intent when the moved preset disappears before commit', () => {
  const originalPresets = resources.value.presets;
  const node = document.createElement('div');
  const root = createRoot(node);
  try {
    act(() => root.render(<GradientPresetsSettings />));
    const handle = node.querySelector<HTMLButtonElement>(
      '[data-settings-collection-item="user-enabled"] [aria-label="Изменить позицию"]'
    );
    act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    act(() =>
      handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    );
    resources.value.presets = originalPresets.slice(0, 2);
    act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(resources.value.actions.onReorder).not.toHaveBeenCalled();
  } finally {
    resources.value.presets = originalPresets;
    act(() => root.unmount());
  }
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
