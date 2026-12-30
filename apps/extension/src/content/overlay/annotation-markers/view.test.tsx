// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import {
  browserAnnotationSession,
  type BrowserAnnotationTargetEvidence,
} from '../../parser/page-preparation/annotations';
import {
  initializeContentUiRoots,
  isContentOwnedPassiveChrome,
  PASSIVE_CONTENT_CHROME,
} from '../../platform/dom-host';
import { BrowserAnnotationMarkers } from './view';

let host: HTMLDivElement;
let root: Root;
let animationFrameCallbacks: Map<number, FrameRequestCallback>;
let nextAnimationFrameId: number;

const designTokensStylesheet = readFileSync('packages/ui/src/styles/design-tokens.css', 'utf8');

function readHexTokenValues(token: string): string[] {
  const [sharedSection = '', themedRest = ''] = designTokensStylesheet.split(
    "\n:root,\n.sniptale-theme-dark,\n[data-theme='dark'],"
  );
  const [darkSection = '', lightSection = ''] = themedRest.split(
    "\n.sniptale-theme-light,\n[data-theme='light'],"
  );
  const collect = (section: string, target: Map<string, string>) => {
    for (const line of section.split('\n')) {
      const match = line.trim().match(/^(--[\w-]+):\s*([^;]+);?$/);
      if (match) target.set(match[1]!, match[2]!.trim());
    }
  };
  const shared = new Map<string, string>();
  collect(sharedSection, shared);
  return [darkSection, lightSection].flatMap((section) => {
    const declarations = new Map(shared);
    collect(section, declarations);
    let value = declarations.get(token);
    let hops = 0;
    while (value && value.startsWith('var(') && hops < 5) {
      hops += 1;
      const refMatch = value.match(/^var\((--[\w-]+)\)$/);
      value = refMatch ? declarations.get(refMatch[1]!) : undefined;
    }
    return value && /^#[0-9a-f]{6}$/i.test(value) ? [value] : [];
  });
}

function relativeLuminance(hex: string): number {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((value) => Number.parseInt(value, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrastRatio(left: string, right: string): number {
  const [lighter, darker] = [relativeLuminance(left), relativeLuminance(right)].sort(
    (first, second) => second - first
  );
  return (lighter! + 0.05) / (darker! + 0.05);
}

function createEvidence(selector: string): BrowserAnnotationTargetEvidence {
  return {
    fileLabel: selector,
    frame: { kind: 'top-document' },
    locator: selector,
    nodePosition: { x: 10, y: 20 },
    pageUrl: 'https://example.test',
    targetPath: selector,
    targetSelector: selector,
    targetText: selector,
    viewport: { height: 720, width: 1280 },
  };
}

function appendVisible<T extends Element>(
  target: T,
  rect: { height?: number; left?: number; top?: number; width?: number } = {},
  parent: ParentNode = document.body
): T {
  setVisibleRect(target, rect);
  parent.append(target);
  return target;
}

function setVisibleRect(
  target: Element,
  rect: { height?: number; left?: number; top?: number; width?: number }
): void {
  const targetRect = DOMRect.fromRect({
    height: rect.height ?? 40,
    width: rect.width ?? 80,
    x: rect.left ?? 30,
    y: rect.top ?? 50,
  });
  Object.defineProperty(target, 'getBoundingClientRect', {
    configurable: true,
    value: () => targetRect,
  });
  Object.defineProperty(target, 'getClientRects', {
    configurable: true,
    value: () => ({
      0: targetRect,
      [Symbol.iterator]: () => [targetRect][Symbol.iterator](),
      item: (index: number) => (index === 0 ? targetRect : null),
      length: 1,
    }),
  });
}

function addComment(target: Element, comment: string, selector: string): void {
  browserAnnotationSession.setComment({ comment, evidence: createEvidence(selector), target });
}

async function renderMarkers(): Promise<void> {
  await act(async () => {
    root.render(<BrowserAnnotationMarkers />);
  });
}

function runAnimationFrame(): void {
  const callbacks = Array.from(animationFrameCallbacks.entries());
  callbacks.forEach(([id]) => animationFrameCallbacks.delete(id));
  act(() => callbacks.forEach(([, callback]) => callback(performance.now())));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerHeight', 720);
  vi.stubGlobal('innerWidth', 1280);
  animationFrameCallbacks = new Map();
  nextAnimationFrameId = 1;
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      const id = nextAnimationFrameId;
      nextAnimationFrameId += 1;
      animationFrameCallbacks.set(id, callback);
      return id;
    })
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => {
      animationFrameCallbacks.delete(id);
    })
  );
  browserAnnotationSession.resetForDocument();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('projects numbered accessible markers for HTML, SVG, iframe-inner, and iframe targets', async () => {
  const html = appendVisible(document.createElement('section'));
  const svg = appendVisible(document.createElementNS('http://www.w3.org/2000/svg', 'svg'), {
    left: 110,
    top: 40,
    width: 100,
    height: 60,
  });
  const svgText = appendVisible(
    document.createElementNS('http://www.w3.org/2000/svg', 'text'),
    { left: 120 },
    svg
  );
  const iframe = appendVisible(document.createElement('iframe'), { left: 220, width: 240 });
  Object.defineProperty(iframe, 'clientLeft', { configurable: true, value: 10 });
  Object.defineProperty(iframe, 'clientTop', { configurable: true, value: 6 });
  const iframeTarget = appendVisible(
    iframe.contentDocument!.createElement('button'),
    { left: 10, top: 15 },
    iframe.contentDocument!.body
  );
  const opaqueIframe = appendVisible(document.createElement('iframe'), { left: 520 });

  addComment(html, 'HTML comment', '#html');
  addComment(svgText, 'SVG comment', '#svg');
  addComment(iframeTarget, 'Inner comment', 'iframe => #inner');
  addComment(opaqueIframe, 'Iframe comment', '#opaque');
  await renderMarkers();

  const markers = Array.from(
    document.querySelectorAll<HTMLElement>('[data-ui="content.annotation-marker-button"]')
  );
  expect(markers.map((marker) => marker.textContent)).toEqual(['1', '2', '3', '4']);
  expect(markers[0]?.getAttribute('aria-label')).toBe('Замечание 1: Доработать');
  expect(markers[0]?.hasAttribute('aria-describedby')).toBe(false);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  const iframeInnerMarker = document.querySelector<HTMLElement>('[data-annotation-id="3"]');
  expect(iframeInnerMarker?.style.left).toBe('308px');
  expect(iframeInnerMarker?.style.top).toBe('59px');

  act(() => markers[0]?.focus());
  expect(document.activeElement).toBe(markers[0]);
  const firstTooltip = document.getElementById(markers[0]!.getAttribute('aria-describedby')!);
  expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
  expect(firstTooltip?.getAttribute('role')).toBe('tooltip');
  expect(firstTooltip?.textContent).toContain('HTML comment');

  const markerLayer = document.querySelector('[data-ui="content.annotation-markers"]');
  const firstMarkerGroup = document.querySelector('[data-ui="content.annotation-marker"]');
  for (const [name, value] of Object.entries(PASSIVE_CONTENT_CHROME)) {
    expect(markerLayer?.getAttribute(name)).toBe(value);
    expect(firstMarkerGroup?.getAttribute(name)).toBe(value);
    expect(markers[0]?.getAttribute(name)).toBe(value);
    expect(firstTooltip?.getAttribute(name)).toBeNull();
  }
  expect(html.children).toHaveLength(0);
  expect(svgText.children).toHaveLength(0);
  expect(opaqueIframe.children).toHaveLength(0);
});

it('closes an active marker editor and suppresses its duplicate comment tooltip', async () => {
  const target = appendVisible(document.createElement('p'));
  addComment(target, 'Already open', '#active-comment');
  const onCloseRecord = vi.fn();
  const onOpenRecord = vi.fn(() => true);
  await act(async () => {
    root.render(
      <BrowserAnnotationMarkers
        activeTarget={target}
        interactive
        onCloseRecord={onCloseRecord}
        onOpenRecord={onOpenRecord}
      />
    );
  });

  const marker = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  act(() => marker?.focus());
  expect(marker?.hasAttribute('aria-describedby')).toBe(false);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();

  act(() => marker?.click());

  expect(onCloseRecord).toHaveBeenCalledOnce();
  expect(onOpenRecord).not.toHaveBeenCalled();
});

it('registers marker projection and note as passive while keeping its tooltip interactive', async () => {
  act(() => root.unmount());
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  const shadowRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(shadowRoot);
  host = document.createElement('div');
  shadowRoot.append(host);
  root = createRoot(host);
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'Registered marker', '#registered');

  await renderMarkers();

  const markerLayer = shadowRoot.querySelector('[data-ui="content.annotation-markers"]');
  const markerGroup = shadowRoot.querySelector('[data-ui="content.annotation-marker"]');
  const markerNote = shadowRoot.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  act(() => markerNote?.focus());
  const tooltip = shadowRoot.querySelector('[role="tooltip"]');
  expect(tooltip?.querySelector('.border-t')?.className).toContain('border-transparent');
  expect(isContentOwnedPassiveChrome(markerLayer)).toBe(true);
  expect(isContentOwnedPassiveChrome(markerGroup)).toBe(true);
  expect(isContentOwnedPassiveChrome(markerNote)).toBe(true);
  expect(tooltip).not.toBeNull();
  expect(isContentOwnedPassiveChrome(tooltip)).toBe(false);
  expect(markerNote?.querySelector('svg')?.getAttribute('class')).toContain('pointer-events-none');
  const noteText = Array.from(markerNote?.children ?? []).find(
    (element) => element.tagName === 'SPAN'
  );
  expect(noteText?.getAttribute('class')).toContain('pointer-events-none');
});

it('keeps compact pin text and neutral internal focus geometry above theme contrast on an accent host', async () => {
  document.body.style.backgroundColor = '#f97316';
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'Contrast', '#contrast');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  expect(marker?.className).toContain('h-6');
  expect(marker?.className).toContain('bg-[var(--sniptale-color-surface-canvas)]');
  expect(marker?.className).toContain('text-[var(--sniptale-color-text-primary)]');
  expect(marker?.className).toContain('border-[color:var(--sniptale-color-border-strong)]');
  expect(marker?.style.borderWidth).toBe('2px');
  expect(marker?.className).toContain(
    'focus-visible:border-[color:var(--sniptale-color-focus-ring)]'
  );
  expect(marker?.className).not.toContain(
    'focus-visible:border-[color:var(--sniptale-color-accent)]'
  );
  expect(marker?.className).not.toContain('focus-visible:outline');
  act(() => marker?.focus());
  expect(document.activeElement).toBe(marker);

  const backgrounds = readHexTokenValues('--sniptale-color-surface-canvas');
  const foregrounds = readHexTokenValues('--sniptale-color-text-primary');
  const focusColors = readHexTokenValues('--sniptale-color-focus-ring');
  expect(backgrounds).toHaveLength(2);
  expect(focusColors).toHaveLength(2);
  backgrounds.forEach((background, index) => {
    expect(contrastRatio(foregrounds[index]!, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(focusColors[index]!, background)).toBeGreaterThanOrEqual(3);
  });
});

it('stays completely idle with zero recurring frames and reads target rect once per sample', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  const rectSpy = vi.fn(() => DOMRect.fromRect({ height: 40, width: 80, x: 30, y: 50 }));
  Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: rectSpy });
  addComment(target, 'Idle marker', '#idle');

  await renderMarkers();

  expect(animationFrameCallbacks.size).toBe(0);
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  expect(rectSpy).toHaveBeenCalledTimes(1);
});

it('coalesces window, nested container, and same-origin iframe scroll events into one frame', async () => {
  const scroller = document.createElement('div');
  document.body.append(scroller);
  const nestedTarget = appendVisible(
    document.createElement('div'),
    { left: 30, top: 50, width: 80 },
    scroller
  );
  const iframe = appendVisible(document.createElement('iframe'), {
    height: 200,
    left: 220,
    top: 40,
    width: 240,
  });
  const iframeTarget = appendVisible(
    iframe.contentDocument!.createElement('div'),
    { left: 10, top: 20, width: 60 },
    iframe.contentDocument!.body
  );
  addComment(nestedTarget, 'Nested', '#nested');
  addComment(iframeTarget, 'Iframe', 'iframe => #inner');
  await renderMarkers();

  const nestedMarker = document.querySelector<HTMLElement>('[data-annotation-id="1"]');
  const iframeMarker = document.querySelector<HTMLElement>('[data-annotation-id="2"]');
  expect(nestedMarker?.style.top).toBe('38px');
  expect(iframeMarker?.style.top).toBe('48px');

  setVisibleRect(nestedTarget, { left: 30, top: 150, width: 80 });
  setVisibleRect(iframeTarget, { left: 10, top: 90, width: 60 });
  scroller.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('scroll'));
  iframe.contentDocument!.dispatchEvent(new Event('scroll'));
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  expect(animationFrameCallbacks.size).toBe(1);

  runAnimationFrame();

  expect(nestedMarker?.style.top).toBe('138px');
  expect(iframeMarker?.style.top).toBe('118px');
  expect(animationFrameCallbacks.size).toBe(0);
});

it('tracks target and ancestor resizes via ResizeObserver without idle polling', async () => {
  const observed = new Set<Element>();
  const resizeObserverState: { callback: ResizeObserverCallback | null } = { callback: null };
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeObserverState.callback = callback;
      }
      observe(element: Element) {
        observed.add(element);
      }
      unobserve(element: Element) {
        observed.delete(element);
      }
      disconnect() {
        disconnect();
        observed.clear();
      }
    }
  );

  const ancestor = document.createElement('section');
  document.body.append(ancestor);
  const target = appendVisible(
    document.createElement('div'),
    { left: 30, top: 50, width: 80 },
    ancestor
  );
  addComment(target, 'Resizing', '#resizing');
  await renderMarkers();

  expect(observed.has(target)).toBe(true);
  expect(observed.has(ancestor)).toBe(true);
  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]');
  expect(marker?.style.left).toBe('98px');

  setVisibleRect(target, { left: 130, top: 50, width: 120 });
  const contentRect = DOMRect.fromRect({ height: 40, width: 120, x: 130, y: 50 });
  const boxSize: ResizeObserverSize = { blockSize: 40, inlineSize: 120 };
  const entry: ResizeObserverEntry = {
    borderBoxSize: [boxSize],
    contentBoxSize: [boxSize],
    contentRect,
    devicePixelContentBoxSize: [boxSize],
    target: ancestor,
  };
  resizeObserverState.callback?.([entry], {} as ResizeObserver);
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  runAnimationFrame();

  expect(marker?.style.left).toBe('238px');
  expect(animationFrameCallbacks.size).toBe(0);

  act(() => root.unmount());
  expect(disconnect).toHaveBeenCalledOnce();
});

it('updates on host DOM mutations while ignoring mutations inside the marker overlay', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  addComment(target, 'Mutated', '#mutated');
  await renderMarkers();

  const markerLayer = document.querySelector<HTMLElement>(
    '[data-ui="content.annotation-markers"]'
  )!;
  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(marker.style.left).toBe('98px');

  await act(async () => {
    markerLayer.setAttribute('data-self-test', '1');
    await Promise.resolve();
  });
  expect(requestAnimationFrame).not.toHaveBeenCalled();

  setVisibleRect(target, { left: 230, top: 150, width: 80 });
  await act(async () => {
    target.setAttribute('style', 'transform: translate(200px, 100px)');
    await Promise.resolve();
  });
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  runAnimationFrame();

  expect(marker.style.left).toBe('298px');
  expect(marker.style.top).toBe('138px');
  expect(animationFrameCallbacks.size).toBe(0);
});

it('tracks bounded host transitions while moving and stops polling once settled', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  addComment(target, 'Transitioning', '#transitioning');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  target.dispatchEvent(new Event('transitionstart', { bubbles: true }));
  expect(animationFrameCallbacks.size).toBe(1);

  setVisibleRect(target, { left: 80, top: 50, width: 80 });
  runAnimationFrame();
  expect(marker.style.left).toBe('148px');
  expect(animationFrameCallbacks.size).toBe(1);

  setVisibleRect(target, { left: 130, top: 50, width: 80 });
  target.dispatchEvent(new Event('transitionend', { bubbles: true }));
  runAnimationFrame();
  expect(marker.style.left).toBe('198px');
  expect(animationFrameCallbacks.size).toBe(0);
});

it('stops bounded animation polling when an unrelated host animation does not move any marker', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  const spinner = document.createElement('div');
  document.body.append(spinner);
  addComment(target, 'Static', '#static');
  await renderMarkers();

  spinner.dispatchEvent(new Event('animationstart', { bubbles: true }));
  for (let frame = 0; frame < 10 && animationFrameCallbacks.size > 0; frame += 1) {
    runAnimationFrame();
  }

  expect(animationFrameCallbacks.size).toBe(0);
});

it('omits offscreen markers instead of crushing them on the viewport edge and reveals them on scroll', async () => {
  const visibleTarget = appendVisible(document.createElement('div'), {
    left: 30,
    top: 50,
    width: 80,
  });
  const offscreenTarget = appendVisible(document.createElement('div'), {
    left: 30,
    top: 2000,
    width: 80,
  });
  addComment(visibleTarget, 'Above fold', '#above');
  addComment(offscreenTarget, 'Below fold', '#below');
  await renderMarkers();

  expect(document.querySelectorAll('[data-ui="content.annotation-marker"]')).toHaveLength(1);
  expect(document.querySelector('[data-annotation-id="2"]')).toBeNull();

  setVisibleRect(visibleTarget, { left: 30, top: -400, width: 80 });
  setVisibleRect(offscreenTarget, { left: 30, top: 120, width: 80 });
  window.dispatchEvent(new Event('scroll'));
  runAnimationFrame();

  expect(document.querySelectorAll('[data-ui="content.annotation-marker"]')).toHaveLength(1);
  expect(document.querySelector('[data-annotation-id="1"]')).toBeNull();
  expect(document.querySelector<HTMLElement>('[data-annotation-id="2"]')?.style.top).toBe('108px');
});

it('renders a single lazy tooltip only for the hovered or focused pin', async () => {
  const first = appendVisible(document.createElement('div'), { left: 30, top: 50 });
  const second = appendVisible(document.createElement('div'), { left: 230, top: 50 });
  addComment(first, 'First tooltip', '#first');
  addComment(second, 'Second tooltip', '#second');
  await renderMarkers();

  expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
  const groups = document.querySelectorAll<HTMLElement>('[data-ui="content.annotation-marker"]');
  const buttons = document.querySelectorAll<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );

  act(() => {
    groups[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('First tooltip');
  expect(buttons[0]?.getAttribute('aria-describedby')).toBe('sniptale-design-review-feedback-1');
  expect(buttons[1]?.hasAttribute('aria-describedby')).toBe(false);

  act(() => {
    groups[0]?.dispatchEvent(
      new MouseEvent('mouseout', { bubbles: true, relatedTarget: groups[1] ?? null })
    );
    groups[1]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Second tooltip');
  expect(buttons[1]?.getAttribute('aria-describedby')).toBe('sniptale-design-review-feedback-2');

  act(() => {
    groups[1]?.dispatchEvent(
      new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })
    );
  });
  expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
});

it('recomputes tooltip side and bounds after viewport-only size changes', async () => {
  const target = appendVisible(document.createElement('div'), {
    left: 82,
    top: 112,
    width: 80,
  });
  addComment(target, 'Viewport placement', '#viewport');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]');
  const button = marker?.querySelector<HTMLElement>('[data-ui="content.annotation-marker-button"]');
  act(() => button?.focus());
  const tooltipId = button?.getAttribute('aria-describedby');
  let tooltip = tooltipId ? document.getElementById(tooltipId) : null;
  expect(marker?.style.left).toBe('150px');
  expect(marker?.style.right).toBe('');
  expect(marker?.style.top).toBe('100px');
  expect(tooltip?.style.left).toBe('150px');
  expect(tooltip?.style.top).toBe('132px');
  expect(tooltip?.className).toContain('before:-top-2');

  vi.stubGlobal('innerWidth', 200);
  vi.stubGlobal('innerHeight', 150);
  window.dispatchEvent(new Event('resize'));
  runAnimationFrame();

  tooltip = tooltipId ? document.getElementById(tooltipId) : null;
  const tooltipScroll = tooltip?.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-tooltip-scroll"]'
  );
  expect(marker?.style.left).toBe('');
  expect(marker?.style.right).toBe('50px');
  expect(marker?.style.top).toBe('100px');
  expect(tooltip?.style.right).toBe('50px');
  expect(tooltip?.style.bottom).toBe('58px');
  expect(tooltip?.className).toContain('before:-bottom-2');
  expect(tooltip?.className).not.toContain('overflow-y-auto');
  expect(tooltipScroll?.style.maxWidth).toBe('146px');
  expect(tooltipScroll?.style.maxHeight).toBe('88px');
  expect(tooltipScroll?.className).toContain('overflow-y-auto');
});

it('uses a chrome-aware full-viewport fallback for a height-80 viewport', async () => {
  const target = appendVisible(document.createElement('div'), { left: 32, top: 40 });
  addComment(target, 'Small viewport', '#small');
  await renderMarkers();
  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]');
  const button = marker?.querySelector<HTMLElement>('[data-ui="content.annotation-marker-button"]');
  act(() => button?.focus());
  const tooltipId = button?.getAttribute('aria-describedby');

  vi.stubGlobal('innerHeight', 80);
  window.dispatchEvent(new Event('resize'));
  runAnimationFrame();

  const tooltip = tooltipId ? document.getElementById(tooltipId) : null;
  const tooltipScroll = tooltip?.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-tooltip-scroll"]'
  );
  expect(marker?.style.top).toBe('28px');
  expect(tooltip?.style.top).toBe('4px');
  expect(tooltip?.style.bottom).toBe('');
  expect(tooltipScroll?.style.maxHeight).toBe('72px');
  expect(tooltipScroll?.className).toContain('p-1');
  expect(tooltip?.className).not.toContain('before:-top-2');
  expect(tooltip?.className).not.toContain('before:-bottom-2');
  expect(
    Number.parseFloat(tooltip!.style.top) + Number.parseFloat(tooltipScroll!.style.maxHeight)
  ).toBe(76);
});

it('anchors a variable-width focused marker inside the right viewport edge', async () => {
  const snapshot = browserAnnotationSession.captureSnapshot();
  browserAnnotationSession.applySnapshot({ ...snapshot, nextMarkerNumber: 12_345 });
  document.body.style.backgroundColor = '#f97316';
  const target = appendVisible(document.createElement('div'), { left: 1200, width: 80 });
  addComment(target, 'Right edge', '#right-edge');
  await renderMarkers();

  const group = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]');
  const marker = group?.querySelector<HTMLElement>('[data-ui="content.annotation-marker-button"]');
  expect(marker?.textContent).toBe('12345');
  expect(group?.style.left).toBe('');
  expect(group?.style.right).toBe('12px');
  expect(marker?.style.maxWidth).toBe('calc(var(--sniptale-content-ui-viewport-width) - 8px)');
  expect(marker?.style.borderWidth).toBe('2px');
  act(() => marker?.focus());
  expect(group?.style.right).toBe('12px');
  expect(marker?.style.borderWidth).toBe('2px');
});

it('keeps long tooltip content pointer- and keyboard-scrollable from the focused marker', async () => {
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'Long '.repeat(200), '#long');
  await renderMarkers();
  const marker = document.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  act(() => marker?.focus());
  const tooltip = document.getElementById(marker!.getAttribute('aria-describedby')!);
  const tooltipScroll = tooltip?.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-tooltip-scroll"]'
  );
  Object.defineProperty(tooltipScroll, 'clientHeight', { configurable: true, value: 40 });
  Object.defineProperty(tooltipScroll, 'scrollHeight', { configurable: true, value: 200 });
  expect(tooltip?.className).toContain('pointer-events-auto');
  expect(tooltip?.className).not.toContain('overflow-y-auto');
  expect(tooltipScroll?.className).toContain('overflow-y-auto');

  act(() => {
    marker?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
  });
  expect(tooltipScroll?.scrollTop).toBe(24);
  act(() => marker?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' })));
  expect(tooltipScroll?.scrollTop).toBe(160);
  act(() => marker?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' })));
  expect(tooltipScroll?.scrollTop).toBe(0);
  expect(document.activeElement).toBe(marker);

  act(() => marker?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })));
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
});

it('scrolls through a component-local tooltip ref when mounted inside a ShadowRoot', async () => {
  act(() => root.unmount());
  const shadowHost = document.createElement('div');
  const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
  document.body.append(shadowHost);
  host = shadowHost;
  root = createRoot(shadowRoot);
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'Shadow '.repeat(200), '#shadow-scroll');
  await renderMarkers();

  const marker = shadowRoot.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  act(() => marker?.focus());
  const tooltip = shadowRoot.getElementById(marker!.getAttribute('aria-describedby')!);
  const tooltipScroll = tooltip?.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-tooltip-scroll"]'
  );
  Object.defineProperty(tooltipScroll, 'clientHeight', { configurable: true, value: 40 });
  Object.defineProperty(tooltipScroll, 'scrollHeight', { configurable: true, value: 200 });

  act(() => {
    marker?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'PageDown' }));
  });

  expect(tooltipScroll?.scrollTop).toBe(24);
  expect(shadowRoot.activeElement).toBe(marker);
  expect(document.activeElement).toBe(shadowHost);
});

it('publishes the initial live marker during the pre-paint layout commit', () => {
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'First commit', '#first-commit');
  let markerDuringLayoutCommit: Element | null = null;

  act(() => {
    flushSync(() => root.render(<BrowserAnnotationMarkers />));
    markerDuringLayoutCommit = document.querySelector('[data-ui="content.annotation-marker"]');
  });

  expect(markerDuringLayoutCommit).not.toBeNull();
});

it('cleans up pending frames and listeners when all markers are removed or unmounted', async () => {
  await renderMarkers();
  expect(animationFrameCallbacks.size).toBe(0);
  expect(requestAnimationFrame).not.toHaveBeenCalled();

  const target = appendVisible(document.createElement('div'));
  act(() => addComment(target, 'Observe me', '#observed'));
  expect(animationFrameCallbacks.size).toBe(0);

  window.dispatchEvent(new Event('scroll'));
  expect(animationFrameCallbacks.size).toBe(1);
  expect(requestAnimationFrame).toHaveBeenCalledOnce();

  act(() =>
    browserAnnotationSession.setComment({
      comment: '',
      evidence: createEvidence('#observed'),
      target,
    })
  );
  expect(animationFrameCallbacks.size).toBe(0);
  expect(cancelAnimationFrame).toHaveBeenCalledOnce();

  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('resize'));
  expect(requestAnimationFrame).toHaveBeenCalledOnce();
});

it('removes marker projection on session reset', async () => {
  const target = appendVisible(document.createElement('div'));
  addComment(target, 'Reset me', '#reset');
  await renderMarkers();
  expect(document.querySelector('[data-ui="content.annotation-marker"]')).not.toBeNull();

  act(() => browserAnnotationSession.resetForDocument());

  expect(document.querySelector('[data-ui="content.annotation-marker"]')).toBeNull();
});

it('omits a disconnected target, restores it if re-attached, and never rebinds an SPA replacement', async () => {
  const original = appendVisible(document.createElement('div'));
  original.id = 'same';
  addComment(original, 'Original only', '#same');
  await renderMarkers();

  const replacement = appendVisible(document.createElement('div'));
  replacement.id = 'same';
  await act(async () => {
    original.replaceWith(replacement);
    await Promise.resolve();
  });
  runAnimationFrame();

  expect(document.querySelector('[data-ui="content.annotation-marker"]')).toBeNull();
  expect(browserAnnotationSession.getAnnotationId(replacement)).toBeNull();
  expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.comment).toBe('Original only');

  await act(async () => {
    document.body.append(original);
    await Promise.resolve();
  });
  runAnimationFrame();

  expect(document.querySelector('[data-ui="content.annotation-marker"]')).not.toBeNull();
});

it('removes the marker when only Quick Edit text evidence remains', async () => {
  const target = appendVisible(document.createElement('div'));
  const evidence = createEvidence('#mixed');
  browserAnnotationSession.recordTextChange({
    after: 'After',
    before: 'Before',
    evidence,
    target,
  });
  browserAnnotationSession.setComment({ comment: 'Comment', evidence, target });
  await renderMarkers();
  expect(document.querySelector('[data-ui="content.annotation-marker"]')).not.toBeNull();

  act(() => {
    browserAnnotationSession.setComment({ comment: '', evidence, target });
  });

  expect(document.querySelector('[data-ui="content.annotation-marker"]')).toBeNull();
  expect(browserAnnotationSession.captureSnapshot().domRecords[0]?.textChange).toEqual({
    after: 'After',
    before: 'Before',
  });
});

it('keeps an action icon and marker after its comment is removed but style feedback remains', async () => {
  const target = appendVisible(document.createElement('button'));
  const evidence = createEvidence('#styled');
  browserAnnotationSession.recordPropertyChanges({
    changes: [
      {
        after: { priority: '', value: 'red' },
        before: { priority: '', value: 'blue' },
        order: 1,
        property: 'color',
      },
    ],
    evidence,
    target,
  });
  browserAnnotationSession.setDesignReviewAction({ action: 'fix', evidence, target });
  browserAnnotationSession.setComment({ comment: 'Fix color', evidence, target });
  await act(async () => {
    root.render(<BrowserAnnotationMarkers interactive onOpenRecord={vi.fn(() => true)} />);
  });

  act(() => browserAnnotationSession.setComment({ comment: '', evidence, target }));

  const marker = document.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  expect(marker?.textContent).toContain('1');
  expect(marker?.querySelector('svg')?.getAttribute('class')).toContain(
    'text-[var(--sniptale-color-danger)]'
  );
  expect(
    document.querySelector('[data-ui="content.annotation-marker-drag-handle"]')
  ).not.toBeNull();
});

it('retains only the numbered marker chrome during screenshot capture', async () => {
  const target = appendVisible(document.createElement('button'));
  addComment(target, 'Visible in screenshot', '#capture-marker');
  await act(async () => {
    root.render(<BrowserAnnotationMarkers interactive showChrome={false} />);
  });

  const marker = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.annotation-marker-button"]'
  );
  expect(marker).not.toBeNull();
  expect(marker?.textContent).toBe('1');
  expect(marker?.tabIndex).toBe(-1);
  expect(marker?.className).toContain('pointer-events-none');
  expect(marker?.hasAttribute('aria-describedby')).toBe(false);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(document.querySelector('[data-ui="content.annotation-marker-drag-handle"]')).toBeNull();
});

it('clears stale rendered pins when projections change while targets are invisible', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  addComment(target, 'Initially visible', '#stale-empty');
  await renderMarkers();
  expect(document.querySelector('[data-ui="content.annotation-marker"]')).not.toBeNull();

  setVisibleRect(target, { left: 30, top: 2000, width: 80 });
  act(() => {
    addComment(target, 'Updated while offscreen', '#stale-empty');
  });

  expect(document.querySelector('[data-ui="content.annotation-marker"]')).toBeNull();
});

it('tracks cross-realm same-origin iframe target transitions without top-level instanceof Element', async () => {
  const iframe = appendVisible(document.createElement('iframe'), {
    height: 240,
    left: 200,
    top: 40,
    width: 300,
  });
  const iframeDoc = iframe.contentDocument!;
  const iframeWin = iframe.contentWindow! as Window & { Event: typeof Event };
  const iframeTarget = appendVisible(
    iframeDoc.createElement('div'),
    { left: 10, top: 20, width: 60 },
    iframeDoc.body
  );
  expect(iframeTarget instanceof Element).toBe(false);

  addComment(iframeTarget, 'Cross-realm motion', 'iframe => #cross-realm');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(marker.style.left).toBe('258px');
  expect(marker.style.top).toBe('48px');

  iframeTarget.dispatchEvent(new iframeWin.Event('transitionstart', { bubbles: true }));
  for (let frame = 0; frame < 8; frame += 1) {
    runAnimationFrame();
  }
  expect(animationFrameCallbacks.size).toBe(1);

  setVisibleRect(iframeTarget, { left: 50, top: 80, width: 60 });
  runAnimationFrame();
  expect(marker.style.left).toBe('298px');
  expect(marker.style.top).toBe('108px');

  iframeTarget.dispatchEvent(new iframeWin.Event('transitionend', { bubbles: true }));
  runAnimationFrame();
  expect(animationFrameCallbacks.size).toBe(0);
});

it('keeps tracking hold/step animations on target ancestors past 6 unchanged frames until end', async () => {
  const ancestor = document.createElement('section');
  document.body.append(ancestor);
  const target = appendVisible(
    document.createElement('div'),
    { left: 30, top: 50, width: 80 },
    ancestor
  );
  addComment(target, 'Hold animation', '#hold-animation');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  ancestor.dispatchEvent(new Event('animationstart', { bubbles: true }));

  for (let frame = 0; frame < 10; frame += 1) {
    runAnimationFrame();
  }
  expect(animationFrameCallbacks.size).toBe(1);

  setVisibleRect(target, { left: 180, top: 90, width: 80 });
  runAnimationFrame();
  expect(marker.style.left).toBe('248px');
  expect(marker.style.top).toBe('78px');

  ancestor.dispatchEvent(new Event('animationend', { bubbles: true }));
  runAnimationFrame();
  expect(animationFrameCallbacks.size).toBe(0);
});

it('detects a target ancestor animation already running before mount and goes idle when finished', async () => {
  const ancestor = document.createElement('section');
  document.body.append(ancestor);
  const target = appendVisible(
    document.createElement('div'),
    { left: 30, top: 50, width: 80 },
    ancestor
  );
  let playState: AnimationPlayState = 'running';
  Object.defineProperty(ancestor, 'getAnimations', {
    configurable: true,
    value: () => [{ playState } as Animation],
  });

  addComment(target, 'Already animating', '#already-animating');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(animationFrameCallbacks.size).toBe(1);

  for (let frame = 0; frame < 8; frame += 1) {
    runAnimationFrame();
  }
  expect(animationFrameCallbacks.size).toBe(1);

  setVisibleRect(target, { left: 210, top: 120, width: 80 });
  runAnimationFrame();
  expect(marker.style.left).toBe('278px');
  expect(marker.style.top).toBe('108px');
  expect(animationFrameCallbacks.size).toBe(1);

  playState = 'finished';
  runAnimationFrame();
  expect(animationFrameCallbacks.size).toBe(0);
});

it('observes internal ShadowRoot scroll and mutations for targets inside shadow DOM and cleans up', async () => {
  const shadowHost = document.createElement('div');
  document.body.append(shadowHost);
  const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
  const shadowScroller = document.createElement('div');
  shadowScroller.style.overflow = 'auto';
  setVisibleRect(shadowScroller, { height: 220, left: 20, top: 20, width: 300 });
  shadowRoot.append(shadowScroller);
  const target = appendVisible(
    document.createElement('div'),
    { left: 40, top: 60, width: 80 },
    shadowScroller
  );

  addComment(target, 'Shadow target', '#shadow-target');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(marker.style.left).toBe('108px');
  expect(marker.style.top).toBe('48px');

  setVisibleRect(target, { left: 40, top: 110, width: 80 });
  shadowScroller.dispatchEvent(new Event('scroll'));
  expect(animationFrameCallbacks.size).toBe(1);
  runAnimationFrame();
  expect(marker.style.top).toBe('98px');

  setVisibleRect(target, { left: 90, top: 130, width: 80 });
  await act(async () => {
    target.setAttribute('data-shadow-mutated', '1');
    await Promise.resolve();
  });
  expect(animationFrameCallbacks.size).toBe(1);
  runAnimationFrame();
  expect(marker.style.left).toBe('158px');
  expect(marker.style.top).toBe('118px');

  const callsBeforeCleanup = vi.mocked(requestAnimationFrame).mock.calls.length;
  act(() => browserAnnotationSession.resetForDocument());
  shadowScroller.dispatchEvent(new Event('scroll'));
  expect(vi.mocked(requestAnimationFrame).mock.calls.length).toBe(callsBeforeCleanup);
});

it('omits pins when targets are clipped outside a nested scroller or same-origin iframe', async () => {
  const scroller = document.createElement('div');
  scroller.style.overflow = 'auto';
  setVisibleRect(scroller, { height: 150, left: 20, top: 40, width: 260 });
  document.body.append(scroller);
  const scrollerTarget = appendVisible(
    document.createElement('div'),
    { left: 40, top: 60, width: 80 },
    scroller
  );

  const iframe = appendVisible(document.createElement('iframe'), {
    height: 120,
    left: 320,
    top: 40,
    width: 240,
  });
  const iframeTarget = appendVisible(
    iframe.contentDocument!.createElement('div'),
    { left: 10, top: 20, width: 60 },
    iframe.contentDocument!.body
  );

  addComment(scrollerTarget, 'Clipped scroller', '#clipped-scroller');
  addComment(iframeTarget, 'Clipped iframe', 'iframe => #clipped-iframe');
  await renderMarkers();
  expect(document.querySelectorAll('[data-ui="content.annotation-marker"]')).toHaveLength(2);

  setVisibleRect(scrollerTarget, { left: 40, top: 260, width: 80 });
  setVisibleRect(iframeTarget, { left: 10, top: 200, width: 60 });
  scroller.dispatchEvent(new Event('scroll'));
  iframe.contentDocument!.dispatchEvent(new Event('scroll'));
  runAnimationFrame();

  expect(document.querySelector('[data-annotation-id="1"]')).toBeNull();
  expect(document.querySelector('[data-annotation-id="2"]')).toBeNull();
});

it('clears stale focus and hover tooltip state when a marker disappears offscreen and returns', async () => {
  const target = appendVisible(document.createElement('div'), { left: 30, top: 50, width: 80 });
  addComment(target, 'Focus disappears', '#focus-disappears');
  await renderMarkers();

  const button = document.querySelector<HTMLElement>(
    '[data-ui="content.annotation-marker-button"]'
  )!;
  act(() => button.focus());
  expect(document.querySelector('[role="tooltip"]')).not.toBeNull();

  setVisibleRect(target, { left: 30, top: 2000, width: 80 });
  window.dispatchEvent(new Event('scroll'));
  runAnimationFrame();
  expect(document.querySelector('[data-ui="content.annotation-marker"]')).toBeNull();
  expect(document.querySelector('[role="tooltip"]')).toBeNull();

  setVisibleRect(target, { left: 30, top: 80, width: 80 });
  window.dispatchEvent(new Event('scroll'));
  runAnimationFrame();
  expect(document.querySelector('[data-ui="content.annotation-marker"]')).not.toBeNull();
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
});

it('keeps broad document listeners stable across marker drag pointermove offset updates', async () => {
  const target = appendVisible(document.createElement('div'), { left: 100, top: 100, width: 80 });
  addComment(target, 'Draggable marker', '#draggable');
  await act(async () => {
    root.render(<BrowserAnnotationMarkers interactive />);
  });

  const handle = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.annotation-marker-drag-handle"]'
  )!;
  Object.defineProperty(handle, 'setPointerCapture', { configurable: true, value: vi.fn() });
  Object.defineProperty(handle, 'releasePointerCapture', { configurable: true, value: vi.fn() });

  const addListenerSpy = vi.spyOn(document, 'addEventListener');
  const removeListenerSpy = vi.spyOn(document, 'removeEventListener');

  const createPointerEvent = (type: string, clientX: number, clientY: number): Event => {
    const EventCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    const event = new EventCtor(type, {
      bubbles: true,
      button: 0,
      cancelable: true,
      clientX,
      clientY,
    });
    Object.defineProperty(event, 'pointerId', { configurable: true, value: 1 });
    return event;
  };

  act(() => {
    handle.dispatchEvent(createPointerEvent('pointerdown', 10, 10));
    handle.dispatchEvent(createPointerEvent('pointermove', 20, 15));
    handle.dispatchEvent(createPointerEvent('pointermove', 25, 20));
    handle.dispatchEvent(createPointerEvent('pointerup', 25, 20));
  });

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(marker.style.left).toBe('183px');
  expect(marker.style.top).toBe('98px');
  expect(addListenerSpy).not.toHaveBeenCalled();
  expect(removeListenerSpy).not.toHaveBeenCalled();

  addListenerSpy.mockRestore();
  removeListenerSpy.mockRestore();
});

it('keeps pins visible for positioned children whose containing block escapes an overflow ancestor', async () => {
  const staticScroller = document.createElement('div');
  staticScroller.style.overflow = 'auto';
  setVisibleRect(staticScroller, { height: 150, left: 20, top: 40, width: 260 });
  document.body.append(staticScroller);

  const escapingAbsolute = appendVisible(
    document.createElement('div'),
    { left: 40, top: 260, width: 80 },
    staticScroller
  );
  escapingAbsolute.style.position = 'absolute';

  const positionedScroller = document.createElement('div');
  positionedScroller.style.overflow = 'auto';
  positionedScroller.style.position = 'relative';
  setVisibleRect(positionedScroller, { height: 150, left: 320, top: 40, width: 260 });
  document.body.append(positionedScroller);

  const containedAbsolute = appendVisible(
    document.createElement('div'),
    { left: 340, top: 260, width: 80 },
    positionedScroller
  );
  containedAbsolute.style.position = 'absolute';

  const escapingFixed = appendVisible(
    document.createElement('div'),
    { left: 340, top: 260, width: 80 },
    positionedScroller
  );
  escapingFixed.style.position = 'fixed';

  addComment(escapingAbsolute, 'Escaping absolute', '#escaping-absolute');
  addComment(containedAbsolute, 'Contained absolute', '#contained-absolute');
  addComment(escapingFixed, 'Escaping fixed', '#escaping-fixed');
  await renderMarkers();

  expect(document.querySelector('[data-annotation-id="1"]')).not.toBeNull();
  expect(document.querySelector('[data-annotation-id="2"]')).toBeNull();
  expect(document.querySelector('[data-annotation-id="3"]')).not.toBeNull();
});

it('refreshes observed ShadowRoot context when a live target is reparented into a new ShadowRoot', async () => {
  const firstHost = document.createElement('div');
  const secondHost = document.createElement('div');
  document.body.append(firstHost, secondHost);

  const firstShadowRoot = firstHost.attachShadow({ mode: 'open' });
  const firstScroller = document.createElement('div');
  firstScroller.style.overflow = 'auto';
  setVisibleRect(firstScroller, { height: 220, left: 20, top: 20, width: 300 });
  firstShadowRoot.append(firstScroller);

  const secondShadowRoot = secondHost.attachShadow({ mode: 'open' });
  const secondScroller = document.createElement('div');
  secondScroller.style.overflow = 'auto';
  setVisibleRect(secondScroller, { height: 240, left: 20, top: 20, width: 320 });
  secondShadowRoot.append(secondScroller);

  const target = appendVisible(
    document.createElement('div'),
    { left: 40, top: 60, width: 80 },
    firstScroller
  );

  addComment(target, 'Reparented shadow target', '#reparented-shadow-target');
  await renderMarkers();

  const marker = document.querySelector<HTMLElement>('[data-ui="content.annotation-marker"]')!;
  expect(marker.style.left).toBe('108px');
  expect(marker.style.top).toBe('48px');

  await act(async () => {
    secondScroller.append(target);
    await Promise.resolve();
  });
  runAnimationFrame();
  expect(animationFrameCallbacks.size).toBe(0);

  const callsAfterReparent = vi.mocked(requestAnimationFrame).mock.calls.length;
  firstScroller.dispatchEvent(new Event('scroll'));
  expect(vi.mocked(requestAnimationFrame).mock.calls.length).toBe(callsAfterReparent);

  setVisibleRect(target, { left: 70, top: 120, width: 80 });
  secondScroller.dispatchEvent(new Event('scroll'));
  expect(animationFrameCallbacks.size).toBe(1);
  runAnimationFrame();

  expect(marker.style.left).toBe('138px');
  expect(marker.style.top).toBe('108px');
  expect(animationFrameCallbacks.size).toBe(0);
});
