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

const selectionMocks = vi.hoisted(() => ({
  beginDesignReviewMeasureSelection: vi.fn(),
  acceptDesignReviewMeasureSelection: vi.fn(),
  swapDesignReviewMeasureTargets: vi.fn(),
  clearDesignReviewMeasure: vi.fn(),
  clearDesignReviewMeasureB: vi.fn(),
}));

vi.mock('../../../selection/design-review', () => selectionMocks);

beforeAll(() => prepareContentTranslations('en'));

import { translate } from '../../../../platform/i18n';
import {
  createDesignReviewMeasureState,
  type DesignReviewMeasureState,
} from '../../../selection/design-review/measure';
import {
  DesignReviewMeasureSection,
  measureModelsEqual,
  useDesignReviewMeasureModel,
  type MeasureModel,
} from './measure';
import { readMeasurePair } from './measure-model';

let host: HTMLDivElement;
let root: Root;

function createRectElement(initial: { x: number; y: number; width: number; height: number }) {
  const element = document.createElement('div');
  element.id = `el-${initial.x}`;
  let current = DOMRect.fromRect(initial);
  Object.defineProperty(element, 'getBoundingClientRect', { value: () => current });
  Object.defineProperty(element, 'getClientRects', { value: () => [current] });
  document.body.append(element);
  return {
    element,
    setRect(next: { x: number; y: number; width: number; height: number }) {
      current = DOMRect.fromRect(next);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  for (const mock of Object.values(selectionMocks)) mock.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('uses event-driven geometry with zero idle rAF and bounded host animation tracking', () => {
  const queued = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const raf = vi.fn((callback: FrameRequestCallback) => {
    const id = nextId++;
    queued.set(id, callback);
    return id;
  });
  const caf = vi.fn((id: number) => {
    queued.delete(id);
  });
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', caf);

  const flushFrame = () => {
    const callbacks = [...queued.values()];
    queued.clear();
    act(() => {
      for (const callback of callbacks) callback(performance.now());
    });
  };

  const a = createRectElement({ x: 10, y: 20, width: 100, height: 40 });
  const b = createRectElement({ x: 140, y: 20, width: 80, height: 40 });
  const state: DesignReviewMeasureState = {
    ...createDesignReviewMeasureState(),
    a: a.element,
    b: b.element,
    slot: null,
  };

  let latest: MeasureModel | null = null;
  function Probe({ active }: { active: boolean }) {
    latest = useDesignReviewMeasureModel(state, active);
    return null;
  }

  act(() => root.render(<Probe active />));
  expect(latest).toMatchObject({ kind: 'ready', geometry: { gapX: 30 } });
  expect(raf).not.toHaveBeenCalled();

  b.setRect({ x: 160, y: 20, width: 80, height: 40 });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('scroll'));
  });
  expect(raf).toHaveBeenCalledTimes(1);
  flushFrame();
  expect(latest).toMatchObject({ kind: 'ready', geometry: { gapX: 50 } });
  expect(queued.size).toBe(0);

  act(() => {
    b.element.dispatchEvent(new Event('transitionstart', { bubbles: true }));
  });
  expect(queued.size).toBe(1);
  // Bounded animation loop stops after unchanged frames cap with no further changes.
  for (let i = 0; i < 4; i += 1) flushFrame();
  expect(queued.size).toBe(0);

  act(() => {
    b.element.dispatchEvent(new Event('transitionstart', { bubbles: true }));
    b.element.dispatchEvent(new Event('transitionend', { bubbles: true }));
  });
  flushFrame();
  expect(queued.size).toBe(0);
});

it('compares measure models structurally without stringifying', () => {
  const a = createRectElement({ x: 0, y: 0, width: 100, height: 40 });
  const b = createRectElement({ x: 120, y: 0, width: 100, height: 40 });
  a.element.style.fontSize = '14px';
  b.element.style.fontSize = '16px';
  const state: DesignReviewMeasureState = {
    ...createDesignReviewMeasureState(),
    a: a.element,
    b: b.element,
    slot: null,
  };
  const first = readMeasurePair(state);
  const second = readMeasurePair(state);
  expect(measureModelsEqual(first, second)).toBe(true);

  b.element.style.fontSize = '18px';
  const third = readMeasurePair(state);
  expect(measureModelsEqual(first, third)).toBe(false);
});

it('renders active slot state, geometry metrics, diff counts, and empty differences', () => {
  const a = createRectElement({ x: 10, y: 20, width: 100, height: 40 });
  const b = createRectElement({ x: 130, y: 20, width: 80, height: 40 });
  a.element.style.fontSize = '14px';
  b.element.style.fontSize = '18px';
  const state: DesignReviewMeasureState = {
    ...createDesignReviewMeasureState(),
    a: a.element,
    b: b.element,
    slot: 'b',
  };
  const model = readMeasurePair(state);
  act(() =>
    root.render(<DesignReviewMeasureSection state={state} model={model} current={b.element} />)
  );

  expect(
    host
      .querySelector('[data-ui="content.design-review.measure-target.b"]')
      ?.getAttribute('data-active')
  ).toBe('true');
  expect(
    host.querySelector('[data-ui="content.design-review.measure-geometry"]')?.textContent
  ).toContain('100 × 40');
  const textDiff = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.measure-difference.text"]'
  );
  expect(textDiff?.open).toBe(true);
  expect(textDiff?.textContent).toContain('14px');
  expect(textDiff?.textContent).toContain('18px');
  expect(textDiff?.textContent).not.toContain('A · 14px');
  expect(
    host.querySelector('[data-ui="content.design-review.measure-geometry"]')?.textContent
  ).toContain('-20 × 0');
  const diffTable = host.querySelector<HTMLTableElement>(
    '[data-ui="content.design-review.measure-diff-table.text"]'
  )!;
  expect(diffTable.tagName).toBe('TABLE');
  expect(
    [...diffTable.querySelectorAll('thead th[scope="col"]')].map((cell) => cell.textContent)
  ).toEqual(['Property', 'A', 'B']);
  const firstDiffRow = diffTable.querySelector('tbody tr')!;
  expect(firstDiffRow.querySelector('th[scope="row"]')?.textContent).toBe(
    translate('content.designReview.fontSize')
  );
  expect([...firstDiffRow.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
    '14px',
    '18px',
  ]);

  const pairActions = host.querySelector<HTMLElement>(
    '[data-ui="content.design-review.measure-pair-actions"]'
  )!;
  expect(pairActions.className).toContain('flex-wrap');
  const swap = pairActions.querySelector<HTMLButtonElement>('[aria-label="Swap A and B"]')!;
  const reset = pairActions.querySelector<HTMLButtonElement>('[aria-label="Reset measurement"]')!;
  expect(swap.textContent).toContain('Swap A and B');
  expect(reset.textContent).toContain('Reset measurement');
  expect(swap.hasAttribute('title')).toBe(false);
  expect(reset.hasAttribute('title')).toBe(false);
  const targetSlot = host.querySelector('[data-ui="content.design-review.measure-target.a"]')!;
  expect(targetSlot.querySelector('span.truncate')?.hasAttribute('title')).toBe(false);
  for (const actionButton of [swap, reset]) {
    expect(actionButton.className).toContain('!h-auto');
    expect(actionButton.className).toContain('!whitespace-normal');
    expect(actionButton.className).toContain('max-w-full');
  }
  act(() => {
    swap.click();
    reset.click();
  });
  expect(selectionMocks.swapDesignReviewMeasureTargets).toHaveBeenCalledOnce();
  expect(selectionMocks.clearDesignReviewMeasure).toHaveBeenCalledOnce();

  const chooseA = host.querySelector<HTMLButtonElement>('[aria-label="Choose A"]')!;
  act(() => chooseA.click());
  expect(selectionMocks.beginDesignReviewMeasureSelection).toHaveBeenCalledWith('a');

  // Matching properties show explicit empty state.
  b.element.style.fontSize = '14px';
  const equalModel = readMeasurePair({ ...state, slot: null });
  act(() =>
    root.render(
      <DesignReviewMeasureSection
        state={{ ...state, slot: null }}
        model={equalModel}
        current={null}
      />
    )
  );
  expect(host.textContent).toContain('The compared CSS properties are equal.');
});

it('switches the only open difference group directly without a transient native expansion', () => {
  const a = createRectElement({ x: 10, y: 20, width: 100, height: 40 });
  const b = createRectElement({ x: 130, y: 20, width: 80, height: 40 });
  a.element.style.cssText = 'font-size:14px;background-color:red';
  b.element.style.cssText = 'font-size:18px;background-color:blue';
  const state: DesignReviewMeasureState = {
    ...createDesignReviewMeasureState(),
    a: a.element,
    b: b.element,
    slot: 'b',
  };
  act(() =>
    root.render(
      <DesignReviewMeasureSection
        state={state}
        model={readMeasurePair(state)}
        current={b.element}
      />
    )
  );
  const group = (name: string) =>
    host.querySelector<HTMLDetailsElement>(
      `[data-ui="content.design-review.measure-difference.${name}"]`
    )!;
  const openGroups = () => [...host.querySelectorAll('details[open]')];
  expect(openGroups()).toEqual([group('text')]);

  const switchGroup = (name: string) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => group(name).querySelector('summary')!.dispatchEvent(event));
    // Prevent the browser from opening a second group before the owner's update.
    expect(event.defaultPrevented).toBe(true);
  };
  switchGroup('fill');
  expect(openGroups()).toEqual([group('fill')]);
  act(() => group('text').dispatchEvent(new Event('toggle')));
  expect(openGroups()).toEqual([group('fill')]);
  switchGroup('fill');
  expect(openGroups()).toEqual([]);
  switchGroup('text');
  expect(openGroups()).toEqual([group('text')]);
});
