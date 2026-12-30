import {
  isPlainRecord as isRecord,
  isNumber as isFiniteNumber,
} from '@sniptale/runtime-contracts/validation/primitives';
// policyStateIds: [] - effect modes and parser limits are immutable validation policy, not authority state.
import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';
import type { StepBadgeSettings } from '@sniptale/runtime-contracts/highlighter/step-badge';
import type { FocusSettings } from '@sniptale/ui/highlighter-style/types';
import {
  FRAME_ANNOTATION_SNAPSHOT_VERSION,
  normalizeFrameAnnotationSnapshot,
  type FrameAnnotationSnapshotV1,
} from './model';
import {
  parseBorderSettings,
  parseBlurSettings,
  normalizeCalloutSettings,
  isFocusSettings,
  isStepBadgeSettings,
} from './settings-parser';
import { MAX_FRAME_CALLOUTS } from './callout/collection';

const EFFECT_MODES = new Set(['border', 'blur', 'focus']);
const MAX_NESTING_DEPTH = 24;
const MAX_COLLECTION_ITEMS = 2_000;

export function parseFrameAnnotationSnapshot(value: unknown): FrameAnnotationSnapshotV1 | null {
  return parseSnapshot(value, 'shared');
}

/** Allows library references only inside editor documents and their raster jobs. */
export function parseEditorFrameAnnotationSnapshot(
  value: unknown
): FrameAnnotationSnapshotV1 | null {
  return parseSnapshot(value, 'editor');
}

function parseSnapshot(
  value: unknown,
  scope: 'shared' | 'editor'
): FrameAnnotationSnapshotV1 | null {
  if (!isRecord(value) || value['version'] !== FRAME_ANNOTATION_SNAPSHOT_VERSION) return null;
  if (
    !isSafeId(value['id']) ||
    !Number.isSafeInteger(value['ordering']) ||
    Number(value['ordering']) < 0
  )
    return null;
  if (
    !isFiniteNumber(value['x']) ||
    !isFiniteNumber(value['y']) ||
    !isNonNegativeFinite(value['width']) ||
    !isNonNegativeFinite(value['height']) ||
    Math.abs(value['x']) > 131_072 ||
    Math.abs(value['y']) > 131_072 ||
    value['width'] > 32_768 ||
    value['height'] > 32_768
  ) {
    return null;
  }
  const annotationKind = value['annotationKind'];
  if (
    annotationKind !== undefined &&
    annotationKind !== 'callout' &&
    annotationKind !== 'step-badge'
  )
    return null;
  const effectMode = value['effectMode'];
  if (effectMode !== undefined && !EFFECT_MODES.has(effectMode as string)) return null;
  if (!isBoundedJsonRecord(value, 0, new Set())) return null;
  const borderSettings = parseBorderSettings(value['borderSettings']);
  const blurSettings = parseBlurSettings(value['blurSettings']);
  if (
    borderSettings === null ||
    blurSettings === null ||
    !isFocusSettings(value['focusSettings']) ||
    !isStepBadgeSettings(value['stepBadge'])
  )
    return null;

  const primaryCallout = normalizeCalloutSettings(value['callout'], scope);
  if (primaryCallout === null) return null;
  const additionalCallouts = parseAdditionalCallouts(value['additionalCallouts'], scope);
  if (additionalCallouts === null) return null;
  if (!primaryCallout && additionalCallouts?.length) return null;
  const snapshot: FrameAnnotationSnapshotV1 = {
    id: value['id'],
    version: FRAME_ANNOTATION_SNAPSHOT_VERSION,
    ordering: Number(value['ordering']),
    x: value['x'],
    y: value['y'],
    width: value['width'],
    height: value['height'],
    ...(annotationKind === undefined ? {} : { annotationKind }),
    ...(effectMode === undefined ? {} : { effectMode: effectMode as 'border' | 'blur' | 'focus' }),
    ...(borderSettings === undefined ? {} : { borderSettings }),
    ...(blurSettings === undefined ? {} : { blurSettings }),
    ...(value['focusSettings'] === undefined
      ? {}
      : { focusSettings: value['focusSettings'] as FocusSettings }),
    ...(value['stepBadge'] === undefined
      ? {}
      : { stepBadge: value['stepBadge'] as StepBadgeSettings }),
    ...(primaryCallout == null ? {} : { callout: primaryCallout }),
    ...(additionalCallouts === undefined
      ? {}
      : {
          additionalCallouts,
        }),
  };
  return normalizeFrameAnnotationSnapshot(snapshot);
}

function parseAdditionalCallouts(
  value: unknown,
  scope: 'shared' | 'editor'
): CalloutSettings[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_FRAME_CALLOUTS - 1) return null;
  const result: CalloutSettings[] = [];
  for (const entry of value) {
    const callout = normalizeCalloutSettings(entry, scope);
    if (!callout) return null;
    result.push(callout);
  }
  return result;
}

export function serializeFrameAnnotationSnapshot(snapshot: FrameAnnotationSnapshotV1): string {
  return JSON.stringify(normalizeFrameAnnotationSnapshot(snapshot));
}

export function parseSerializedFrameAnnotationSnapshot(
  value: unknown
): FrameAnnotationSnapshotV1 | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1_000_000) return null;
  try {
    return parseEditorFrameAnnotationSnapshot(JSON.parse(value) as unknown);
  } catch {
    return null;
  }
}

function isNonNegativeFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isSafeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function isBoundedJsonRecord(value: unknown, depth: number, seen: Set<object>): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth > MAX_NESTING_DEPTH || seen.has(value)) return false;
  seen.add(value);
  const entries = Array.isArray(value) ? value : Object.values(value);
  if (entries.length > MAX_COLLECTION_ITEMS) return false;
  const valid = entries.every((entry) => isBoundedJsonRecord(entry, depth + 1, seen));
  seen.delete(value);
  return valid;
}
