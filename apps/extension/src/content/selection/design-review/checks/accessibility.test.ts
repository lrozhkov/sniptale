// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { AxeResults, NodeResult, Result } from 'axe-core';
import { initializeContentUiRoots } from '../../../platform/dom-host';

const engine = vi.hoisted(() => ({ run: vi.fn(), configure: vi.fn(), resetLocale: vi.fn() }));
vi.mock('axe-core', () => ({ default: engine }));
import {
  ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS,
  ACCESSIBILITY_MAX_OCCURRENCES,
  runAccessibilityChecks,
} from './accessibility';

function node(element?: Element, message = 'Evidence'): NodeResult {
  return {
    ...(element ? { element: element as HTMLElement } : {}),
    html: '<untrusted HTML>',
    target: ['not-a-live-selector'],
    any: [],
    all: [],
    none: [],
    failureSummary: message,
  };
}
function rule(id: string, nodes: NodeResult[]): Result {
  return {
    id,
    impact: 'serious',
    tags: ['wcag143', 'wcag2aa', 'wcag2411'],
    description: 'Rule description',
    help: 'Rule title',
    helpUrl: 'https://example.invalid/',
    nodes,
  };
}
function raw(violations: Result[] = [], incomplete: Result[] = []): Partial<AxeResults> {
  return { testEngine: { name: 'axe-core', version: '4.14.1' }, violations, incomplete };
}
afterEach(() => {
  document.body.replaceChildren();
  engine.run.mockReset();
  engine.configure.mockReset();
  engine.resetLocale.mockReset();
});

it('scans explicit WCAG A/AA scope without owned UI, frames or preload', async () => {
  const root = document.createElement('section');
  const target = document.createElement('button');
  const rect = DOMRect.fromRect({ width: 30, height: 30 });
  Object.defineProperty(target, 'getClientRects', {
    value: () => Object.assign([rect], { item: () => rect }),
  });
  Object.defineProperty(target, 'getBoundingClientRect', { value: () => rect });
  root.append(target);
  const host = document.createElement('div');
  document.body.append(root, host);
  const shadow = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(shadow);
  const owned = document.createElement('button');
  shadow.append(owned);
  engine.run.mockResolvedValue(raw([rule('button-name', [node(target), node(owned), node()])]));
  const report = await runAccessibilityChecks(root, 'selected', 'ru', new AbortController().signal);
  expect(engine.configure).toHaveBeenCalledWith({ allowedOrigins: [], noHtml: true });
  expect(engine.run).toHaveBeenCalledWith(
    { include: [root], exclude: [host], page: false },
    {
      rules: expect.objectContaining({
        'document-title': { enabled: false },
        'html-has-lang': { enabled: false },
      }),
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'],
      },
      resultTypes: ['violations', 'incomplete'],
      elementRef: true,
      selectors: false,
      iframes: false,
      preload: false,
    }
  );
  expect(report.violationCount).toBe(2);
  expect(report.locale).toBe('ru');
  expect(report.evidenceLocale).toBe('en');
  expect(report.groups[0]?.title).toBe('Кнопки должны иметь различимый текст');
  expect(report.nonActionableCount).toBe(1);
  expect(report.groups[0]?.criteria).toEqual(['1.4.3', '2.4.11']);
  expect(report.groups[0]?.occurrences.map((item) => item.target)).toEqual([target, null]);
  expect(report.groups[0]?.occurrences.map((item) => item.actionable)).toEqual([true, false]);
  expect(report.groups[0]?.occurrences[0]).not.toHaveProperty('html');
  expect(report.groups[0]?.occurrences[0]).not.toHaveProperty('selector');
  engine.run.mockResolvedValue(raw());
  await runAccessibilityChecks(
    document.documentElement,
    'page',
    'en',
    new AbortController().signal
  );
  expect(engine.resetLocale).not.toHaveBeenCalled();
  expect(engine.run.mock.calls.at(-1)?.[0]).toEqual({
    include: [document],
    exclude: [host],
    page: true,
  });
});

it('bounds retained data, preserves counts and separate incomplete rules, never rebinds detached refs', async () => {
  const root = document.createElement('section');
  const target = document.createElement('p');
  target.id = 'target';
  root.append(target);
  document.body.append(root);
  engine.run.mockResolvedValue(
    raw(
      [
        rule(
          'contrast',
          Array.from({ length: 205 }, () => node(target, '<b>literal</b>'))
        ),
      ],
      [rule('manual', [node()])]
    )
  );
  const report = await runAccessibilityChecks(root, 'selected', 'en', new AbortController().signal);
  expect(report.violationCount).toBe(205);
  expect(report.incompleteCount).toBe(1);
  expect(report.omittedOccurrences).toBe(206 - ACCESSIBILITY_MAX_OCCURRENCES);
  expect(report.groups[0]?.occurrences).toHaveLength(ACCESSIBILITY_MAX_OCCURRENCES - 1);
  expect(report.groups[1]?.occurrences).toHaveLength(1);
  expect(report.groups[0]?.occurrences[0]?.message).toBe('<b>literal</b>');
  expect(report.groups[1]?.status).toBe('incomplete');
  target.remove();
  const replacement = document.createElement('p');
  replacement.id = 'target';
  root.append(replacement);
  expect(report.groups[0]?.occurrences[0]?.target).toBe(target);
  expect(report.groups[0]?.occurrences[0]?.target?.isConnected).toBe(false);
});
it('limits oversized documents and skips selected iframe documents', async () => {
  const root = document.createElement('section');
  document.body.append(
    root,
    ...Array.from({ length: ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS }, () =>
      document.createElement('p')
    )
  );
  const limited = await runAccessibilityChecks(
    root,
    'selected',
    'en',
    new AbortController().signal
  );
  expect(limited.status).toBe('limited');
  expect(limited.reason).toBe('document-limit');
  expect(engine.run).not.toHaveBeenCalled();
  document.body.replaceChildren();
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const inner = frame.contentDocument!.body;
  const unavailable = await runAccessibilityChecks(
    inner,
    'selected',
    'en',
    new AbortController().signal
  );
  expect(unavailable.reason).toBe('frame');
  expect(engine.run).not.toHaveBeenCalled();
});
it('serializes scans; an aborted queued request never enters axe', async () => {
  const a = document.createElement('section');
  document.body.append(a);
  let resolve!: (value: unknown) => void;
  engine.run.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const first = runAccessibilityChecks(a, 'selected', 'en', new AbortController().signal);
  await vi.waitFor(() => expect(engine.run).toHaveBeenCalledOnce());
  const controller = new AbortController();
  const second = runAccessibilityChecks(a, 'selected', 'en', controller.signal);
  controller.abort();
  const refused = expect(second).rejects.toThrow();
  resolve(raw());
  await first;
  await refused;
  expect(engine.run).toHaveBeenCalledOnce();
});

it('retains one live sample for every rule/status then distributes the remaining budget fairly', async () => {
  const root = document.createElement('section');
  const target = document.createElement('button');
  root.append(target);
  document.body.append(root);
  const first = {
    ...rule(
      'first',
      Array.from({ length: 260 }, () => node(target))
    ),
    impact: 'critical' as const,
  };
  const second = { ...rule('second', [node(), node(target)]), impact: 'serious' as const };
  const manual = rule(
    'manual',
    Array.from({ length: 4 }, () => node(target))
  );
  engine.run.mockResolvedValue(raw([first, second], [manual]));
  const report = await runAccessibilityChecks(root, 'selected', 'en', new AbortController().signal);
  expect(report.groups.map((g) => g.count)).toEqual([260, 2, 4]);
  expect(report.groups.map((g) => g.occurrences[0]?.target)).toEqual([target, target, target]);
  expect(report.groups.map((g) => g.occurrences.length)).toEqual([194, 2, 4]);
  expect(report.violationCount).toBe(262);
  expect(report.incompleteCount).toBe(4);
  expect(report.omittedOccurrences).toBe(66);
});
it('retains only bounded known numerical/color facts and excludes obsolete parsing-only criteria', async () => {
  const root = document.createElement('section');
  const target = document.createElement('button');
  root.append(target);
  document.body.append(root);
  const occurrence = node(target);
  occurrence.any = [
    {
      id: 'color-contrast',
      impact: 'serious',
      message: 'Contrast',
      data: {
        contrastRatio: 2.34,
        expectedContrastRatio: '4.5:1',
        fgColor: '#aabbcc',
        bgColor: '#ffffff',
        shadowColor: '<unsafe>',
        inputValue: 'SECRET',
      },
    },
    {
      id: 'target-size',
      impact: 'serious',
      message: 'Size',
      data: { width: 12.2, height: 8, minSize: 24 },
    },
    {
      id: 'target-offset',
      impact: 'serious',
      message: 'Spacing',
      data: { closestOffset: 15, minOffset: 24 },
    },
    {
      id: 'unrelated',
      impact: 'serious',
      message: 'Other',
      data: { width: 2, rawHtml: '<p>SECRET</p>' },
    },
  ];
  const obsolete = {
    ...rule('duplicate-id', [node(target)]),
    tags: ['wcag411', 'wcag2a-obsolete'],
  };
  engine.run.mockResolvedValue(raw([rule('contrast', [occurrence]), obsolete]));
  const report = await runAccessibilityChecks(root, 'selected', 'en', new AbortController().signal);
  expect(report.violationCount).toBe(1);
  expect(report.groups[0]?.occurrences[0]?.facts).toEqual([
    { kind: 'contrast', ratio: 2.34, required: 4.5, foreground: '#aabbcc', background: '#ffffff' },
    { kind: 'target-size', width: 12.2, height: 8, minimum: 24 },
    { kind: 'target-spacing', diameter: 15, minimum: 24 },
  ]);
  expect(JSON.stringify(report.groups[0]?.occurrences[0]?.facts)).not.toContain('SECRET');
});

it('prefers an example the inspector can actually navigate instead of a hidden connected element', async () => {
  const root = document.createElement('section'),
    hidden = document.createElement('button'),
    visible = document.createElement('button');
  hidden.style.display = 'none';
  const rect = DOMRect.fromRect({ width: 30, height: 30 });
  Object.defineProperty(visible, 'getClientRects', {
    value: () => Object.assign([rect], { item: () => rect }),
  });
  Object.defineProperty(visible, 'getBoundingClientRect', { value: () => rect });
  root.append(hidden, visible);
  document.body.append(root);
  engine.run.mockResolvedValue(raw([rule('button-name', [node(hidden), node(visible)])]));
  const report = await runAccessibilityChecks(root, 'selected', 'en', new AbortController().signal);
  expect(report.groups[0]?.occurrences[0]?.target).toBe(visible);
});

it('retains exact page targets as non-actionable evidence', async () => {
  const title = document.createElement('title');
  document.head.append(title);
  try {
    engine.run.mockResolvedValue(
      raw([rule('document-title', [node(title), node(document.documentElement)])])
    );
    const report = await runAccessibilityChecks(
      document.documentElement,
      'page',
      'en',
      new AbortController().signal
    );
    expect(report.violationCount).toBe(2);
    expect(report.nonActionableCount).toBe(2);
    expect(
      report.groups[0]?.occurrences.map(({ target, actionable, label }) => ({
        target,
        actionable,
        label,
      }))
    ).toEqual([
      { target: title, actionable: false, label: 'title' },
      { target: document.documentElement, actionable: false, label: 'html' },
    ]);
  } finally {
    title.remove();
  }
});

it('bounds and sanitizes evidence and rejects malformed contrast thresholds without regex backtracking', async () => {
  const root = document.createElement('section');
  const target = document.createElement('button');
  root.append(target);
  document.body.append(root);
  const control = String.fromCharCode(0, 8, 11, 12, 31, 127, 0x202e, 0x2066);
  const malformed = ['.5:1', '1.:1', '1.2.3:1', '4e0:1', '4.5:1x', '9'.repeat(10000) + ':1'];
  const nodes = malformed.map((threshold) => {
    const item = node(target, control + 'A'.repeat(1500));
    item.any = [
      {
        id: 'color-contrast',
        impact: 'serious',
        message: 'Contrast',
        data: { contrastRatio: 2, expectedContrastRatio: threshold },
      },
    ];
    return item;
  });
  engine.run.mockResolvedValue(raw([rule('color-contrast', nodes)]));
  const report = await runAccessibilityChecks(root, 'selected', 'en', new AbortController().signal);
  expect(report.groups[0]?.occurrences).toHaveLength(malformed.length);
  for (const occurrence of report.groups[0]?.occurrences ?? []) {
    expect(occurrence.message).toBe('A'.repeat(1200));
    expect(occurrence.facts).toEqual([{ kind: 'contrast', ratio: 2 }]);
  }
});
