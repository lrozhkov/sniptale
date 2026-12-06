import { parseEffectRuntimeRetryInputs } from './retry-inputs';
// policyStateIds: [] - result codes and key lists are immutable parser allowlists, not authority state.
import { hasExactKeys, isRecord, parseEffectRuntimeIdentity } from './identity';
import { isImageBitmap } from './bitmap-lifetime';
import { isEffectRuntimeImmutableId } from './immutable-refs';
import {
  type EffectRuntimeErrorCode,
  type EffectRuntimeFrameResult,
  type EffectRuntimeModelCacheReceipt,
  type EffectRuntimeModelPreparationResult,
  type EffectRuntimeModelVerificationResult,
  type EffectRuntimeRendererResetCode,
} from './types';

interface ParseEffectRuntimeFrameResultOptions {
  allowRendererReset?: boolean;
}

const FAILURE_CODES = new Set<EffectRuntimeErrorCode>([
  'circuitOpen',
  'crashed',
  'inputRejected',
  'malformed',
  'mediaDecodeFailed',
  'outputRejected',
  'queueDepthExceeded',
  'resourceLimit',
  'stale',
  'timeout',
]);
const RENDERER_RESET_CODES = new Set<EffectRuntimeRendererResetCode>([
  'crashed',
  'malformed',
  'outputRejected',
  'stale',
  'timeout',
]);
const FAILURE_KEYS = [
  'code',
  'effectInstanceId',
  'kind',
  'requestId',
  'sequenceId',
  'snapshotId',
] as const;
const CACHE_MISS_KEYS = [...FAILURE_KEYS, 'missingRef'] as const;
const RENDERER_RESET_FAILURE_KEYS = [...FAILURE_KEYS, 'rendererReset'] as const;
const STARTUP_FAILURE_KEYS = [...FAILURE_KEYS, 'startupFailureCode'] as const;
const SUCCESS_KEYS = [
  'acknowledged',
  'bitmap',
  'effectInstanceId',
  'height',
  'kind',
  'requestId',
  'sequenceId',
  'snapshotId',
  'width',
] as const;
const ACKNOWLEDGEMENT_KEYS = ['assetSelectionId', 'documentId'] as const;
const MODEL_RECEIPT_KEYS = [
  'acknowledged',
  'effectInstanceId',
  'kind',
  'requestId',
  'sequenceId',
  'snapshotId',
] as const;
const MODEL_CACHE_KEYS = ['revision', 'sequence'] as const;

export function parseEffectRuntimeFrameResult(
  value: unknown,
  options?: ParseEffectRuntimeFrameResultOptions
): EffectRuntimeFrameResult | null {
  if (!isRecord(value)) return null;
  const identity = parseEffectRuntimeIdentity(value);
  if (!identity) return null;
  return value['kind'] === 'error'
    ? parseEffectRuntimeErrorResult(value, identity, options?.allowRendererReset === true)
    : parseEffectRuntimeFrame(value, identity);
}

/** A model request accepts only its own resource-free reply or a validated error. */
export function parseEffectRuntimeModelPreparationResult(
  value: unknown,
  options?: ParseEffectRuntimeFrameResultOptions
): EffectRuntimeModelPreparationResult | null {
  return parseEffectRuntimeModelReceipt(value, 'model-ready', options);
}

export function parseEffectRuntimeModelVerificationResult(
  value: unknown,
  options?: ParseEffectRuntimeFrameResultOptions
): EffectRuntimeModelVerificationResult | null {
  return parseEffectRuntimeModelReceipt(value, 'model-inputs-verified', options);
}

function parseEffectRuntimeModelReceipt<Kind extends 'model-ready' | 'model-inputs-verified'>(
  value: unknown,
  kind: Kind,
  options?: ParseEffectRuntimeFrameResultOptions
) {
  if (!isRecord(value)) return null;
  const identity = parseEffectRuntimeIdentity(value);
  if (!identity) return null;
  if (value['kind'] === 'error') {
    const failure = parseEffectRuntimeErrorResult(
      value,
      identity,
      options?.allowRendererReset === true
    );
    return failure?.kind === 'error' ? failure : null;
  }
  const physicalReceipt = kind === 'model-ready' && 'modelCache' in value;
  const modelCache = physicalReceipt ? parseModelCache(value['modelCache']) : undefined;
  if (
    value['kind'] !== kind ||
    !hasExactKeys(
      value,
      physicalReceipt ? [...MODEL_RECEIPT_KEYS, 'modelCache'] : MODEL_RECEIPT_KEYS
    ) ||
    (physicalReceipt && !modelCache)
  )
    return null;
  const acknowledged = parseAcknowledgement(value['acknowledged']);
  return acknowledged
    ? { ...identity, acknowledged, kind, ...(modelCache ? { modelCache } : {}) }
    : null;
}

function parseEffectRuntimeErrorResult(
  value: Record<string, unknown>,
  identity: NonNullable<ReturnType<typeof parseEffectRuntimeIdentity>>,
  allowRendererReset: boolean
): EffectRuntimeFrameResult | null {
  if ('rendererReset' in value) {
    if (
      !allowRendererReset ||
      value['rendererReset'] !== true ||
      !hasExactKeys(value, RENDERER_RESET_FAILURE_KEYS) ||
      typeof value['code'] !== 'string' ||
      !RENDERER_RESET_CODES.has(value['code'] as EffectRuntimeRendererResetCode)
    ) {
      return null;
    }
    return {
      ...identity,
      code: value['code'] as EffectRuntimeRendererResetCode,
      kind: 'error',
      rendererReset: true,
    };
  }
  if ('startupFailureCode' in value) {
    const startupFailureCode = value['startupFailureCode'];
    if (
      value['code'] !== 'circuitOpen' ||
      !hasExactKeys(value, STARTUP_FAILURE_KEYS) ||
      (startupFailureCode !== 'crashed' && startupFailureCode !== 'malformed')
    ) {
      return null;
    }
    return { ...identity, code: 'circuitOpen', kind: 'error', startupFailureCode };
  }
  if (value['code'] === 'cacheMiss') {
    if (
      !hasExactKeys(
        value,
        value['retryInputs'] === undefined ? CACHE_MISS_KEYS : [...CACHE_MISS_KEYS, 'retryInputs']
      ) ||
      (value['missingRef'] !== 'assetSelection' && value['missingRef'] !== 'document')
    ) {
      return null;
    }
    const retryInputs =
      value['retryInputs'] === undefined
        ? undefined
        : parseEffectRuntimeRetryInputs(value['retryInputs']);
    if (retryInputs === null) return null;
    return {
      ...identity,
      code: 'cacheMiss',
      kind: 'error',
      missingRef: value['missingRef'],
      ...(retryInputs ? { retryInputs } : {}),
    };
  }
  if (
    !hasExactKeys(value, FAILURE_KEYS) ||
    typeof value['code'] !== 'string' ||
    !FAILURE_CODES.has(value['code'] as EffectRuntimeErrorCode)
  ) {
    return null;
  }
  return {
    ...identity,
    code: value['code'] as Exclude<EffectRuntimeErrorCode, 'cacheMiss'>,
    kind: 'error',
  };
}

function parseEffectRuntimeFrame(
  value: Record<string, unknown>,
  identity: NonNullable<ReturnType<typeof parseEffectRuntimeIdentity>>
): EffectRuntimeFrameResult | null {
  const acknowledgement = parseAcknowledgement(value['acknowledged']);
  const physicalReceipt = 'modelCache' in value;
  const modelCache = physicalReceipt ? parseModelCache(value['modelCache']) : undefined;
  if (
    value['kind'] !== 'frame' ||
    !hasExactKeys(value, physicalReceipt ? [...SUCCESS_KEYS, 'modelCache'] : SUCCESS_KEYS) ||
    (physicalReceipt && !modelCache) ||
    !acknowledgement ||
    !isImageBitmap(value['bitmap']) ||
    value['width'] !== value['bitmap'].width ||
    value['height'] !== value['bitmap'].height
  ) {
    return null;
  }
  return {
    ...identity,
    acknowledged: acknowledgement,
    bitmap: value['bitmap'],
    height: value['bitmap'].height,
    kind: 'frame',
    width: value['bitmap'].width,
    ...(modelCache ? { modelCache } : {}),
  };
}

function parseModelCache(value: unknown): EffectRuntimeModelCacheReceipt | null {
  if (!isRecord(value) || !hasExactKeys(value, MODEL_CACHE_KEYS)) return null;
  const { revision, sequence } = value;
  return typeof revision === 'number' &&
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    typeof sequence === 'number' &&
    Number.isSafeInteger(sequence) &&
    sequence > 0
    ? { revision, sequence }
    : null;
}

function parseAcknowledgement(value: unknown) {
  if (!isRecord(value) || !hasExactKeys(value, ACKNOWLEDGEMENT_KEYS)) return null;
  return isEffectRuntimeImmutableId(value['assetSelectionId']) &&
    isEffectRuntimeImmutableId(value['documentId'])
    ? { assetSelectionId: value['assetSelectionId'], documentId: value['documentId'] }
    : null;
}
