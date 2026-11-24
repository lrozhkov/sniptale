import { parseEffectRuntimeRetryInputs } from './retry-inputs';
// policyStateIds: [] - result codes and key lists are immutable parser allowlists, not authority state.
import { hasExactKeys, isRecord, parseEffectRuntimeIdentity } from './identity';
import { isImageBitmap } from './bitmap-lifetime';
import { isEffectRuntimeImmutableId } from './immutable-refs';
import {
  type EffectRuntimeErrorCode,
  type EffectRuntimeFrameResult,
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
  if (
    value['kind'] !== 'frame' ||
    !hasExactKeys(value, SUCCESS_KEYS) ||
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
  };
}

function parseAcknowledgement(value: unknown) {
  if (!isRecord(value) || !hasExactKeys(value, ACKNOWLEDGEMENT_KEYS)) return null;
  return isEffectRuntimeImmutableId(value['assetSelectionId']) &&
    isEffectRuntimeImmutableId(value['documentId'])
    ? { assetSelectionId: value['assetSelectionId'], documentId: value['documentId'] }
    : null;
}
