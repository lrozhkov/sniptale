// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../test-support/translations.test-support';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import type { TranslationKey } from '../../../../platform/i18n';
import type {
  AccessibilityCheckResult,
  AccessibilityGroup,
} from '../../../selection/design-review/checks/accessibility';
import type { ReviewCheckFinding } from '../../../selection/design-review/checks/scan';
import type { DesignReviewChecks } from '../session/checks';
import { DesignReviewChecksView } from './view';
import { accessibilityFactRows } from './accessibility-facts';
import { checkFindingFacts } from './presentation';

const locale = vi.hoisted(() => ({ current: 'ru' as 'ru' | 'en' }));
vi.mock('../../../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../platform/i18n')>();
  return { ...actual, translate: (key: TranslationKey) => actual.translate(key, locale.current) };
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function createChecks(): DesignReviewChecks {
  const target = document.createElement('p');
  target.textContent = 'Source text';
  target.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  document.body.append(target);
  return {
    running: false,
    pendingScan: null,
    cancel: vi.fn(),
    scope: 'selected',
    setScope: vi.fn(),
    unavailable: false,
    navigationFailed: false,
    setNavigationFailed: vi.fn(),
    newScan: vi.fn(),
    recheck: vi.fn(),
    canScan: true,
    currentViewport: { width: 1920, height: 900 },
    rootUnavailable: false,
    contentChanged: false,
    candidateLabel: null,
    candidateMatchesResult: false,
    viewportChanged: true,
    result: {
      root: target,
      scope: 'selected',
      rootLabel: 'p',
      completedAt: 1,
      viewport: { width: 1280, height: 560, frame: false },
      visited: 2,
      inspected: 2,
      truncated: false,
      totalFindings: 1,
      findings: [
        {
          id: 'contrast',
          target,
          label: 'p',
          kind: 'contrast',
          evidence: { ratio: 2.11, required: 4.5, foreground: '#aaa', background: '#fff' },
        },
      ],
      skipped: { hidden: 0, owned: 0, boundaries: 1, unknownNames: 2, unknownContrast: 3 },
    },
  };
}
it.each([
  {
    language: 'ru' as const,
    reason: 'Контраст текста ниже порога',
    properties: 'Свойства',
    comment: 'Добавить замечание',
    recheck: 'Повторить проверку',
  },
  {
    language: 'en' as const,
    reason: 'Text contrast is below the threshold',
    properties: 'Properties',
    comment: 'Add feedback',
    recheck: 'Recheck',
  },
])('shows localized evidence and requires explicit actions in $language', (copy) => {
  locale.current = copy.language;
  const checks = createChecks();
  const onFinding = vi.fn();
  const source = checks.result!.root;
  const before = source.outerHTML;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
  expect(
    host.querySelector<HTMLDetailsElement>('[data-ui="content.design-review.check-rule.contrast"]')
      ?.open
  ).toBe(false);
  expect(onFinding).not.toHaveBeenCalled();
  selectFinding('contrast');
  expect(onFinding).toHaveBeenCalledExactlyOnceWith(checks.result!.findings[0], 'show');
  expect(host.textContent).toContain(copy.reason);
  expect(host.textContent).toContain('2.11 / 4.5');
  expect(host.textContent).toContain('1280 × 560');
  expect(host.textContent).toContain('1920 × 900');
  expect(onFinding).toHaveBeenCalledOnce();
  expect(checks.newScan).not.toHaveBeenCalled();
  expect(checks.recheck).not.toHaveBeenCalled();
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find(
      (item) => item.textContent === text || item.getAttribute('aria-label') === text
    )!;
  for (const [text, action] of [
    [copy.properties, 'inspect'],
    [copy.comment, 'comment'],
  ] as const) {
    act(() => button(text).click());
    expect(onFinding).toHaveBeenLastCalledWith(checks.result!.findings[0], action);
  }
  act(() => button(copy.recheck).click());
  expect(checks.recheck).toHaveBeenCalledOnce();
  expect(onFinding).toHaveBeenCalledTimes(3);
  expect(source.outerHTML).toBe(before);
});

function selectFinding(id: string, kind = id) {
  const selector = `[data-finding-id="${id}"] [data-ui="content.design-review.check-finding-select"]`;
  const chosenSelector = `[data-finding-id="${id}"][data-selected="true"]`;
  let row = host.querySelector<HTMLButtonElement>(selector);
  if (!row && !host.querySelector(chosenSelector)) {
    openDisclosure(`[data-ui="content.design-review.check-rule.${kind}"]`);
    row = host.querySelector<HTMLButtonElement>(selector);
  }
  if (row && row.getAttribute('aria-expanded') !== 'true') act(() => row!.click());
  expect(host.querySelector(chosenSelector)).not.toBeNull();
}

function activateTab(tab: 'accessibility' | 'layout') {
  const value = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((item) =>
    item.id.endsWith(`-${tab}-tab`)
  );
  if (!value) throw new Error(`Missing tab: ${tab}`);
  act(() => value.click());
}
function closeRuleScreen() {
  const current = host.querySelector<HTMLDetailsElement>('.sniptale-check-rule-screen[open]');
  if (!current) return;
  act(() => {
    current.open = false;
    current.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
}
function openDisclosure(selector: string) {
  let details = host.querySelector<HTMLDetailsElement>(selector);
  if (!details) {
    closeRuleScreen();
    details = host.querySelector<HTMLDetailsElement>(selector);
  }
  if (!details) throw new Error(`Missing disclosure: ${selector}`);
  act(() => {
    details!.open = true;
    details!.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
}
function button(text: string): HTMLButtonElement {
  const value = [...host.querySelectorAll('button')].find(
    (item) => item.textContent === text || item.getAttribute('aria-label') === text
  );
  if (!value) throw new Error(`Missing button: ${text}`);
  return value;
}
it('keeps a failed scan result readable and offers explicit recovery', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.unavailable = true;
  checks.navigationFailed = true;
  checks.currentViewport = null;
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(2);
  expect(host.textContent).toContain('previous result is stale and retained');
  expect(host.textContent).toContain('Navigation failed');
  expect(host.textContent).toContain('— × —');
  selectFinding('contrast');
  expect(host.textContent).toContain('2.11 / 4.5');
  act(() => button('Run check').click());
  act(() => button('Recheck').click());
  expect(checks.newScan).toHaveBeenCalledOnce();
  expect(checks.recheck).toHaveBeenCalledOnce();
  expect(onFinding).toHaveBeenCalledExactlyOnceWith(checks.result!.findings[0], 'show');
});
it('disables unavailable initial actions and permits changing the next scan scope', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.result = null;
  checks.canScan = false;
  checks.viewportChanged = false;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));
  expect(button('Run check').disabled).toBe(true);
  expect([...host.querySelectorAll('button')].some((item) => item.textContent === 'Recheck')).toBe(
    false
  );
  act(() => {
    button('Run check').click();
  });
  expect(checks.newScan).not.toHaveBeenCalled();
  expect(checks.recheck).not.toHaveBeenCalled();
  expect(
    host.querySelector('[data-ui="content.design-review.check-panel.accessibility"] ol')
  ).toBeNull();
  const scope = host.querySelector<HTMLButtonElement>('[aria-label="New scan scope"]')!;
  act(() => scope.click());
  const page = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === 'Page'
  )!;
  expect(page.closest('[role="listbox"]')?.classList).toContain(
    'sniptale-design-review-focus-layer'
  );
  act(() => page.click());
  expect(checks.setScope).toHaveBeenCalledWith('page');
});
it('reports incomplete empty scans and lets the user inspect scan limitations', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.rootUnavailable = true;
  checks.viewportChanged = false;
  checks.result!.scope = 'page';
  checks.result!.viewport.frame = true;
  checks.result!.findings = [];
  checks.result!.totalFindings = 0;
  checks.result!.truncated = true;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));
  expect(host.textContent).toContain('p · Page');
  expect(host.textContent).toContain('1280 × 560 · iframe');
  expect(host.textContent).toContain('scan is incomplete');
  expect(host.textContent).toContain('No hints found');
  const limits = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.check-limits"]'
  )!;
  expect(limits.open).toBe(false);
  act(() => {
    limits.open = true;
    limits.dispatchEvent(new Event('toggle', { bubbles: true }));
  });
  expect(limits.open).toBe(true);
  expect(
    [...limits.querySelectorAll('dt')].find(
      (node) => node.textContent === 'Hidden / owned / iframe and shadow boundaries'
    )?.nextElementSibling?.textContent
  ).toBe('0 / 0 / 1');
  expect(limits.textContent).toContain('Local layout and authoring hints');
});
it('presents each finding evidence and offers Properties only for visual findings', () => {
  locale.current = 'en';
  const checks = createChecks();
  const target = checks.result!.root;
  const common = { target, label: 'target' };
  const findings: ReviewCheckFinding[] = [
    { ...common, id: 'alt', kind: 'missing-alt', evidence: { attribute: 'alt' } },
    { ...common, id: 'name', kind: 'missing-name', evidence: { tag: 'button' } },
    { ...common, id: 'label', kind: 'missing-label', evidence: { tag: 'input' } },
    { ...common, id: 'tab', kind: 'positive-tabindex', evidence: { value: 3 } },
    { ...common, id: 'size', kind: 'small-target', evidence: { width: 12.345, height: 19.876 } },
    {
      ...common,
      id: 'clip',
      kind: 'text-clipping',
      evidence: { clientWidth: 20, scrollWidth: 40 },
    },
    {
      ...common,
      id: 'overflow',
      kind: 'horizontal-overflow',
      evidence: { width: 1285.555, overflow: 5.555, available: 1280 },
    },
  ];
  checks.result!.findings = findings;
  checks.result!.totalFindings = findings.length;
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  for (const [index, value] of [
    'alt',
    'button',
    'input',
    'tabindex=3',
    '12.35 × 19.88',
    '20 / 40',
    '5.56 / 1280',
  ].entries()) {
    if (index === 4) activateTab('layout');
    selectFinding(findings[index]!.id, findings[index]!.kind);
    const row = host.querySelector<HTMLElement>(`[data-finding-id="${findings[index]!.id}"]`)!;
    expect(row.textContent).toContain(value);
    const detail = row.querySelector('[data-ui="content.design-review.check-finding-detail"]')!;
    const actions = [
      ...detail.querySelectorAll<HTMLButtonElement>(
        '[data-ui^="content.design-review.check-action."]'
      ),
    ];
    expect(actions.map((item) => item.getAttribute('aria-label'))).toEqual(
      index < 4 ? ['Add feedback'] : ['Properties', 'Add feedback']
    );
    expect(
      host.querySelectorAll('[data-ui="content.design-review.check-finding-detail"]')
    ).toHaveLength(1);
    act(() => actions[actions.length - 1]!.click());
    expect(onFinding).toHaveBeenLastCalledWith(findings[index], 'comment');
  }
});

it('groups findings by category with counts and keeps diagnostics inside the secondary disclosure', () => {
  locale.current = 'en';
  const checks = createChecks();
  const target = checks.result!.root;
  const common = { target, label: 'target' };
  checks.result!.findings = [
    { ...common, id: 'alt', kind: 'missing-alt', evidence: { attribute: 'alt' } },
    { ...common, id: 'name', kind: 'missing-name', evidence: { tag: 'button' } },
    {
      ...common,
      id: 'contrast',
      kind: 'contrast',
      evidence: { ratio: 2.5, required: 4.5, foreground: '#777', background: '#fff' },
    },
    { ...common, id: 'size', kind: 'small-target', evidence: { width: 16, height: 16 } },
  ];
  checks.result!.totalFindings = 4;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));

  const rules = [...host.querySelectorAll('[data-ui^="content.design-review.check-rule."]')];
  expect(rules.map((rule) => rule.getAttribute('data-ui'))).toEqual([
    'content.design-review.check-rule.missing-name',
    'content.design-review.check-rule.missing-alt',
    'content.design-review.check-rule.contrast',
  ]);
  expect(
    rules.every((rule) => rule.querySelector('summary .sniptale-check-count')?.textContent === '1')
  ).toBe(true);
  expect(
    host.querySelector('[data-ui="content.design-review.check-local-accessibility"]')?.textContent
  ).toContain('Findings: 3');
  expect(
    host.querySelector('[data-ui="content.design-review.check-summary"]')?.textContent
  ).toContain('1280 × 560');
  expect(
    host
      .querySelector('[data-ui="content.design-review.check-summary"] .truncate')
      ?.hasAttribute('title')
  ).toBe(false);
  expect(
    host.querySelector('[data-ui="content.design-review.check-limits"]')?.textContent
  ).toContain('not a full accessibility audit');

  const limits = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.check-limits"]'
  )!;
  expect(limits.open).toBe(false);
  expect(limits.textContent).toContain('2 / 2');
  expect(
    [...limits.querySelectorAll('dt')].find(
      (node) => node.textContent === 'Unknown: name / contrast'
    )?.nextElementSibling?.textContent
  ).toBe('2 / 3');
  expect(limits.textContent).toContain('Local authoring hints');
});

it('wraps finding action buttons cleanly for long localized labels in narrow panels', () => {
  locale.current = 'ru';
  const checks = createChecks();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));

  selectFinding('contrast');
  const finding = host.querySelector('[data-ui="content.design-review.check-finding"]')!;
  const detail = finding.querySelector('[data-ui="content.design-review.check-finding-detail"]')!;
  const actions = [
    ...detail.querySelectorAll<HTMLButtonElement>(
      '[data-ui^="content.design-review.check-action."]'
    ),
  ];
  expect(actions.map((item) => item.getAttribute('aria-label'))).toEqual([
    'Свойства',
    'Добавить замечание',
  ]);
  const actionRow = actions[0]!.parentElement!;
  expect(actionRow.className).toContain('shrink-0');
  for (const actionButton of actions) {
    expect(actionButton.className).toContain('sniptale-check-icon-button');
    expect(actionButton.title).toBe(actionButton.getAttribute('aria-label'));
  }
});

it('reports exact counts beyond the retained result cap and keeps manual review visible', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.result!.findingCounts = { contrast: 205, 'missing-name': 4 };
  checks.result!.totalFindings = 209;
  checks.result!.truncated = true;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));
  expect(host.textContent).toContain('Findings: 209');
  expect(host.textContent).toContain('208 additional findings are not listed');
  openDisclosure('[data-ui="content.design-review.check-rule.missing-name"]');
  expect(host.textContent).toContain('4 more occurrences were found');
  openDisclosure('[data-ui="content.design-review.check-rule.contrast"]');
  expect(host.textContent).toContain('204 more occurrences were found');
  expect(host.textContent).toContain('Unchecked cases: 6');
  openDisclosure('[data-ui="content.design-review.check-limits"]');
  expect(host.textContent).toContain('Keyboard navigation, visible focus');
  expect(host.querySelector('[data-ui="content.design-review.check-panel.manual"]')).toBeNull();
});

it('distinguishes stale source, selected next scope and an unavailable occurrence', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.contentChanged = true;
  checks.candidateLabel = 'article#next-target';
  const target = document.createElement('span');
  checks.result!.root.append(target);
  checks.result!.findings[0] = { ...checks.result!.findings[0]!, target };
  target.remove();
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  expect(host.textContent).toContain('article#next-target');
  expect(host.textContent).toContain('p · Selected subtree');
  expect(host.textContent).toContain('inspected scope or its surroundings changed');
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
  selectFinding('contrast');
  expect(host.textContent).toContain('The original target is no longer connected');
  const detail = host.querySelector('[data-ui="content.design-review.check-finding-detail"]')!;
  expect(
    [
      ...detail.querySelectorAll<HTMLButtonElement>(
        '[data-ui^="content.design-review.check-action."]'
      ),
    ].every((button) => button.disabled)
  ).toBe(true);
  expect(onFinding).not.toHaveBeenCalled();
  act(() => button('Run check').click());
  act(() => button('Recheck').click());
  expect(checks.newScan).toHaveBeenCalledOnce();
  expect(checks.recheck).toHaveBeenCalledOnce();
});

it('keeps the overview compact and retains explicit selection across a recheck of the same live target', () => {
  locale.current = 'en';
  const checks = createChecks();
  const onFinding = vi.fn();
  const render = () =>
    root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />);
  act(render);
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
  selectFinding('contrast');
  expect(
    host.querySelectorAll('[data-ui="content.design-review.check-finding-detail"]')
  ).toHaveLength(1);
  const existing = checks.result!;
  checks.result = { ...existing, findings: [{ ...existing.findings[0]!, id: 'rechecked' }] };
  act(render);
  expect(
    host.querySelector(
      '[data-finding-id="rechecked"] [data-ui="content.design-review.check-finding-detail"]'
    )
  ).not.toBeNull();
  closeRuleScreen();
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
  checks.result = { ...checks.result, completedAt: 2 };
  act(render);
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
});

function createAccessibilityResult(groups: AccessibilityGroup[] = []): AccessibilityCheckResult {
  return {
    status: 'complete',
    reason: null,
    engineVersion: '4.14.1',
    locale: 'en',
    evidenceLocale: 'en',
    groups,
    violationCount: groups
      .filter((group) => group.status === 'violation')
      .reduce((count, group) => count + group.count, 0),
    incompleteCount: groups
      .filter((group) => group.status === 'incomplete')
      .reduce((count, group) => count + group.count, 0),
    omittedOccurrences: 0,
    nonActionableCount: 0,
    frameBoundaries: 0,
    documentElementCount: 5,
  };
}

function createAccessibilityGroup(
  root: Element,
  args: {
    ruleId: string;
    status: 'violation' | 'incomplete';
    impact: AccessibilityGroup['impact'];
    count?: number;
    unavailable?: boolean;
  }
): AccessibilityGroup {
  const title = `Rule ${args.ruleId}`;
  return {
    ruleId: args.ruleId,
    status: args.status,
    impact: args.impact,
    category: 'cat.color',
    criteria: ['1.4.3'],
    count: args.count ?? 1,
    title,
    description: 'Describe the problem and how to resolve it.',
    occurrences: [
      {
        id: `${args.status}:${args.ruleId}:1`,
        kind: 'accessibility',
        target: args.unavailable ? null : root,
        actionable: !args.unavailable,
        label: args.unavailable ? '' : 'p#target',
        ruleId: args.ruleId,
        title,
        message: 'Fix the measured contrast ratio.',
        impact: args.impact,
      },
    ],
  };
}

it('defaults to official accessibility results, prioritizes violation rules, and separates incomplete review', () => {
  locale.current = 'en';
  const checks = createChecks();
  const source = checks.result!.root;
  checks.result!.accessibility = createAccessibilityResult([
    createAccessibilityGroup(source, {
      ruleId: 'color-contrast',
      status: 'violation',
      impact: 'serious',
      count: 203,
    }),
    createAccessibilityGroup(source, {
      ruleId: 'button-name',
      status: 'violation',
      impact: 'critical',
    }),
    createAccessibilityGroup(source, {
      ruleId: 'color-contrast',
      status: 'incomplete',
      impact: null,
      unavailable: true,
    }),
  ]);
  checks.result!.accessibility.omittedOccurrences = 202;
  checks.result!.accessibility.frameBoundaries = 2;
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(
    'Accessibility'
  );
  expect(host.textContent).toContain('axe-core 4.14.1');
  expect(host.textContent).toContain('Violations detected');
  expect(host.textContent).toContain('Needs review');
  expect(host.textContent).toContain('require human judgment');
  expect(host.textContent).toContain('202 more occurrences');
  expect(host.textContent).toContain('Frame boundaries not scanned: 2');
  const rules = [
    ...host.querySelectorAll<HTMLDetailsElement>(
      '[data-ui^="content.design-review.check-accessibility-rule."]'
    ),
  ];
  expect(rules.map((node) => node.dataset['ui'])).toEqual([
    'content.design-review.check-accessibility-rule.button-name.violation',
    'content.design-review.check-accessibility-rule.color-contrast.violation',
    'content.design-review.check-accessibility-rule.color-contrast.incomplete',
  ]);
  expect(rules.every((node) => !node.open)).toBe(true);
  expect(
    host.querySelector('[data-ui="content.design-review.check-local-accessibility"]')
  ).toBeNull();
  openDisclosure(
    '[data-ui="content.design-review.check-accessibility-rule.color-contrast.violation"]'
  );
  const row = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.check-accessibility-occurrence-select"]'
  )!;
  if (row) act(() => row.click());
  expect(host.textContent).toContain('WCAG 1.4.3');
  expect(host.textContent).toContain('Color and visual cues');
  const info = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.check-rule-info"]'
  )!;
  expect(info.open).toBe(false);
  expect(
    info.querySelector('[data-ui="content.design-review.check-diagnostics"]')?.textContent
  ).toContain('Fix the measured contrast ratio');
  expect(
    host.querySelector(
      '[data-ui="content.design-review.check-accessibility-detail"] [data-ui="content.design-review.check-diagnostics"]'
    )
  ).toBeNull();
  openDisclosure('[data-ui="content.design-review.check-rule-info"]');
  expect(info.open).toBe(true);
  expect(onFinding).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ target: source, ruleId: 'color-contrast' }),
    'show'
  );
  act(() => button('Properties').click());
  expect(onFinding).toHaveBeenLastCalledWith(
    expect.objectContaining({ target: source }),
    'inspect'
  );
  openDisclosure(
    '[data-ui="content.design-review.check-accessibility-rule.color-contrast.incomplete"]'
  );
  const unavailableRow = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.check-accessibility-occurrence-select"]'
  )!;
  if (unavailableRow) act(() => unavailableRow.click());
  expect(host.textContent).toContain('Element unavailable');
  expect(host.querySelector('[data-status="incomplete"] summary')?.textContent).toContain(
    'Needs review'
  );
  expect(
    host.querySelectorAll('[data-ui="content.design-review.check-accessibility-detail"]')
  ).toHaveLength(1);
  expect(
    [
      ...host.querySelectorAll<HTMLButtonElement>(
        '[data-ui^="content.design-review.check-action."]'
      ),
    ].every((node) => node.disabled)
  ).toBe(true);
  expect(onFinding).toHaveBeenCalledTimes(2);
});

it('keeps official results pending and supports cancel without rerunning or changing the accepted root', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.result!.accessibility = createAccessibilityResult();
  checks.running = true;
  checks.pendingScan = { root: document.documentElement, scope: 'page' };
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  expect(host.querySelector('[data-ui="content.design-review.check-run"]')).toBeNull();
  expect(button('Recheck').disabled).toBe(true);
  expect(host.textContent).toContain('Showing the previous result');
  expect(host.textContent).toContain('Checking the source… · Page');
  expect(host.textContent).toContain('p · Selected subtree');
  expect(host.textContent).toContain('No automatic findings');
  expect(host.textContent).toContain('Manual review is still needed');
  act(() => button('Cancel').click());
  expect(checks.cancel).toHaveBeenCalledOnce();
  expect(checks.newScan).not.toHaveBeenCalled();
});

it('labels unavailable engines as local fallback and avoids duplicate official target-size hints in Layout', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.result!.accessibility = {
    ...createAccessibilityResult(),
    status: 'failed',
    reason: 'engine-error',
  };
  checks.result!.findings.push({
    id: 'size',
    target: checks.result!.root,
    label: 'small',
    kind: 'small-target',
    evidence: { width: 12, height: 12 },
  });
  checks.result!.totalFindings = 2;
  const render = () => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />);
  act(render);
  expect(host.textContent).toContain('could not complete');
  expect(host.textContent).toContain('Limited local authoring hints');
  expect(
    host.querySelector('[data-ui="content.design-review.check-rule.contrast"]')
  ).not.toBeNull();
  activateTab('layout');
  expect(
    host.querySelector('[data-ui="content.design-review.check-rule.small-target"]')
  ).not.toBeNull();
  expect(host.querySelector('[data-ui="content.design-review.check-rule.contrast"]')).toBeNull();
  checks.result = {
    ...checks.result!,
    accessibility: createAccessibilityResult([
      createAccessibilityGroup(checks.result!.root, {
        ruleId: 'target-size',
        status: 'violation',
        impact: 'serious',
      }),
    ]),
  };
  act(render);
  expect(
    host.querySelector('[data-ui="content.design-review.check-rule.small-target"]')
  ).toBeNull();
  openDisclosure('[data-ui="content.design-review.check-limits"]');
  expect(host.textContent).toContain('Check these items on the real page');
  expect(host.textContent).toContain('Zoom and reflow');
});

it('keeps manual guidance in optional methodology without a separate outcome screen', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.result = null;
  checks.viewportChanged = false;
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));
  expect(host.querySelectorAll('[role="tab"]')).toHaveLength(2);
  expect(host.querySelector('[data-ui="content.design-review.check-panel.manual"]')).toBeNull();
  const info = host.querySelector<HTMLDetailsElement>(
    '[data-ui="content.design-review.check-limits"]'
  )!;
  expect(info.open).toBe(false);
  openDisclosure('[data-ui="content.design-review.check-limits"]');
  expect(info.textContent).toContain('Keyboard navigation, visible focus');
  expect(info.textContent).toContain('not a full accessibility audit');
  expect(host.querySelector('[aria-label="Manual outcome"]')).toBeNull();
  expect(checks.newScan).not.toHaveBeenCalled();
});

it('filters rules by accessible status, impact and criteria without changing original occurrence counts', () => {
  locale.current = 'en';
  const checks = createChecks();
  const source = checks.result!.root;
  const group = createAccessibilityGroup(source, {
    ruleId: 'button-name',
    status: 'violation',
    impact: 'critical',
  });
  group.criteria = ['4.1.2'];
  group.category = 'cat.name-role-value';
  checks.result!.accessibility = createAccessibilityResult([
    group,
    createAccessibilityGroup(source, {
      ruleId: 'color-contrast',
      status: 'incomplete',
      impact: 'serious',
      count: 6,
    }),
  ]);
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />));
  expect(host.querySelector('[data-ui="content.design-review.check-rule-search"]')).toBeNull();
  act(() => button('Filters').click());
  const search = host.querySelector<HTMLInputElement>(
    '[data-ui="content.design-review.check-rule-search"] input'
  )!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(search, '4.1.2');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.textContent).toContain('Showing 1 of 2 rules');
  expect(
    host.querySelector(
      '[data-ui="content.design-review.check-accessibility-rule.button-name.violation"]'
    )
  ).not.toBeNull();
  expect(
    host.querySelector(
      '[data-ui="content.design-review.check-accessibility-rule.color-contrast.incomplete"]'
    )
  ).toBeNull();
  expect(host.querySelector('[aria-label="Needs review: 6"]')).not.toBeNull();
  const impact = host.querySelector<HTMLButtonElement>('[aria-label="Impact filter"]')!;
  act(() => impact.click());
  const serious = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (node) => node.textContent === 'Serious'
  )!;
  act(() => serious.click());
  expect(host.textContent).toContain('Showing 0 of 2 rules');
  expect(checks.result!.accessibility!.violationCount).toBe(1);
  expect(checks.result!.accessibility!.incompleteCount).toBe(6);
});

it('retains evidence but disables actions for connected document metadata and missing targets', () => {
  locale.current = 'ru';
  const checks = createChecks();
  const meta = document.createElement('meta');
  document.head.append(meta);
  const group = createAccessibilityGroup(meta, {
    ruleId: 'meta-viewport',
    status: 'violation',
    impact: 'moderate',
  });
  group.occurrences[0]!.actionable = false;
  group.occurrences[0]!.facts = [
    { kind: 'contrast', ratio: 2.11, required: 4.5, foreground: '#aaa' },
  ];
  checks.result!.accessibility = { ...createAccessibilityResult([group]), locale: 'ru' };
  const onFinding = vi.fn();
  try {
    act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
    openDisclosure(
      '[data-ui="content.design-review.check-accessibility-rule.meta-viewport.violation"]'
    );
    expect(
      host.querySelector('[data-ui="content.design-review.check-accessibility-occurrence-select"]')
    ).toBeNull();
    expect(host.textContent).not.toContain('Подробные диагностические данные — на английском');
    expect(host.textContent).toContain('нет доступного для выбора видимого элемента');
    const facts = host.querySelector(
      '[data-ui="content.design-review.check-accessibility-facts"]'
    )!;
    expect(facts.textContent).toContain('2.11 / 4.5');
    expect(facts.textContent).toContain('#aaa');
    expect(
      [
        ...host.querySelectorAll<HTMLButtonElement>(
          '[data-ui^="content.design-review.check-action."]'
        ),
      ].every((node) => node.disabled)
    ).toBe(true);
    expect(onFinding).not.toHaveBeenCalled();
  } finally {
    meta.remove();
  }
});

it('honors a nonactionable snapshot even if the exact target is now visually selectable', () => {
  locale.current = 'en';
  const checks = createChecks();
  const group = createAccessibilityGroup(checks.result!.root, {
    ruleId: 'button-name',
    status: 'violation',
    impact: 'serious',
  });
  group.occurrences[0]!.actionable = false;
  checks.result!.accessibility = createAccessibilityResult([group]);
  const onFinding = vi.fn();
  act(() => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />));
  openDisclosure(
    '[data-ui="content.design-review.check-accessibility-rule.button-name.violation"]'
  );
  expect(
    host.querySelector('[data-ui="content.design-review.check-accessibility-occurrence-select"]')
  ).toBeNull();
  expect(host.textContent).toContain('no selectable visual element');
  expect(
    [
      ...host.querySelectorAll<HTMLButtonElement>(
        '[data-ui^="content.design-review.check-action."]'
      ),
    ].every((node) => node.disabled)
  ).toBe(true);
  expect(onFinding).not.toHaveBeenCalled();
});

it('does not round a failing measured ratio up to the passing threshold', () => {
  const target = document.createElement('p');
  const legacy: ReviewCheckFinding = {
    id: 'boundary',
    kind: 'contrast',
    target,
    label: 'p',
    evidence: { ratio: 4.496, required: 4.5, foreground: '#767676', background: '#fff' },
  };
  expect(checkFindingFacts(legacy)[0]?.[1]).toBe('4.49 / 4.5');
  expect(accessibilityFactRows([{ kind: 'contrast', ratio: 4.496, required: 4.5 }])[0]?.[1]).toBe(
    '4.49 / 4.5'
  );
  expect(accessibilityFactRows([{ kind: 'contrast', ratio: 4.496 }])[0]?.[1]).toBe('4.49');
});

it('uses one compact header and only hides the next candidate if exact identity matches', () => {
  locale.current = 'en';
  const checks = createChecks();
  checks.candidateLabel = checks.result!.rootLabel;
  checks.candidateMatchesResult = true;
  const render = () => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />);
  act(render);
  const header = host.querySelector('[data-ui="content.design-review.check-header"]')!;
  expect(
    header.querySelector('[data-ui="content.design-review.check-controls"] p.truncate')
  ).toBeNull();
  expect(
    header.querySelector('[data-ui="content.design-review.check-summary"]')?.textContent
  ).toContain('p');
  expect(
    header.querySelector('[data-ui="content.design-review.check-summary"]')?.textContent
  ).not.toContain('Selected subtree');
  expect(header.querySelector('[data-ui="content.design-review.check-recheck"]')).not.toBeNull();
  expect(header.querySelector('[data-ui="content.design-review.check-run"]')).toBeNull();
  checks.candidateMatchesResult = false;
  act(render);
  expect(
    header.querySelector('[data-ui="content.design-review.check-controls"] p.truncate')?.textContent
  ).toBe('p');
  expect(
    header.querySelector('[data-ui="content.design-review.check-summary"]')?.textContent
  ).toContain('1280 × 560');
});

it('never auto-rebinds a single official occurrence to a different live element after recheck', () => {
  locale.current = 'en';
  const checks = createChecks(),
    first = checks.result!.root;
  const group = createAccessibilityGroup(first, {
    ruleId: 'button-name',
    status: 'violation',
    impact: 'critical',
  });
  checks.result!.accessibility = createAccessibilityResult([group]);
  const onFinding = vi.fn(),
    render = () => root.render(<DesignReviewChecksView checks={checks} onFinding={onFinding} />);
  act(render);
  const rule = '[data-ui="content.design-review.check-accessibility-rule.button-name.violation"]';
  openDisclosure(rule);
  expect(
    host.querySelector('[data-ui="content.design-review.check-accessibility-detail"]')
  ).not.toBeNull();
  expect(
    host.querySelector('[data-ui="content.design-review.check-accessibility-occurrence-select"]')
  ).toBeNull();
  const second = document.createElement('button');
  document.body.append(second);
  second.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  checks.result = {
    ...checks.result!,
    completedAt: 2,
    accessibility: createAccessibilityResult([
      {
        ...group,
        occurrences: [{ ...group.occurrences[0]!, target: second, label: 'button#new' }],
      },
    ]),
  };
  act(render);
  expect(
    host.querySelector('[data-ui="content.design-review.check-accessibility-detail"]')
  ).toBeNull();
  const next = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.check-accessibility-occurrence-select"]'
  )!;
  expect(next.textContent).toContain('button#new');
  act(() => next.click());
  expect(onFinding).toHaveBeenLastCalledWith(expect.objectContaining({ target: second }), 'show');
});
it('never auto-rebinds a single local finding to a different live element after recheck', () => {
  locale.current = 'en';
  const checks = createChecks();
  const render = () => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />);
  act(render);
  selectFinding('contrast');
  const next = document.createElement('p');
  document.body.append(next);
  checks.result = {
    ...checks.result!,
    completedAt: 2,
    findings: [{ ...checks.result!.findings[0]!, target: next, label: 'p#new' }],
  };
  act(render);
  expect(host.querySelector('[data-ui="content.design-review.check-finding-detail"]')).toBeNull();
  expect(
    host.querySelector('[data-ui="content.design-review.check-finding-select"]')?.textContent
  ).toContain('p#new');
});
it('explains a connected occurrence that becomes visually unavailable', () => {
  locale.current = 'en';
  const checks = createChecks(),
    target = checks.result!.root as HTMLElement;
  checks.result!.accessibility = createAccessibilityResult([
    createAccessibilityGroup(target, {
      ruleId: 'color-contrast',
      status: 'violation',
      impact: 'serious',
    }),
  ]);
  const render = () => root.render(<DesignReviewChecksView checks={checks} onFinding={vi.fn()} />);
  act(render);
  openDisclosure(
    '[data-ui="content.design-review.check-accessibility-rule.color-contrast.violation"]'
  );
  expect(button('Properties').disabled).toBe(false);
  target.style.display = 'none';
  act(render);
  expect(button('Properties').disabled).toBe(true);
  expect(
    host.querySelector('[data-ui="content.design-review.check-accessibility-detail"]')?.textContent
  ).toContain('no selectable visual element');
});

it('automatically shows only explicitly opened occurrences and keeps state while suspended', () => {
  locale.current = 'en';
  const checks = createChecks(),
    target = checks.result!.root;
  const other = document.createElement('button');
  other.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  document.body.append(other);
  const group = createAccessibilityGroup(target, {
    ruleId: 'button-name',
    status: 'violation',
    impact: 'critical',
    count: 2,
  });
  group.occurrences.push({ ...group.occurrences[0]!, id: 'second', target: other, label: 'other' });
  checks.result!.accessibility = createAccessibilityResult([group]);
  const onFinding = vi.fn();
  const render = (active = true) =>
    root.render(<DesignReviewChecksView checks={checks} active={active} onFinding={onFinding} />);
  act(() => render());
  expect(onFinding).not.toHaveBeenCalled();
  openDisclosure(
    '[data-ui="content.design-review.check-accessibility-rule.button-name.violation"]'
  );
  expect(onFinding).not.toHaveBeenCalled();
  const row = host.querySelector<HTMLButtonElement>('[data-finding-id="second"] button')!;
  act(() => row.click());
  expect(onFinding).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ target: other }),
    'show'
  );
  expect(host.querySelector('[data-ui="content.design-review.check-action.show"]')).toBeNull();
  act(() => render(false));
  act(() => render(true));
  expect(host.querySelector('[data-finding-id="second"][data-selected="true"]')).not.toBeNull();
  expect(onFinding).toHaveBeenCalledOnce();
  act(() => host.querySelector<HTMLButtonElement>('[data-finding-id="second"] button')!.click());
  expect(onFinding).toHaveBeenCalledOnce();
});
