// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../../test-support/translations.test-support';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));

import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { AppearanceSection } from './appearance';
import { TextSection } from './text';

const actions: DesignReviewActions = {
  close: vi.fn(),
  comment: {
    commit: vi.fn(() => true),
    endComposition: vi.fn(),
    startComposition: vi.fn(),
    updateDraft: vi.fn(),
  },
  copyElement: vi.fn(async () => true),
  copyPath: vi.fn(async () => undefined),
  navigateElement: vi.fn(),
  delete: vi.fn(),
  text: { edit: vi.fn(), reset: vi.fn() },
  resetValue: vi.fn(),
  selectAction: vi.fn(),
  setSettingsOpen: vi.fn(),
  setSideFieldLinked: vi.fn(),
  updateValue: vi.fn(),
  updateValues: vi.fn(),
  voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
};

function createState(values: DesignReviewViewState['values']): DesignReviewViewState {
  return {
    treeNavigation: { parent: null, child: null },
    action: 'refine',
    anchor: null,
    comment: { commitFailed: false, draft: '', marker: null },
    defaultValues: { ...values },
    draftPatch: { declarations: [] },
    modifiedProperties: [],
    text: { editable: true, modified: false, preview: 'Heading', resettable: false },
    selection: null,
    settingsOpen: true,
    values,
    voice: {
      active: false,
      pending: false,
      audioLevel: 0,
      caretPosition: null,
      errorCode: null,
      phase: 'idle',
    },
  };
}

it('avoids nested half-width rows and keeps 360px text controls readable on single rows', () => {
  const state = createState({
    'font-family': '-apple-system, sans-serif',
    'font-size': '16px',
    'font-weight': '400',
    color: '#0f172a',
    'text-align': 'left',
  });
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <TextSection actions={actions} compact disabled={false} state={state} />
  );

  const section = root.querySelector('[data-ui="content.design-review.settings-text"]');
  expect(section?.querySelector('.grid-cols-2')).toBeNull();

  const sizeField = section?.querySelector('[data-field-label="Размер"]');
  const weightField = section?.querySelector('[data-field-label="Насыщенность"]');
  expect(sizeField?.parentElement).toBe(section);
  expect(weightField?.parentElement).toBe(section);
  expect(sizeField?.querySelector<HTMLInputElement>('input')?.value).toBe('16');
  expect(weightField?.textContent).toContain('400');

  const colorField = section?.querySelector('[data-field-label="Цвет"]');
  expect(colorField?.querySelector('.sniptale-parameter-row')?.getAttribute('data-layout')).toBe(
    'stacked'
  );
  expect(colorField?.querySelectorAll('.sniptale-parameter-name')).toHaveLength(1);

  const alignField = section?.querySelector('[data-field-label="Выравнивание"]');
  const alignButtons = alignField?.querySelectorAll('button') ?? [];
  expect(alignButtons).toHaveLength(4);
  expect(alignButtons[0]?.parentElement?.className).toContain('grid-cols-4');
  expect(alignButtons[0]?.parentElement?.className).not.toContain('flex-wrap');
  for (const button of alignButtons) {
    expect(button.className).toContain('!w-full');
    expect(button.className).toContain('!min-w-0');
  }
});

it('preserves empty and auto font-size values without fabricating a numeric fallback', () => {
  for (const [fontSize, expectedValue] of [
    ['', ''],
    ['auto', 'auto'],
  ] as const) {
    const state = createState({ 'font-size': fontSize });
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(
      <TextSection actions={actions} compact disabled={false} state={state} />
    );
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Размер"]');
    expect(input?.value).toBe(expectedValue);
    expect(input?.getAttribute('aria-describedby')).toBeNull();
  }
});

it('stacks appearance background color field for full 360px hex and alpha visibility', () => {
  const state = createState({
    'background-color': '#0f172a',
    'box-shadow': 'none',
  });
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <AppearanceSection actions={actions} disabled={false} state={state} />
  );

  const colorField = root.querySelector('[data-field-label="Цвет фона"]');
  expect(colorField?.querySelector('.sniptale-parameter-row')?.getAttribute('data-layout')).toBe(
    'stacked'
  );
  expect(colorField?.querySelectorAll('.sniptale-parameter-name')).toHaveLength(1);
});
