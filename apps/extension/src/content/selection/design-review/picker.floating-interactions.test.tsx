// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import { CompactSelect } from '../../../ui/compact-inspector-controls';
import { CompactColorSelector } from '../../../ui/color-selector';
import { BoxSection } from '../../overlay/design-review/settings/sections/frame';
import { TextSection } from '../../overlay/design-review/settings/sections/text';
import type { DesignReviewActions, DesignReviewViewState } from '../../overlay/design-review/types';
import { initializeContentUiRoots } from '../../platform/dom-host';
import { installContentUiActivationBridge } from '../../runtime/ui-activation-bridge';

vi.mock('../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/trusted-events')>()),
  isTrustedKeyboardEvent: vi.fn(() => true),
  isTrustedMouseEvent: vi.fn(() => true),
  isTrustedPointerEvent: vi.fn(() => true),
}));

import { startDesignReviewPicker, type DesignReviewPickerRuntime } from './picker';

function makeVisible<T extends Element>(element: T): T {
  const rect = DOMRect.fromRect({ height: 32, width: 96, x: 20, y: 30 });
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect,
  });
  Object.defineProperty(element, 'getClientRects', {
    configurable: true,
    value: () => ({
      0: rect,
      [Symbol.iterator]: () => [rect][Symbol.iterator](),
      item: (index: number) => (index === 0 ? rect : null),
      length: 1,
    }),
  });
  return element;
}

let pickerRuntime: DesignReviewPickerRuntime | null = null;
let reactRoot: Root | null = null;

afterEach(() => {
  pickerRuntime?.dispose();
  pickerRuntime = null;
  act(() => reactRoot?.unmount());
  reactRoot = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('keeps a real CompactSelect option inside the Design Review inspector boundary', async () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  document.body.append(contentHost);
  initializeContentUiRoots(contentRoot);
  installContentUiActivationBridge(contentRoot);

  const popover = document.createElement('aside');
  popover.dataset['ui'] = 'content.design-review.popover';
  const mount = document.createElement('div');
  popover.append(mount);
  contentRoot.append(popover);

  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onInspectorDismissRequested = vi.fn(() => true);
  const onChange = vi.fn();
  pickerRuntime = startDesignReviewPicker({
    onDisableRequested: vi.fn(),
    onInspectorDismissRequested,
    onSelection: vi.fn(),
  });
  pickerRuntime.setMeasurementsExpanded(true);
  expect(pickerRuntime.selectElement(selected)).toBe(true);
  const projection = contentRoot.querySelector('[data-ui="content.design-review.measurements"]');
  expect(projection).not.toBeNull();

  reactRoot = createRoot(mount);
  act(() => {
    reactRoot?.render(
      <CompactSelect
        aria-label="Display"
        onChange={onChange}
        options={[
          { label: 'Block', value: 'block' },
          { label: 'Inline', value: 'inline' },
        ]}
        value="block"
      />
    );
  });
  const trigger = contentRoot.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]');
  act(() => trigger?.click());
  const option = [...contentRoot.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (candidate) => candidate.textContent?.includes('Inline')
  );

  expect(option).toBeDefined();
  await act(async () => {
    option?.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 0, composed: true })
    );
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
    option?.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, button: 0, composed: true })
    );
    option?.click();
    await Promise.resolve();
  });

  expect(onChange).toHaveBeenCalledWith('inline');
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(contentRoot.querySelector('[data-ui="content.design-review.measurements"]')).toBe(
    projection
  );
});

it('keeps a color picker Apply click inside the selected element inspector', async () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  document.body.append(contentHost);
  initializeContentUiRoots(contentRoot);
  installContentUiActivationBridge(contentRoot);

  const popover = document.createElement('aside');
  popover.dataset['ui'] = 'content.design-review.popover';
  const mount = document.createElement('div');
  popover.append(mount);
  contentRoot.append(popover);

  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onInspectorDismissRequested = vi.fn(() => true);
  const onChange = vi.fn();
  pickerRuntime = startDesignReviewPicker({
    onDisableRequested: vi.fn(),
    onInspectorDismissRequested,
    onSelection: vi.fn(),
  });
  pickerRuntime.setMeasurementsExpanded(true);
  expect(pickerRuntime.selectElement(selected)).toBe(true);
  const projection = contentRoot.querySelector('[data-ui="content.design-review.measurements"]');
  expect(projection).not.toBeNull();

  reactRoot = createRoot(mount);
  act(() => {
    reactRoot?.render(
      <CompactColorSelector
        label="Background"
        title="Background"
        value="#ffffff"
        onChange={onChange}
      />
    );
  });
  const trigger = contentRoot.querySelector<HTMLButtonElement>(
    '[data-ui="shared.ui.color-selector.picker-trigger"]'
  );
  act(() => trigger?.click());
  const hex = contentRoot.querySelector<HTMLInputElement>('input[aria-label="HEX"]');
  expect(hex).not.toBeNull();
  act(() => {
    if (!hex) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(hex, '#123456');
    hex.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  });
  const apply = [...contentRoot.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Применить'
  );
  expect(apply?.disabled).toBe(false);
  await act(async () => {
    apply?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    apply?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    apply?.click();
    await Promise.resolve();
  });
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(contentRoot.querySelector('[data-ui="content.design-review.measurements"]')).toBe(
    projection
  );
  expect(onChange).toHaveBeenCalledWith('#123456');
});

it.each([
  ['z-index', BoxSection, '[data-ui="content.design-review.z-index"] input', '', '42'],
  [
    'line-height',
    TextSection,
    '[data-field-label="Высота строки"] input',
    '1.37',
    'calc(1em + 2px)',
  ],
  ['letter-spacing', TextSection, '[data-field-label="Интервал букв"] input', '-0.25em', '2px'],
] as const)(
  'gives focused %s input first Escape cancel precedence over picker capture and guards IME',
  (property, Section, selector, original, draft) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const contentHost = document.createElement('div');
    const contentRoot = contentHost.attachShadow({ mode: 'open' });
    document.body.append(contentHost);
    initializeContentUiRoots(contentRoot);

    const popover = document.createElement('aside');
    popover.dataset['ui'] = 'content.design-review.popover';
    const mount = document.createElement('div');
    popover.append(mount);
    contentRoot.append(popover);

    const selected = makeVisible(document.createElement('div'));
    document.body.append(selected);
    const onInspectorDismissRequested = vi.fn(() => true);
    const updateValue = vi.fn();
    pickerRuntime = startDesignReviewPicker({
      hasInspector: () => true,
      onDisableRequested: vi.fn(),
      onInspectorDismissRequested,
      onSelection: vi.fn(),
    });
    expect(pickerRuntime.selectElement(selected)).toBe(true);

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
      delete: vi.fn(),
      navigateElement: vi.fn(),
      resetValue: vi.fn(),
      selectAction: vi.fn(),
      setSettingsOpen: vi.fn(),
      text: { edit: vi.fn(), reset: vi.fn() },
      updateValue,
      updateValues: vi.fn(),
      voice: { cancel: vi.fn(), start: vi.fn(), stop: vi.fn() },
    };
    const state: DesignReviewViewState = {
      action: 'refine',
      anchor: null,
      comment: { commitFailed: false, draft: '', marker: null },
      defaultValues: {
        height: '50px',
        width: '100px',
        'z-index': 'auto',
        'line-height': '1.37',
        'letter-spacing': '-0.25em',
      },
      draftPatch: { declarations: [] },
      modifiedProperties: [],
      selection: {
        domPath: 'div',
        element: selected,
        kind: 'block',
        patch: { declarations: [] },
        selectorLabel: 'div',
        tagName: 'div',
        textPreview: '',
      },
      settingsOpen: true,
      text: { editable: false, modified: false, preview: '', resettable: false },
      treeNavigation: { child: null, parent: null },
      values: {
        height: '50px',
        width: '100px',
        'z-index': 'auto',
        'line-height': '1.37',
        'letter-spacing': '-0.25em',
      },
      voice: {
        active: false,
        audioLevel: 0,
        caretPosition: null,
        errorCode: null,
        pending: false,
        phase: 'idle',
      },
    };

    reactRoot = createRoot(mount);
    act(() => {
      reactRoot?.render(<Section actions={actions} disabled={false} state={state} />);
    });
    const input = contentRoot.querySelector<HTMLInputElement>(selector)!;
    const setVal = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    };

    act(() => {
      input.focus();
      setVal(draft);
    });
    expect(contentRoot.activeElement).toBe(input);

    // IME composing Escape must neither cancel the draft nor dismiss the inspector.
    const imeEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      isComposing: true,
      key: 'Escape',
    });
    act(() => {
      input.dispatchEvent(imeEscape);
    });
    expect(input.value).toBe(draft);
    expect(contentRoot.activeElement).toBe(input);
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(updateValue).not.toHaveBeenCalled();

    // First real Escape cancels the draft locally and retains the inspector.
    const firstEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: 'Escape',
    });
    act(() => {
      input.dispatchEvent(firstEscape);
    });
    expect(input.value).toBe(original);
    if (property === 'z-index') expect(input.placeholder).toBe('—');
    expect(contentRoot.activeElement).not.toBe(input);
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(updateValue).not.toHaveBeenCalled();

    // Subsequent Escape follows normal picker behavior and dismisses the inspector.
    const secondEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: 'Escape',
    });
    act(() => {
      popover.dispatchEvent(secondEscape);
    });
    expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  }
);

it('guards composing computed search from capture Escape even if the browser omits IME flags', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  document.body.append(contentHost);
  initializeContentUiRoots(contentRoot);
  const inspector = document.createElement('aside');
  inspector.dataset['ui'] = 'content.design-review.tool-panel';
  const search = document.createElement('div');
  search.dataset['ui'] = 'content.design-review.computed-filter';
  const input = document.createElement('input');
  input.type = 'search';
  search.append(input);
  inspector.append(search);
  contentRoot.append(inspector);

  const onInspectorDismissRequested = vi.fn(() => true);
  pickerRuntime = startDesignReviewPicker({
    hasInspector: () => true,
    onDisableRequested: vi.fn(),
    onInspectorDismissRequested,
    onSelection: vi.fn(),
  });
  input.focus();
  expect(contentRoot.activeElement).toBe(input);
  input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, composed: true }));
  const escape = () =>
    new KeyboardEvent('keydown', {
      bubbles: true,
      composed: true,
      cancelable: true,
      key: 'Escape',
    });
  const composingEscape = escape();
  input.dispatchEvent(composingEscape);
  expect(composingEscape.defaultPrevented).toBe(false);
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, composed: true }));
  input.dispatchEvent(escape());
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
});
