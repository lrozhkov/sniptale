import {
  NATIVE_CHUNK_MAX_BASE64_CHARS,
  NATIVE_CHUNK_RAW_BYTES,
  NATIVE_RECORDING_MAX_TOTAL_BYTES,
} from '@sniptale/runtime-contracts/native-app/constants';
import { hasExactKeys } from '@sniptale/runtime-contracts/validation/primitives';
import { parseNativeHistoryInboundMessage } from './parser-attachments';
import {
  fail,
  hasLease,
  hasProtocolVersion,
  isNonNegativeInteger,
  isPositiveInteger,
  isRecord,
  ok,
  type ParseResult,
} from './parser-shared';
import {
  isSetDigest,
  isSetKey,
  matchesRecordingSetManifest,
  MAX_SET_CHUNKS,
} from './recording-set-manifest';
import type { NativeRecordingSetInboundMessage } from './recording-set-message-types';

const identity = [
  'type',
  'protocolVersion',
  'controllerLeaseId',
  'deliveryId',
  'revision',
  'manifestSha256',
  'acceptId',
];
const chunkFields = [
  ...identity,
  'requestId',
  'key',
  'chunkIndex',
  'chunkByteOffset',
  'chunkRawBytes',
  'chunkSha256',
  'base64',
];

function canonicalPayload(value: unknown, bytes: number) {
  if (
    typeof value !== 'string' ||
    value.length > NATIVE_CHUNK_MAX_BASE64_CHARS ||
    value.length !== 4 * Math.ceil(bytes / 3)
  )
    return false;
  try {
    const raw = atob(value);
    return raw.length === bytes && btoa(raw) === value;
  } catch {
    return false;
  }
}

function validChunk(value: Record<string, unknown>) {
  const { chunkIndex, chunkByteOffset, chunkRawBytes } = value;
  if (
    !hasExactKeys(value, chunkFields) ||
    !isSetKey(value['requestId']) ||
    !isSetKey(value['key']) ||
    !isSetDigest(value['chunkSha256']) ||
    !isNonNegativeInteger(chunkIndex) ||
    chunkIndex >= MAX_SET_CHUNKS - 1 ||
    !isPositiveInteger(chunkRawBytes) ||
    chunkRawBytes > NATIVE_CHUNK_RAW_BYTES ||
    !isNonNegativeInteger(chunkByteOffset) ||
    chunkByteOffset + chunkRawBytes >= NATIVE_RECORDING_MAX_TOTAL_BYTES
  )
    return false;
  // At least one other file must fit. The negotiated size is checked against the live request.
  if (chunkIndex === 0) {
    if (chunkByteOffset !== 0) return false;
  } else {
    const size = chunkByteOffset / chunkIndex;
    if (!Number.isInteger(size) || size < chunkRawBytes || size > NATIVE_CHUNK_RAW_BYTES)
      return false;
  }
  return canonicalPayload(value['base64'], chunkRawBytes);
}

function validHistory(value: Record<string, unknown>) {
  if (!hasExactKeys(value, [...identity, 'key', 'message']) || !isSetKey(value['key']))
    return false;
  const parsed = parseNativeHistoryInboundMessage(value['message']);
  if (!parsed.ok) return false;
  const message = parsed.value;
  return (
    message.controllerLeaseId === value['controllerLeaseId'] &&
    /^recording-[a-f0-9]{64}$/.test(message.recordingId) &&
    (!('descriptor' in message) || message.descriptor.finalized)
  );
}

function isRecordingSetMessage(value: unknown): value is NativeRecordingSetInboundMessage {
  if (
    !isRecord(value) ||
    !hasProtocolVersion(value) ||
    !hasLease(value) ||
    !isSetKey(value['deliveryId']) ||
    value['revision'] !== 1 ||
    !isSetDigest(value['manifestSha256']) ||
    (value['acceptId'] !== null && !isSetKey(value['acceptId']))
  )
    return false;
  switch (value['type']) {
    case 'app.recording.set.offer':
      return (
        hasExactKeys(value, [...identity, 'manifestJson']) &&
        matchesRecordingSetManifest(value['manifestJson'], value['deliveryId'])
      );
    case 'app.recording.set.withdraw':
      return hasExactKeys(value, identity);
    case 'app.recording.set.chunk':
      return value['acceptId'] !== null && validChunk(value);
    case 'app.recording.set.history':
      return value['acceptId'] !== null && validHistory(value);
    default:
      return false;
  }
}

/** Structural checks only. A receiver must verify assignment, request and digests before use. */
export function parseRecordingSetMessage(
  value: unknown
): ParseResult<NativeRecordingSetInboundMessage> {
  return isRecordingSetMessage(value)
    ? ok(value)
    : fail('malformed-message', 'Invalid recording set message.');
}
