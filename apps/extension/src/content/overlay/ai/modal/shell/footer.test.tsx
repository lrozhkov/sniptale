// @vitest-environment jsdom

import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../../test-support/translations.test-support';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));

const { openAIModalSettingsMock, modelSelectorMock } = vi.hoisted(() => ({
  openAIModalSettingsMock: vi.fn(),
  modelSelectorMock: vi.fn(),
}));

vi.mock('./settings-navigation', () => ({
  openAIModalSettings: openAIModalSettingsMock,
}));
vi.mock('../../../../../features/ai/model-selector', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../features/ai/model-selector')>()),
  AIModelSelector: (props: {
    selectedModelId: string | null;
    searchAction?: { label: string; onClick: React.MouseEventHandler<HTMLButtonElement> };
  }) => {
    modelSelectorMock(props);
    return (
      <>
        <button type="button" data-ui="ai-model-selector.trigger">
          {props.selectedModelId ?? 'unset'}
        </button>
        {props.searchAction ? (
          <button
            type="button"
            aria-label={props.searchAction.label}
            onClick={props.searchAction.onClick}
          />
        ) : null}
      </>
    );
  },
}));
vi.mock('@sniptale/ui/product-modal/actions', () => ({
  ProductActionButton: ({
    children,
    ...props
  }: PropsWithChildren<React.ComponentProps<'button'>>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));
vi.mock('@sniptale/ui/product-modal', () => ({
  ProductModalFooter: ({ children }: PropsWithChildren) => <footer>{children}</footer>,
}));

import type { AIModel } from '../../../../../contracts/settings';
import { AIModalFooter } from './footer';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  openAIModalSettingsMock.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function renderFooter(
  models: AIModel[] = [
    {
      displayName: 'Model',
      id: 'model-1',
      modelCode: 'model',
      providerId: 'provider-1',
      systemPrompt: '',
    },
  ],
  overrides: { isLoading?: boolean; onCancelLoading?: () => void; totalTokens?: number } = {}
) {
  await act(async () => {
    root.render(
      <AIModalFooter
        availableModels={models}
        modelSelection={{
          configuration: {
            scenario: 'page-extract',
            globalSystemPrompt: '',
            models,
            providers: [],
            remembered: null,
            resolution: {
              status: models.length ? 'initial' : 'empty',
              modelId: models.length ? 'model-1' : null,
              previousSelection: null,
              reason: null,
            },
          },
          modelId: null,
          configurationFailed: false,
          selectionPending: false,
          selectionFailed: false,
          selectionUnavailable: false,
          unavailableModelName: null,
          chooseModel: vi.fn(),
          prepareModelSelection: vi.fn(),
          retryConfiguration: vi.fn(),
        }}
        disabledSubmit={models.length === 0}
        hasSelectedData
        isLoading={overrides.isLoading ?? false}
        onClose={vi.fn()}
        onSelectModel={vi.fn()}
        onSubmit={vi.fn()}
        providers={[]}
        selectedData={JSON.stringify({
          i: 'update',
          f: [{ id: 'field-1', n: 'Name', c: 'Old', new: '' }],
          t: [],
        })}
        selectedModelId={models.length ? 'model-1' : null}
        totalTokens={overrides.totalTokens ?? 12}
        {...(overrides.onCancelLoading === undefined
          ? {}
          : { onCancelLoading: overrides.onCancelLoading })}
      />
    );
  });
}

it('renders the submit action after Cancel and opens model settings from the model search action', async () => {
  await renderFooter();

  const footerButtons = Array.from(
    container.querySelectorAll('.sniptale-ai-modal-footer-actions > button')
  );
  expect(footerButtons.map((button) => button.textContent)).toEqual(['Отмена', 'Отправить запрос']);
  const action = modelSelectorMock.mock.calls.at(-1)?.[0].searchAction;
  expect(action.label).toBe('Открыть настройки подключений и моделей');
  act(() => action.onClick({ nativeEvent: new MouseEvent('click') }));

  expect(openAIModalSettingsMock).toHaveBeenCalledWith(
    { section: 'ai-connections' },
    expect.any(Event)
  );
});

it('disables the footer submit action when submission preconditions are not met', async () => {
  await renderFooter([]);
  expect(
    Array.from(
      container.querySelectorAll<HTMLButtonElement>('.sniptale-ai-modal-footer-actions > button')
    ).find((button) => button.textContent === 'Отправить запрос')?.disabled
  ).toBe(true);
});

it('shows an explicit blocking reason when no model is configured', async () => {
  await renderFooter([]);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Сначала настройте хотя бы одну AI-модель'
  );
});

it('keeps the data disclosure in the submit hint instead of a visible footer row', async () => {
  await renderFooter();
  const submit = Array.from(
    container.querySelectorAll<HTMLButtonElement>('.sniptale-ai-modal-footer-actions > button')
  ).find((button) => button.textContent === 'Отправить запрос');

  expect(container.querySelector('[data-ui="ai-modal.disclosure"]')).toBeNull();
  expect(submit?.title).toContain('настроенный AI-провайдер');
  expect(submit?.title).toContain('промпт и выбранные данные страницы');
  expect(submit?.title).toContain('только метаданные запроса');
});

it('keeps the footer mounted during loading and routes Stop to onCancelLoading', async () => {
  const onCancelLoading = vi.fn();
  await renderFooter(undefined, { isLoading: true, onCancelLoading });

  const stopButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.ai-drawer.stop"]'
  );
  expect(stopButton).not.toBeNull();
  expect(stopButton?.textContent).toContain('Отменить ожидание');
  expect(stopButton?.disabled).toBe(false);

  act(() => stopButton?.click());
  expect(onCancelLoading).toHaveBeenCalledTimes(1);
});

it('shows compact neutral token usage against a known catalog contextWindow without a warning', async () => {
  await renderFooter(
    [
      {
        displayName: 'Qwen',
        id: 'model-1',
        modelCode: 'qwen-plus',
        providerId: 'provider-1',
        systemPrompt: '',
        capabilities: {
          operations: {},
          input: {},
          output: {},
          features: {},
          contextWindow: 128_000,
        },
      },
    ],
    { totalTokens: 12_000 }
  );

  const usage = container.querySelector<HTMLElement>('[data-ui="content.ai-drawer.token-usage"]');
  expect(usage?.dataset['contextStatus']).toBe('neutral');
  expect(usage?.textContent).toBe('~12k / 128k токенов');
  expect(usage?.title).toContain('Примерная оценка токенов');
  expect(container.querySelector('[data-ui="content.ai-drawer.context-warning"]')).toBeNull();
});

it.each([
  ['near', 110_000, 'близка к лимиту контекста'],
  ['exceeds', 140_000, 'может превысить лимит контекста'],
] as const)(
  'shows a non-blocking %s context warning while preserving submit and model selection',
  async (expectedStatus, totalTokens, expectedSnippet) => {
    await renderFooter(
      [
        {
          displayName: 'Qwen',
          id: 'model-1',
          modelCode: 'qwen-plus',
          providerId: 'provider-1',
          systemPrompt: '',
          capabilities: {
            operations: {},
            input: {},
            output: {},
            features: {},
            contextWindow: 128_000,
          },
        },
      ],
      { totalTokens }
    );

    const usage = container.querySelector<HTMLElement>('[data-ui="content.ai-drawer.token-usage"]');
    const warning = container.querySelector<HTMLElement>(
      '[data-ui="content.ai-drawer.context-warning"]'
    );
    const submit = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.sniptale-ai-modal-footer-actions > button')
    ).find((button) => button.textContent === 'Отправить запрос');

    expect(usage?.dataset['contextStatus']).toBe(expectedStatus);
    expect(warning?.dataset['contextStatus']).toBe(expectedStatus);
    expect(warning?.textContent).toContain(expectedSnippet);
    expect(submit?.disabled).toBe(false);
    expect(container.querySelector('[data-ui="ai-model-selector.trigger"]')?.textContent).toBe(
      'model-1'
    );
  }
);

it('omits context limit and warning when the model has no known contextWindow', async () => {
  await renderFooter(undefined, { totalTokens: 12 });

  const usage = container.querySelector<HTMLElement>('[data-ui="content.ai-drawer.token-usage"]');
  expect(usage?.dataset['contextStatus']).toBe('unknown');
  expect(usage?.textContent).toBe('~12 токенов');
  expect(container.querySelector('[data-ui="content.ai-drawer.context-warning"]')).toBeNull();
});

it('restores submit and cancel actions after loading ends following a provider failure', async () => {
  const onCancelLoading = vi.fn();
  await renderFooter(undefined, { isLoading: true, onCancelLoading });
  expect(container.querySelector('[data-ui="content.ai-drawer.stop"]')).not.toBeNull();

  await renderFooter(undefined, { isLoading: false, onCancelLoading });
  expect(container.querySelector('[data-ui="content.ai-drawer.stop"]')).toBeNull();
  const buttons = Array.from(
    container.querySelectorAll<HTMLButtonElement>('.sniptale-ai-modal-footer-actions > button')
  );
  expect(buttons.map((button) => [button.textContent, button.disabled])).toEqual([
    ['Отмена', false],
    ['Отправить запрос', false],
  ]);
});
