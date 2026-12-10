// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi, beforeAll } from 'vitest';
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
import { BorderSection } from './border';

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

const borderValues = {
  'border-top-width': '1px',
  'border-right-width': '1px',
  'border-bottom-width': '1px',
  'border-left-width': '1px',
  'border-top-style': 'solid',
  'border-right-style': 'solid',
  'border-bottom-style': 'solid',
  'border-left-style': 'solid',
  'border-top-color': '#000000',
  'border-right-color': '#000000',
  'border-bottom-color': '#000000',
  'border-left-color': '#000000',
  'border-top-left-radius': '4px',
  'border-top-right-radius': '4px',
  'border-bottom-right-radius': '4px',
  'border-bottom-left-radius': '4px',
} as const;

const state: DesignReviewViewState = {
  treeNavigation: { parent: null, child: null },
  action: 'refine',
  anchor: null,
  comment: { commitFailed: false, draft: '', marker: null },
  defaultValues: borderValues,
  draftPatch: { declarations: [] },
  modifiedProperties: [],
  text: { editable: true, modified: false, preview: 'Heading', resettable: false },
  selection: null,
  settingsOpen: true,
  values: borderValues,
  voice: {
    active: false,
    pending: false,
    audioLevel: 0,
    caretPosition: null,
    errorCode: null,
    phase: 'idle',
  },
};

it('owns four compact linkable border groups without nested disclosures', () => {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <BorderSection actions={actions} disabled={false} state={state} />
  );

  expect(root.querySelectorAll('[data-ui="content.design-review.side-field"]')).toHaveLength(4);
  expect(
    root.querySelectorAll('[data-ui="content.design-review.side-values-compact"]')
  ).toHaveLength(4);
  expect(root.querySelectorAll('[data-side-link="all"]')).toHaveLength(4);
  expect(root.textContent).toContain('Толщина');
  expect(root.textContent).toContain('Цвет рамки');
  const colorGroup = root.querySelector('[data-side-field-label="Цвет рамки"]');
  const colorCompact = colorGroup?.querySelector(
    '[data-ui="content.design-review.side-values-compact"]'
  );
  const colorLink = colorGroup?.querySelector('[data-side-link="all"]');
  expect(colorCompact?.className).toContain('w-full');
  expect(colorCompact?.parentElement?.parentElement).toBe(colorGroup);
  expect(colorLink?.parentElement?.contains(colorCompact ?? null)).toBe(false);
  expect(colorGroup?.querySelector('[data-ui="shared.ui.color-selector.trigger"]')).not.toBeNull();
  expect(colorGroup?.querySelector('.basis-full')).toBeNull();
  expect(
    root.querySelector(
      '[data-side-field-label="Толщина"] [data-ui="content.design-review.side-values-compact"]'
    )?.className
  ).toContain('w-full');
  expect(root.textContent).toContain('Скругление');
  expect(root.querySelector('details')).toBeNull();
});
