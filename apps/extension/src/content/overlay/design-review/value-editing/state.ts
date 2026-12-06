import {
  PAGE_STYLE_ALLOWED_PROPERTIES,
  type PageStylePatch,
  type PageStyleProperty,
} from '@sniptale/runtime-contracts/page-style';
import type { PageStyleDeclarationValueMap } from '../../../selection/design-review/snapshot';

export function normalizeInspectorValue(value: string | null | undefined): string {
  return (value ?? '').trim();
}

export function isInspectorValueModified(args: {
  defaultValues: PageStyleDeclarationValueMap;
  property: PageStyleProperty;
  recordedProperties?: ReadonlySet<PageStyleProperty>;
  values: PageStyleDeclarationValueMap;
}): boolean {
  return (
    Boolean(args.recordedProperties?.has(args.property)) ||
    normalizeInspectorValue(args.values[args.property]) !==
      normalizeInspectorValue(args.defaultValues[args.property])
  );
}

export function listModifiedPageStyleProperties(args: {
  defaultValues: PageStyleDeclarationValueMap;
  recordedProperties?: ReadonlySet<PageStyleProperty>;
  values: PageStyleDeclarationValueMap;
}): PageStyleProperty[] {
  return PAGE_STYLE_ALLOWED_PROPERTIES.filter((property) =>
    isInspectorValueModified({ ...args, property })
  );
}

export function createManualPageStylePatch(args: {
  defaultValues: PageStyleDeclarationValueMap;
  recordedProperties?: ReadonlySet<PageStyleProperty>;
  values: PageStyleDeclarationValueMap;
}): PageStylePatch {
  return {
    declarations: listModifiedPageStyleProperties(args).map((property) => ({
      property,
      value: normalizeInspectorValue(args.values[property]) || null,
    })),
  };
}
