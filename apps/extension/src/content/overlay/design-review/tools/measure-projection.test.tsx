// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { createDesignReviewMeasureState } from '../../../selection/design-review/measure';
import { readMeasurePair } from './measure-model';
import { DesignReviewMeasureProjection } from './measure-projection';

afterEach(() => document.body.replaceChildren());

function target(x: number, y: number) {
  const element = document.createElement('div');
  document.body.append(element);
  const rect = DOMRect.fromRect({ x, y, width: 100, height: 40 });
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect,
  });
  Object.defineProperty(element, 'getClientRects', { value: () => [rect] });
  return element;
}

it('keeps the live projection passive and hides it when the tool is inactive', () => {
  const a = target(100, 200),
    b = target(216, 260);
  const model = readMeasurePair({ ...createDesignReviewMeasureState(), a, b, slot: null });
  const source = [a.outerHTML, b.outerHTML];
  expect(renderToStaticMarkup(<DesignReviewMeasureProjection model={model} active={false} />)).toBe(
    ''
  );
  // Parse trusted React output with a DOM parser without changing page source.
  const doc = new DOMParser().parseFromString(
    renderToStaticMarkup(<DesignReviewMeasureProjection model={model} active />),
    'text/html'
  );
  expect(doc.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(doc.querySelector('svg')?.classList.contains('pointer-events-none')).toBe(true);
  expect(
    doc.querySelectorAll('[data-ui="content.design-review.measure-target-label"]')
  ).toHaveLength(2);
  const labels = doc.querySelectorAll('[data-ui="content.design-review.measure-guide-label"]');
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) {
    expect(Number(label.getAttribute('x'))).toBeGreaterThanOrEqual(0);
    expect(Number(label.getAttribute('y'))).toBeGreaterThanOrEqual(68);
    expect(
      Number(label.getAttribute('x')) + Number(label.getAttribute('width'))
    ).toBeLessThanOrEqual(window.innerWidth);
    expect(
      Number(label.getAttribute('y')) + Number(label.getAttribute('height'))
    ).toBeLessThanOrEqual(window.innerHeight);
  }
  expect([a.outerHTML, b.outerHTML]).toEqual(source);
});

// The panel and projection share the sampled pair but keep selection in its owner.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { translate } from '../../../../platform/i18n';
import { DesignReviewMeasureSection, useDesignReviewMeasureModel } from './measure';
import type { DesignReviewMeasureState } from '../../../selection/design-review/measure';
import * as selection from '../../../selection/design-review';

vi.mock('../../../selection/design-review', () => ({
  beginDesignReviewMeasureSelection: vi.fn(),
  acceptDesignReviewMeasureSelection: vi.fn(),
  swapDesignReviewMeasureTargets: vi.fn(),
  clearDesignReviewMeasure: vi.fn(),
  clearDesignReviewMeasureB: vi.fn(),
}));

let panelRoot: Root | undefined;
afterEach(() => {
  act(() => panelRoot?.unmount());
  panelRoot = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function mountPanel(state: DesignReviewMeasureState, current: Element | null = null) {
  const host = document.createElement('div');
  document.body.append(host);
  panelRoot = createRoot(host);
  const update = (next: DesignReviewMeasureState, selected: Element | null = current) =>
    act(() =>
      panelRoot!.render(
        <DesignReviewMeasureSection state={next} model={readMeasurePair(next)} current={selected} />
      )
    );
  update(state);
  return { host, update };
}

function button(host: HTMLElement, key: Parameters<typeof translate>[0]) {
  const result = Array.from(host.querySelectorAll('button')).find(
    (item) =>
      item.getAttribute('aria-label') === translate(key) || item.textContent === translate(key)
  );
  if (!result) throw new Error(`Missing button: ${key}`);
  return result;
}

it('guards incomplete selection and routes choose, accept, swap and clear controls to the selection owner', () => {
  const initial = createDesignReviewMeasureState();
  const a = target(100, 200),
    b = target(216, 260);
  a.id = 'first';
  const { host, update } = mountPanel(initial, a);
  expect(button(host, 'content.designReview.measureChooseB').disabled).toBe(true);
  expect(button(host, 'content.designReview.measureSwap').disabled).toBe(true);
  expect(button(host, 'content.designReview.measureClear').disabled).toBe(true);
  act(() => button(host, 'content.designReview.measureChooseA').click());
  expect(selection.beginDesignReviewMeasureSelection).toHaveBeenCalledWith('a');
  const accept = Array.from(host.querySelectorAll('button')).find(
    (item) =>
      item.textContent ===
      translate('content.designReview.measureUseCurrent').replace('{slot}', 'A')
  )!;
  act(() => accept.click());
  expect(selection.acceptDesignReviewMeasureSelection).toHaveBeenCalledOnce();
  const pair = { ...initial, a, b, slot: null };
  update(pair);
  expect(host.textContent).toContain('div#first');
  expect(button(host, 'content.designReview.measureChooseA').textContent).toBe(
    translate('content.designReview.measureReplace')
  );
  act(() => {
    button(host, 'content.designReview.measureChooseB').click();
    button(host, 'content.designReview.measureSwap').click();
    button(host, 'content.designReview.measureClearB').click();
    button(host, 'content.designReview.measureClear').click();
  });
  expect(selection.beginDesignReviewMeasureSelection).toHaveBeenLastCalledWith('b');
  expect(selection.swapDesignReviewMeasureTargets).toHaveBeenCalledOnce();
  expect(selection.clearDesignReviewMeasureB).toHaveBeenCalledOnce();
  expect(selection.clearDesignReviewMeasure).toHaveBeenCalledOnce();
});

it('rejects duplicate or detached current targets and explains unavailable accepted targets', () => {
  const a = target(100, 200),
    b = target(216, 260);
  const state = { ...createDesignReviewMeasureState(), a, slot: 'b' as const };
  const { host, update } = mountPanel(state, a);
  const acceptText = translate('content.designReview.measureUseCurrent').replace('{slot}', 'B');
  expect(host.textContent).not.toContain(acceptText);
  update(state, b);
  expect(host.textContent).toContain(acceptText);
  b.remove();
  update(state, b);
  expect(host.textContent).not.toContain(acceptText);
  update({ ...state, b, slot: null });
  expect(host.textContent).toContain(translate('content.designReview.measureUnavailable'));
  expect(host.textContent).toContain(translate('content.designReview.measureUnavailableHint'));
  expect(host.querySelector('[data-ui="content.design-review.measure-geometry"]')).toBeNull();
  update({ ...state, b: a, slot: 'a' }, a);
  expect(host.textContent).not.toContain(
    translate('content.designReview.measureUseCurrent').replace('{slot}', 'A')
  );
});

it('shows preview geometry, containment and difference disclosures without editing source styles', () => {
  const a = target(100, 200),
    b = target(216, 260);
  const initial = { ...createDesignReviewMeasureState(), a, b, slot: null };
  const { host, update } = mountPanel(initial);
  expect(host.textContent).toContain(translate('content.designReview.measureGapX'));
  expect(host.textContent).toContain(translate('content.designReview.measureGapY'));
  expect(host.textContent).toContain(translate('content.designReview.measureNoDifferences'));
  a.style.fontSize = '16px';
  b.style.fontSize = '20px';
  a.style.opacity = '0.5';
  b.style.width = '80px';
  const before = [a.outerHTML, b.outerHTML];
  update({ ...initial, preview: b, slot: 'b' });
  const readTargetLabels = () =>
    Array.from(
      host.querySelectorAll(
        '[data-ui="content.design-review.measure-geometry"] > div:first-child > div > span:first-child'
      )
    ).map((node) => node.textContent);
  const readDifferenceCells = (group: string, property: string) => {
    const table = host.querySelector(
      `[data-ui="content.design-review.measure-diff-table.${group}"]`
    );
    expect(
      Array.from(table?.querySelectorAll('thead th') ?? []).map((node) => node.textContent)
    ).toEqual([translate('content.designReview.reportProperty'), 'A', 'B']);
    const row = [...(table?.querySelectorAll('tbody tr') ?? [])].find(
      (candidate) => candidate.querySelector('th')?.textContent === property
    );
    return Array.from(row?.querySelectorAll('td') ?? []).map((cell) => cell.textContent);
  };
  const geometryLabelsB = readTargetLabels();
  expect(geometryLabelsB).toEqual(['A', `B · ${translate('content.designReview.measurePreview')}`]);
  expect(host.textContent).toContain(translate('content.designReview.measurePreview'));
  expect(readDifferenceCells('text', translate('content.designReview.fontSize'))).toEqual([
    '16px',
    '20px',
  ]);

  const altA = target(80, 180);
  update({ ...initial, preview: altA, slot: 'a' });
  expect(readTargetLabels()).toEqual([
    `A · ${translate('content.designReview.measurePreview')}`,
    'B',
  ]);
  update({ ...initial, preview: b, slot: 'b' });
  const fill = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.measure-difference.fill"]'
  )!;
  const summary = fill.querySelector('summary');
  if (!summary) throw new Error('Expected appearance disclosure');
  act(() => summary.click());
  expect(fill.open).toBe(true);
  expect(host.querySelectorAll('details[open]')).toHaveLength(1);
  expect(readDifferenceCells('fill', 'opacity')).toEqual(['0.5', '1']);
  act(() => summary.click());
  expect(fill.open).toBe(false);
  const inside = target(110, 210);
  Object.defineProperty(inside, 'getBoundingClientRect', {
    configurable: true,
    value: () => DOMRect.fromRect({ x: 110, y: 210, width: 20, height: 10 }),
  });
  update({ ...initial, b: inside });
  expect(host.textContent).toContain(translate('content.designReview.measureOverlapX'));
  expect(host.textContent).toContain(translate('content.designReview.measureOverlapY'));
  expect(host.textContent).toContain(
    translate('content.designReview.measureInsets').replace('{outer}', 'A').replace('{inner}', 'B')
  );
  update({ ...initial, a: inside, b: a });
  expect(host.textContent).toContain(
    translate('content.designReview.measureInsets').replace('{outer}', 'B').replace('{inner}', 'A')
  );
  expect([a.outerHTML, b.outerHTML]).toEqual(before);
});

function createRafHarness() {
  let nextId = 1;
  const pending = new Map<number, FrameRequestCallback>();
  const request = vi.fn((callback: FrameRequestCallback) => {
    const id = nextId++;
    pending.set(id, callback);
    return id;
  });
  const cancel = vi.fn((id: number) => {
    pending.delete(id);
  });
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const flushNext = (time = 16) => {
    const first = pending.entries().next().value as [number, FrameRequestCallback] | undefined;
    if (!first) return false;
    pending.delete(first[0]);
    act(() => first[1](time));
    return true;
  };
  return { request, cancel, pending, flushNext };
}

function LiveMeasureOutput({
  active,
  value,
}: {
  active: boolean;
  value?: DesignReviewMeasureState;
}) {
  const model = useDesignReviewMeasureModel(value, active);
  return (
    <output>
      {model.kind === 'ready'
        ? `${model.rectA.x},${model.rectA.width}:${model.differences
            .flatMap((group) => group.values)
            .map((item) => item.b)
            .join(',')}`
        : model.kind}
    </output>
  );
}

it('refreshes live measurements on mutation/scroll, stays idle at rest, and cleans up on unmount', async () => {
  const raf = createRafHarness();
  let rectA = DOMRect.fromRect({ x: 100, y: 200, width: 100, height: 40 });
  const a = target(100, 200),
    b = target(216, 260);
  Object.defineProperty(a, 'getBoundingClientRect', {
    configurable: true,
    value: () => rectA,
  });
  const state = { ...createDesignReviewMeasureState(), a, b, slot: null };
  const host = document.createElement('div');
  document.body.append(host);
  panelRoot = createRoot(host);

  act(() => panelRoot!.render(<LiveMeasureOutput active={false} />));
  expect(host.textContent).toBe('incomplete');
  expect(raf.request).not.toHaveBeenCalled();

  act(() => panelRoot!.render(<LiveMeasureOutput active value={state} />));
  expect(host.textContent).toBe('100,100:');
  // Idle at rest: 0 rAF scheduled.
  expect(raf.request).not.toHaveBeenCalled();

  b.style.fontSize = '24px';
  await act(async () => Promise.resolve());
  expect(raf.request).toHaveBeenCalledTimes(1);
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('24px');
  // No recurring polling after settling.
  expect(raf.pending.size).toBe(0);

  rectA = DOMRect.fromRect({ x: 140, y: 200, width: 120, height: 40 });
  act(() => {
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
  });
  // Scroll + resize coalesce into one rAF.
  expect(raf.request).toHaveBeenCalledTimes(2);
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('140,120:');
  expect(raf.pending.size).toBe(0);

  b.remove();
  await act(async () => Promise.resolve());
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toBe('unavailable');

  act(() => window.dispatchEvent(new Event('scroll')));
  const pendingInactiveId = Array.from(raf.pending.keys())[0]!;
  act(() => panelRoot!.render(<LiveMeasureOutput active={false} value={state} />));
  expect(raf.cancel).toHaveBeenCalledWith(pendingInactiveId);

  act(() => panelRoot!.render(<LiveMeasureOutput active value={state} />));
  act(() => window.dispatchEvent(new Event('scroll')));
  const pendingUnmountId = Array.from(raf.pending.keys())[0]!;
  act(() => panelRoot!.unmount());
  panelRoot = undefined;
  expect(raf.cancel).toHaveBeenCalledWith(pendingUnmountId);
});

it('tracks shadow scroll/mutation, non-target layout/font shifts, and outer iframe movement', async () => {
  const raf = createRafHarness();
  let layoutShiftCallback: ((list: { getEntries(): unknown[] }) => void) | null = null;
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      constructor(cb: (list: { getEntries(): unknown[] }) => void) {
        layoutShiftCallback = cb;
      }
      observe() {}
      disconnect() {}
    }
  );
  const fontTarget = new EventTarget();
  Object.defineProperty(document, 'fonts', { configurable: true, value: fontTarget });

  const shadowHost = document.createElement('div');
  document.body.append(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: 'open' });
  const shadowScroller = document.createElement('div');
  const a = document.createElement('div');
  shadowScroller.append(a);
  shadow.append(shadowScroller);
  let rectA = DOMRect.fromRect({ x: 20, y: 40, width: 100, height: 40 });
  Object.defineProperty(a, 'getBoundingClientRect', { configurable: true, value: () => rectA });
  Object.defineProperty(a, 'getClientRects', { configurable: true, value: () => [rectA] });
  const b = target(200, 40);

  const unrelatedText = document.createTextNode('before');
  const sibling = document.createElement('p');
  sibling.append(unrelatedText);
  const img = document.createElement('img');
  document.body.append(sibling, img);

  const host = document.createElement('div');
  document.body.append(host);
  panelRoot = createRoot(host);
  const state = { ...createDesignReviewMeasureState(), a, b, slot: null };
  act(() => panelRoot!.render(<LiveMeasureOutput active value={state} />));
  expect(raf.request).not.toHaveBeenCalled();

  // Internal shadow scroll triggers re-sample.
  rectA = DOMRect.fromRect({ x: 35, y: 40, width: 100, height: 40 });
  act(() => shadowScroller.dispatchEvent(new Event('scroll')));
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('35,100:');

  // Internal shadow mutation triggers re-sample.
  rectA = DOMRect.fromRect({ x: 45, y: 40, width: 100, height: 40 });
  const shadowNote = document.createElement('span');
  shadow.append(shadowNote);
  await act(async () => Promise.resolve());
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('45,100:');

  // Non-target characterData mutation triggers re-sample.
  rectA = DOMRect.fromRect({ x: 55, y: 40, width: 100, height: 40 });
  unrelatedText.data = 'after longer text';
  await act(async () => Promise.resolve());
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('55,100:');

  // Image load (capture) triggers re-sample.
  rectA = DOMRect.fromRect({ x: 65, y: 40, width: 100, height: 40 });
  act(() => img.dispatchEvent(new Event('load')));
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('65,100:');

  // Font loadingdone triggers re-sample.
  rectA = DOMRect.fromRect({ x: 75, y: 40, width: 100, height: 40 });
  act(() => fontTarget.dispatchEvent(new Event('loadingdone')));
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('75,100:');

  // Layout shift observer triggers re-sample.
  rectA = DOMRect.fromRect({ x: 85, y: 40, width: 100, height: 40 });
  act(() => layoutShiftCallback?.({ getEntries: () => [{}] }));
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('85,100:');

  // Accessible iframe target observes outer iframe document & cross-realm events.
  const iframe = document.createElement('iframe');
  let iframeRect = DOMRect.fromRect({ x: 10, y: 10, width: 300, height: 200 });
  Object.defineProperty(iframe, 'getBoundingClientRect', {
    configurable: true,
    value: () => iframeRect,
  });
  document.body.append(iframe);
  const frameDoc = iframe.contentDocument!;
  const frameTarget = frameDoc.createElement('div');
  frameDoc.body.append(frameTarget);
  const frameTargetRect = DOMRect.fromRect({ x: 5, y: 5, width: 60, height: 30 });
  Object.defineProperty(frameTarget, 'getBoundingClientRect', {
    configurable: true,
    value: () => frameTargetRect,
  });
  Object.defineProperty(frameTarget, 'getClientRects', {
    configurable: true,
    value: () => [frameTargetRect],
  });

  const iframeState = { ...createDesignReviewMeasureState(), a: frameTarget, b, slot: null };
  act(() => panelRoot!.render(<LiveMeasureOutput active value={iframeState} />));
  expect(host.textContent).toContain('15,60:');
  expect(raf.pending.size).toBe(0);

  // Outer iframe moves when top document scrolls.
  iframeRect = DOMRect.fromRect({ x: 50, y: 10, width: 300, height: 200 });
  act(() => window.dispatchEvent(new Event('scroll')));
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('55,60:');

  // Cross-realm transitionstart inside iframe is recognized despite instanceof window.Node === false.
  expect(frameTarget instanceof window.Node).toBe(false);
  const frameTransitionStart = new Event('transitionstart', { bubbles: true });
  Object.defineProperty(frameTransitionStart, 'propertyName', { value: 'transform' });
  act(() => frameTarget.dispatchEvent(frameTransitionStart));
  expect(raf.pending.size).toBe(1);
});

it('tracks concurrent target/ancestor animations independently and bounds already-active animations', () => {
  const raf = createRafHarness();
  const ancestor = document.createElement('section');
  const sibling = document.createElement('div');
  const a = document.createElement('div');
  ancestor.append(a);
  document.body.append(ancestor, sibling);
  let rectA = DOMRect.fromRect({ x: 100, y: 200, width: 100, height: 40 });
  Object.defineProperty(a, 'getBoundingClientRect', { configurable: true, value: () => rectA });
  Object.defineProperty(a, 'getClientRects', { configurable: true, value: () => [rectA] });
  const b = target(250, 200);

  const host = document.createElement('div');
  document.body.append(host);
  panelRoot = createRoot(host);
  const state = { ...createDesignReviewMeasureState(), a, b, slot: null };
  act(() => panelRoot!.render(<LiveMeasureOutput active value={state} />));
  expect(raf.pending.size).toBe(0);

  const startSlide = new Event('animationstart', { bubbles: true });
  Object.defineProperty(startSlide, 'animationName', { value: 'slide' });
  const startTransform = new Event('transitionstart', { bubbles: true });
  Object.defineProperty(startTransform, 'propertyName', { value: 'transform' });

  act(() => {
    a.dispatchEvent(startSlide);
    ancestor.dispatchEvent(startTransform);
  });
  expect(raf.pending.size).toBe(1);

  // Unrelated animationend does not stop active tracking.
  const unrelatedEnd = new Event('animationend', { bubbles: true });
  Object.defineProperty(unrelatedEnd, 'animationName', { value: 'other' });
  act(() => sibling.dispatchEvent(unrelatedEnd));

  // Ending only 'slide' keeps tracking ancestor's 'transform' transition.
  const endSlide = new Event('animationend', { bubbles: true });
  Object.defineProperty(endSlide, 'animationName', { value: 'slide' });
  act(() => a.dispatchEvent(endSlide));

  rectA = DOMRect.fromRect({ x: 110, y: 200, width: 100, height: 40 });
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('110,100:');
  // Ancestor transition is still active -> next frame scheduled.
  expect(raf.pending.size).toBe(1);

  // Ending ancestor transition settles after one final sample and stops polling.
  const endTransform = new Event('transitionend', { bubbles: true });
  Object.defineProperty(endTransform, 'propertyName', { value: 'transform' });
  act(() => ancestor.dispatchEvent(endTransform));
  rectA = DOMRect.fromRect({ x: 120, y: 200, width: 100, height: 40 });
  expect(raf.flushNext()).toBe(true);
  expect(host.textContent).toContain('120,100:');
  expect(raf.pending.size).toBe(0);

  // Already-active Web Animation on mount starts tracking and bounds itself when unchanged.
  Object.defineProperty(a, 'getAnimations', {
    configurable: true,
    value: () => [{ playState: 'running' }],
  });
  act(() => panelRoot!.render(<LiveMeasureOutput active={false} value={state} />));
  act(() => panelRoot!.render(<LiveMeasureOutput active value={state} />));
  expect(raf.pending.size).toBe(1);
  // Bounded after MAX_UNCHANGED_ANIMATION_FRAMES (3) unchanged frames -> stops without infinite polling.
  expect(raf.flushNext()).toBe(true);
  expect(raf.flushNext()).toBe(true);
  expect(raf.flushNext()).toBe(true);
  expect(raf.pending.size).toBe(0);
});
