import { layerMaskMediaVersion } from '../media-hub-backup/v6/root-codecs/media';
import { layerMaskScenarioVersion } from '../media-hub-backup/v6/root-codecs/projects';
import { isPortableRecordingEventsAttachment } from '../media-hub-backup/v6/root-codecs/recording-events';
import {
  isCaptureRootKind,
  type CaptureRootKind,
} from '../../composition/persistence/sync-capture/checkpoint-contracts';
import { portableSyncRootDependencyIds } from './prepared-scenario';
import {
  captureProfileBounds,
  type CausalRootDependency,
} from '../../composition/persistence/sync-capture/contracts';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isPlainRecord, isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseBoundedJson } from '../media-hub-backup/v6/codec';
import type { MediaHubBackupRootEnvelope } from '../media-hub-backup/v6/contracts';
import { readSpeedRamps, type RampFormat } from '../../features/video/review/speed-ramp-storage';
import {
  parseRampSyncRoot,
  parsePortableSyncRoot,
  portableSyncDependencyIds,
} from './prepared-root';
import {
  hasCursorAttachmentMetadata,
  hasImageHistoryMetadata,
} from '../media-hub-backup/v6/layout';
import { isPortableCursorTrajectoryAttachment } from '../media-hub-backup/v6/root-codecs/cursor-trajectory';

const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const OPERATION_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const ATTEMPT_VERSION = 1;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

/** Logical changes contain portable metadata and hashes, never native file locations. */
interface SyncOperation {
  format: 'sniptale-sync-operation';
  version: (typeof OPERATION_VERSIONS)[number];
  spaceId: string;
  operationId: string;
  rootKind: CaptureRootKind;
  rootId: string;
  reviewSourceMediaId?: string;
  kind: 'edit' | 'restore' | 'delete';
  parents: string[];
  dependencies: { mediaId: string; basis: string[] }[];
  rootDependencies?: CausalRootDependency[];
  envelope: MediaHubBackupRootEnvelope | null;
  objects: { objectId: string; sha256: string }[];
}

function hasRampReviewEnvelope(envelope: unknown) {
  if (!isRecord(envelope)) return false;
  const descriptor = envelope['descriptor'];
  const metadata = envelope['metadata'];
  if (
    !isRecord(descriptor) ||
    descriptor['rootKind'] !== 'media' ||
    descriptor['mediaSubtype'] !== 'library-item' ||
    !isRecord(metadata)
  )
    return false;
  const review = metadata['videoReview'];
  const workspace = isRecord(review) ? review['workspace'] : undefined;
  return (
    isRecord(workspace) && (workspace['formatVersion'] === 6 || workspace['formatVersion'] === 7)
  );
}

function layerMaskRoot(envelope: unknown): { kind: CaptureRootKind; version: number } | undefined {
  if (!isRecord(envelope)) return undefined;
  const descriptor = envelope['descriptor'];
  const metadata = envelope['metadata'];
  if (!isRecord(descriptor) || !isRecord(metadata)) return undefined;
  if (descriptor['rootKind'] === 'scenario-project') {
    const version = layerMaskScenarioVersion(metadata);
    if (version) return { kind: 'scenario-project', version };
  }
  if (descriptor['rootKind'] === 'media' && descriptor['mediaSubtype'] === 'library-item') {
    const version = layerMaskMediaVersion(metadata);
    if (version)
      return {
        kind: typeof metadata['linkedSourceMediaId'] === 'string' ? 'image-project' : 'media',
        version,
      };
  }
  return undefined;
}

/** Check the owning root before decoding anything that could be mistaken for corrupt data. */
function operationReader(
  value: Record<string, unknown>,
  reader: RampFormat = readSpeedRamps
): RampFormat | undefined {
  const maskRoot = layerMaskRoot(value['envelope']);
  const linkedReview = hasRampReviewEnvelope(value['envelope']);
  if (maskRoot) {
    if (
      linkedReview ||
      maskRoot.kind !== value['rootKind'] ||
      maskRoot.version !== value['version'] ||
      'reviewSourceMediaId' in value
    )
      throw new UnsupportedSyncVersionError();
    return undefined;
  }
  if (linkedReview) {
    if (value['version'] !== 6 || value['rootKind'] !== 'video-review' || reader !== readSpeedRamps)
      throw new UnsupportedSyncVersionError();
    return reader;
  }
  if (value['version'] === 6 || value['version'] === 7 || value['version'] === 8)
    throw new UnsupportedSyncVersionError();
  return undefined;
}

/** Select a reader that understands the complete typed inventory of this root. */
export function syncOperationVersionForRoot(
  envelope: MediaHubBackupRootEnvelope | null,
  rootKind?: CaptureRootKind
): (typeof OPERATION_VERSIONS)[number] {
  const maskRoot = layerMaskRoot(envelope);
  if (hasRampReviewEnvelope(envelope)) {
    if (maskRoot || (rootKind !== undefined && rootKind !== 'video-review'))
      throw new UnsupportedSyncVersionError();
    return 6;
  }
  if (maskRoot) {
    if (
      (rootKind !== undefined && rootKind !== maskRoot.kind) ||
      (maskRoot.version !== 6 && maskRoot.version !== 7 && maskRoot.version !== 8)
    )
      throw new UnsupportedSyncVersionError();
    return maskRoot.version;
  }
  if (
    envelope?.descriptor.rootKind === 'video-project' &&
    isRecord(envelope.metadata) &&
    isPlainRecord(envelope.metadata['projectExports'])
  )
    return 5;
  if (
    rootKind === 'image-project' ||
    (envelope &&
      isRecord(envelope.metadata) &&
      ('savedIndependently' in envelope.metadata || 'linkedSourceMediaId' in envelope.metadata))
  )
    return 4;
  if (envelope && hasImageHistoryMetadata(envelope.metadata)) return 3;
  return envelope && hasCursorAttachmentMetadata(envelope.metadata) ? 2 : 1;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid sync record.');
}

/** A newer record can contain a live head. Do not silently skip it as corrupt. */
export class UnsupportedSyncVersionError extends Error {
  constructor() {
    super('Unsupported sync version.');
    this.name = 'UnsupportedSyncVersionError';
  }
}

function checkWireFormat(
  value: Record<string, unknown>,
  format: string,
  supported: readonly number[]
) {
  check(value['format'] === format);
  const version = value['version'];
  check(typeof version === 'number' && Number.isSafeInteger(version));
  if (version > Math.max(...supported)) throw new UnsupportedSyncVersionError();
  check(supported.includes(version));
}

function identity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}
function identities(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 32 &&
    value.every(identity) &&
    new Set(value).size === value.length
  );
}
function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}
function fields(value: Record<string, unknown>, expected: readonly string[]) {
  check(Object.keys(value).length === expected.length && expected.every((key) => key in value));
}

/** SHA256 over exact UTF8 metadata bytes; large files use the existing streamed backup digest. */
export function hashSyncText(text: string): string {
  return Array.from(sha256(new TextEncoder().encode(text)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function parseDependencies(value: unknown, rootKind?: unknown): SyncOperation['dependencies'] {
  check(Array.isArray(value) && value.length <= captureProfileBounds(rootKind).rows);
  const dependencies = value.map((item) => {
    check(isRecord(item));
    fields(item, ['mediaId', 'basis']);
    check(identity(item['mediaId']) && identities(item['basis']) && item['basis'].length > 0);
    return { mediaId: item['mediaId'], basis: item['basis'] };
  });
  check(new Set(dependencies.map((item) => item.mediaId)).size === dependencies.length);
  return dependencies;
}
function parseObjects(value: unknown, rootKind?: unknown): SyncOperation['objects'] {
  check(Array.isArray(value) && value.length <= captureProfileBounds(rootKind).objects);
  const objects = value.map((item) => {
    check(isRecord(item));
    fields(item, ['objectId', 'sha256']);
    check(identity(item['objectId']) && digest(item['sha256']));
    return { objectId: item['objectId'], sha256: item['sha256'] };
  });
  check(new Set(objects.map((item) => item.objectId)).size === objects.length);
  return objects;
}

function parseRootDependencies(value: unknown): CausalRootDependency[] {
  check(Array.isArray(value) && value.length > 0 && value.length <= 32);
  const dependencies = value.map((item): CausalRootDependency => {
    check(isRecord(item));
    fields(item, ['rootKind', 'rootId', 'basis', 'childIds']);
    check(
      item['rootKind'] === 'scenario-project' &&
        identity(item['rootId']) &&
        identities(item['basis']) &&
        item['basis'].length === 1 &&
        identities(item['childIds'])
    );
    check(JSON.stringify(item['childIds']) === JSON.stringify([...item['childIds']].sort()));
    return {
      rootKind: 'scenario-project',
      rootId: item['rootId'],
      basis: item['basis'],
      childIds: item['childIds'],
    };
  });
  check(new Set(dependencies.map((item) => item.rootId)).size === dependencies.length);
  check(
    JSON.stringify(dependencies.map((item) => item.rootId)) ===
      JSON.stringify(dependencies.map((item) => item.rootId).sort())
  );
  return dependencies;
}

async function parseOperationRoot(
  envelope: unknown,
  reviewSourceMediaId: string | undefined,
  reader: RampFormat | undefined
) {
  if (reader === readSpeedRamps) {
    check(reviewSourceMediaId !== undefined);
    return parseRampSyncRoot(envelope, reviewSourceMediaId, reader);
  }
  return envelope === null ? null : parsePortableSyncRoot(envelope, reviewSourceMediaId);
}

/** Parse bounded versioned logical bytes through the existing domain codec before admission. */
export async function parseSyncOperationText(
  text: string,
  reader?: RampFormat
): Promise<SyncOperation> {
  const value = parseBoundedJson(text, MAX_TEXT_BYTES);
  check(isRecord(value));
  checkWireFormat(value, 'sniptale-sync-operation', OPERATION_VERSIONS);
  const admitted = operationReader(value, reader);
  fields(value, [
    'format',
    'version',
    'spaceId',
    'operationId',
    'rootKind',
    'rootId',
    ...('reviewSourceMediaId' in value ? ['reviewSourceMediaId'] : []),
    'kind',
    'parents',
    'dependencies',
    ...('rootDependencies' in value ? ['rootDependencies'] : []),
    'envelope',
    'objects',
  ]);
  check(identity(value['spaceId']) && identity(value['operationId']) && identity(value['rootId']));
  check(isCaptureRootKind(value['rootKind']));
  check(value['kind'] === 'edit' || value['kind'] === 'restore' || value['kind'] === 'delete');
  const hasReviewSource = 'reviewSourceMediaId' in value;
  check(hasReviewSource === (value['rootKind'] === 'video-review' && value['kind'] !== 'delete'));
  const reviewSourceMediaId = hasReviewSource ? value['reviewSourceMediaId'] : undefined;
  check(reviewSourceMediaId === undefined || identity(reviewSourceMediaId));
  check(identities(value['parents']) && !value['parents'].includes(value['operationId']));
  const dependencies = parseDependencies(value['dependencies'], value['rootKind']);
  const rootDependencies =
    'rootDependencies' in value ? parseRootDependencies(value['rootDependencies']) : undefined;
  const objects = parseObjects(value['objects'], value['rootKind']);
  const portable = await parseOperationRoot(value['envelope'], reviewSourceMediaId, admitted);
  const envelope = portable?.envelope ?? null;
  const version = admitted ? 6 : syncOperationVersionForRoot(envelope, value['rootKind']);
  check(value['version'] === version);
  const recording = envelope && isRecord(envelope.metadata) ? envelope.metadata['recording'] : null;
  if (isRecord(recording) && recording['cursorAttachment'] !== undefined) {
    const attachment = recording['cursorAttachment'];
    check(isPortableCursorTrajectoryAttachment(attachment));
    check(
      objects.find((object) => object.objectId === attachment.objectId)?.sha256 ===
        attachment.descriptor.streamSha256
    );
  }
  if (isRecord(recording) && recording['eventsAttachment'] !== undefined) {
    const attachment = recording['eventsAttachment'];
    check(isPortableRecordingEventsAttachment(attachment));
    check(
      objects.find((object) => object.objectId === attachment.objectId)?.sha256 ===
        attachment.descriptor.streamSha256
    );
  }
  const needed = portable
    ? portableSyncDependencyIds(
        portable,
        dependencies.map((item) => item.mediaId)
      )
    : [];
  if (portable) portableSyncRootDependencyIds(portable, rootDependencies ?? []);
  else check(rootDependencies === undefined);
  check(JSON.stringify(needed) === JSON.stringify(dependencies.map((item) => item.mediaId).sort()));
  if (value['kind'] === 'delete')
    check(envelope === null && objects.length === 0 && dependencies.length === 0);
  else {
    check(
      envelope &&
        (portable?.kind === 'video-review'
          ? value['rootKind'] === 'video-review'
          : portable?.kind === 'image' && portable.metadata.linkedSourceMediaId
            ? value['rootKind'] === 'image-project'
            : envelope.descriptor.rootKind === value['rootKind']) &&
        envelope.descriptor.rootId === value['rootId']
    );
    check(
      envelope.objects.length === objects.length &&
        envelope.objects.every((item) =>
          objects.some((object) => object.objectId === item.objectId)
        )
    );
  }
  if (value['rootKind'] === 'media') check(dependencies.length === 0);
  const operation: SyncOperation = {
    format: 'sniptale-sync-operation',
    version,
    spaceId: value['spaceId'],
    operationId: value['operationId'],
    rootKind: value['rootKind'],
    rootId: value['rootId'],
    ...(reviewSourceMediaId === undefined ? {} : { reviewSourceMediaId }),
    kind: value['kind'],
    parents: value['parents'],
    dependencies,
    ...(rootDependencies === undefined ? {} : { rootDependencies }),
    envelope,
    objects,
  };
  check(JSON.stringify(operation) === text);
  return operation;
}

/** Check an existing file reference with the same rules as fresh physical manifests. */
export function isSyncObjectRemoteKey(
  spaceId: string,
  filename: string,
  remoteKey: string
): boolean {
  if (
    !filename ||
    /[\\/?#:]/u.test(filename) ||
    filename === '.' ||
    filename === '..' ||
    remoteKey.length > 2048
  )
    return false;
  const parts = remoteKey.split('/');
  if (
    parts.length !== 5 ||
    parts[0] !== 'Files' ||
    parts[1] !== hashSyncText(spaceId) ||
    !UUID.test(parts[2] ?? '') ||
    !identity(parts[3]) ||
    parts[3] === '.' ||
    parts[3] === '..' ||
    /[\\/?#:%]/u.test(parts[3] ?? '') ||
    parts[4] !== filename
  )
    return false;
  return Array.from(filename + parts[3]).every(
    (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
  );
}

function objectKeys(
  operation: SyncOperation,
  attemptId: string,
  retained?: { objectId: string; remoteKey: string }[]
) {
  if (retained) check(retained.length === (operation.envelope?.objects.length ?? 0));
  return (operation.envelope?.objects ?? []).map((object) => {
    check(identity(object.objectId) && !/[\\/?#:%]/u.test(object.objectId));
    const proposed = retained?.find((item) => item.objectId === object.objectId);
    if (retained) check(proposed);
    const remoteKey =
      proposed?.remoteKey ??
      `Files/${hashSyncText(operation.spaceId)}/${attemptId}/${object.objectId}/${object.filename}`;
    check(isSyncObjectRemoteKey(operation.spaceId, object.filename, remoteKey));
    return { objectId: object.objectId, remoteKey };
  });
}

/** Bound the input before handing large records to the browser's native digest implementation. */
export async function hashSyncRecordText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  check(bytes.byteLength <= MAX_TEXT_BYTES);
  // Keep the common small-record path synchronous within this turn.
  if (bytes.byteLength <= 64 * 1024) return bytesToHex(sha256(bytes));
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

async function encodeAttempt(
  operation: SyncOperation,
  operationText: string,
  operationSha256: string,
  attemptId: string,
  retained?: { objectId: string; remoteKey: string }[]
) {
  const objects = objectKeys(operation, attemptId, retained);
  check(new Set(objects.map((item) => item.remoteKey)).size === objects.length);
  const recordText = JSON.stringify({
    format: 'sniptale-sync-attempt',
    version: ATTEMPT_VERSION,
    attemptId,
    operationText,
    operationSha256,
    objects,
  });
  const recordSha256 = await hashSyncRecordText(recordText);
  return {
    attemptId,
    recordText,
    recordSha256,
    recordKey: `.sniptale/${hashSyncText(operation.spaceId)}/records/${attemptId}-${recordSha256}.json`,
    objects,
  };
}

async function checkedAttempt(
  operationText: string,
  attemptId: string,
  retained?: { objectId: string; remoteKey: string }[],
  reader?: RampFormat
) {
  check(UUID.test(attemptId));
  const operation = await parseSyncOperationText(operationText, reader);
  return encodeAttempt(
    operation,
    operationText,
    await hashSyncRecordText(operationText),
    attemptId,
    retained
  );
}

/** Freeze canonical fresh or retained same-space file mappings under an independent manifest. */
export async function createSyncAttempt(
  operationText: string,
  attemptId: string,
  retained?: { objectId: string; remoteKey: string }[]
) {
  return checkedAttempt(operationText, attemptId, retained);
}

/** Validate an existing immutable record without issuing a new key or manifest. */
export async function verifyArchivedSyncAttempt(
  attempt: {
    recordKey: string;
    operationText: string;
    attemptId: string;
    objects: { objectId: string; remoteKey: string }[];
  },
  reader?: RampFormat
) {
  const physical = await checkedAttempt(
    attempt.operationText,
    attempt.attemptId,
    attempt.objects,
    reader
  );
  check(
    physical.recordKey === attempt.recordKey &&
      JSON.stringify(physical.objects) === JSON.stringify(attempt.objects)
  );
  return physical.objects;
}

/** Reject changed mappings, unknown fields and noncanonical physical or logical bytes. */
export async function parseSyncAttemptText(text: string, reader?: RampFormat) {
  const value = parseBoundedJson(text, MAX_TEXT_BYTES);
  check(isRecord(value));
  checkWireFormat(value, 'sniptale-sync-attempt', [ATTEMPT_VERSION]);
  fields(value, ['format', 'version', 'attemptId', 'operationText', 'operationSha256', 'objects']);
  check(typeof value['attemptId'] === 'string' && UUID.test(value['attemptId']));
  check(typeof value['operationText'] === 'string');
  const operationSha256 = await hashSyncRecordText(value['operationText']);
  check(operationSha256 === value['operationSha256']);
  const operation = await parseSyncOperationText(value['operationText'], reader);
  check(
    Array.isArray(value['objects']) &&
      value['objects'].length <= captureProfileBounds(operation.rootKind).objects
  );
  const objects = value['objects'].map((item) => {
    check(isRecord(item));
    fields(item, ['objectId', 'remoteKey']);
    check(identity(item['objectId']) && typeof item['remoteKey'] === 'string');
    return { objectId: item['objectId'], remoteKey: item['remoteKey'] };
  });
  const expected = await encodeAttempt(
    operation,
    value['operationText'],
    operationSha256,
    value['attemptId'],
    objects
  );
  check(expected.recordText === text);
  return { ...expected, operation, operationSha256 };
}
