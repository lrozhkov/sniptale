// @vitest-environment jsdom
import { isPageStyleProperty } from '@sniptale/runtime-contracts/page-style';
import { afterEach, describe, expect, it } from 'vitest';
import { ReviewSessionDocumentController } from '../../../apps/extension/src/content/application/design-review-session/controller';
import { DesignReviewSessionClient } from '../../../apps/extension/src/content/application/design-review-session/client';
import { resolveReviewTarget } from '../../../apps/extension/src/content/application/design-review-session/dom';
import { createReviewSessionRuntime } from '../../../apps/extension/src/content/application/design-review-session/runtime';
import {
  browserAnnotationSession,
  type BrowserDomAnnotationRecord,
} from '../../../apps/extension/src/content/parser/page-preparation/annotations';
import { isPageStyleMutationElement } from '../../../apps/extension/src/content/selection/design-review/style/element';
import { applyPageStyleMutation } from '../../../apps/extension/src/content/selection/design-review/style/mutation';
import type { CssDeclarationRequest } from '../../../apps/extension/src/content/selection/design-review/style/types';
import {
  DESIGN_REVIEW_ACTIONS,
  DESIGN_REVIEW_TARGET_COUNT,
  DESIGN_REVIEW_TARGET_DESCRIPTORS,
  getDesignReviewTargetSelector,
  parseDesignReviewCommentCount,
  parseDesignReviewPanelOpen,
  serializeDesignReviewFixtureDocument,
} from './design-review-fixtures';
import { createContentDevDesignReviewSessionController } from './dev-surface-content-runtime';

function mountFixtureTargets(): HTMLDivElement {
  const root = document.createElement('div');
  for (const descriptor of DESIGN_REVIEW_TARGET_DESCRIPTORS) {
    const el = document.createElement(descriptor.kind === 'button' ? 'button' : 'article');
    el.id = descriptor.elementId;
    el.setAttribute('data-review-target', descriptor.targetKey);
    el.setAttribute('data-review-zone', descriptor.zone);
    el.textContent = `${descriptor.title} ${descriptor.subtitle}`;
    Object.defineProperty(el, 'getClientRects', {
      configurable: true,
      value: () => [DOMRect.fromRect({ width: 120, height: 40 })],
    });
    root.append(el);
  }
  document.body.append(root);
  return root;
}

function restoreTargetStyles(record: BrowserDomAnnotationRecord, target: Element): void {
  if (!isPageStyleMutationElement(target)) return;
  const declarations: CssDeclarationRequest[] = [];
  for (const change of record.propertyChanges) {
    if (!isPageStyleProperty(change.property)) return;
    const value = target.style.getPropertyValue(change.property);
    const priority = target.style.getPropertyPriority(change.property);
    if (value === change.after.value && priority === change.after.priority) continue;
    if (value !== change.before.value || priority !== change.before.priority) return;
    declarations.push({
      property: change.property,
      value: change.after.value,
      priority: change.after.priority,
      source: 'inspector',
    });
  }
  if (declarations.length > 0) {
    applyPageStyleMutation({ target, declarations });
  }
}

function revertTargetStyles(target: Element): void {
  if (!isPageStyleMutationElement(target)) return;
  const record = browserAnnotationSession
    .captureSnapshot()
    .domRecords.find(
      (item) => browserAnnotationSession.getLiveTarget(item.annotationId) === target
    );
  if (!record) return;
  for (const change of record.propertyChanges) {
    if (change.before.value === '') {
      target.style.removeProperty(change.property);
    } else {
      target.style.setProperty(change.property, change.before.value, change.before.priority);
    }
  }
}

afterEach(() => {
  browserAnnotationSession.resetForDocument();
  document.body.innerHTML = '';
});

describe('design-review-fixtures', () => {
  it('parses supported comment presets and reviewFixture alias strictly', () => {
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=0')).toBe(0);
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=1')).toBe(1);
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=35')).toBe(35);
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=50')).toBe(50);
    expect(parseDesignReviewCommentCount('?mode=design-review&reviewFixture=50')).toBe(50);
    expect(parseDesignReviewCommentCount('?comments=35&reviewFixture=1')).toBe(35);
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=12')).toBeNull();
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=-1')).toBeNull();
    expect(parseDesignReviewCommentCount('?mode=design-review&comments=abc')).toBeNull();
    expect(parseDesignReviewCommentCount('?mode=design-review')).toBeNull();
  });

  it('resolves initial feedback panel open state from preset and explicit query override', () => {
    expect(parseDesignReviewPanelOpen('', 0)).toBe(false);
    expect(parseDesignReviewPanelOpen('', 1)).toBe(true);
    expect(parseDesignReviewPanelOpen('', 50)).toBe(true);
    expect(parseDesignReviewPanelOpen('', null)).toBe(false);
    expect(parseDesignReviewPanelOpen('?panel=open', 0)).toBe(true);
    expect(parseDesignReviewPanelOpen('?panel=closed', 50)).toBe(false);
  });

  it('defines 50 deterministic targets covering all actions, zones, and style changes', () => {
    expect(DESIGN_REVIEW_TARGET_DESCRIPTORS).toHaveLength(DESIGN_REVIEW_TARGET_COUNT);
    expect(new Set(DESIGN_REVIEW_TARGET_DESCRIPTORS.map((item) => item.elementId)).size).toBe(50);
    expect(new Set(DESIGN_REVIEW_TARGET_DESCRIPTORS.map((item) => item.targetKey)).size).toBe(50);

    const actions = new Set(DESIGN_REVIEW_TARGET_DESCRIPTORS.map((item) => item.action));
    for (const action of DESIGN_REVIEW_ACTIONS) {
      expect(actions.has(action)).toBe(true);
    }

    expect(
      DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.zone === 'above-fold').length
    ).toBeGreaterThan(0);
    expect(
      DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.zone === 'nested-scroll').length
    ).toBeGreaterThan(0);
    expect(
      DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.zone === 'below-fold').length
    ).toBeGreaterThan(0);
    expect(
      DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.styleChange !== undefined).length
    ).toBeGreaterThan(0);
  });

  it('builds schema-valid ReviewSessionDocuments for 0, 1, 35, and 50 live targets', () => {
    const fixtureRoot = mountFixtureTargets();

    for (const count of [0, 1, 35, 50] as const) {
      const payload = serializeDesignReviewFixtureDocument({ fixtureRoot, count });
      const controller = new ReviewSessionDocumentController();
      expect(controller.restore(payload)).toBe(true);
      expect(controller.document.entries).toHaveLength(count);
      expect(controller.document.enabled).toBe(true);
      expect(controller.document.tool).toBe('comment');
      expect(controller.document.panelOpen).toBe(count > 0);

      controller.document.entries.forEach((entry, offset) => {
        const expectedIndex = offset + 1;
        expect(entry.record.markerNumber).toBe(expectedIndex);
        expect(entry.record.annotationId).toBe(expectedIndex);
        const resolved = resolveReviewTarget(entry.record);
        expect(resolved).toBe(
          fixtureRoot.querySelector(getDesignReviewTargetSelector(expectedIndex))
        );
      });
    }
  });

  it(
    'admits 50 real records through ReviewSessionRuntime + local session port ' +
      'and supports delete, undo, and clear',
    async () => {
      const fixtureRoot = mountFixtureTargets();
      const sessionPortController = createContentDevDesignReviewSessionController();
      sessionPortController.setPayload(
        serializeDesignReviewFixtureDocument({
          fixtureRoot,
          count: 50,
          panelOpen: true,
        })
      );

      const client = new DesignReviewSessionClient(() => sessionPortController.createPort());
      const runtime = createReviewSessionRuntime({
        request: (message) => client.request(message),
        connected: client.isConnected,
        annotations: browserAnnotationSession,
        pageUrl: () => location.href,
        pageTitle: () => document.title || 'Content Preparation Sandbox',
        resolve: resolveReviewTarget,
        openTarget: () => true,
        restoreTarget: restoreTargetStyles,
        navigate: () => undefined,
        removeTarget: (target) => {
          revertTargetStyles(target);
          browserAnnotationSession.clearDesignReview(target);
        },
        clearTargets: async () => {
          for (const record of browserAnnotationSession.captureSnapshot().domRecords) {
            const target = browserAnnotationSession.getLiveTarget(record.annotationId);
            if (target) {
              revertTargetStyles(target);
              browserAnnotationSession.clearDesignReview(target);
            }
          }
        },
        capture: async () => null,
        restoreMode: () => undefined,
      });

      try {
        await runtime.open();
        expect(runtime.getSnapshot().active).toBe(true);
        expect(runtime.getSnapshot().panelOpen).toBe(true);
        expect(runtime.getSnapshot().records).toHaveLength(50);
        expect(runtime.getSnapshot().records.every((entry) => !entry.unavailable)).toBe(true);
        expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(50);

        const styledDescriptors = DESIGN_REVIEW_TARGET_DESCRIPTORS.filter(
          (descriptor) => descriptor.styleChange !== undefined
        );
        expect(styledDescriptors).toHaveLength(11);
        const runtimeRecordsById = new Map(
          runtime.getSnapshot().records.map((entry) => [entry.record.annotationId, entry.record])
        );
        const domRecordsById = new Map(
          browserAnnotationSession
            .captureSnapshot()
            .domRecords.map((record) => [record.annotationId, record])
        );
        for (const descriptor of styledDescriptors) {
          const styleChange = descriptor.styleChange!;
          const runtimeChange = runtimeRecordsById.get(descriptor.index)?.propertyChanges[0];
          const domChange = domRecordsById.get(descriptor.index)?.propertyChanges[0];
          expect(runtimeChange?.property).toBe(styleChange.property);
          expect(domChange).toEqual(runtimeChange);
          expect(domChange?.after.value).toBeTruthy();

          const target = fixtureRoot.querySelector<HTMLElement>(
            getDesignReviewTargetSelector(descriptor.index)
          );
          expect(target?.style.getPropertyValue(styleChange.property)).toBe(domChange?.after.value);
        }

        const target1Element = fixtureRoot.querySelector<HTMLElement>(
          getDesignReviewTargetSelector(1)
        );
        const target25 = runtime.getSnapshot().records[24];
        const target25Element = fixtureRoot.querySelector<HTMLElement>(
          getDesignReviewTargetSelector(25)
        );
        const target25Change = target25?.record.propertyChanges[0];
        expect(target25?.record.markerNumber).toBe(25);
        expect(target25Change?.property).toBe('letter-spacing');
        expect(target25Element?.style.getPropertyValue('letter-spacing')).toBe(
          target25Change?.after.value
        );

        await runtime.deleteRecord(target25!.id);
        expect(runtime.getSnapshot().records).toHaveLength(49);
        expect(runtime.getSnapshot().canUndo).toBe(true);
        expect(target25Element?.style.getPropertyValue('letter-spacing')).toBe('');

        await runtime.undoDelete();
        expect(runtime.getSnapshot().records).toHaveLength(50);
        expect(runtime.getSnapshot().records[24]?.record.markerNumber).toBe(25);
        expect(runtime.getSnapshot().records[24]?.record.propertyChanges[0]).toEqual(
          target25Change
        );
        expect(target25Element?.style.getPropertyValue('letter-spacing')).toBe(
          target25Change?.after.value
        );

        await runtime.clear();
        expect(runtime.getSnapshot().records).toHaveLength(0);
        expect(browserAnnotationSession.captureSnapshot().domRecords).toHaveLength(0);
        expect(browserAnnotationSession.captureSnapshot().nextMarkerNumber).toBe(1);
        expect(target1Element?.style.getPropertyValue('letter-spacing')).toBe('');
        expect(target25Element?.style.getPropertyValue('letter-spacing')).toBe('');
      } finally {
        runtime.dispose();
        client.dispose();
      }
    }
  );
});
