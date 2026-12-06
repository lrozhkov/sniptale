// @vitest-environment jsdom
import { act } from 'react';
import type { DesignReviewTool } from '../../../../selection/design-review';

vi.mock('../../../../selection/design-review/move-coordinates', () => ({
  readDesignReviewMoveCoordinates: () => ({
    coefficients: [1, 0, 0, 1],
    ancestors: [],
    toLocal: (point: { x: number; y: number }) => point,
    matches: () => true,
  }),
}));

vi.mock('../../../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/trusted-events')>()),
  isTrustedPointerEvent: vi.fn(() => true),
  isTrustedMouseEvent: vi.fn(() => true),
}));
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_BORDER_PRESET } from '../../../../../features/highlighter/style/defaults';
import { pagePreparationHistory } from '../../../../parser/page-preparation/history';
import { browserAnnotationSession } from '../../../../parser/page-preparation/annotations';
import type {
  PagePreparationHistoryBridge,
  FrameSessionSnapshot,
} from '../../../../parser/page-preparation/history/types';
import * as snapshots from '../../../../selection/design-review/snapshot';
import { readPageStyleSelectionSnapshot } from '../../../../selection/design-review/snapshot';
import {
  createPageStyleValuesFromPatch,
  type PageStyleDeclarationValueMap,
} from '../../../../selection/design-review/snapshot';
import { useDesignReviewTools } from '../../session/tools';
import type { DesignReviewActions, DesignReviewViewState } from '../../types';
import { ReviewToolsSection } from './tools';
import { DesignReviewMoveSurface } from '../../tools/move';
import { InspectorLayout } from '../../../../../ui/compact-inspector-controls/layout';
import { translate, type TranslationKey } from '../../../../../platform/i18n';
import { useState } from 'react';

let root: Root;
let host: HTMLDivElement;
let target: HTMLElement;
let bridge: PagePreparationHistoryBridge;
let tools: ReturnType<typeof useDesignReviewTools>;

function Harness({
  enabled = true,
  selected = true,
  tool = 'inspect',
  mounted = true,
  collapsed = false,
  applyOverride,
}: {
  enabled?: boolean;
  selected?: boolean;
  tool?: Exclude<DesignReviewTool, 'comment'>;
  mounted?: boolean;
  collapsed?: boolean;
  applyOverride?: ReturnType<typeof useDesignReviewTools>['apply'];
}) {
  const selection = selected ? readPageStyleSelectionSnapshot(target) : null;
  const [values, updateValues] = useState<PageStyleDeclarationValueMap>(() =>
    createPageStyleValuesFromPatch(selection?.patch ?? { declarations: [] })
  );
  const rawTools = useDesignReviewTools(enabled, selection, updateValues);
  tools = applyOverride ? { ...rawTools, apply: applyOverride } : rawTools;
  const actions: DesignReviewActions = {
    tools,
    close: vi.fn(),
    comment: {
      commit: () => true,
      endComposition: vi.fn(),
      startComposition: vi.fn(),
      updateDraft: vi.fn(),
    },
    copyElement: async () => true,
    copyPath: async () => undefined,
    navigateElement: vi.fn(),
    delete: vi.fn(),
    resetValue: vi.fn(),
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
    defaultValues: {},
    draftPatch: { declarations: [] },
    modifiedProperties: [],
    selection,
    settingsOpen: true,
    text: { editable: true, modified: false, preview: 'Target', resettable: false },
    treeNavigation: { parent: null, child: null },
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
  return (
    <InspectorLayout>
      {!mounted ? null : (
        <div hidden={collapsed} style={collapsed ? { display: 'none' } : undefined}>
          {tool === 'move' ? (
            <DesignReviewMoveSurface enabled={enabled} actions={actions} state={state} />
          ) : (
            <ReviewToolsSection tool={tool} actions={actions} state={state} disabled={!enabled} />
          )}
        </div>
      )}
    </InspectorLayout>
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  browserAnnotationSession.resetForDocument();
  const frameSession: FrameSessionSnapshot = {
    frames: [],
    globalEffectMode: 'border',
    globalStepBadgeSettings: { autoMode: true },
    sessionBorderPreset: DEFAULT_BORDER_PRESET,
    sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
    sessionCalloutStyle: null,
    sessionFocusSettings: { opacity: 0.5, showBorder: false },
    sessionStepBadgeTemplate: null,
    stepBadgeOrder: [],
  };
  bridge = {
    captureSnapshot: () => ({
      annotations: browserAnnotationSession.captureSnapshot(),
      frameSession,
    }),
    applySnapshot: (snapshot) => browserAnnotationSession.applySnapshot(snapshot.annotations),
  };
  pagePreparationHistory.registerBridge(bridge);
  target = document.createElement('button');
  target.id = 'target';
  target.textContent = 'Target';
  const rect = DOMRect.fromRect({ width: 100, height: 40 });
  Object.defineProperty(target, 'getClientRects', { value: () => [rect] });
  Object.defineProperty(target, 'getBoundingClientRect', { value: () => rect });
  host = document.createElement('div');
  document.body.append(target, host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  pagePreparationHistory.clear();
  pagePreparationHistory.unregisterBridge(bridge);
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.unstubAllGlobals();
});

async function openSection(key: TranslationKey) {
  const button = host.querySelector<HTMLButtonElement>(
    `nav button[aria-label="${translate(key)}"]`
  );
  if (!button) throw new Error(`Missing section: ${key}`);
  await act(async () => button.click());
}

async function css(value: string) {
  if (!host.querySelector('textarea')) await openSection('content.designReview.directCss');
  const field = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      value
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

function pointer(
  control: HTMLElement,
  type: string,
  x: number,
  y: number,
  id = 1,
  mouseButton = 0
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: x,
    clientY: y,
    button: mouseButton,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  control.dispatchEvent(event);
}

it('applies CSS and preserves invalid drafts while Move uses the shared history', async () => {
  await act(async () => root.render(<Harness />));

  await css('color: red; width: 120px;');
  expect(target.style.color).toBe('red');
  expect(target.style.width).toBe('120px');
  await css('color: blue; width: invalid;');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelector('textarea')!.value).toContain('invalid');
  expect(target.style.color).toBe('red');
  await act(async () => root.render(<Harness tool="move" />));
  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  await act(async () =>
    move.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true })
    )
  );
  await act(async () =>
    move.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
  );
  expect(target.style.translate).toBe('10px 1px');
  await act(async () =>
    move.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown', ctrlKey: true })
    )
  );
  expect(target.style.translate).toBe('10px 1px');
});

it('commits one pointer gesture and restores the exact prior inline value on cancellation', async () => {
  await act(async () => root.render(<Harness tool="move" />));
  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  Object.defineProperty(move, 'setPointerCapture', { value: vi.fn() });
  Object.defineProperty(move, 'releasePointerCapture', { value: vi.fn() });
  await act(async () => pointer(move, 'pointerdown', 10, 20, 1, 2));
  await act(async () => pointer(move, 'pointerdown', 10, 20));
  await act(async () => pointer(move, 'pointermove', 99, 99, 2));
  await act(async () => pointer(move, 'pointermove', 25, 30));
  expect(target.style.translate).toBe('15px 10px');
  await act(async () => pointer(move, 'pointercancel', 25, 30));
  expect(target.style.translate).toBe('');
  await act(async () => pointer(move, 'pointerdown', 10, 20));
  await act(async () => pointer(move, 'pointermove', 30, 40));
  await act(async () => pointer(move, 'pointerup', 30, 40, 2));
  await act(async () => pointer(move, 'pointerup', 30, 40));
  expect(target.style.translate).toBe('20px 20px');
  await act(async () => pagePreparationHistory.undo());
  expect(target.style.translate).toBe('');
});

it('preserves source and draft when a chosen target disappears and releases comparison on disable', async () => {
  await act(async () => root.render(<Harness />));
  await openSection('content.designReview.directCss');
  const field = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'color: red;'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  target.remove();
  await act(async () => root.render(<Harness />));
  expect(host.querySelector('textarea')?.value).toBe('color: red;');
  expect(host.querySelector('button[type="submit"]')?.hasAttribute('disabled')).toBe(true);
  expect(target.style.color).toBe('');
  await expect(tools.apply([{ property: 'color', value: 'blue' }])).rejects.toThrow();
  await act(async () => root.render(<Harness enabled={false} />));
  await expect(tools.apply([{ property: 'color', value: 'blue' }])).rejects.toThrow();
  await act(async () => root.render(<Harness selected={false} />));
  expect(host.querySelector('[data-ui="content.design-review.settings-tools"]')).toBeNull();
});

it('keeps non-pixel positioning unchanged', async () => {
  target.style.translate = '10%';
  target.textContent = '';
  target.tabIndex = 2;
  await act(async () => root.render(<Harness tool="move" />));
  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  expect(move.disabled).toBe(true);
  expect(target.style.translate).toBe('10%');
});

it('restores important translation without a residual report change after pointercancel', async () => {
  target.style.setProperty('translate', '10px 0px', 'important');
  await act(async () => root.render(<Harness tool="move" />));
  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  Object.defineProperty(move, 'setPointerCapture', { value: vi.fn() });
  Object.defineProperty(move, 'releasePointerCapture', { value: vi.fn() });
  await act(async () => pointer(move, 'pointerdown', 10, 20));
  await act(async () => pointer(move, 'pointermove', 25, 30));
  await act(async () => pointer(move, 'pointercancel', 25, 30));
  expect(target.style.getPropertyValue('translate')).toBe('10px 0px');
  expect(target.style.getPropertyPriority('translate')).toBe('important');
  expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
});

it('cancels only the current CSS focus edit and leaves the saved per-target draft', async () => {
  await act(async () => root.render(<Harness />));
  await openSection('content.designReview.directCss');
  const field = host.querySelector('textarea')!;
  await act(async () => {
    tools.cssDrafts.write(target, 'Target', 'color: red;');
  });
  await act(async () => field.focus());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'color: red; width: 144px;'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => expect(tools.cssDrafts.cancelEditing()).toBe(true));
  expect(field.value).toBe('color: red;');
  expect(document.activeElement).not.toBe(field);
});

it('restores the original moved target on retarget without changing the new target', async () => {
  target.style.translate = '10px 0px';
  await act(async () => root.render(<Harness tool="move" />));
  const handle = host.querySelector<HTMLElement>('[data-ui="content.design-review.move-element"]')!;
  await act(async () => pointer(handle, 'pointerdown', 10, 20));
  await act(async () => pointer(handle, 'pointermove', 30, 40));
  const original = target;
  expect(original.style.translate).toBe('30px 20px');
  const next = document.createElement('button');
  next.style.translate = '200px 100px';
  Object.defineProperty(next, 'getClientRects', {
    value: () => [DOMRect.fromRect({ width: 100, height: 40 })],
  });
  Object.defineProperty(next, 'getBoundingClientRect', {
    value: () => DOMRect.fromRect({ width: 100, height: 40 }),
  });
  document.body.append(next);
  target = next;
  await act(async () => root.render(<Harness tool="move" />));
  expect(original.style.translate).toBe('10px 0px');
  expect(next.style.translate).toBe('200px 100px');
});

it('does not overwrite a foreign translate change when the current gesture is cancelled', async () => {
  target.style.translate = '10px 0px';
  await act(async () => root.render(<Harness tool="move" />));
  const handle = host.querySelector<HTMLElement>('[data-ui="content.design-review.move-element"]')!;
  await act(async () => pointer(handle, 'pointerdown', 10, 20));
  await act(async () => pointer(handle, 'pointermove', 30, 40));
  target.style.setProperty('translate', '70px 80px', 'important');
  await act(async () => window.dispatchEvent(new Event('scroll')));
  expect(target.style.translate).toBe('70px 80px');
  expect(target.style.getPropertyPriority('translate')).toBe('important');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it('preserves pending CSS apply across collapse, close, and target switch without newer edits', async () => {
  let resolveFirstApply!: () => void;
  const applyOverride = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        resolveFirstApply = resolve;
      })
  );
  const firstTarget = target;
  const secondTarget = document.createElement('button');
  secondTarget.id = 'second';
  secondTarget.textContent = 'Second';
  const rect = DOMRect.fromRect({ width: 100, height: 40 });
  Object.defineProperty(secondTarget, 'getClientRects', { value: () => [rect] });
  Object.defineProperty(secondTarget, 'getBoundingClientRect', { value: () => rect });
  document.body.append(secondTarget);

  await act(async () => root.render(<Harness applyOverride={applyOverride} />));
  await openSection('content.designReview.directCss');
  const field = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'color: red;'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(applyOverride).toHaveBeenCalledTimes(1);
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);

  // Collapse and expand keeps pending state and blocks duplicate submit.
  await act(async () => root.render(<Harness collapsed applyOverride={applyOverride} />));
  await act(async () => root.render(<Harness collapsed={false} applyOverride={applyOverride} />));
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(applyOverride).toHaveBeenCalledTimes(1);

  // Close (unmount body) and reopen preserves per-target pending state & draft in session owner.
  await act(async () => root.render(<Harness mounted={false} applyOverride={applyOverride} />));
  await act(async () => root.render(<Harness mounted applyOverride={applyOverride} />));
  await openSection('content.designReview.directCss');
  expect(host.querySelector('textarea')!.value).toBe('color: red;');
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  await act(async () => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(applyOverride).toHaveBeenCalledTimes(1);

  // Switching to a second target allows editing it while first target remains pending.
  target = secondTarget;
  await act(async () => root.render(<Harness applyOverride={applyOverride} />));
  expect(tools.cssDrafts.isPending(firstTarget)).toBe(true);
  expect(tools.cssDrafts.isPending(secondTarget)).toBe(false);
  expect(host.querySelector('textarea')!.disabled).toBe(false);

  // Switch back to first target; still pending, and newer draft text is not accepted by old resolve.
  target = firstTarget;
  await act(async () => root.render(<Harness applyOverride={applyOverride} />));
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  await act(async () => {
    tools.cssDrafts.write(firstTarget, 'button#target', 'color: blue;');
  });

  await act(async () => {
    resolveFirstApply();
    await Promise.resolve();
  });
  expect(tools.cssDrafts.isPending(firstTarget)).toBe(false);
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  expect(tools.cssDrafts.items.map((item) => item.target)).toContain(firstTarget);
  expect(host.querySelector('textarea')!.value).toBe('color: blue;');
});

it('restores exact host-authored inline important translate on Move Reset without writing translate:0', async () => {
  target.style.setProperty('translate', '20px 10px', 'important');
  await act(async () => root.render(<Harness tool="move" />));

  expect(host.querySelector('[data-ui="content.design-review.move-reset"]')).toBeNull();
  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  await act(async () =>
    move.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true })
    )
  );
  expect(target.style.getPropertyValue('translate')).toBe('30px 10px');

  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-reset"]'
  );
  expect(reset).not.toBeNull();
  await act(async () => {
    reset!.click();
  });
  expect(target.style.getPropertyValue('translate')).toBe('20px 10px');
  expect(target.style.getPropertyPriority('translate')).toBe('important');
  expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
});

it('restores host-authored class translate on Move Reset by removing only the inline override', async () => {
  const style = document.createElement('style');
  style.textContent = '.native-shift { translate: 24px 12px; }';
  document.head.append(style);
  target.className = 'native-shift';
  await act(async () => root.render(<Harness tool="move" />));

  expect(host.querySelector('[data-ui="content.design-review.move-reset"]')).toBeNull();
  expect(target.style.translate).toBe('');

  const move = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-element"]'
  )!;
  await act(async () =>
    move.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
  );
  expect(target.style.translate).toBe('24px 13px');

  const reset = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.move-reset"]'
  );
  expect(reset).not.toBeNull();
  await act(async () => {
    reset!.click();
  });
  expect(target.style.translate).toBe('');
  expect(getComputedStyle(target).translate).toBe('24px 12px');
  expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
});

it('exposes CSS and Computed Styles categories and preserves state across switches', async () => {
  await act(async () => root.render(<Harness />));
  expect(host.querySelector('[data-ui="content.design-review.css-section"] > summary')).toBeNull();
  expect(
    host.querySelector('[data-ui="content.design-review.computed-section"] > summary')
  ).toBeNull();
  await openSection('content.designReview.directCss');
  expect(host.querySelector('[data-ui="content.design-review.css-section"]')).not.toBeNull();
  const area = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      area,
      'color: red;'
    );
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await openSection('content.designReview.inspectStyles');
  expect(host.querySelector('[data-ui="content.design-review.computed-section"]')).not.toBeNull();
  const copyLabel = translate('content.designReview.computedCopy');
  const copy = host.querySelector<HTMLButtonElement>(`button[aria-label="${copyLabel}"]`)!;
  expect(copy.title).toBe(copyLabel);
  expect(copy.textContent).toBe('');
  expect(copy.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  const filter = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('content.designReview.computedFilter')}"]`
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      filter,
      'color'
    );
    filter.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await openSection('content.designReview.directCss');
  expect(host.querySelector('textarea')!.value).toBe('color: red;');
  await openSection('content.designReview.inspectStyles');
  expect(
    host.querySelector('[data-ui="content.design-review.computed-filter"]')?.className
  ).toContain('sniptale-inspector-search');
  expect(
    host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('content.designReview.computedFilter')}"]`
    )!.value
  ).toBe('color');
  const clearFilter = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.computed-filter"] .sniptale-field-clear'
  );
  expect(clearFilter).not.toBeNull();
  await act(async () => clearFilter!.click());
  expect(
    host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('content.designReview.computedFilter')}"]`
    )!.value
  ).toBe('');
});

it('refreshes the full selection only after deferred Move completion', async () => {
  const read = vi.spyOn(snapshots, 'readPageStyleSelectionSnapshot');
  try {
    await act(async () => root.render(<Harness tool="move" />));
    read.mockClear();
    await act(async () => {
      await tools.apply([{ property: 'translate', value: '4px 8px' }], true);
      await tools.apply([{ property: 'translate', value: '8px 16px' }], true);
    });
    expect(target.style.translate).toBe('8px 16px');
    expect(read).not.toHaveBeenCalled();
    await act(async () => tools.finish());
    expect(read).toHaveBeenCalled();
    expect(host.textContent).toContain(`X 8 · Y 16 ${translate('content.callout.unitPxSuffix')}`);
  } finally {
    read.mockRestore();
  }
});
