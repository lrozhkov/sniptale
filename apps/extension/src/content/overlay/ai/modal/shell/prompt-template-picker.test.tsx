// @vitest-environment jsdom

import { act } from 'react';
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

const { openAIModalSettingsMock, productSelectMock } = vi.hoisted(() => ({
  openAIModalSettingsMock: vi.fn(),
  productSelectMock: vi.fn(),
}));

vi.mock('./settings-navigation', () => ({
  openAIModalSettings: openAIModalSettingsMock,
}));
vi.mock('@sniptale/ui/product-form-controls', () => ({
  ProductSelect: (props: { disabled: boolean; onChange(value: string): void }) => {
    productSelectMock(props);
    return (
      <button
        data-ui="ai-modal.template-picker"
        disabled={props.disabled}
        onClick={() => props.onChange('template-1')}
        type="button"
      >
        template
      </button>
    );
  },
}));

import { AIModalPromptTemplatePicker } from './prompt-template-picker';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  openAIModalSettingsMock.mockClear();
  productSelectMock.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('copies the selected template through the canonical selection action', () => {
  const onSelectTemplate = vi.fn(async () => undefined);
  act(() => {
    root.render(
      <AIModalPromptTemplatePicker
        disabled={false}
        isLoading={false}
        onSelectTemplate={onSelectTemplate}
        templates={[{ content: 'Rewrite', enabled: true, id: 'template-1', name: 'Rewrite' }]}
      />
    );
  });
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="ai-modal.template-picker"]')?.click()
  );

  expect(onSelectTemplate).toHaveBeenCalledWith(expect.objectContaining({ id: 'template-1' }));
  expect(productSelectMock).toHaveBeenCalledWith(
    expect.objectContaining({
      menuClassName: 'sniptale-ai-modal-template-menu sniptale-ai-template-menu-adopted',
      menuScrollable: true,
      searchable: true,
      options: [
        expect.objectContaining({
          description: 'Rewrite',
          label: 'Rewrite',
          value: 'template-1',
          renderMenuLabel: expect.any(Function),
        }),
      ],
    })
  );
});

it('opens Prompt and Templates settings from the search action even without templates', () => {
  act(() => {
    root.render(
      <AIModalPromptTemplatePicker
        disabled={false}
        isLoading={false}
        onSelectTemplate={vi.fn(async () => undefined)}
        templates={[]}
      />
    );
  });
  const selectProps = productSelectMock.mock.calls.at(-1)?.[0];
  expect(selectProps.disabled).toBe(false);
  expect(selectProps.searchAction.label).toBe('Открыть настройки промптов и шаблонов');
  const nativeEvent = new MouseEvent('click');
  act(() => selectProps.searchAction.onClick({ nativeEvent }));

  expect(openAIModalSettingsMock).toHaveBeenCalledWith(
    { section: 'ai-prompts' },
    expect.any(Event)
  );
});

it('uses a fixed icon trigger and identifies the matching applied template', () => {
  act(() => {
    root.render(
      <AIModalPromptTemplatePicker
        prompt="Rewrite"
        disabled={false}
        isLoading={false}
        onSelectTemplate={vi.fn(async () => undefined)}
        templates={[{ content: 'Rewrite', enabled: true, id: 'template-1', name: 'Rewrite' }]}
      />
    );
  });
  expect(productSelectMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      value: 'template-1',
      menuWidth: 300,
      'aria-label': expect.stringContaining('Rewrite'),
      className: 'sniptale-ai-template-icon-trigger',
    })
  );
  expect(container.querySelector('.sniptale-ai-template-selected-dot')).not.toBeNull();
});
