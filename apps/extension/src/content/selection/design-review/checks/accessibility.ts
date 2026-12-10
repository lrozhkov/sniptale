import type { AxeResults, ImpactValue, NodeResult, Result } from 'axe-core';
import { isContentOwnedElement, resolveContentShadowRoot } from '../../../platform/dom-host';
import { getComposedParent } from './composed-parent';
import { isSelectablePageElement } from '../../page-element-target';
import { isReviewCheckRootAvailable, type ReviewCheckScope } from './scope';

export const ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS = 5000;
export const ACCESSIBILITY_MAX_OCCURRENCES = 200;
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
// Some whole-document rules are not marked pageLevel in axe's metadata and still run on a selected <html>.
const PAGE_RULES = [
  'aria-hidden-body',
  'bypass',
  'css-orientation-lock',
  'document-title',
  'frame-title-unique',
  'html-has-lang',
  'html-lang-valid',
  'html-xml-lang-mismatch',
  'meta-refresh',
  'meta-viewport',
];
const SELECTED_PAGE_RULES = Object.fromEntries(PAGE_RULES.map((id) => [id, { enabled: false }]));
type AccessibilityStatus = 'violation' | 'incomplete';
type AccessibilityFact =
  | {
      kind: 'contrast';
      ratio?: number;
      required?: number;
      foreground?: string;
      background?: string;
      shadow?: string;
    }
  | { kind: 'target-size'; width?: number; height?: number; minimum?: number }
  | { kind: 'target-spacing'; diameter?: number; minimum?: number };
export interface AccessibilityOccurrence {
  kind: 'accessibility';
  id: string;
  target: Element | null;
  /** Selectability at scan time; callers must still revalidate the exact live target. */
  actionable: boolean;
  label: string;
  ruleId: string;
  title: string;
  message: string;
  impact: ImpactValue;
  facts?: AccessibilityFact[];
}
export interface AccessibilityGroup {
  ruleId: string;
  status: AccessibilityStatus;
  title: string;
  description: string;
  category?: string | null;
  impact: ImpactValue;
  criteria: string[];
  count: number;
  occurrences: AccessibilityOccurrence[];
}
export interface AccessibilityCheckResult {
  status: 'complete' | 'unavailable' | 'limited' | 'failed';
  reason: 'frame' | 'document-limit' | 'engine-error' | null;
  engineVersion: string;
  /** Rule headings use localized static metadata; axe's measured evidence remains English. */
  locale: 'en' | 'ru';
  evidenceLocale: 'en';
  groups: AccessibilityGroup[];
  violationCount: number;
  incompleteCount: number;
  omittedOccurrences: number;
  /** Missing, detached, non-rendered and non-selectable targets remain evidence only. */
  nonActionableCount: number;
  frameBoundaries: number;
  documentElementCount: number;
}

function emptyResult(locale: 'en' | 'ru'): AccessibilityCheckResult {
  return {
    status: 'complete',
    reason: null,
    engineVersion: '4.14.1',
    locale,
    evidenceLocale: 'en',
    groups: [],
    violationCount: 0,
    incompleteCount: 0,
    omittedOccurrences: 0,
    nonActionableCount: 0,
    frameBoundaries: 0,
    documentElementCount: 0,
  };
}
function isInScope(root: Element, target: Element): boolean {
  if (root.contains(target)) return true;
  let current: Element | null = target;
  for (let depth = 0; current && depth < ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS; depth += 1) {
    if (current === root) return true;
    current = getComposedParent(current);
  }
  return false;
}

function isOwned(target: Element): boolean {
  let current: Element | null = target;
  for (let depth = 0; current && depth < ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS; depth += 1) {
    if (isContentOwnedElement(current)) return true;
    current = getComposedParent(current);
  }
  return Boolean(current);
}

/** axe flattens the whole local document even for a subtree; reject oversized documents rather than reporting a partial audit as complete. */
function preflight(root: Element, result: AccessibilityCheckResult): boolean {
  const pending: Element[] = [root.ownerDocument.documentElement];
  while (pending.length) {
    const element = pending.pop()!;
    if (isContentOwnedElement(element)) continue;
    if (++result.documentElementCount > ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS) return false;
    if (['iframe', 'frame'].includes(element.localName) && isInScope(root, element))
      result.frameBoundaries += 1;
    // Iterate sibling chains without allocating an unbounded child array.
    for (const parent of [element, element.shadowRoot]) {
      if (!parent) continue;
      for (let child = parent.lastElementChild; child; child = child.previousElementSibling) {
        pending.push(child);
        if (pending.length + result.documentElementCount > ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS) {
          result.documentElementCount = ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS + 1;
          return false;
        }
      }
    }
  }
  return true;
}

function plain(value: string | undefined, max = 1000): string {
  // Bound both the inspected input and retained output; ignore control/bidi override characters.
  let output = '';
  for (const character of (value ?? '').slice(0, max * 4)) {
    const code = character.codePointAt(0) ?? 0;
    if (
      code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    )
      continue;
    if (output.length + character.length > max) break;
    output += character;
  }
  return output;
}
function criteria(tags: string[]): string[] {
  return [
    ...new Set(
      tags.flatMap((tag) =>
        /^wcag([1-4])([0-9])([0-9]+)$/u.test(tag)
          ? [tag.replace(/^wcag([1-4])([0-9])([0-9]+)$/u, '$1.$2.$3')]
          : []
      )
    ),
  ].sort();
}
function validImpact(value: ImpactValue | undefined): ImpactValue {
  return value === 'minor' || value === 'moderate' || value === 'serious' || value === 'critical'
    ? value
    : null;
}
const IMPACT_ORDER = { critical: 0, serious: 1, moderate: 2, minor: 3 };
function priority(value: ImpactValue | undefined): number {
  return value ? IMPACT_ORDER[value] : 4;
}

function numberInRange(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;
}
function colorHex(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value) ? value : undefined;
}
function requiredRatio(value: unknown): number | undefined {
  if (typeof value !== 'string' || value.length < 3 || value.length > 16 || !value.endsWith(':1'))
    return undefined;
  const number = value.slice(0, -2);
  let decimal = false;
  for (let index = 0; index < number.length; index += 1) {
    const character = number[index];
    if (character === '.') {
      if (decimal || index === 0 || index === number.length - 1) return undefined;
      decimal = true;
    } else if (!character || character < '0' || character > '9') return undefined;
  }
  return numberInRange(Number(number), 1, 21);
}
function readFacts(node: NodeResult): AccessibilityFact[] {
  const facts: AccessibilityFact[] = [];
  const seen = new Set<string>();
  for (const check of [...node.any, ...node.all, ...node.none]) {
    if (seen.has(check.id)) continue;
    const data: unknown = check.data;
    if (!data || typeof data !== 'object') continue;
    const values = data as Record<string, unknown>;
    let fact: AccessibilityFact | null = null;
    if (check.id === 'color-contrast') {
      const ratio = numberInRange(values['contrastRatio'], 1, 21);
      const required = requiredRatio(values['expectedContrastRatio']);
      const foreground = colorHex(values['fgColor']);
      const background = colorHex(values['bgColor']);
      const shadow = colorHex(values['shadowColor']);
      fact = {
        kind: 'contrast',
        ...(ratio !== undefined ? { ratio } : {}),
        ...(required !== undefined ? { required } : {}),
        ...(foreground ? { foreground } : {}),
        ...(background ? { background } : {}),
        ...(shadow ? { shadow } : {}),
      };
    } else if (check.id === 'target-size') {
      const width = numberInRange(values['width'], 0, 1e6),
        height = numberInRange(values['height'], 0, 1e6),
        minimum = numberInRange(values['minSize'], 0, 1e6);
      fact = {
        kind: 'target-size',
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(minimum !== undefined ? { minimum } : {}),
      };
    } else if (check.id === 'target-offset') {
      const diameter = numberInRange(values['closestOffset'], 0, 1e6),
        minimum = numberInRange(values['minOffset'], 0, 1e6);
      fact = {
        kind: 'target-spacing',
        ...(diameter !== undefined ? { diameter } : {}),
        ...(minimum !== undefined ? { minimum } : {}),
      };
    }
    if (fact && Object.keys(fact).length > 1) {
      facts.push(fact);
      seen.add(check.id);
    }
  }
  return facts;
}

function resolveOccurrenceTarget(root: Element, node: NodeResult): Element | null | undefined {
  const element = node.element && node.element.nodeType === 1 ? node.element : null;
  // Undefined indicates out-of-context evidence; null is in-context but non-actionable.
  if (
    element &&
    (isOwned(element) ||
      element.ownerDocument !== root.ownerDocument ||
      (element.isConnected && !isInScope(root, element)))
  )
    return undefined;
  return element?.isConnected ? element : null;
}

/** Keeps bounded text and exact attached element references, never selector strings or HTML from axe. */
function normalizeAccessibilityResults(
  root: Element,
  raw: Pick<AxeResults, 'violations' | 'incomplete'>,
  result: AccessibilityCheckResult,
  localizedRules?: Readonly<Record<string, { help: string; description: string }>>
): AccessibilityCheckResult {
  const groups: Array<{ group: AccessibilityGroup; rule: Result; first: number; cursor: number }> =
    [];
  const targetCache = new WeakMap<Element, Element | null | undefined>();
  const selectableCache = new WeakMap<Element, boolean>();
  const readTarget = (node: NodeResult) => {
    const element = node.element;
    if (!element || element.nodeType !== 1) return null;
    if (targetCache.has(element)) return targetCache.get(element);
    const target = resolveOccurrenceTarget(root, node);
    targetCache.set(element, target);
    return target;
  };
  const selectable = (target: Element) => {
    if (!selectableCache.has(target)) selectableCache.set(target, isSelectablePageElement(target));
    return selectableCache.get(target) === true;
  };
  const addGroups = (rules: Result[], status: AccessibilityStatus) => {
    for (const rule of [...rules].sort(
      (a, b) => priority(a.impact) - priority(b.impact) || a.id.localeCompare(b.id)
    )) {
      const standards = criteria(rule.tags).filter((criterion) => criterion !== '4.1.1');
      if (!standards.length && rule.tags.includes('wcag411')) continue;
      const localized = localizedRules?.[rule.id];
      const group: AccessibilityGroup = {
        ruleId: plain(rule.id, 100),
        status,
        title: plain(localized?.help ?? rule.help, 300),
        description: plain(localized?.description ?? rule.description),
        category: rule.tags.find((tag) => tag.startsWith('cat.')) ?? null,
        impact: validImpact(rule.impact),
        criteria: standards,
        count: 0,
        occurrences: [],
      };
      let first = -1;
      let firstLive = -1;
      let firstActionable = -1;
      for (const [index, node] of rule.nodes.entries()) {
        const target = readTarget(node);
        if (target === undefined) continue;
        if (first === -1) first = index;
        if (target && firstLive === -1) firstLive = index;
        const actionable = target !== null && selectable(target);
        if (actionable && firstActionable === -1) firstActionable = index;
        group.count += 1;
        if (!actionable) result.nonActionableCount += 1;
        if (status === 'violation') result.violationCount += 1;
        else result.incompleteCount += 1;
      }
      if (group.count) {
        result.groups.push(group);
        groups.push({
          group,
          rule,
          first: firstActionable !== -1 ? firstActionable : firstLive !== -1 ? firstLive : first,
          cursor: 0,
        });
      }
    }
  };
  addGroups(raw.violations, 'violation');
  addGroups(raw.incomplete, 'incomplete');

  let retained = 0;
  const retain = (entry: (typeof groups)[number], index: number): boolean => {
    const { group, rule } = entry;
    const node = rule.nodes[index];
    if (!node || retained >= ACCESSIBILITY_MAX_OCCURRENCES) return false;
    const target = readTarget(node);
    if (target === undefined) return false;
    const facts = readFacts(node);
    group.occurrences.push({
      kind: 'accessibility',
      id: `${group.status}:${group.ruleId}:${index + 1}`,
      target,
      actionable: target !== null && selectable(target),
      label: target ? plain(`${target.localName}${target.id ? '#' + target.id : ''}`, 100) : '',
      ruleId: group.ruleId,
      title: group.title,
      impact: validImpact(node.impact ?? rule.impact),
      message: plain(
        node.failureSummary ??
          [...node.any, ...node.all, ...node.none].map((check) => check.message).join('\n'),
        1200
      ),
      ...(facts.length ? { facts } : {}),
    });
    retained += 1;
    return true;
  };
  // A large rule cannot hide other rules or manual review. Prefer one live occurrence per group,
  // then fill the remaining budget round-robin in severity order.
  for (const entry of groups) retain(entry, entry.first);
  while (retained < ACCESSIBILITY_MAX_OCCURRENCES) {
    let progressed = false;
    for (const entry of groups) {
      while (entry.cursor < entry.rule.nodes.length) {
        const index = entry.cursor++;
        if (index !== entry.first && retain(entry, index)) {
          progressed = true;
          break;
        }
      }
      if (retained >= ACCESSIBILITY_MAX_OCCURRENCES) break;
    }
    if (!progressed) break;
  }
  result.omittedOccurrences = result.violationCount + result.incompleteCount - retained;
  return result;
}

// axe-core permits one run at a time per realm. Cancelled queued requests never enter the engine.
let tail: Promise<unknown> = Promise.resolve();
export function runAccessibilityChecks(
  root: Element,
  scope: ReviewCheckScope,
  locale: 'en' | 'ru',
  signal: AbortSignal
): Promise<AccessibilityCheckResult> {
  const run = async () => {
    signal.throwIfAborted();
    const result = emptyResult(locale);
    if (root.ownerDocument !== document) {
      return { ...result, status: 'unavailable', reason: 'frame' } as const;
    }
    if (!isReviewCheckRootAvailable(root)) throw new Error('Audit root unavailable');
    if (!preflight(root, result))
      return { ...result, status: 'limited', reason: 'document-limit' } as const;
    try {
      const { default: axe } = await import('axe-core');
      signal.throwIfAborted();
      // The official engine default messages are precompiled. Runtime configure(locale) attempts
      // dynamic compilation and is blocked by MV3 CSP. Static translated headings are safe.
      axe.configure({ allowedOrigins: [], noHtml: true });
      const localizedRules =
        locale === 'ru' ? (await import('axe-core/locales/ru.json')).default.rules : undefined;
      signal.throwIfAborted();
      if (!isReviewCheckRootAvailable(root)) throw new Error('Audit root unavailable');
      const ownedHost = resolveContentShadowRoot()?.host;
      // Explicit page flag suppresses page-wide rules even when the selected node happens to be html.
      const context = {
        include: [scope === 'page' ? root.ownerDocument : root],
        exclude: ownedHost ? [ownedHost] : [],
        page: scope === 'page',
      };
      const raw = await axe.run(context, {
        ...(scope === 'selected' ? { rules: SELECTED_PAGE_RULES } : {}),
        runOnly: { type: 'tag', values: WCAG_TAGS },
        resultTypes: ['violations', 'incomplete'],
        elementRef: true,
        selectors: false,
        iframes: false,
        preload: false,
      });
      signal.throwIfAborted();
      result.engineVersion = raw.testEngine.version;
      return normalizeAccessibilityResults(root, raw, result, localizedRules);
    } catch (error) {
      signal.throwIfAborted();
      if (!isReviewCheckRootAvailable(root)) throw error;
      return { ...result, status: 'failed', reason: 'engine-error' } as const;
    }
  };
  const current = tail.then(run);
  tail = current.catch(() => undefined);
  return current;
}
