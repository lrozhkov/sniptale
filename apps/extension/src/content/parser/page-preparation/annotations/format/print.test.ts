// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../../test-support/translations.test-support';

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

import { renderReviewPrintReport, printReviewReport } from './print';
import { BROWSER_ANNOTATION_SCHEMA_VERSION, type BrowserAnnotationSessionSnapshot } from '../types';

const PNG_PREVIEW =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xG9sAAAAASUVORK5CYII=';

const append = vi.hoisted(() => vi.fn<(element: HTMLElement) => void>());
vi.mock('../../../../platform/dom-host', () => ({ appendToContentOverlayRoot: append }));

let privateRoot: ShadowRoot;
let printDocument: Document;
beforeEach(() => {
  vi.useFakeTimers();
  append.mockReset();
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, options) {
    privateRoot = attach.call(this, options);
    return privateRoot;
  });
  printDocument = document.implementation.createHTMLDocument();
  // Control the browsing context and load result independently of jsdom’s about:blank frame.
  vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(printDocument);
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(window);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mountPrintHost(event: 'load' | 'error' = 'load') {
  append.mockImplementation((host) => {
    const frame = privateRoot.querySelector('iframe')!;
    // jsdom can fire a successful about:blank load synchronously on insertion.
    if (event === 'error') frame.onload = null;
    document.body.append(host);
    frame.dispatchEvent(new Event(event));
  });
}

it('prints inside a private tree and releases the host after print or timeout', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  mountPrintHost();
  await printReviewReport('Review');
  expect(print).toHaveBeenCalledOnce();
  expect(printDocument.title).toBe('Review');
  const host = append.mock.calls[0]![0];
  expect(host.shadowRoot).toBeNull();
  expect(host.cloneNode(true).textContent).toBe('');
  expect(Element.prototype.attachShadow).toHaveBeenCalledWith({
    mode: 'closed',
    clonable: false,
    serializable: false,
  });
  expect(document.querySelector('iframe')).toBeNull();
  expect(privateRoot.querySelector('iframe')?.getAttribute('sandbox')).toBe(
    'allow-same-origin allow-modals'
  );
  window.dispatchEvent(new Event('afterprint'));
  expect(host.isConnected).toBe(false);
  await printReviewReport('Again');
  await vi.advanceTimersByTimeAsync(60000);
  expect(append.mock.calls[1]![0].isConnected).toBe(false);
});

it('cleans up after load failure and preserves the caller-visible refusal', async () => {
  mountPrintHost('error');
  await expect(printReviewReport('Review')).rejects.toThrow('did not load');
  expect(append.mock.calls[0]![0].isConnected).toBe(false);
});

it('releases a frame that never finishes loading', async () => {
  append.mockImplementation((host) => {
    privateRoot.querySelector('iframe')!.onload = null;
    document.body.append(host);
  });
  const pending = expect(printReviewReport('Review')).rejects.toThrow('did not load');
  await vi.advanceTimersByTimeAsync(10000);
  await pending;
  expect(append.mock.calls[0]![0].isConnected).toBe(false);
});

it('refuses a missing print document without leaking its host', async () => {
  mountPrintHost();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentDocument', 'get').mockReturnValue(null);
  await expect(printReviewReport('Review')).rejects.toThrow('unavailable');
  expect(append.mock.calls[0]![0].isConnected).toBe(false);
});

it('renders an inert report including movement, source context and authored text', () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 2,
    nextCreationOrder: 2,
    nextMarkerNumber: 2,
    frameOrders: [],
    domRecords: [
      {
        annotationId: 1,
        creationOrder: 1,
        markerNumber: 1,
        comment: '<img src=x onerror=alert(1)>',
        evidence: {
          fileLabel: 'Example',
          frame: { kind: 'top-document' },
          locator: 'private',
          nodePosition: { x: 10, y: 20 },
          pageUrl: 'https://example.test/',
          targetPath: 'p',
          targetSelector: 'p',
          targetText: 'Before',
          viewport: { width: 1280, height: 560 },
        },
        propertyChanges: [
          {
            property: 'translate',
            before: { value: 'none', priority: '' },
            after: { value: '12px 3px', priority: '' },
            order: 1,
          },
        ],
        textChange: { before: 'Before', after: 'After' },
      },
    ],
  };
  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Design review');
  expect(doc.querySelector('img,script,iframe,a')).toBeNull();
  expect(doc.body.textContent).toContain('translate');
  expect(doc.body.textContent).toContain('12px 3px');
  expect(doc.body.textContent).toContain('https://example.test/');
  expect(doc.body.textContent).toContain('After');
  expect(doc.body.textContent).not.toContain('private');
  expect(doc.title).toBe('Design review');
  expect(doc.querySelector('pre')).toBeNull();
  expect(doc.querySelectorAll('article')).toHaveLength(1);
  expect(doc.querySelector('table')?.textContent).toContain('translate');
  renderReviewPrintReport(doc, snapshot, 'Design review', {
    previews: new Map([[1, { dataUrl: PNG_PREVIEW, width: 120.4, height: 40.6 }]]),
    pageTitle: 'Current source title',
    pageUrl: 'https://example.test/current',
  });
  expect(doc.querySelector('.source')?.textContent).toBe('Current source title');
  expect(doc.querySelector('.cover')?.textContent).toContain('https://example.test/current');
  const image = doc.querySelector('img');
  expect(image?.src).toBe(PNG_PREVIEW);
  expect(image?.alt).toBe('Before');
  expect(image?.width).toBe(120);
  expect(image?.height).toBe(41);
  renderReviewPrintReport(doc, snapshot, 'Design review', {
    previews: new Map([
      [1, { dataUrl: 'https://example.test/private-image', width: 120, height: 40 }],
    ]),
  });
  expect(doc.querySelector('img')).toBeNull();
  expect(doc.querySelector('.unavailable')).not.toBeNull();
  for (const invalid of [
    { dataUrl: 'data:image/png;base64,aGVsbG8=', width: 120, height: 40 },
    { dataUrl: PNG_PREVIEW, width: 0, height: 40 },
    { dataUrl: PNG_PREVIEW, width: 120, height: Number.NaN },
  ]) {
    renderReviewPrintReport(doc, snapshot, 'Review', { previews: new Map([[1, invalid]]) });
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelector('.metric.captures .metric-value')?.textContent).toBe('0');
  }
});

it('renders frame evidence as inert cards with its recorded geometry and empty fallback', () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 1,
    nextCreationOrder: 2,
    nextMarkerNumber: 1,
    domRecords: [],
    frameOrders: [
      {
        creationOrder: 1,
        frameId: 'frame-1',
        frameName: '<script>Frame</script>',
        kind: 'linked',
        comment: '<img src=x> Frame note',
        linkedElementSelector: '#action',
        pageUrl: 'https://example.test/frame',
        rect: { x: 10, y: 20, width: 200, height: 80 },
        viewport: { width: 1280, height: 560 },
      },
    ],
  };
  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Frames');
  expect(doc.querySelectorAll('article')).toHaveLength(1);
  expect(doc.querySelector('article')?.textContent).toContain('<script>Frame</script>');
  expect(doc.querySelector('article')?.textContent).toContain('<img src=x> Frame note');
  expect(doc.querySelector('article')?.textContent).toContain(
    '200 × 80 px · (10, 20) · 1280 × 560 px'
  );
  expect(doc.querySelector('article')?.textContent).toContain('#action');
  expect(doc.querySelector('article')?.textContent).toContain('https://example.test/frame');
  expect(doc.querySelector('script,img,a')).toBeNull();
  renderReviewPrintReport(doc, { ...snapshot, frameOrders: [] }, 'Empty');
  expect(doc.querySelector('article')).toBeNull();
  expect(doc.querySelector('main')?.textContent).not.toBe('');
});

it('groups multiple source pages and preserves saved preview keys and sequential report numbering', () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: 1,
    nextAnnotationId: 4,
    nextCreationOrder: 4,
    nextMarkerNumber: 4,
    frameOrders: [],
    domRecords: [1, 2, 3].map((annotationId) => ({
      annotationId,
      creationOrder: annotationId,
      comment: `Saved note ${annotationId}`,
      propertyChanges: [],
      evidence: {
        fileLabel: annotationId === 2 ? 'Second page' : 'First page',
        frame: { kind: 'top-document' },
        locator: 'private',
        nodePosition: { x: 0, y: 0 },
        pageUrl: annotationId === 2 ? 'https://example.test/two' : 'https://example.test/one',
        targetPath: 'p',
        targetSelector: '#missing',
        targetText: 'Missing target',
        viewport: { width: 1280, height: 560 },
      },
    })),
  };
  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'All feedback', {
    previews: new Map([[3, { dataUrl: PNG_PREVIEW, width: 120, height: 40 }]]),
  });
  const pages = doc.querySelectorAll('.page-group');
  expect(pages).toHaveLength(2);
  expect(pages[0]?.querySelector('h2')?.textContent).toBe('First page');
  expect(pages[1]?.querySelector('h2')?.textContent).toBe('Second page');
  expect(
    Array.from(doc.querySelectorAll('article'), (item) => item.dataset['annotationId'])
  ).toEqual(['1', '3', '2']);
  expect(Array.from(doc.querySelectorAll('.item-number'), (item) => item.textContent)).toEqual([
    '1.',
    '2.',
    '3.',
  ]);
  expect(doc.querySelector('article[data-annotation-id="3"] img')?.getAttribute('src')).toBe(
    PNG_PREVIEW
  );
  expect(pages[1]?.textContent).toContain('Saved note 2');
  expect(pages[1]?.textContent).toContain('https://example.test/two');
});

it('uses the visible feedback marker rather than renumbering retained PDF items', () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: 1,
    nextAnnotationId: 2,
    nextCreationOrder: 2,
    nextMarkerNumber: 20,
    frameOrders: [],
    domRecords: [
      {
        annotationId: 1,
        creationOrder: 1,
        markerNumber: 19,
        comment: 'Retained feedback',
        propertyChanges: [],
        evidence: {
          fileLabel: 'Review',
          frame: { kind: 'top-document' },
          locator: '#target',
          nodePosition: { x: 0, y: 0 },
          pageUrl: 'https://example.test/',
          targetPath: 'button',
          targetSelector: '#target',
          targetText: 'Target',
          viewport: { width: 1280, height: 560 },
        },
      },
    ],
  };
  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Review');
  expect(doc.querySelector('.item-number')?.textContent).toBe('19.');
});

it('renders factual summary metrics, action breakdown, and an inert overview for multi-item reports', () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 4,
    nextCreationOrder: 5,
    nextMarkerNumber: 4,
    domRecords: [
      {
        annotationId: 1,
        creationOrder: 1,
        markerNumber: 1,
        comment: 'Increase button contrast',
        designReview: { action: 'fix' },
        propertyChanges: [
          {
            property: 'color',
            before: { value: '#777', priority: '' },
            after: { value: '#111', priority: '' },
            order: 2,
          },
          {
            property: 'background-color',
            before: { value: '#eee', priority: '' },
            after: { value: '#fff', priority: '' },
            order: 1,
          },
        ],
        evidence: {
          fileLabel: 'Checkout',
          frame: { kind: 'top-document' },
          locator: 'private-1',
          nodePosition: { x: 16, y: 24 },
          pageUrl: 'https://example.test/checkout',
          targetPath: 'main > button',
          targetRole: 'button',
          targetSelector: '#pay',
          targetText: 'Pay now',
          viewport: { width: 1440, height: 900 },
        },
      },
      {
        annotationId: 2,
        creationOrder: 2,
        markerNumber: 2,
        comment: 'Shorten helper copy',
        designReview: { action: 'simplify' },
        propertyChanges: [],
        textChange: { before: 'Long helper text', after: 'Short helper' },
        evidence: {
          fileLabel: 'Pricing',
          frame: { kind: 'top-document' },
          locator: 'private-2',
          nodePosition: { x: 40, y: 80 },
          pageUrl: 'https://example.test/pricing',
          targetPath: 'section > p',
          targetSelector: '.helper',
          targetText: 'Helper text',
          viewport: { width: 1440, height: 900 },
        },
      },
    ],
    frameOrders: [
      {
        creationOrder: 3,
        frameId: 'frame-1',
        frameName: 'Header region',
        kind: 'free',
        comment: 'Check spacing on mobile',
        pageUrl: 'https://example.test/checkout',
        rect: { x: 0, y: 0, width: 320, height: 64 },
        viewport: { width: 375, height: 812 },
      },
    ],
  };

  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Design review', {
    previews: new Map([[1, { dataUrl: PNG_PREVIEW, width: 320, height: 48 }]]),
  });

  expect(doc.querySelector('a,script,iframe,pre')).toBeNull();
  expect(
    Array.from(doc.querySelectorAll('.metrics .metric-value'), (el) => el.textContent)
  ).toEqual(['3', '2', '2', '1']);
  expect(doc.querySelectorAll('.breakdown .action-badge')).toHaveLength(3);
  expect(doc.querySelectorAll('.overview .overview-row')).toHaveLength(3);
  expect(Array.from(doc.querySelectorAll('.overview .index-num'), (el) => el.textContent)).toEqual([
    '#1',
    'F1',
    '#2',
  ]);
  const firstPropNames = Array.from(
    doc.querySelectorAll('article[data-annotation-id="1"] table tbody td.prop-name'),
    (el) => el.textContent
  );
  expect(firstPropNames).toEqual(['background-color', 'color']);
  expect(Array.from(doc.querySelectorAll('article .item-number'), (el) => el.textContent)).toEqual([
    '1.',
    'F1',
    '2.',
  ]);
  expect(doc.querySelector('.source')?.textContent).not.toContain('Checkout');
  expect(doc.querySelector('.cover-url')).toBeNull();
});

it('places reviewer notes before media, stacks long text diffs, and sanitizes marker swatches', () => {
  const longComment = 'A'.repeat(750);
  const longBefore = 'Before paragraph. '.repeat(20);
  const longAfter = 'After paragraph. '.repeat(20);
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 2,
    nextCreationOrder: 2,
    nextMarkerNumber: 2,
    frameOrders: [],
    domRecords: [
      {
        annotationId: 1,
        creationOrder: 1,
        markerNumber: 4,
        comment: longComment,
        designReview: { action: 'verify' },
        propertyChanges: [],
        textChange: { before: longBefore, after: longAfter },
        textMarkers: [
          { id: 'm1', start: 0, end: 5, source: 'Hello world', color: '#f59e0b' },
          {
            id: 'm2',
            start: 6,
            end: 11,
            source: 'Hello world',
            color: 'red; background-image: url(https://evil.test/x)',
          },
        ],
        evidence: {
          fileLabel: 'Article',
          frame: {
            kind: 'iframe',
            name: 'Preview',
            selector: 'iframe#preview',
            url: 'https://frame.example.test/',
          },
          locator: 'private',
          nodePosition: { x: 12, y: 34 },
          pageUrl: 'https://example.test/article?very=long&query=string',
          targetPath: 'article > p',
          targetRole: 'region',
          targetSelector: 'article > p.lead',
          targetText: 'Lead paragraph',
          viewport: { width: 1280, height: 720 },
        },
      },
    ],
  };

  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Long report', {
    previews: new Map([[1, { dataUrl: PNG_PREVIEW, width: 640, height: 180 }]]),
  });

  expect(doc.querySelector('.overview')).toBeNull();
  const article = doc.querySelector('article[data-annotation-id="1"]')!;
  const noteBlock = article.querySelector('.note-block')!;
  const figure = article.querySelector('figure.evidence-figure')!;
  expect(noteBlock.className).toContain('note-block--long');
  expect(noteBlock.compareDocumentPosition(figure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(article.querySelector('.text-change')?.className).toContain('text-change--stacked');
  expect(article.querySelector('.diff-label')?.textContent).toContain('#4');
  expect(article.querySelector('.subhead')?.textContent).toContain('#4');
  expect(article.querySelector('.role-tag')?.textContent).toBe('region');
  expect(article.querySelector('.meta-strip')?.textContent).toContain('Preview');
  expect(article.querySelector('.meta-strip')?.textContent).toContain('iframe#preview');
  expect(article.querySelector('.image-dims')?.textContent).toBe('640 × 180 px');

  const swatches = article.querySelectorAll<HTMLElement>('.marker-swatch');
  expect(swatches).toHaveLength(2);
  expect(swatches[0]?.style.backgroundColor).not.toBe('');
  expect(swatches[1]?.style.backgroundColor).toBe('');
});

it('renders localized Russian and English report chrome and sets document language', async () => {
  const snapshot: BrowserAnnotationSessionSnapshot = {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 3,
    nextCreationOrder: 3,
    nextMarkerNumber: 3,
    frameOrders: [],
    domRecords: [1, 2].map((id) => ({
      annotationId: id,
      creationOrder: id,
      markerNumber: id,
      comment: `Note ${id}`,
      designReview: { action: id === 1 ? 'fix' : 'refine' },
      propertyChanges: [],
      evidence: {
        fileLabel: 'Home',
        frame: { kind: 'top-document' },
        locator: 'private',
        nodePosition: { x: 0, y: 0 },
        pageUrl: 'https://example.test/',
        targetPath: 'div',
        targetSelector: `#el-${id}`,
        targetText: `Element ${id}`,
        viewport: { width: 1280, height: 720 },
      },
    })),
  };

  await prepareContentTranslations('ru');
  const ruDoc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(ruDoc, snapshot, 'Дизайн-ревью');
  expect(ruDoc.documentElement.lang).toBe('ru');
  expect(ruDoc.querySelector('.overview h2')?.textContent).toBe('Обзор');
  expect(ruDoc.querySelector('.cover')?.textContent).toContain('Замечания и правки');
  expect(ruDoc.querySelector('.cover')?.textContent).toContain('Исправить · 1');
  expect(ruDoc.querySelector('footer')?.textContent).toContain('Sniptale · Отчёт дизайн-ревью');

  await prepareContentTranslations('en');
  const enDoc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(enDoc, snapshot, 'Design review');
  expect(enDoc.documentElement.lang).toBe('en');
  expect(enDoc.querySelector('.overview h2')?.textContent).toBe('Overview');
  expect(enDoc.querySelector('.cover')?.textContent).toContain('Feedback and changes');
  expect(enDoc.querySelector('.cover')?.textContent).toContain('Fix · 1');
  expect(enDoc.querySelector('footer')?.textContent).toContain('Sniptale · Design review report');
});

function createPreviewSnapshot(): BrowserAnnotationSessionSnapshot {
  return {
    schemaVersion: BROWSER_ANNOTATION_SCHEMA_VERSION,
    nextAnnotationId: 3,
    nextCreationOrder: 3,
    nextMarkerNumber: 3,
    frameOrders: [],
    domRecords: [1, 2].map((annotationId) => ({
      annotationId,
      creationOrder: annotationId,
      markerNumber: annotationId,
      comment: `Note ${annotationId}`,
      propertyChanges: [],
      evidence: {
        fileLabel: 'Source',
        frame: {
          kind: 'iframe',
          selector: 'iframe[data-sniptale-id="temporary-frame"]',
        },
        locator: 'private-session-locator',
        nodePosition: { x: 0, y: 0 },
        pageUrl: 'https://example.test/',
        targetPath: 'button',
        targetSelector: 'button[data-sniptale-id="temporary-target"]',
        targetText: '',
        viewport: { width: 100, height: 80 },
      },
    })),
  };
}

it('sanitizes all selector labels and alt text without exposing transient identity', () => {
  const snapshot = createPreviewSnapshot();
  snapshot.frameOrders.push({
    creationOrder: 3,
    frameId: 'frame-private-id',
    frameName: 'Region',
    kind: 'linked',
    linkedElementSelector: 'div[data-sniptale-id="temporary-linked"]',
    pageUrl: 'https://example.test/',
    rect: { x: 0, y: 0, width: 80, height: 40 },
    viewport: { width: 100, height: 80 },
  });
  const doc = document.implementation.createHTMLDocument();
  renderReviewPrintReport(doc, snapshot, 'Review', {
    previews: new Map([[1, { dataUrl: PNG_PREVIEW, width: 1, height: 1 }]]),
  });
  expect(doc.body.outerHTML).not.toContain('temporary-');
  expect(doc.body.outerHTML).not.toContain('private-session-locator');
  expect(doc.body.outerHTML).not.toContain('frame-private-id');
  expect(doc.querySelector('img')?.alt).toBe('button');
  expect(doc.body.textContent).toContain('iframe');
  expect(doc.body.textContent).toContain('div');
});

it('replaces failed image decodes and counts only actual decoded screenshots', async () => {
  const snapshot = createPreviewSnapshot();
  const preview = { dataUrl: PNG_PREVIEW, width: 120, height: 40 };
  const proto = HTMLImageElement.prototype;
  const originalDecode = Object.getOwnPropertyDescriptor(proto, 'decode');
  const decode = vi.fn(async function (this: HTMLImageElement) {
    if (this.closest('article')?.dataset['annotationId'] === '2') throw new Error('invalid PNG');
  });
  vi.spyOn(proto, 'naturalWidth', 'get').mockReturnValue(1);
  vi.spyOn(proto, 'naturalHeight', 'get').mockReturnValue(1);
  Object.defineProperty(proto, 'decode', { configurable: true, value: decode });
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  mountPrintHost();
  try {
    await printReviewReport('Review', snapshot, {
      previews: new Map([
        [1, preview],
        [2, preview],
      ]),
    });
    expect(decode).toHaveBeenCalledTimes(2);
    expect(print).toHaveBeenCalledOnce();
    expect(printDocument.querySelectorAll('img')).toHaveLength(1);
    expect(printDocument.querySelector('.image-dims')?.textContent).toBe('1 × 1 px');
    expect(printDocument.querySelectorAll('.unavailable')).toHaveLength(1);
    expect(printDocument.querySelector('.metric.captures .metric-value')?.textContent).toBe('1');
    expect(printDocument.body.textContent).toContain('Note 2');
  } finally {
    if (originalDecode) Object.defineProperty(proto, 'decode', originalDecode);
    else Reflect.deleteProperty(proto, 'decode');
  }
});
