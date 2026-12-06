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

vi.mock('../../../platform/dom-host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/dom-host')>()),
  useContentUiScale: () => 1,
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
import { DesignReviewMoveSurface } from './move';

let host: HTMLDivElement;
let root: Root;

function createFixtures(options?: {
  parent?: Element | null;
  translate?: string;
  defaultTranslate?: string;
  modified?: boolean;
  classTranslate?: string;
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
  const rect = DOMRect.fromRect({ x: 40, y: 100, width: 120, height: 48 });
  Object.defineProperty(target, 'getBoundingClientRect', { value: () => rect });
  Object.defineProperty(target, 'getClientRects', { value: () => [rect] });
  if (parent) {
    parent.append(target);
    document.body.append(parent);
  } else {
    document.body.append(target);
  }

  const apply = vi.fn(async (declarations: Array<{ property: string; value: string | null }>) => {
    for (const declaration of declarations) {
      if (declaration.property === 'translate') {
        target.style.translate = declaration.value ?? '';
      }
    }
  });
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
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  setDesignReviewTool.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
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
  type: 'pointerdown' | 'pointermove' | 'pointerup',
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
