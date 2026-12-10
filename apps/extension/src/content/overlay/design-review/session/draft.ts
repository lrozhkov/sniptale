import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  isPageStyleProperty,
  type PageStylePatch,
  type PageStyleProperty,
} from '@sniptale/runtime-contracts/page-style';
import type {
  PageStyleDeclarationValueMap,
  PageStyleSelectionSnapshot,
} from '../../../selection/design-review/snapshot';
import { createPageStyleValuesFromPatch } from '../../../selection/design-review/snapshot';
import {
  browserAnnotationSession,
  type BrowserAnnotationPropertyChange,
} from '../../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';
import { readDesignReviewRecord } from '../runtime/record';
import {
  createManualPageStylePatch,
  listModifiedPageStyleProperties,
} from '../value-editing/state';

function readRecordedPropertyChanges(
  element: Element | null
): Map<PageStyleProperty, BrowserAnnotationPropertyChange> {
  const changes = new Map<PageStyleProperty, BrowserAnnotationPropertyChange>();
  if (!element) {
    return changes;
  }
  const record = readDesignReviewRecord(element);
  for (const change of record?.propertyChanges ?? []) {
    if (isPageStyleProperty(change.property)) {
      changes.set(change.property, change);
    }
  }
  return changes;
}

function captureUnmodifiedBaselines(args: {
  existing: PageStyleDeclarationValueMap | undefined;
  nextValues: PageStyleDeclarationValueMap;
  recordedChanges: ReadonlyMap<PageStyleProperty, BrowserAnnotationPropertyChange>;
}): PageStyleDeclarationValueMap {
  const baseline: PageStyleDeclarationValueMap = { ...args.existing };
  for (const [property, value] of Object.entries(args.nextValues) as Array<
    [PageStyleProperty, string | undefined]
  >) {
    if (
      baseline[property] === undefined &&
      !args.recordedChanges.has(property) &&
      value !== undefined
    ) {
      baseline[property] = value;
    }
  }
  return baseline;
}

function resolveDefaultValues(args: {
  baseline: PageStyleDeclarationValueMap;
  recordedChanges: ReadonlyMap<PageStyleProperty, BrowserAnnotationPropertyChange>;
}): PageStyleDeclarationValueMap {
  const resolved: PageStyleDeclarationValueMap = { ...args.baseline };
  for (const [property, change] of args.recordedChanges) {
    if (resolved[property] === undefined && change.before.value !== '') {
      resolved[property] = change.before.value;
    }
  }
  return resolved;
}

export function usePageStyleDraftState(selection: PageStyleSelectionSnapshot | null) {
  const baselines = useRef(new WeakMap<Element, PageStyleDeclarationValueMap>());
  const [storedBaseline, setStoredBaseline] = useState(createEmptyPageStyleValues);
  const [values, setValues] = useState(createEmptyPageStyleValues);
  const [sideFieldLinks, setSideFieldLinks] = useState<Record<string, boolean>>({});
  const annotationRevision = useSyncExternalStore(
    browserAnnotationSession.subscribe,
    () => browserAnnotationSession.getState().revision,
    () => 0
  );

  useEffect(
    () =>
      pagePreparationHistory.subscribeToClear(() => {
        baselines.current = new WeakMap();
      }),
    []
  );

  useEffect(() => {
    if (!selection) {
      setStoredBaseline(createEmptyPageStyleValues());
      setValues(createEmptyPageStyleValues());
      setSideFieldLinks({});
      return;
    }
    const nextValues = createPageStyleValuesFromPatch(selection.patch);
    const recordedChanges = readRecordedPropertyChanges(selection.element);
    const baseline = captureUnmodifiedBaselines({
      existing: baselines.current.get(selection.element),
      nextValues,
      recordedChanges,
    });
    baselines.current.set(selection.element, baseline);
    setStoredBaseline(baseline);
    setValues(nextValues);
    setSideFieldLinks({});
  }, [selection]);

  const { recordedChanges } = useMemo(
    () => ({
      annotationRevision,
      recordedChanges: readRecordedPropertyChanges(selection?.element ?? null),
    }),
    [selection?.element, annotationRevision]
  );
  const recordedProperties = useMemo(
    () => new Set<PageStyleProperty>(recordedChanges.keys()),
    [recordedChanges]
  );
  const defaultValues = useMemo(
    () => resolveDefaultValues({ baseline: storedBaseline, recordedChanges }),
    [storedBaseline, recordedChanges]
  );
  const draftPatch = useMemo<PageStylePatch>(
    () => createManualPageStylePatch({ defaultValues, recordedProperties, values }),
    [defaultValues, recordedProperties, values]
  );
  const modifiedProperties = useMemo(
    () => listModifiedPageStyleProperties({ defaultValues, recordedProperties, values }),
    [defaultValues, recordedProperties, values]
  );

  return {
    defaultValues,
    draftPatch,
    modifiedProperties,
    setSideFieldLinked: (fieldKey: string, linked: boolean) =>
      setSideFieldLinks((current) => ({ ...current, [fieldKey]: linked })),
    setValues,
    sideFieldLinks,
    values,
  };
}

function createEmptyPageStyleValues() {
  return createPageStyleValuesFromPatch({ declarations: [] });
}
