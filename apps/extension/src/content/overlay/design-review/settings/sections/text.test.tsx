// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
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
import { translate } from '../../../../../platform/i18n';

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

it('pairs size and weight while keeping full-width color and alignment rows', () => {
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
  const metrics = section?.querySelector('[data-ui="content.design-review.font-metrics"]');
  expect(metrics?.className).toContain('sniptale-design-review-pair');
  expect(sizeField?.parentElement).toBe(metrics);
  expect(weightField?.parentElement).toBe(metrics);
  expect(sizeField?.querySelector('[data-layout]')?.getAttribute('data-layout')).toBe('stacked');
  expect(weightField?.querySelector('[data-layout]')?.getAttribute('data-layout')).toBe('stacked');
  expect(sizeField?.querySelector<HTMLInputElement>('input')?.value).toBe('16');
  expect(weightField?.textContent).toContain('400');

  const colorField = section?.querySelector('[data-field-label="Цвет"]');
  expect(colorField?.querySelector('.sniptale-parameter-row')?.getAttribute('data-layout')).toBe(
    'inline'
  );
  expect(colorField?.querySelectorAll('.sniptale-parameter-name')).toHaveLength(1);

  const alignField = section?.querySelector('[data-field-label="Выравнивание"]');
  const alignButtons = alignField?.querySelectorAll('button') ?? [];
  expect(alignButtons).toHaveLength(4);
  expect(alignButtons[0]?.parentElement?.className).toContain('grid-cols-4');
  expect(alignButtons[0]?.parentElement?.className).not.toContain('flex-wrap');
  for (const button of alignButtons) {
    expect(button.className).toContain('min-w-0');
    expect(button.getAttribute('aria-pressed')).toMatch(/^(true|false)$/u);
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

it('keeps appearance background color on one compact row with a single label', () => {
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
    'inline'
  );
  expect(colorField?.querySelectorAll('.sniptale-parameter-name')).toHaveLength(1);
});

it.each([true, false])('edits typography metrics as exact CSS in compact=%s', (compact) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updateValue = vi.fn();
  const state = createState({ 'line-height': '1.37', 'letter-spacing': '-0.25em' });
  try {
    act(() =>
      root.render(
        <TextSection
          actions={{ ...actions, updateValue }}
          compact={compact}
          disabled={false}
          state={state}
        />
      )
    );
    if (compact)
      act(() =>
        host
          .querySelector<HTMLElement>('[data-ui="content.design-review.typography-more"] > summary')
          ?.click()
      );
    const pair = host.querySelector('[data-ui="content.design-review.text-spacing"]')!;
    const line = pair.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('content.designReview.lineHeight')}"]`
    )!;
    const spacing = pair.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('content.designReview.letterSpacing')}"]`
    )!;
    expect(line.value).toBe('1.37');
    expect(spacing.value).toBe('-0.25em');
    const edit = (input: HTMLInputElement, value: string) => {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          value
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    edit(line, 'calc(1em + 2px)');
    expect(updateValue).not.toHaveBeenCalled();
    act(() => line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(updateValue).toHaveBeenCalledExactlyOnceWith('line-height', 'calc(1em + 2px)');
    expect(
      line
        .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')
        ?.querySelector('button')?.disabled
    ).toBe(true);
    act(() =>
      spacing.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    );
    expect(updateValue).toHaveBeenLastCalledWith('letter-spacing', '-0.26em');
    edit(spacing, 'normal');
    act(() => {
      spacing.focus();
      spacing.blur();
    });
    expect(updateValue).toHaveBeenLastCalledWith('letter-spacing', 'normal');
    expect(spacing.value).toBe('normal');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  ['line-height', 'lineHeight', '1.37', '1.42', '1.9'],
  ['letter-spacing', 'letterSpacing', '-0.25em', '-0.24em', '2px'],
] as const)(
  'retires %s holds and uncommitted drafts when selection changes at the same value',
  (property, labelKey, value, steppedValue, uncommitted) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const host = document.createElement('div');
    const targetA = document.createElement('div');
    const targetB = document.createElement('div');
    document.body.append(host, targetA, targetB);
    const root = createRoot(host);
    const updateA = vi.fn();
    const updateB = vi.fn();
    const label = translate(`content.designReview.${labelKey}`);
    const stateFor = (element: HTMLElement): DesignReviewViewState => ({
      ...createState({ 'line-height': '1.37', 'letter-spacing': '-0.25em' }),
      selection: {
        element,
        domPath: 'div',
        selectorLabel: 'div',
        tagName: 'div',
        kind: 'block',
        patch: { declarations: [] },
        textPreview: '',
      },
    });
    const render = (element: HTMLElement, updateValue: typeof updateA) => {
      act(() =>
        root.render(
          <TextSection
            actions={{ ...actions, updateValue }}
            disabled={false}
            state={stateFor(element)}
          />
        )
      );
    };
    const findInput = () => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const findStepper = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${label} ${translate('editor.compact.increaseAriaSuffix')}"]`
      )!;
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    try {
      render(targetA, updateA);
      const oldStepper = findStepper();
      act(() => oldStepper.dispatchEvent(pointer('pointerdown')));
      expect(updateA).toHaveBeenCalledWith(property, steppedValue);
      act(() => vi.advanceTimersByTime(320));
      const oldCount = updateA.mock.calls.length;
      const field = findInput();
      act(() => {
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          field,
          uncommitted
        );
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(field.value).toBe(uncommitted);
      expect(updateA).toHaveBeenCalledTimes(oldCount);
      render(targetB, updateB);
      expect(findStepper()).not.toBe(oldStepper);
      expect(findInput().value).toBe(value);
      act(() => {
        vi.advanceTimersByTime(500);
        window.dispatchEvent(pointer('pointercancel'));
        findInput().blur();
      });
      expect(updateA).toHaveBeenCalledTimes(oldCount);
      expect(updateB).not.toHaveBeenCalled();
      act(() => findStepper().click());
      expect(updateB).toHaveBeenCalledExactlyOnceWith(property, steppedValue);
    } finally {
      act(() => root.unmount());
      host.remove();
      targetA.remove();
      targetB.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);
