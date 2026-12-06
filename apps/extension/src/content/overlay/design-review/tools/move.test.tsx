// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../test-support/translations.test-support';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

const uiScaleMock = vi.hoisted(() => ({ value: 1 }));
vi.mock('../../../platform/dom-host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/dom-host')>()),
  useContentUiScale: () => uiScaleMock.value,
}));

// DOM unit fixtures cannot construct native trusted events; the real pointer path is
// independently covered by the browser extension Move regression suite.
vi.mock('../../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/trusted-events')>()),
  isTrustedPointerEvent: () => true,
}));

vi.mock('../../../selection/design-review/move-coordinates', () => ({
  readDesignReviewMoveCoordinates: () => ({
    coefficients: [1, 0, 0, 1],
    ancestors: [],
    toLocal: (point: { x: number; y: number }) => point,
    matches: () => true,
  }),
}));

const setDesignReviewTool = vi.hoisted(() => vi.fn());
vi.mock('../../../selection/design-review', () => ({ setDesignReviewTool }));
vi.mock('../../../selection/design-review/frame', () => ({ showDesignReviewFrame: vi.fn() }));

beforeAll(() => prepareContentTranslations('en'));

import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { browserAnnotationSession } from '../../../parser/page-preparation/annotations';
import { DesignReviewMoveSurface } from './move';

let host: HTMLDivElement;
let root: Root;

function createFixtures(options?: {
  parent?: Element | null;
  translate?: string;
  defaultTranslate?: string;
  modified?: boolean;
  classTranslate?: string;
  rect?: DOMRect;
}) {
  const parent = options?.parent === undefined ? document.createElement('section') : options.parent;
  const target = document.createElement('div');
  if (options?.classTranslate) {
    const style = document.createElement('style');
    style.textContent = `.host-shifted { translate: ${options.classTranslate}; }`;
    document.head.append(style);
    target.className = 'host-shifted';
  }
  if (options?.translate) target.style.translate = options.translate;
  const rect = options?.rect ?? DOMRect.fromRect({ x: 40, y: 100, width: 120, height: 48 });
  Object.defineProperty(target, 'getBoundingClientRect', { value: () => rect });
  Object.defineProperty(target, 'getClientRects', { value: () => [rect] });
  if (parent) {
    parent.append(target);
    document.body.append(parent);
  } else {
    document.body.append(target);
  }

  const apply = vi.fn(
    async (
      declarations: Array<{
        property: string;
        value: string | null;
        priority?: string;
      }>
    ) => {
      for (const declaration of declarations) {
        if (declaration.value === null) target.style.removeProperty(declaration.property);
        else
          target.style.setProperty(declaration.property, declaration.value, declaration.priority);
      }
    }
  );
  const finish = vi.fn();
  const navigateElement = vi.fn();
  const resetValue = vi.fn((property: string) => {
    if (property === 'translate') {
      target.style.translate =
        options?.defaultTranslate && options.defaultTranslate !== 'none'
          ? options.defaultTranslate
          : '';
    }
  });

  const actions: DesignReviewActions = {
    tools: {
      apply,
      finish,
      cancelGesture: vi.fn(() => false),
      registerGestureCancel: vi.fn(() => () => undefined),
      cssDrafts: {
        read: vi.fn(() => ''),
        readError: vi.fn(() => null),
        isPending: vi.fn(() => false),
        write: vi.fn(),
        accept: vi.fn(),
        beginApply: vi.fn(() => 1),
        finishApply: vi.fn(),
        discard: vi.fn(),
        registerEditorCancel: vi.fn(() => () => undefined),
        cancelEditing: vi.fn(() => false),
        items: [],
        revision: 0,
      },
    },
    close: vi.fn(),
    comment: {
      commit: vi.fn(() => true),
      endComposition: vi.fn(),
      startComposition: vi.fn(),
      updateDraft: vi.fn(),
    },
    copyElement: vi.fn(async () => true),
    copyPath: vi.fn(async () => undefined),
    navigateElement,
    delete: vi.fn(),
    resetValue,
    selectAction: vi.fn(),
    setSettingsOpen: vi.fn(),
    text: { edit: vi.fn(), reset: vi.fn() },
    updateValue: vi.fn(),
    updateValues: vi.fn(),
    voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
  };

  const state: DesignReviewViewState = {
    action: 'refine',
    anchor: null,
    comment: { commitFailed: false, draft: '', marker: null },
    defaultValues: options?.defaultTranslate ? { translate: options.defaultTranslate } : {},
    draftPatch: { declarations: [] },
    modifiedProperties: options?.modified ? ['translate'] : [],
    selection: {
      element: target,
      domPath: 'section > div',
      selectorLabel: 'div',
      tagName: 'div',
      kind: 'block',
      patch: { declarations: [] },
      textPreview: '',
    },
    settingsOpen: false,
    text: { editable: false, modified: false, preview: '', resettable: false },
    treeNavigation: { parent, child: null },
    values: options?.translate
      ? { translate: options.translate }
      : options?.classTranslate
        ? { translate: options.classTranslate }
        : {},
    voice: {
      active: false,
      pending: false,
      audioLevel: 0,
      caretPosition: null,
      errorCode: null,
      phase: 'idle',
    },
  };

  return { parent, target, actions, state, apply, finish, navigateElement, resetValue };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  uiScaleMock.value = 1;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  setDesignReviewTool.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows compact Move HUD with Reset when review-modified, Parent navigation, and Inspect switch', async () => {
  const { parent, actions, state, finish, navigateElement, resetValue } = createFixtures({
    translate: '16px -8px',
    defaultTranslate: 'none',
    modified: true,
  });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));

  expect(host.textContent).toContain('X 16 · Y -8 px');
  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-reset"]'
  );
  const parentButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-parent"]'
  );
  const inspectButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-inspect"]'
  );
  expect(reset).not.toBeNull();
  expect(parentButton?.disabled).toBe(false);

  await act(async () => {
    reset!.click();
  });
  expect(resetValue).toHaveBeenCalledWith('translate');
  expect(finish).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('X 0 · Y 0 px');

  act(() => {
    parentButton!.click();
  });
  expect(navigateElement).toHaveBeenCalledWith(parent);

  act(() => {
    inspectButton!.click();
  });
  expect(setDesignReviewTool).toHaveBeenCalledWith('inspect');

  const zInput = host.querySelector<HTMLInputElement>(
    '[data-ui="content.design-review.move-z-index-value"]'
  )!;
  expect(zInput.value).toBe('');
  expect(zInput.placeholder).toBe('Auto');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zInput, '42');
    zInput.dispatchEvent(new Event('input', { bubbles: true }));
    zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(actions.updateValue).toHaveBeenLastCalledWith('z-index', '42');
  expect(host.querySelector('[data-ui="content.design-review.move-z-index-auto"]')).toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zInput, '');
    zInput.dispatchEvent(new Event('input', { bubbles: true }));
    zInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(zInput.value).toBe('');
  expect(actions.updateValue).toHaveBeenLastCalledWith('z-index', 'auto');
  act(() => {
    host.querySelector<HTMLButtonElement>('[aria-label="Increase z-index"]')!.click();
  });
  expect(actions.updateValue).toHaveBeenLastCalledWith('z-index', '1');
  act(() =>
    root.render(
      <DesignReviewMoveSurface
        enabled
        actions={actions}
        state={{
          ...state,
          modifiedProperties: ['z-index'],
          values: { ...state.values, 'z-index': '1' },
        }}
      />
    )
  );
  act(() => {
    host.querySelector<HTMLButtonElement>('[data-ui="content.design-review.move-reset"]')!.click();
  });
  expect(resetValue).toHaveBeenCalledWith('z-index');
  expect(host.querySelectorAll('[data-ui="content.design-review.move-reset"]')).toHaveLength(1);
  expect(host.querySelector('[data-ui="content.design-review.move-z-index-reset"]')).toBeNull();
});

it('hides Reset for untouched host-authored inline or class translate even when computed nonzero', () => {
  const inlineFixture = createFixtures({
    translate: '20px 10px',
    defaultTranslate: '20px 10px',
    modified: false,
  });
  act(() =>
    root.render(
      <DesignReviewMoveSurface
        enabled
        actions={inlineFixture.actions}
        state={inlineFixture.state}
      />
    )
  );
  expect(host.textContent).toContain('X 20 · Y 10 px');
  expect(host.querySelector('[data-ui="content.design-review.move-reset"]')).toBeNull();
  expect(inlineFixture.target.style.translate).toBe('20px 10px');

  const classFixture = createFixtures({
    classTranslate: '24px -12px',
    defaultTranslate: '24px -12px',
    modified: false,
  });
  act(() =>
    root.render(
      <DesignReviewMoveSurface enabled actions={classFixture.actions} state={classFixture.state} />
    )
  );
  expect(host.textContent).toContain('X 24 · Y -12 px');
  expect(host.querySelector('[data-ui="content.design-review.move-reset"]')).toBeNull();
  expect(classFixture.target.style.translate).toBe('');
});

it('enables Reset when a review edit moves a host-authored nonzero translate back to origin', async () => {
  const { target, actions, state, resetValue } = createFixtures({
    translate: '0px 0px',
    defaultTranslate: '20px 10px',
    modified: true,
  });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));

  expect(host.textContent).toContain('X 0 · Y 0 px');
  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-reset"]'
  );
  expect(reset).not.toBeNull();

  await act(async () => {
    reset!.click();
  });
  expect(resetValue).toHaveBeenCalledWith('translate');
  expect(target.style.translate).toBe('20px 10px');
  expect(host.textContent).toContain('X 20 · Y 10 px');
});

it('hides Reset at origin and disables Parent when no parent is available', () => {
  const { actions, state } = createFixtures({ parent: null });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));

  expect(host.querySelector('[data-ui="content.design-review.move-reset"]')).toBeNull();
  const parentButton = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-parent"]'
  );
  expect(parentButton?.disabled).toBe(true);
});

function dispatchTrustedPointer(
  eventTarget: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  clientX: number,
  clientY: number
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  Object.defineProperty(event, 'isPrimary', { value: true });
  eventTarget.dispatchEvent(event);
}

it('preserves an active drag across mid-drag rerenders with recreated tools callbacks', () => {
  const { target, actions, state, apply, finish } = createFixtures();
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));

  act(() => {
    dispatchTrustedPointer(target, 'pointerdown', 60, 120);
    dispatchTrustedPointer(window, 'pointermove', 72, 126);
  });
  expect(finish).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledWith(
    [{ property: 'translate', value: '12px 6px', priority: '' }],
    true
  );
  expect(target.style.translate).toBe('12px 6px');

  const nextApply = vi.fn(async (decls: Array<{ property: string; value: string | null }>) => {
    target.style.translate = decls[0]?.value ?? '';
  });
  const nextFinish = vi.fn();
  const nextActions: DesignReviewActions = {
    ...actions,
    tools: { ...actions.tools!, apply: nextApply, finish: nextFinish },
  };
  const nextState: DesignReviewViewState = {
    ...state,
    modifiedProperties: ['translate'],
    values: { translate: '12px 6px' },
  };
  act(() =>
    root.render(<DesignReviewMoveSurface enabled actions={nextActions} state={nextState} />)
  );
  expect(target.style.translate).toBe('12px 6px');
  expect(nextFinish).not.toHaveBeenCalled();

  act(() => {
    dispatchTrustedPointer(window, 'pointermove', 84, 132);
    dispatchTrustedPointer(window, 'pointerup', 84, 132);
  });
  expect(nextApply).toHaveBeenCalledWith(
    [{ property: 'translate', value: '24px 12px', priority: '' }],
    true
  );
  expect(nextFinish).toHaveBeenCalledTimes(1);
  expect(target.style.translate).toBe('24px 12px');
  expect(host.textContent).toContain('X 24 · Y 12 px');
});

it('restores the old target on selection change mid-drag and starts a new gesture', () => {
  const first = createFixtures({ translate: '4px 2px', defaultTranslate: '4px 2px' });
  const second = createFixtures({ translate: '30px 40px', defaultTranslate: '30px 40px' });
  act(() =>
    root.render(<DesignReviewMoveSurface enabled actions={first.actions} state={first.state} />)
  );

  act(() => {
    dispatchTrustedPointer(first.target, 'pointerdown', 60, 120);
    dispatchTrustedPointer(window, 'pointermove', 72, 126);
  });
  expect(first.finish).toHaveBeenCalledTimes(1);
  expect(first.apply).toHaveBeenCalledWith(
    [{ property: 'translate', value: '16px 8px', priority: '' }],
    true
  );
  expect(first.target.style.translate).toBe('16px 8px');
  expect(second.apply).not.toHaveBeenCalled();
  expect(second.finish).not.toHaveBeenCalled();
  expect(second.target.style.translate).toBe('30px 40px');

  act(() =>
    root.render(<DesignReviewMoveSurface enabled actions={second.actions} state={second.state} />)
  );
  expect(first.apply).toHaveBeenCalledTimes(2);
  expect(first.apply).toHaveBeenLastCalledWith(
    [{ property: 'translate', value: '4px 2px', priority: '' }],
    true
  );
  expect(first.finish).toHaveBeenCalledTimes(2);
  expect(first.target.style.translate).toBe('4px 2px');
  expect(second.apply).not.toHaveBeenCalled();
  expect(second.finish).not.toHaveBeenCalled();
  expect(second.target.style.translate).toBe('30px 40px');
  expect(host.textContent).toContain('X 30 · Y 40 px');

  act(() => {
    dispatchTrustedPointer(second.target, 'pointerdown', 60, 120);
    dispatchTrustedPointer(window, 'pointermove', 70, 135);
    dispatchTrustedPointer(window, 'pointerup', 70, 135);
  });
  expect(second.apply).toHaveBeenCalledTimes(1);
  expect(second.apply).toHaveBeenCalledWith(
    [{ property: 'translate', value: '40px 55px', priority: '' }],
    true
  );
  expect(second.finish).toHaveBeenCalledTimes(2);
  expect(second.target.style.translate).toBe('40px 55px');
  expect(first.apply).toHaveBeenCalledTimes(2);
  expect(first.finish).toHaveBeenCalledTimes(2);
  expect(first.target.style.translate).toBe('4px 2px');
  expect(host.textContent).toContain('X 40 · Y 55 px');
});

it('uses compact wrapping and coordinate truncation to prevent overflow', () => {
  const { actions, state } = createFixtures({
    translate: '-123456px -987654px',
    defaultTranslate: 'none',
    modified: true,
  });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));

  const hud = host.querySelector<HTMLDivElement>('[data-ui="content.design-review.move-hud"]')!;
  expect(hud.className).toContain('flex-wrap');
  expect(hud.className).toContain('box-border');

  const coord = Array.from(hud.querySelectorAll<HTMLSpanElement>('span')).find(
    (span) => span.textContent === 'X -123456 · Y -987654 px'
  );
  expect(coord).not.toBeUndefined();
  expect(coord?.className).toContain('truncate');
  expect(coord?.hasAttribute('title')).toBe(false);

  const layerGroup = hud.querySelector<HTMLDivElement>(
    '[data-ui="content.design-review.move-layer"]'
  );
  expect(layerGroup?.className).toContain('max-w-full');
});

it.each([
  { label: '1280x720 @ 100%', width: 1280, height: 720, scale: 1, hudW: 380, hudH: 38 },
  { label: '1280x720 @ 125% zoom', width: 1024, height: 576, scale: 0.8, hudW: 352, hudH: 74 },
  { label: '1280x720 @ 150% zoom', width: 853, height: 480, scale: 2 / 3, hudW: 293, hudH: 76 },
])(
  'keeps measured wrapped Move HUD inside viewport bounds at $label',
  ({ width, height, scale, hudW, hudH }) => {
    uiScaleMock.value = scale;
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset['ui'] === 'content.design-review.move-hud') {
          return DOMRect.fromRect({ x: 0, y: 0, width: hudW, height: hudH });
        }
        return DOMRect.fromRect({ x: width - 90, y: height - 56, width: 80, height: 44 });
      });

    try {
      const cornerRect = DOMRect.fromRect({ x: width - 90, y: height - 56, width: 80, height: 44 });
      const { actions, state } = createFixtures({
        translate: '16px -8px',
        defaultTranslate: 'none',
        modified: true,
        rect: cornerRect,
      });

      act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));
      const hud = host.querySelector<HTMLDivElement>('[data-ui="content.design-review.move-hud"]')!;
      const left = Number.parseFloat(hud.style.left);
      const top = Number.parseFloat(hud.style.top);
      const maxWidth = Number.parseFloat(hud.style.maxWidth);

      expect(maxWidth).toBeLessThanOrEqual(Math.min(480 * scale, width - 24) + 0.01);
      expect(left).toBeGreaterThanOrEqual(12);
      expect(left + Math.min(hudW, maxWidth)).toBeLessThanOrEqual(width - 12 + 0.01);
      expect(top).toBeGreaterThanOrEqual(12);
      expect(top + hudH).toBeLessThanOrEqual(height - 12 + 0.01);

      expect(hud.querySelector('[data-ui="content.design-review.move-element"]')).not.toBeNull();
      expect(hud.querySelector('[aria-label="Increase z-index"]')).not.toBeNull();
      expect(hud.querySelector('[data-ui="content.design-review.move-reset"]')).not.toBeNull();
      expect(hud.querySelector('[data-ui="content.design-review.move-parent"]')).not.toBeNull();
      expect(hud.querySelector('[data-ui="content.design-review.move-inspect"]')).not.toBeNull();
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origHeight });
    }
  }
);

it('cancels an uncommitted z-index draft on Escape and blurs without committing', () => {
  const { actions, state } = createFixtures();
  const initialState: DesignReviewViewState = {
    ...state,
    values: { ...state.values, 'z-index': '10' },
  };
  act(() =>
    root.render(<DesignReviewMoveSurface enabled actions={actions} state={initialState} />)
  );

  const zInput = host.querySelector<HTMLInputElement>(
    '[data-ui="content.design-review.move-z-index-value"]'
  )!;
  expect(zInput.value).toBe('10');

  act(() => {
    zInput.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zInput, '99');
    zInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(zInput.value).toBe('99');
  expect(document.activeElement).toBe(zInput);

  act(() => {
    zInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(zInput.value).toBe('10');
  expect(document.activeElement).not.toBe(zInput);
  expect(actions.updateValue).not.toHaveBeenCalled();
});

it('restores position and layer together using the recorded original inline value and priority', async () => {
  const { actions, state, target, apply, finish, resetValue } = createFixtures({
    translate: '5px 6px',
  });
  target.style.setProperty('z-index', '999999');
  browserAnnotationSession.recordPropertyChanges({
    target,
    evidence: {
      fileLabel: 'move test',
      frame: { kind: 'top-document' },
      locator: 'div',
      nodePosition: { x: 0, y: 0 },
      pageUrl: 'https://example.com',
      targetPath: 'div',
      targetSelector: 'div',
      targetText: '',
      viewport: { width: 1280, height: 720 },
    },
    changes: [
      {
        property: 'translate',
        order: 0,
        before: { value: '3px 4px', priority: 'important' },
        after: { value: '5px 6px', priority: '' },
      },
      {
        property: 'z-index',
        order: 1,
        before: { value: '7', priority: 'important' },
        after: { value: '999999', priority: '' },
      },
    ],
  });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));
  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-reset"]'
  )!;
  expect(reset.getAttribute('aria-label')).toBe('Reset position and layer');
  expect(host.querySelectorAll('[data-ui="content.design-review.move-reset"]')).toHaveLength(1);
  const field = host.querySelector<HTMLElement>(
    '[data-ui="shared.ui.compact-inspector.numeric-value-field"]'
  )!;
  expect(field.className).toContain('sniptale-design-review-move-z-index');
  expect(field.style.width).toBe('calc(6ch + 46px)');
  expect(field.querySelector<HTMLInputElement>('input')?.value).toBe('999999');
  await act(async () => reset.click());
  expect(apply).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledWith([
    { property: 'translate', value: '3px 4px', priority: 'important' },
    { property: 'z-index', value: '7', priority: 'important' },
  ]);
  expect(resetValue).not.toHaveBeenCalled();
  expect(finish).toHaveBeenCalledTimes(2);
  expect(target.style.getPropertyPriority('translate')).toBe('important');
  expect(target.style.getPropertyPriority('z-index')).toBe('important');
  expect(target.style.zIndex).toBe('7');
});

it('cancels an active layer stepper hold when the selected target changes', () => {
  vi.useFakeTimers();
  try {
    const first = createFixtures();
    const second = createFixtures();
    act(() =>
      root.render(<DesignReviewMoveSurface enabled actions={first.actions} state={first.state} />)
    );
    const increment = host.querySelector<HTMLButtonElement>('[aria-label="Increase z-index"]')!;
    act(() => dispatchTrustedPointer(increment, 'pointerdown', 0, 0));
    expect(first.actions.updateValue).toHaveBeenCalledOnce();
    act(() =>
      root.render(<DesignReviewMoveSurface enabled actions={second.actions} state={second.state} />)
    );
    act(() => vi.advanceTimersByTime(500));
    expect(first.actions.updateValue).toHaveBeenCalledOnce();
    expect(second.actions.updateValue).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Increase z-index"]')!.click());
    expect(second.actions.updateValue).toHaveBeenCalledWith('z-index', '1');
  } finally {
    vi.useRealTimers();
  }
});

it('coalesces rapid native pointer moves, flushes the final pending coordinate, and discards canceled samples', () => {
  vi.useFakeTimers();
  try {
    const { actions, state, target, apply, finish } = createFixtures();
    act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));
    act(() => {
      dispatchTrustedPointer(target, 'pointerdown', 60, 120);
      dispatchTrustedPointer(window, 'pointermove', 61, 122);
      dispatchTrustedPointer(window, 'pointermove', 63, 124);
      dispatchTrustedPointer(window, 'pointermove', 65, 126);
    });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(target.style.translate).toBe('1px 2px');
    act(() => vi.advanceTimersByTime(20));
    expect(apply).toHaveBeenCalledTimes(2);
    expect(target.style.translate).toBe('5px 6px');
    act(() => {
      dispatchTrustedPointer(window, 'pointermove', 70, 130);
      dispatchTrustedPointer(window, 'pointermove', 80, 140);
      dispatchTrustedPointer(window, 'pointerup', 80, 140);
    });
    expect(apply).toHaveBeenCalledTimes(3);
    expect(target.style.translate).toBe('20px 20px');
    expect(finish).toHaveBeenCalledTimes(2);
    act(() => {
      dispatchTrustedPointer(target, 'pointerdown', 60, 120);
      dispatchTrustedPointer(window, 'pointermove', 61, 122);
      dispatchTrustedPointer(window, 'pointermove', 70, 130);
      dispatchTrustedPointer(window, 'pointercancel', 70, 130);
      vi.advanceTimersByTime(80);
    });
    expect(apply).toHaveBeenCalledTimes(5);
    expect(target.style.translate).toBe('20px 20px');
    expect(finish).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});

it('shows a coordinate hint only when the rendered Move status is clipped', () => {
  const coordinate = 'X -123456 · Y -987654 px';
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.textContent === coordinate ? 80 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.textContent === coordinate ? 180 : 0;
  });
  const { actions, state } = createFixtures({ translate: '-123456px -987654px' });
  act(() => root.render(<DesignReviewMoveSurface enabled actions={actions} state={state} />));
  expect(host.querySelector(`[title="${coordinate}"]`)?.textContent).toBe(coordinate);
});
