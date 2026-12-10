// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../../test-support/translations.test-support';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { TextAlignButtons, TextModeButtons } from './buttons';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('en'));

it('uses accessible typography toggles and preserves the other decoration line', () => {
  const updateValue = vi.fn();
  const resetValue = vi.fn();
  const actions = { updateValue, resetValue } as unknown as DesignReviewActions;
  const state = {
    values: {
      'font-weight': '700',
      'font-style': 'italic',
      'text-decoration': 'underline line-through',
      'text-align': 'center',
    },
    defaultValues: {
      'font-weight': '400',
      'font-style': 'normal',
      'text-decoration': 'none',
      'text-align': 'left',
    },
    modifiedProperties: ['font-weight', 'font-style', 'text-decoration', 'text-align'],
  } as DesignReviewViewState;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <>
          <TextModeButtons actions={actions} disabled={false} state={state} />
          <TextAlignButtons actions={actions} disabled={false} state={state} />
        </>
      )
    );
    const typography = host.querySelector('[data-ui="content.design-review.text-style-toggles"]')!;
    const toggles = [...typography.querySelectorAll<HTMLButtonElement>('button')];
    expect(toggles).toHaveLength(4);
    expect(toggles.every((button) => button.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(toggles.every((button) => button.getAttribute('aria-label'))).toBe(true);
    act(() => toggles[2]?.click());
    expect(updateValue).toHaveBeenCalledWith('text-decoration', 'line-through');
    act(() => toggles[0]?.click());
    expect(updateValue).toHaveBeenCalledWith('font-weight', '400');
    const reset = typography
      .closest('[data-ui="content.design-review.field"]')!
      .querySelector<HTMLButtonElement>('[data-ui="content.design-review.field-reset"]')!;
    act(() => reset.click());
    expect(resetValue.mock.calls).toEqual([['font-weight'], ['font-style'], ['text-decoration']]);
    expect(host.querySelectorAll('[aria-pressed="true"]').length).toBeGreaterThanOrEqual(4);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
