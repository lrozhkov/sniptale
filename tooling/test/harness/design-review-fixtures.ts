import {
  PAGE_STYLE_ALLOWED_PROPERTIES,
  type PageStyleProperty,
} from '@sniptale/runtime-contracts/page-style';
import type {
  ReviewSessionDocument,
  ReviewSessionEntry,
} from '../../../apps/extension/src/content/application/design-review-session/controller';
import {
  createBrowserAnnotationTargetEvidence,
  type BrowserAnnotationPropertyChange,
  type BrowserDesignReviewAction,
  type BrowserDomAnnotationRecord,
} from '../../../apps/extension/src/content/parser/page-preparation/annotations';
import { createRecoveryLocator } from '../../../apps/extension/src/content/parser/page-preparation/history/recovery-locators';

export const DESIGN_REVIEW_COMMENT_PRESETS = [0, 1, 35, 50] as const;
export type DesignReviewCommentPreset = (typeof DESIGN_REVIEW_COMMENT_PRESETS)[number];

export const DESIGN_REVIEW_TARGET_COUNT = 50;
export const DESIGN_REVIEW_TARGET_ATTR = 'data-review-target';

export const DESIGN_REVIEW_ACTIONS: readonly BrowserDesignReviewAction[] = [
  'refine',
  'fix',
  'simplify',
  'verify',
  'explain',
];

export type DesignReviewTargetZone = 'above-fold' | 'nested-scroll' | 'below-fold';
export type DesignReviewTargetKind =
  | 'card'
  | 'button'
  | 'badge'
  | 'row'
  | 'check-contrast'
  | 'check-overflow';

export interface DesignReviewStyleChangeFixture {
  property: PageStyleProperty;
  value: string;
}

export interface DesignReviewTargetDescriptor {
  index: number;
  targetKey: string;
  elementId: string;
  zone: DesignReviewTargetZone;
  kind: DesignReviewTargetKind;
  title: string;
  subtitle: string;
  action: BrowserDesignReviewAction;
  comment: string;
  styleChange?: DesignReviewStyleChangeFixture;
}

const STYLE_CHANGE_SAMPLES: readonly DesignReviewStyleChangeFixture[] = [
  { property: 'letter-spacing', value: '0.03em' },
  { property: 'line-height', value: '1.55' },
  { property: 'font-style', value: 'italic' },
  { property: 'text-decoration', value: 'underline' },
  { property: 'box-shadow', value: '0 0 0 2px rgb(37, 99, 235)' },
];

const COMMENT_TEMPLATES: readonly ((index: number, zone: DesignReviewTargetZone) => string)[] = [
  (index, zone) =>
    `Item #${index} (${zone}): tighten visual hierarchy and align label baseline with adjacent cards.`,
  (index, zone) =>
    `Item #${index} (${zone}): fix contrast ratio against panel surface.\n` +
    'Verify both light and dark themes before release.',
  (index, zone) =>
    `Item #${index} (${zone}): simplify secondary copy so the primary status scans in a single glance.`,
  (index, zone) =>
    `Item #${index} (${zone}): verify keyboard focus outline and click target padding at 125% zoom.`,
  (index, zone) =>
    `Item #${index} (${zone}): explain threshold calculation in tooltip.\n` +
    'Include fallback state when metrics are stale.',
];

function resolveZone(index: number): DesignReviewTargetZone {
  if (index <= 10) return 'above-fold';
  if (index <= 16) return 'nested-scroll';
  return 'below-fold';
}

function resolveKind(index: number, zone: DesignReviewTargetZone): DesignReviewTargetKind {
  if (zone === 'nested-scroll') return 'row';
  if (index === 9 || index === 29) return 'check-contrast';
  if (index === 10 || index === 30) return 'check-overflow';
  if (index % 4 === 2) return 'button';
  if (index % 4 === 3) return 'badge';
  return 'card';
}

function createTargetDescriptor(index: number): DesignReviewTargetDescriptor {
  const padded = String(index).padStart(2, '0');
  const zone = resolveZone(index);
  const kind = resolveKind(index, zone);
  const action = DESIGN_REVIEW_ACTIONS[(index - 1) % DESIGN_REVIEW_ACTIONS.length]!;
  const comment = COMMENT_TEMPLATES[(index - 1) % COMMENT_TEMPLATES.length]!(index, zone);
  const styleChange =
    index === 1 || index % 5 === 0
      ? STYLE_CHANGE_SAMPLES[Math.floor(index / 5) % STYLE_CHANGE_SAMPLES.length]
      : undefined;

  return {
    index,
    targetKey: `item-${index}`,
    elementId: `design-review-target-${padded}`,
    zone,
    kind,
    title: `Review Target #${padded} · ${action.toUpperCase()}`,
    subtitle:
      kind === 'check-overflow'
        ? `Overflow audit item ${padded}: long unbroken token sequence ` +
          `checkout_pipeline_telemetry_verification_payload_${padded}`
        : kind === 'check-contrast'
          ? `Low-contrast audit sample ${padded} for automated checks verification`
          : `Deterministic ${zone} target ${padded} (${kind})`,
    action,
    comment,
    ...(styleChange ? { styleChange } : {}),
  };
}

export const DESIGN_REVIEW_TARGET_DESCRIPTORS: readonly DesignReviewTargetDescriptor[] = Array.from(
  { length: DESIGN_REVIEW_TARGET_COUNT },
  (_, offset) => createTargetDescriptor(offset + 1)
);

/** Returns the deterministic attribute selector for a numbered design-review fixture target. */
export function getDesignReviewTargetSelector(index: number): string {
  return `[${DESIGN_REVIEW_TARGET_ATTR}="item-${index}"]`;
}

/** Parses `?comments=0|1|35|50` (or `?reviewFixture=0|1|35|50` alias) from a URL search string. */
export function parseDesignReviewCommentCount(search: string): DesignReviewCommentPreset | null {
  const params = new URLSearchParams(search);
  const raw = params.get('comments') ?? params.get('reviewFixture');
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const numeric = Number(trimmed);
  return DESIGN_REVIEW_COMMENT_PRESETS.find((preset) => preset === numeric) ?? null;
}

/** Resolves whether the real FeedbackPanel should open initially for a fixture preset. */
export function parseDesignReviewPanelOpen(search: string, commentCount: number | null): boolean {
  const raw = new URLSearchParams(search).get('panel');
  if (raw === 'open') return true;
  if (raw === 'closed') return false;
  return commentCount !== null && commentCount > 0;
}

function createFixtureEntryId(index: number): string {
  return `30000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function normalizeFixtureCssValue(
  target: HTMLElement,
  property: PageStyleProperty,
  value: string
): string {
  const probe = target.ownerDocument.createElement('div');
  probe.style.setProperty(property, value);
  return probe.style.getPropertyValue(property) || value;
}

function buildPropertyChanges(
  target: HTMLElement,
  styleChange: DesignReviewStyleChangeFixture | undefined
): BrowserAnnotationPropertyChange[] {
  if (!styleChange) return [];
  const order = PAGE_STYLE_ALLOWED_PROPERTIES.indexOf(styleChange.property) + 1;
  if (order <= 0) return [];
  const beforeValue = target.style.getPropertyValue(styleChange.property);
  const beforePriority =
    target.style.getPropertyPriority(styleChange.property) === 'important' ? 'important' : '';
  const afterValue = normalizeFixtureCssValue(target, styleChange.property, styleChange.value);
  if (beforeValue === afterValue && beforePriority === '') return [];
  return [
    {
      property: styleChange.property,
      order,
      before: { value: beforeValue, priority: beforePriority },
      after: { value: afterValue, priority: '' },
    },
  ];
}

export interface BuildDesignReviewFixtureDocumentArgs {
  fixtureRoot: HTMLElement;
  count: number;
  panelOpen?: boolean;
  pageUrl?: string;
  pageTitle?: string;
}

/**
 * Builds a schema-valid ReviewSessionDocument bound to live DOM targets in the fixture.
 * Intended to be admitted through the real ReviewSessionRuntime and DESIGN_REVIEW_SESSION_PORT.
 */
export function buildDesignReviewFixtureDocument(
  args: BuildDesignReviewFixtureDocumentArgs
): ReviewSessionDocument {
  const targetCount = Math.max(0, Math.min(DESIGN_REVIEW_TARGET_COUNT, Math.trunc(args.count)));
  const pageTitle = args.pageTitle ?? (typeof document !== 'undefined' ? document.title : '') ?? '';
  const entries: ReviewSessionEntry[] = [];

  for (let index = 1; index <= targetCount; index += 1) {
    const descriptor = DESIGN_REVIEW_TARGET_DESCRIPTORS[index - 1];
    if (!descriptor) continue;
    const target = args.fixtureRoot.querySelector<HTMLElement>(
      getDesignReviewTargetSelector(descriptor.index)
    );
    if (!target) continue;

    const evidence = createBrowserAnnotationTargetEvidence(target);
    evidence.locator = createRecoveryLocator(target);
    if (args.pageUrl !== undefined) {
      evidence.pageUrl = args.pageUrl;
    }

    const record: BrowserDomAnnotationRecord = {
      annotationId: descriptor.index,
      creationOrder: descriptor.index,
      markerNumber: descriptor.index,
      comment: descriptor.comment,
      designReview: { action: descriptor.action },
      evidence,
      propertyChanges: buildPropertyChanges(target, descriptor.styleChange),
    };

    entries.push({
      id: createFixtureEntryId(descriptor.index),
      record,
      unavailable: false,
      ...(pageTitle ? { pageTitle } : {}),
    });
  }

  return {
    version: 1,
    enabled: true,
    tool: 'comment',
    panelOpen: args.panelOpen ?? targetCount > 0,
    position: { x: 24, y: 72 },
    entries,
    pendingTarget: null,
  };
}

/** Serializes a live-target ReviewSessionDocument payload for the local session port. */
export function serializeDesignReviewFixtureDocument(
  args: BuildDesignReviewFixtureDocumentArgs
): string {
  return JSON.stringify(buildDesignReviewFixtureDocument(args));
}
