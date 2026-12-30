import {
  NATIVE_CHUNK_RAW_BYTES,
  NATIVE_MESSAGE_TARGET_MAX_JSON_UTF8_BYTES,
} from '@sniptale/runtime-contracts/native-app/constants';
import { NATIVE_RECORDING_SETS_V1 as limits } from '@sniptale/runtime-contracts/native-app/platform-types';
import { isCursorTrajectoryDescriptor } from '../../features/video/project/cursor-trajectory/records';
import { isRecordingEventsDescriptor } from '../../features/video/project/recording-events/records';
import type { CursorTrajectoryDescriptor } from '../../features/video/project/cursor-trajectory/types';
import type { RecordingEventsDescriptor } from '../../features/video/project/recording-events/types';
import { isRecord } from './parser-shared';

export interface RecordingSetMember {
  key: string;
  role: 'screen' | 'region' | 'window' | 'camera';
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  fileDurationUs: number;
  audio: 'none' | 'aac';
  totalBytes: number;
  chunkCount: number;
  sha256: string;
  runs: [number, number, number, number][];
  audioRuns: [number, number, number, number][];
}

export interface RecordingSetManifest {
  version: 1;
  deliveryId: string;
  revision: 1;
  primaryKey: string;
  durationUs: number;
  chunkBytes: number;
  openEditor: boolean;
  members: RecordingSetMember[];
  cursor: CursorTrajectoryDescriptor | null;
  events: RecordingEventsDescriptor | null;
}

// The whole-set ceiling permits a partial last chunk for each additional member.
export const MAX_SET_CHUNKS =
  Math.ceil(limits.maxTotalBytes / NATIVE_CHUNK_RAW_BYTES) + limits.maxMembers - 1;

const rootKeys = [
  'version',
  'deliveryId',
  'revision',
  'primaryKey',
  'durationUs',
  'chunkBytes',
  'openEditor',
  'members',
  'cursor',
  'events',
];
const memberKeys = [
  'key',
  'role',
  'width',
  'height',
  'fpsNum',
  'fpsDen',
  'fileDurationUs',
  'audio',
  'totalBytes',
  'chunkCount',
  'sha256',
  'runs',
  'audioRuns',
];
const formatKeys = ['format', 'formatVersion', 'algorithm', 'encoding'];
const countKeys = ['state', 'finalized', 'totalBlocks', 'totalRecords'];
const digestKeys = ['totalBytes', 'streamSha256'];

function ordered(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length === fields.length && keys.every((key, index) => key === fields[index]);
}

export function isSetKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

export function isSetDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function positive(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum;
}

function isInterval(value: unknown): value is [number, number, number, number] {
  return Array.isArray(value) && value.length === 4 && value.every(Number.isSafeInteger);
}

function validRuns(value: unknown, sessionUs: number, fileUs: number, required: boolean) {
  if (!Array.isArray(value) || value.length > limits.maxSegmentsPerStream) return false;
  if (!required) return value.length === 0;
  let sessionEnd = 0;
  let fileEnd = 0;
  for (const interval of value) {
    if (!isInterval(interval)) return false;
    const [start, end, from, to] = interval;
    if (
      start < sessionEnd ||
      from < fileEnd ||
      end <= start ||
      end > sessionUs ||
      to > fileUs ||
      end - start !== to - from
    )
      return false;
    sessionEnd = end;
    fileEnd = to;
  }
  return value.length > 0;
}

function validStreams(member: Record<string, unknown>, sessionUs: number, primary: boolean) {
  const { audio, fileDurationUs, fpsNum, fpsDen } = member;
  return (
    positive(member['width'], 7680) &&
    positive(member['height'], 4320) &&
    positive(fpsNum, 0xffff_ffff) &&
    positive(fpsDen, 0xffff_ffff) &&
    fpsNum <= 60 * fpsDen &&
    positive(fileDurationUs, limits.maxSessionUs) &&
    (audio === 'none' || (primary && audio === 'aac')) &&
    validRuns(member['runs'], sessionUs, fileDurationUs, true) &&
    validRuns(member['audioRuns'], sessionUs, fileDurationUs, audio === 'aac')
  );
}

function validMembers(manifest: Record<string, unknown>) {
  const { members, chunkBytes, durationUs, primaryKey } = manifest;
  if (
    !Array.isArray(members) ||
    members.length < 2 ||
    members.length > limits.maxMembers ||
    !positive(chunkBytes, NATIVE_CHUNK_RAW_BYTES) ||
    !positive(durationUs, limits.maxSessionUs)
  )
    return false;

  const seen = new Set<string>();
  let cameras = false;
  let bytes = 0;
  let chunks = 0;
  for (const member of members) {
    if (!ordered(member, memberKeys)) return false;
    const { key, role, totalBytes, chunkCount } = member;
    const primary = seen.size === 0;
    if (!isSetKey(key) || seen.has(key)) return false;
    if (primary) {
      if (key !== primaryKey || (role !== 'screen' && role !== 'region' && role !== 'window'))
        return false;
    } else if (role === 'camera') cameras = true;
    else if (cameras || role !== 'window') return false;
    if (
      !positive(totalBytes, limits.maxTotalBytes - bytes) ||
      !positive(chunkCount, MAX_SET_CHUNKS - chunks) ||
      chunkCount !== Math.ceil(totalBytes / chunkBytes) ||
      !isSetDigest(member['sha256']) ||
      !validStreams(member, durationUs, primary)
    )
      return false;
    seen.add(key);
    bytes += totalBytes;
    chunks += chunkCount;
  }
  return true;
}

function validHistory(cursor: unknown, events: unknown) {
  return (
    (cursor === null ||
      (ordered(cursor, [
        ...formatKeys,
        'trajectoryId',
        ...countKeys,
        'totalSamples',
        ...digestKeys,
      ]) &&
        isCursorTrajectoryDescriptor(cursor) &&
        cursor.finalized)) &&
    (events === null ||
      (ordered(events, [...formatKeys, 'eventStreamId', ...countKeys, ...digestKeys]) &&
        isRecordingEventsDescriptor(events) &&
        events.finalized))
  );
}

function validManifest(value: unknown, deliveryId: string): value is RecordingSetManifest {
  return (
    ordered(value, rootKeys) &&
    value['version'] === 1 &&
    isSetKey(deliveryId) &&
    value['deliveryId'] === deliveryId &&
    value['revision'] === 1 &&
    typeof value['openEditor'] === 'boolean' &&
    validMembers(value) &&
    validHistory(value['cursor'], value['events'])
  );
}

/** Only reserialize after all arrays and leaves are bounded. This also rejects duplicate keys. */
export function parseRecordingSetManifest(
  text: unknown,
  deliveryId: string
): RecordingSetManifest | null {
  if (typeof text !== 'string' || text.length > NATIVE_MESSAGE_TARGET_MAX_JSON_UTF8_BYTES)
    return null;
  try {
    const value: unknown = JSON.parse(text);
    return validManifest(value, deliveryId) && JSON.stringify(value) === text ? value : null;
  } catch {
    return null;
  }
}

export function matchesRecordingSetManifest(text: unknown, deliveryId: string): text is string {
  return parseRecordingSetManifest(text, deliveryId) !== null;
}
