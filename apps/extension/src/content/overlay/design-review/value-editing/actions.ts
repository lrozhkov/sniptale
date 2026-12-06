import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { applyPageStylePatchWithHistory, flushPendingPageStyleHistory } from '../runtime/actions';
import { readDesignReviewRecord } from '../runtime/record';
import type {
  PageStyleDeclarationValueMap,
  PageStyleSelectionSnapshot,
} from '../../../selection/design-review/snapshot';
import type { PageStyleMutationElement } from '../../../selection/design-review/style/types';
import {
  isPageStyleProperty,
  type PageStyleDeclaration,
  type PageStyleProperty,
} from '@sniptale/runtime-contracts/page-style';
import type { DesignReviewActions } from '../types';
import { normalizeInspectorValue } from './state';
import {
  createPageStyleValuesFromPatch,
  readPageStyleSelectionSnapshot,
} from '../../../selection/design-review/snapshot';

const BORDER_VISIBLE_STYLE = 'solid';

function resolveBorderCompanionStyleProperty(
  property: PageStyleProperty
): PageStyleProperty | null {
  const match = property.match(/^border-(top|right|bottom|left)-(width|color)$/);
  return match?.[1] ? (`border-${match[1]}-style` as PageStyleProperty) : null;
}

function shouldSetVisibleBorderStyle(defaultValue: string | undefined): boolean {
  const normalized = normalizeInspectorValue(defaultValue).toLowerCase();
  return !normalized || normalized === 'none';
}

function createBorderCompanionUpdates(
  defaultValues: PageStyleDeclarationValueMap,
  updates: Array<{ property: PageStyleProperty; value: string }>
): Array<{ property: PageStyleProperty; value: string }> {
  const companionUpdates: Array<{ property: PageStyleProperty; value: string }> = [];
  const updatedProperties = new Set(updates.map((update) => update.property));

  for (const update of updates) {
    if (!normalizeInspectorValue(update.value)) {
      continue;
    }

    const styleProperty = resolveBorderCompanionStyleProperty(update.property);
    if (
      styleProperty &&
      !updatedProperties.has(styleProperty) &&
      shouldSetVisibleBorderStyle(defaultValues[styleProperty])
    ) {
      companionUpdates.push({ property: styleProperty, value: BORDER_VISIBLE_STYLE });
      updatedProperties.add(styleProperty);
    }
  }

  return companionUpdates;
}

function updateLocalValues(
  setValues: Dispatch<SetStateAction<PageStyleDeclarationValueMap>>,
  updates: Array<{ property: PageStyleProperty; value: string }>
) {
  setValues((current) => ({
    ...current,
    ...Object.fromEntries(updates.map((update) => [update.property, update.value])),
  }));
}

function createRestoredDeclaration(
  property: PageStyleProperty,
  value: string,
  priority: string
): PageStyleDeclaration {
  const normalizedValue = value.trim();
  if (!normalizedValue) {
    return { property, value: null };
  }
  return priority.trim().toLowerCase() === 'important'
    ? { priority: 'important', property, value: normalizedValue }
    : { property, value: normalizedValue };
}

/** Only still-current recorded inspector CSS changes belong to the batch restore. */
export function getInspectorResetDeclarations(
  element: PageStyleMutationElement,
  record = readDesignReviewRecord(element)
): PageStyleDeclaration[] {
  return (record?.propertyChanges ?? []).flatMap((change) => {
    const property = change.property;
    if (
      !isPageStyleProperty(property) ||
      property === 'translate' ||
      element.style.getPropertyValue(property) !== change.after.value ||
      element.style.getPropertyPriority(property) !== change.after.priority
    )
      return [];
    return [createRestoredDeclaration(property, change.before.value, change.before.priority)];
  });
}

function resolveOriginalDeclaration(
  element: PageStyleMutationElement,
  property: PageStyleProperty
): PageStyleDeclaration {
  const recorded = readDesignReviewRecord(element)?.propertyChanges.find(
    (change) => change.property === property
  );
  if (recorded) {
    return createRestoredDeclaration(property, recorded.before.value, recorded.before.priority);
  }
  return createRestoredDeclaration(
    property,
    element.style.getPropertyValue(property),
    element.style.getPropertyPriority(property)
  );
}

function createValueDeclaration(args: {
  defaultValues: PageStyleDeclarationValueMap;
  element: PageStyleMutationElement;
  property: PageStyleProperty;
  value: string;
}): PageStyleDeclaration {
  const defaultValue = args.defaultValues[args.property];
  if (
    defaultValue !== undefined &&
    normalizeInspectorValue(args.value) === normalizeInspectorValue(defaultValue)
  ) {
    return resolveOriginalDeclaration(args.element, args.property);
  }

  return {
    property: args.property,
    value: args.value.trim() || null,
  };
}

function createSingleValueDeclarations(args: {
  defaultValues: PageStyleDeclarationValueMap;
  element: PageStyleMutationElement;
  property: PageStyleProperty;
  updates: Array<{ property: PageStyleProperty; value: string }>;
  value: string;
}): PageStyleDeclaration[] {
  return [
    createValueDeclaration({
      defaultValues: args.defaultValues,
      element: args.element,
      property: args.property,
      value: args.value,
    }),
    ...args.updates
      .filter((update) => update.property !== args.property)
      .map((update) => ({ property: update.property, value: update.value })),
  ];
}

function createPatchDeclarations(args: {
  defaultValues: PageStyleDeclarationValueMap;
  element: PageStyleMutationElement;
  updates: Array<{ property: PageStyleProperty; value: string }>;
}): PageStyleDeclaration[] {
  return args.updates.map((update) =>
    createValueDeclaration({
      defaultValues: args.defaultValues,
      element: args.element,
      property: update.property,
      value: update.value,
    })
  );
}

async function applyValueUpdates(args: {
  declarations: PageStyleDeclaration[];
  selection: PageStyleSelectionSnapshot;
  isolatedCommit?: boolean;
}) {
  if (args.isolatedCommit) flushPendingPageStyleHistory();
  const result = await applyPageStylePatchWithHistory({
    element: args.selection.element,
    patch: {
      declarations: args.declarations,
    },
  });
  if (args.isolatedCommit) flushPendingPageStyleHistory();
  return result;
}

export function usePageStyleValueActions(args: {
  defaultValues: PageStyleDeclarationValueMap;
  selection: PageStyleSelectionSnapshot | null;
  setValues: Dispatch<SetStateAction<PageStyleDeclarationValueMap>>;
}) {
  const { defaultValues, selection, setValues } = args;
  const [error, setError] = useState(false);
  const selectedTarget = selection?.element ?? null;
  const activeTarget = useRef(selectedTarget);
  activeTarget.current = selectedTarget;
  const requestRevision = useRef(0);
  useEffect(() => {
    requestRevision.current += 1;
    setError(false);
  }, [selectedTarget]);
  const apply = useCallback(
    (
      request: Parameters<typeof applyValueUpdates>[0],
      options?: { syncSnapshotOnSuccess?: boolean }
    ) => {
      const revision = ++requestRevision.current;
      setError(false);
      void applyValueUpdates(request)
        .then((result) => {
          if (
            !options?.syncSnapshotOnSuccess ||
            !result?.applied ||
            activeTarget.current !== request.selection.element ||
            revision !== requestRevision.current
          ) {
            return;
          }
          const accepted = readPageStyleSelectionSnapshot(request.selection.element);
          if (accepted) setValues(createPageStyleValuesFromPatch(accepted.patch));
        })
        .catch(() => {
          if (
            activeTarget.current !== request.selection.element ||
            revision !== requestRevision.current
          )
            return;
          const accepted = readPageStyleSelectionSnapshot(request.selection.element);
          if (accepted) setValues(createPageStyleValuesFromPatch(accepted.patch));
          setError(true);
        });
    },
    [setValues]
  );
  const updateValue = useCallback<DesignReviewActions['updateValue']>(
    (property, value) => {
      if (!selection) {
        return;
      }

      const updates = [
        { property, value },
        ...createBorderCompanionUpdates(defaultValues, [{ property, value }]),
      ];

      updateLocalValues(setValues, updates);
      apply({
        declarations: createSingleValueDeclarations({
          defaultValues,
          element: selection.element,
          property,
          updates,
          value,
        }),
        selection,
      });
    },
    [defaultValues, selection, setValues, apply]
  );

  const updateValues = useCallback<DesignReviewActions['updateValues']>(
    (updates) => {
      if (!selection || updates.length === 0) {
        return;
      }

      const expandedUpdates = [...updates, ...createBorderCompanionUpdates(defaultValues, updates)];

      updateLocalValues(setValues, expandedUpdates);
      apply({
        declarations: createPatchDeclarations({
          defaultValues,
          element: selection.element,
          updates: expandedUpdates,
        }),
        selection,
      });
    },
    [defaultValues, selection, setValues, apply]
  );

  const resetValue = useCallback<DesignReviewActions['resetValue']>(
    (property) => {
      if (!selection) {
        return;
      }

      const declaration = resolveOriginalDeclaration(selection.element, property);
      const restoredDisplayValue = defaultValues[property] ?? declaration.value ?? '';
      updateLocalValues(setValues, [{ property, value: restoredDisplayValue }]);
      apply(
        {
          declarations: [declaration],
          selection,
        },
        { syncSnapshotOnSuccess: defaultValues[property] === undefined }
      );
    },
    [defaultValues, selection, setValues, apply]
  );

  const resetAllValues = useCallback(() => {
    if (!selection) return;
    const declarations = getInspectorResetDeclarations(selection.element);
    if (declarations.length === 0) return;
    const updates = declarations.map(({ property, value }) => ({
      property,
      value: defaultValues[property] ?? value ?? '',
    }));
    updateLocalValues(setValues, updates);
    apply({ declarations, selection, isolatedCommit: true }, { syncSnapshotOnSuccess: true });
  }, [selection, defaultValues, setValues, apply]);

  return { error, resetValue, resetAllValues, updateValue, updateValues };
}
