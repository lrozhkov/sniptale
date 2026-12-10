// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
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
import { translate } from '../../../../../platform/i18n';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { BoxSection } from './frame';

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
  updateValue: vi.fn(),
  updateValues: vi.fn(),
  voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
};

const baseState: DesignReviewViewState = {
  treeNavigation: { parent: null, child: null },
  action: 'refine',
  anchor: null,
  comment: { commitFailed: false, draft: '', marker: null },
  defaultValues: { width: '100px', height: '50px', 'z-index': 'auto' },
  draftPatch: { declarations: [] },
  modifiedProperties: [],
  text: { editable: true, modified: false, preview: 'Heading', resettable: false },
  selection: null,
  settingsOpen: true,
  values: { width: '1234567px', height: '12345px', 'z-index': 'auto' },
  voice: {
    active: false,
    pending: false,
    audioLevel: 0,
    caretPosition: null,
    errorCode: null,
    phase: 'idle',
  },
};

it('pairs width and height horizontally without discarding long or arbitrary CSS values', () => {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <BoxSection
      actions={actions}
      disabled={false}
      state={{ ...baseState, values: { ...baseState.values, height: 'calc(100% - 2rem)' } }}
    />
  );
  const pair = root.querySelector('[data-ui="content.design-review.frame-size"]')!;
  expect(pair.className).toContain('sniptale-design-review-pair');
  expect(pair.children).toHaveLength(2);
  const width = pair.querySelector<HTMLInputElement>('input[aria-label="Ширина"]');
  const height = pair.querySelector<HTMLInputElement>('input[aria-label="Высота"]');
  expect(width?.value).toBe('1234567');
  expect(width?.hasAttribute('title')).toBe(false);
  expect(height?.value).toBe('calc(100% - 2rem)');
  expect(height?.hasAttribute('title')).toBe(false);
  expect(width?.closest('[data-layout]')?.getAttribute('data-layout')).toBe('stacked');
  expect(height?.closest('[data-layout]')?.getAttribute('data-layout')).toBe('stacked');
});

it('commits z-index without duplicate blur mutation, reverts on Escape/invalid, and resets on target switch', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updateValue = vi.fn();
  const makeState = (element: HTMLElement): DesignReviewViewState => ({
    ...baseState,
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
  const setVal = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  act(() =>
    root.render(
      <BoxSection
        actions={{ ...actions, updateValue }}
        disabled={false}
        state={makeState(document.createElement('div'))}
      />
    )
  );
  const input = host.querySelector<HTMLInputElement>(
    '[data-ui="content.design-review.z-index"] input'
  )!;
  expect(input.placeholder).toBe('—');
  act(() => {
    input.focus();
    input.blur();
  });
  expect(updateValue).not.toHaveBeenCalled();
  act(() => {
    setVal(input, '1.5');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(updateValue).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  act(() => {
    setVal(input, '42');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(updateValue).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  act(() => {
    input.focus();
    setVal(input, '99999999999999');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.blur();
  });
  expect(updateValue).toHaveBeenCalledTimes(1);
  expect(updateValue).toHaveBeenCalledWith('z-index', '2147483647');
  act(() => {
    host
      .querySelector<HTMLButtonElement>('[data-ui="content.design-review.z-index-auto"]')!
      .click();
  });
  expect(updateValue).toHaveBeenLastCalledWith('z-index', 'auto');
  act(() => setVal(input, '12'));
  act(() =>
    root.render(
      <BoxSection
        actions={{ ...actions, updateValue }}
        disabled={false}
        state={makeState(document.createElement('div'))}
      />
    )
  );
  expect(input.value).toBe('');
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('ignores Enter and Escape in ZIndexField while IME composition is active', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updateValue = vi.fn();
  act(() =>
    root.render(
      <BoxSection actions={{ ...actions, updateValue }} disabled={false} state={baseState} />
    )
  );
  const input = host.querySelector<HTMLInputElement>(
    '[data-ui="content.design-review.z-index"] input'
  )!;
  const setVal = (value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  act(() => {
    input.focus();
    setVal('25');
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, isComposing: true, key: 'Enter' })
    );
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', keyCode: 229 })
    );
  });
  expect(updateValue).not.toHaveBeenCalled();
  expect(input.value).toBe('25');
  expect(document.activeElement).toBe(input);

  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  });
  expect(updateValue).not.toHaveBeenCalled();
  expect(input.value).toBe('');
  expect(document.activeElement).not.toBe(input);

  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('renders ZIndexField with shared framed NumericStepper and neutral Auto toggle', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updateValue = vi.fn();
  act(() =>
    root.render(
      <BoxSection actions={{ ...actions, updateValue }} disabled={false} state={baseState} />
    )
  );

  const zIndex = host.querySelector('[data-ui="content.design-review.z-index"]');
  expect(
    zIndex?.querySelector('[data-ui="shared.ui.compact-inspector.numeric-stepper"]')
  ).not.toBeNull();
  const autoButton = zIndex?.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.z-index-auto"]'
  );
  expect(autoButton?.getAttribute('aria-pressed')).toBe('true');

  const incButton = zIndex?.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('content.designReview.zIndexIncrement')}"]`
  );
  expect(incButton).not.toBeNull();
  act(() => incButton?.click());
  expect(updateValue).toHaveBeenLastCalledWith('z-index', '1');

  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([
  {
    label: 'width',
    button: 'button[aria-label="Ширина: +1"]',
    call: (update: ReturnType<typeof vi.fn>, _many: ReturnType<typeof vi.fn>) =>
      expect(update).toHaveBeenCalledWith('width', '101px'),
  },
  {
    label: 'z-index',
    button: '',
    call: (update: ReturnType<typeof vi.fn>, _many: ReturnType<typeof vi.fn>) =>
      expect(update).toHaveBeenCalledWith('z-index', '2'),
  },
  {
    label: 'linked margin',
    button: '[data-side-field-label] [data-side-value="top"] button[aria-label$=": +1"]',
    call: (_update: ReturnType<typeof vi.fn>, many: ReturnType<typeof vi.fn>) =>
      expect(many).toHaveBeenCalledWith([
        { property: 'margin-top', value: '9px' },
        { property: 'margin-right', value: '9px' },
        { property: 'margin-bottom', value: '9px' },
        { property: 'margin-left', value: '9px' },
      ]),
  },
])('retires $label pointer holds on selection replacement', ({ label, button, call }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.createElement('div');
  const targetA = document.createElement('div');
  const targetB = document.createElement('div');
  document.body.append(host, targetA, targetB);
  const root = createRoot(host);
  const updateA = vi.fn();
  const updateB = vi.fn();
  const manyA = vi.fn();
  const manyB = vi.fn();
  const state = (element: HTMLElement, width: string, layer: string): DesignReviewViewState => ({
    ...baseState,
    selection: {
      element,
      domPath: 'div',
      selectorLabel: 'div',
      tagName: 'div',
      kind: 'block',
      patch: { declarations: [] },
      textPreview: '',
    },
    values: {
      ...baseState.values,
      width,
      'z-index': layer,
      'margin-top': '8px',
      'margin-right': '8px',
      'margin-bottom': '8px',
      'margin-left': '8px',
    },
  });
  const pointer = (type: string, id: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: id });
    return event;
  };
  const findButton = () =>
    host.querySelector<HTMLButtonElement>(
      label === 'z-index'
        ? `[data-ui="content.design-review.z-index"] ` +
            `button[aria-label="${translate('content.designReview.zIndexIncrement')}"]`
        : button
    )!;
  try {
    act(() =>
      root.render(
        <BoxSection
          actions={{ ...actions, updateValue: updateA, updateValues: manyA }}
          disabled={false}
          state={state(targetA, '100px', '1')}
        />
      )
    );
    const oldButton = findButton();
    expect(oldButton).not.toBeNull();
    act(() => oldButton.dispatchEvent(pointer('pointerdown', 1)));
    call(updateA, manyA);
    act(() => vi.advanceTimersByTime(320));
    const oldCount = updateA.mock.calls.length + manyA.mock.calls.length;

    act(() =>
      root.render(
        <BoxSection
          actions={{ ...actions, updateValue: updateB, updateValues: manyB }}
          disabled={false}
          state={state(targetB, '200px', '12')}
        />
      )
    );
    const nextButton = findButton();
    expect(nextButton).not.toBe(oldButton);
    act(() => {
      vi.advanceTimersByTime(600);
      window.dispatchEvent(pointer('pointercancel', 1));
    });
    expect(updateA.mock.calls.length + manyA.mock.calls.length).toBe(oldCount);
    expect(updateB).not.toHaveBeenCalled();
    expect(manyB).not.toHaveBeenCalled();

    act(() => {
      nextButton.dispatchEvent(pointer('pointerdown', 2));
      window.dispatchEvent(pointer('pointerup', 2));
    });
    if (label === 'width') expect(updateB).toHaveBeenCalledWith('width', '201px');
    else if (label === 'z-index') expect(updateB).toHaveBeenCalledWith('z-index', '13');
    else expect(manyB).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    targetA.remove();
    targetB.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('focuses blank numeric surfaces at the end but leaves native glyph pointer selection untouched', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <BoxSection
          actions={actions}
          disabled={false}
          state={{ ...baseState, values: { ...baseState.values, 'z-index': '123' } }}
        />
      )
    );
    for (const label of [
      translate('content.designReview.width'),
      translate('content.designReview.zIndex'),
    ]) {
      const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.focus();
      input.setSelectionRange(1, 2);
      const direct = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
      act(() => input.dispatchEvent(direct));
      expect(direct.defaultPrevented).toBe(false);
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
      const frame = input.closest<HTMLElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
      )!;
      const blank = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
      act(() => frame.dispatchEvent(blank));
      expect(blank.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([
        input.value.length,
        input.value.length,
      ]);
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('steps the normalized current Z-index draft using pointer and wheel, falling back only for invalid input', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const updateValue = vi.fn();
  try {
    act(() =>
      root.render(
        <BoxSection
          actions={{ ...actions, updateValue }}
          disabled={false}
          state={{ ...baseState, values: { ...baseState.values, 'z-index': '5' } }}
        />
      )
    );
    const input = host.querySelector<HTMLInputElement>(
      '[data-ui="content.design-review.z-index"] input'
    )!;
    const inc = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('content.designReview.zIndexIncrement')}"]`
    )!;
    const edit = (value: string) =>
      act(() => {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          value
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    edit('100');
    expect(updateValue).not.toHaveBeenCalled();
    act(() => {
      inc.dispatchEvent(pointer('pointerdown'));
      window.dispatchEvent(pointer('pointerup'));
    });
    expect(updateValue).toHaveBeenLastCalledWith('z-index', '101');
    edit('200');
    act(() =>
      input.dispatchEvent(
        new WheelEvent('wheel', { bubbles: true, cancelable: true, altKey: true, deltaY: -20 })
      )
    );
    expect(updateValue).toHaveBeenLastCalledWith('z-index', '201');
    edit('invalid');
    act(() =>
      input.dispatchEvent(
        new WheelEvent('wheel', { bubbles: true, cancelable: true, altKey: true, deltaY: -20 })
      )
    );
    expect(updateValue).toHaveBeenLastCalledWith('z-index', '202');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('only exposes a full numeric CSS value hint while the input is clipped', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const callbacks = new Map<Element, ResizeObserverCallback>();
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(element: Element) {
      callbacks.set(element, this.callback);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (width: string) =>
    act(() =>
      root.render(
        <BoxSection
          actions={actions}
          disabled={false}
          state={{ ...baseState, values: { ...baseState.values, width } }}
        />
      )
    );
  try {
    render('1234567px');
    const input = () => host.querySelector<HTMLInputElement>('input[aria-label="Ширина"]')!;
    const metric = (client: number, scroll: number) => {
      const node = input();
      Object.defineProperty(node, 'clientWidth', { configurable: true, value: client });
      Object.defineProperty(node, 'scrollWidth', { configurable: true, value: scroll });
      act(() => callbacks.get(node)?.([], {} as ResizeObserver));
    };
    metric(100, 60);
    expect(input().hasAttribute('title')).toBe(false);
    metric(25, 60);
    expect(input().title).toBe('1234567px');
    render('calc(100% - 2rem)');
    metric(25, 60);
    expect(input().title).toBe('calc(100% - 2rem)');
    metric(200, 100);
    expect(input().hasAttribute('title')).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
