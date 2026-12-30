import type { ReadyPublicationTarget } from './ready-media-claims';
import {
  beginReadyClaimPublication,
  finishReadyClaimPublication,
  prepareReadyClaimIndex,
  readTargetReadyClaims,
  readTargetReadyMediaClaims,
  removeReadyJournalClaims,
  type ReadyClaimLookup,
} from './ready-claim-index';
import { collectReadyJournalAssetIds } from './retention-claims';
// policyStateIds: video-recording-control-lease, persistent-data-erasure-lease - active
// recording writers hold exclusive object locks, and privacy erasure invalidates their local state.
import type {
  AssetObjectWriter,
  SeekableAssetObjectWriter,
  AssetReadyJournal,
  AssetRef,
  PhysicalDeleteRefusalReason,
  PreparedAssetObject,
} from './contracts';
import { classifyPhysicalDeleteRefusal, parseAssetReadyJournal } from './guards';
import {
  acquirePersistenceMutationTransition,
  runWithDurableAssetLifecycleLock,
  type DurableAssetLifecyclePermit,
  isActivePersistenceMutationTransitionPermit,
  type PersistenceMutationTransitionLease,
  type PersistenceMutationTransitionPermit,
} from '../infrastructure/mutation-barrier';

export const ASSET_ROOT_DIRECTORY_NAME = 'sniptale-assets';
export const LEGACY_RECORDING_STAGING_DIRECTORY_NAME = 'sniptale-recording-staging';
const OBJECTS_DIRECTORY_NAME = 'objects';
const WRITING_DIRECTORY_NAME = 'writing';
const READY_DIRECTORY_NAME = 'ready';
const RETIRED_READY_REPLAY_DIRECTORY_NAME = 'retired-ready-replay';
const ROOT_ABSENCE_PROBE_ENTRY_LIMIT = 64;

export interface AssetOpfsOptions {
  createId?: () => string;
  getOriginRoot?: () => Promise<FileSystemDirectoryHandle>;
  requestExclusiveLock?: RequestExclusiveAssetLock;
  persistenceTransitionPermit?: PersistenceMutationTransitionPermit;
}

type RequestExclusiveAssetLock = (
  name: string,
  options: { ifAvailable: boolean },
  callback: (acquired: boolean) => Promise<void>
) => Promise<void>;

const activeWriterLockReleases = new Map<string, () => Promise<void>>();
const activePublicationTransitionLeases = new Map<string, PersistenceMutationTransitionLease>();
const readyProtectedAssetIds = new Set<string>();
const targetedObjectFailureProvenance = new WeakSet<object>();

function markTargetedObjectFailure<T>(error: T): T {
  if (typeof error === 'object' && error !== null) targetedObjectFailureProvenance.add(error);
  return error;
}

/** True only when an error came from a per-object OPFS lookup/removal, never shared directory open. */
export function isTargetedObjectFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && targetedObjectFailureProvenance.has(error);
}

export class MissingAssetObjectError extends Error {
  override name = 'MissingAssetObjectError';

  constructor(assetId: string) {
    super(`Asset object is missing: ${assetId}.`);
  }
}

/** A size refusal remains distinct from absence so owned interrupted writes can retry safely. */
export class AssetObjectSizeMismatchError extends Error {
  constructor(
    assetId: string,
    readonly actualSize: number
  ) {
    super(`Asset object size mismatch: ${assetId}.`);
  }
}

function defaultCreateId(): string {
  if (typeof crypto.randomUUID !== 'function') throw new Error('Secure asset IDs are unavailable.');
  return crypto.randomUUID();
}

async function defaultGetOriginRoot(): Promise<FileSystemDirectoryHandle> {
  if (typeof navigator.storage?.getDirectory !== 'function') {
    throw new Error('Origin private file system is unavailable.');
  }
  return navigator.storage.getDirectory();
}

async function defaultRequestExclusiveLock(
  name: string,
  options: { ifAvailable: boolean },
  callback: (acquired: boolean) => Promise<void>
): Promise<void> {
  if (typeof navigator.locks?.request !== 'function') {
    throw new Error('Web Locks are unavailable for asset writer coordination.');
  }
  await navigator.locks.request(
    name,
    { ifAvailable: options.ifAvailable, mode: 'exclusive' },
    (lock) => callback(lock !== null)
  );
}

function assetLockName(assetId: string): string {
  return `sniptale-asset:${assetId}`;
}

async function acquireWriterLock(assetId: string, options: AssetOpfsOptions): Promise<void> {
  const requestLock = options.requestExclusiveLock ?? defaultRequestExclusiveLock;
  let release!: () => void;
  let acquiredResolve!: () => void;
  let acquiredReject!: (error: unknown) => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const acquired = new Promise<void>((resolve, reject) => {
    acquiredResolve = resolve;
    acquiredReject = reject;
  });
  const lifetime = requestLock(assetLockName(assetId), { ifAvailable: false }, async (locked) => {
    if (!locked) throw new Error('Exclusive asset writer lock was not acquired.');
    acquiredResolve();
    await released;
  });
  void lifetime.catch(acquiredReject);
  await acquired;
  activeWriterLockReleases.set(assetId, async () => {
    if (!activeWriterLockReleases.delete(assetId)) return;
    release();
    await lifetime;
  });
}

async function releaseWriterLock(assetId: string): Promise<void> {
  await activeWriterLockReleases.get(assetId)?.();
}

async function releasePublicationTransition(assetId: string): Promise<void> {
  const lease = activePublicationTransitionLeases.get(assetId);
  if (!lease || !activePublicationTransitionLeases.delete(assetId)) return;
  await lease.release();
}

export async function releaseAssetPublicationTransitions(
  assetIds: readonly string[]
): Promise<void> {
  await Promise.all(assetIds.map(releasePublicationTransition));
}

function readErrorName(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const name: unknown = Reflect.get(error, 'name');
  return typeof name === 'string' ? name : null;
}

async function removeIfPresent(
  directory: FileSystemDirectoryHandle,
  name: string,
  recursive = false
): Promise<void> {
  try {
    await directory.removeEntry(name, { recursive });
  } catch (error) {
    if (readErrorName(error) !== 'NotFoundError') throw error;
  }
}

async function confirmsAbsentAssetRoot(origin: FileSystemDirectoryHandle): Promise<boolean> {
  let count = 0;
  try {
    for await (const [name] of origin.entries()) {
      if (name === ASSET_ROOT_DIRECTORY_NAME || ++count >= ROOT_ABSENCE_PROBE_ENTRY_LIMIT)
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function getAssetRoot(options: AssetOpfsOptions, create: boolean) {
  const origin = await (options.getOriginRoot ?? defaultGetOriginRoot)();
  try {
    return await origin.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME, { create });
  } catch (error) {
    if (!create && readErrorName(error) === 'NotFoundError') return null;
    // Edge workers can report AbortError for a missing directory. Only a complete
    // bounded name scan can establish absence; existing entries and IO errors still fail.
    if (!create && readErrorName(error) === 'AbortError' && (await confirmsAbsentAssetRoot(origin)))
      return null;
    throw error;
  }
}

async function getAssetDirectory(options: AssetOpfsOptions, name: string, create: boolean) {
  const root = await getAssetRoot(options, create);
  if (!root) return null;
  return getChildAssetDirectory(root, name, create);
}

async function getChildAssetDirectory(
  root: FileSystemDirectoryHandle,
  name: string,
  create: boolean
) {
  try {
    return await root.getDirectoryHandle(name, { create });
  } catch (error) {
    if (!create && readErrorName(error) === 'NotFoundError') return null;
    throw error;
  }
}

async function writeTextFile(
  directory: FileSystemDirectoryHandle,
  name: string,
  text: string,
  preserveCommitted = false
): Promise<void> {
  let writable: FileSystemWritableFileStream | null = null;
  try {
    const handle = await directory.getFileHandle(name, { create: true });
    writable = await handle.createWritable({ keepExistingData: false });
    await writable.write(text);
    await writable.close();
  } catch (error) {
    const cleanup = await Promise.allSettled([
      ...(writable ? [writable.abort()] : []),
      preserveCommitted
        ? removeUncommittedTextFile(directory, name)
        : removeIfPresent(directory, name),
    ]);
    const cleanupFailures = cleanup.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : []
    );
    if (cleanupFailures.length > 0) {
      throw new AggregateError(
        [error, ...cleanupFailures],
        `Failed to write and clean up OPFS marker: ${name}.`,
        { cause: error }
      );
    }
    throw error;
  }
}

async function removeUncommittedTextFile(directory: FileSystemDirectoryHandle, name: string) {
  try {
    const handle = await directory.getFileHandle(name);
    if ((await handle.getFile()).size === 0) await removeIfPresent(directory, name);
  } catch (error) {
    if (readErrorName(error) !== 'NotFoundError') throw error;
  }
}

interface InitializedAssetWriter {
  objectHandle: FileSystemFileHandle;
  objects: FileSystemDirectoryHandle;
  writable: FileSystemWritableFileStream;
  writing: FileSystemDirectoryHandle;
}

async function acquireAssetWriterAdmission(
  assetId: string,
  options: AssetOpfsOptions
): Promise<void> {
  if (
    options.persistenceTransitionPermit &&
    !isActivePersistenceMutationTransitionPermit(options.persistenceTransitionPermit)
  ) {
    throw new Error('Persistence transition permit is not active.');
  }
  const transitionLease = options.persistenceTransitionPermit
    ? null
    : await acquirePersistenceMutationTransition();
  try {
    await acquireWriterLock(assetId, options);
    if (!transitionLease) return;
    if (activePublicationTransitionLeases.has(assetId)) {
      await releaseWriterLock(assetId);
      throw new Error(`Asset publication is already active: ${assetId}.`);
    }
    activePublicationTransitionLeases.set(assetId, transitionLease);
  } catch (error) {
    await transitionLease?.release().catch(() => undefined);
    throw error;
  }
}

async function cleanupFailedAssetWriterSetup(
  assetId: string,
  directories: {
    objects?: FileSystemDirectoryHandle;
    writing?: FileSystemDirectoryHandle;
  } = {}
): Promise<unknown[]> {
  const cleanup = await Promise.allSettled([
    ...(directories.objects ? [removeIfPresent(directories.objects, assetId)] : []),
    ...(directories.writing ? [removeIfPresent(directories.writing, assetId)] : []),
    releaseWriterLock(assetId),
    releasePublicationTransition(assetId),
  ]);
  return cleanup.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : []
  );
}

function throwAssetWriterSetupFailure(
  assetId: string,
  error: unknown,
  cleanupFailures: readonly unknown[]
): never {
  if (cleanupFailures.length === 0) throw error;
  throw new AggregateError(
    [error, ...cleanupFailures],
    `Failed to initialize and clean up asset object: ${assetId}.`
  );
}

async function initializeAssetWriter(
  assetId: string,
  options: AssetOpfsOptions
): Promise<InitializedAssetWriter> {
  await acquireAssetWriterAdmission(assetId, options);
  let objects: FileSystemDirectoryHandle | null = null;
  let writing: FileSystemDirectoryHandle | null = null;
  try {
    const directoryResults = await Promise.allSettled([
      getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, true),
      getAssetDirectory(options, WRITING_DIRECTORY_NAME, true),
    ]);
    objects = directoryResults[0].status === 'fulfilled' ? directoryResults[0].value : null;
    writing = directoryResults[1].status === 'fulfilled' ? directoryResults[1].value : null;
    const directoryFailures = directoryResults.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : []
    );
    if (directoryFailures.length > 0) {
      throw new AggregateError(directoryFailures, 'Failed to create asset directories.');
    }
    if (!objects || !writing) throw new Error('Unable to create asset directories.');
    await writeTextFile(writing, assetId, JSON.stringify({ assetId, createdAt: Date.now() }));
  } catch (error) {
    throwAssetWriterSetupFailure(
      assetId,
      error,
      await cleanupFailedAssetWriterSetup(assetId, {
        ...(objects ? { objects } : {}),
        ...(writing ? { writing } : {}),
      })
    );
  }
  try {
    const objectHandle = await objects.getFileHandle(assetId, { create: true });
    const writable = await objectHandle.createWritable({ keepExistingData: false });
    return { objectHandle, objects, writable, writing };
  } catch (error) {
    throwAssetWriterSetupFailure(
      assetId,
      error,
      await cleanupFailedAssetWriterSetup(assetId, { objects, writing })
    );
  }
}

/** Existing consumers retain the append-only capability and its lifecycle contract. */
export function createAssetObjectWriter(
  input: { assetId?: string; mimeType: string },
  options: AssetOpfsOptions = {}
): Promise<AssetObjectWriter> {
  return createSeekableAssetObjectWriter(input, options);
}

/** One writer authority owns append and positioned staging, finalization, and cleanup. */
export async function createSeekableAssetObjectWriter(
  input: { assetId?: string; mimeType: string },
  options: AssetOpfsOptions = {}
): Promise<SeekableAssetObjectWriter> {
  if (input.mimeType.trim().length === 0) throw new Error('Asset MIME type must not be empty.');
  const assetId = input.assetId ?? (options.createId ?? defaultCreateId)();
  const { objectHandle, objects, writable, writing } = await initializeAssetWriter(
    assetId,
    options
  );
  let phase: 'aborted' | 'finalized' | 'open' = 'open';
  let writtenBytes = 0;
  return {
    assetId,
    async abort() {
      if (phase === 'aborted') return;
      const wasOpen = phase === 'open';
      phase = 'aborted';
      const failures: unknown[] = [];
      if (wasOpen) {
        try {
          await writable.abort();
        } catch (error) {
          failures.push(error);
        }
      }
      const cleanup = await Promise.allSettled([
        removeIfPresent(objects, assetId),
        removeIfPresent(writing, assetId),
        releaseWriterLock(assetId),
        releasePublicationTransition(assetId),
      ]);
      for (const result of cleanup) {
        if (result.status === 'rejected') failures.push(result.reason as unknown);
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, `Failed to discard asset object: ${assetId}.`);
      }
    },
    async append(chunk) {
      if (phase !== 'open') throw new Error(`Asset writer is ${phase}.`);
      await writable.write(chunk);
      writtenBytes += chunk.size;
    },
    async writeAt(position, chunk) {
      if (phase !== 'open') throw new Error(`Asset writer is ${phase}.`);
      if (
        !Number.isSafeInteger(position) ||
        position < 0 ||
        !Number.isSafeInteger(position + chunk.size)
      )
        throw new Error('Asset write position is invalid.');
      await writable.write({ type: 'write', position, data: chunk });
      writtenBytes = Math.max(writtenBytes, position + chunk.size);
      // Preserve append semantics after header rewrites; extent differs from the stream cursor.
      await writable.seek(writtenBytes);
    },
    async finalize(): Promise<PreparedAssetObject> {
      if (phase !== 'open') throw new Error(`Asset writer is ${phase}.`);
      await writable.close();
      const file = await objectHandle.getFile();
      if (file.size !== writtenBytes) {
        phase = 'aborted';
        const mismatch = new Error('Finalized asset size does not match streamed bytes.');
        const cleanup = await Promise.allSettled([
          removeIfPresent(objects, assetId),
          removeIfPresent(writing, assetId),
          releaseWriterLock(assetId),
          releasePublicationTransition(assetId),
        ]);
        const failures = cleanup.flatMap((result) =>
          result.status === 'rejected' ? [result.reason as unknown] : []
        );
        if (failures.length > 0) {
          throw new AggregateError(
            [mismatch, ...failures],
            'Finalized asset validation and cleanup failed.',
            { cause: mismatch }
          );
        }
        throw mismatch;
      }
      phase = 'finalized';
      return {
        ref: {
          assetId,
          createdAt: Date.now(),
          location: { kind: 'opfs', objectKey: `${OBJECTS_DIRECTORY_NAME}/${assetId}` },
          mimeType: input.mimeType,
          sha256: null,
          size: file.size,
        },
      };
    },
  };
}

export async function writeBlobToAsset(
  blob: Blob,
  options: AssetOpfsOptions & { assetId?: string; mimeType?: string } = {}
): Promise<PreparedAssetObject> {
  const writer = await createAssetObjectWriter(
    {
      ...(options.assetId ? { assetId: options.assetId } : {}),
      mimeType: options.mimeType || blob.type || 'application/octet-stream',
    },
    options
  );
  try {
    const reader = blob.stream().getReader();
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      await writer.append(new Blob([result.value]));
    }
    return await writer.finalize();
  } catch (error) {
    let abortError: unknown;
    try {
      await writer.abort();
    } catch (cleanupError) {
      abortError = cleanupError;
    }
    if (abortError !== undefined) {
      throw new AggregateError(
        [error, abortError],
        'Asset Blob write failed and partial OPFS cleanup was incomplete.',
        { cause: error }
      );
    }
    throw error;
  }
}

export async function writeReadyJournal(
  journal: AssetReadyJournal,
  options: AssetOpfsOptions = {}
): Promise<void> {
  const previousReady = await getAssetDirectory(options, READY_DIRECTORY_NAME, false);
  const ready = previousReady ?? (await getAssetDirectory(options, READY_DIRECTORY_NAME, true));
  const root = await getAssetRoot(options, true);
  if (!ready || !root) throw new Error('Unable to create asset ready directory.');
  const retired = await getChildAssetDirectory(root, RETIRED_READY_REPLAY_DIRECTORY_NAME, false);
  if (retired) await removeIfPresent(retired, journal.journalId);
  const complete = await beginReadyClaimPublication(root, journal, previousReady === null);
  // A failed replacement must keep the original journal as strict claim evidence.
  await writeTextFile(ready, journal.journalId, JSON.stringify(journal), true);
  if (complete) await finishReadyClaimPublication(root);
  collectReadyJournalAssetIds(journal).forEach((id) => readyProtectedAssetIds.add(id));
  const writing = await getAssetDirectory(options, WRITING_DIRECTORY_NAME, false);
  if (writing) {
    await Promise.all(
      journal.assetRefs.map((ref) => removeIfPresent(writing, ref.assetId).catch(() => undefined))
    );
  }
  await Promise.all(
    journal.assetRefs.map((ref) => releaseWriterLock(ref.assetId).catch(() => undefined))
  );
}

export async function deleteReadyJournal(
  journalId: string,
  options: AssetOpfsOptions = {}
): Promise<void> {
  const ready = await getAssetDirectory(options, READY_DIRECTORY_NAME, false);
  if (ready) await removeIfPresent(ready, journalId);
  const root = await getAssetRoot(options, false);
  if (root) await removeReadyJournalClaims(root, journalId);
}

/** Explicit global recovery owns legacy ready-index preparation. */
export function prepareAssetReadyClaimIndex(
  lifecyclePermit?: DurableAssetLifecyclePermit,
  options: AssetOpfsOptions = {}
): Promise<void> {
  return runWithDurableAssetLifecycleLock(async () => {
    const root = await getAssetRoot(options, true);
    if (!root) throw new Error('Asset root is unavailable.');
    await prepareReadyClaimIndex(
      root,
      await getAssetDirectory(options, READY_DIRECTORY_NAME, false)
    );
  }, lifecyclePermit);
}

/** Candidate admission reads no global journal list and keeps the caller's lifecycle hold. */
export function readAssetReadyClaims(
  assetIds: Iterable<string>,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  options: AssetOpfsOptions = {}
): Promise<ReadyClaimLookup> {
  return runWithDurableAssetLifecycleLock(async () => {
    const root = await getAssetRoot(options, false);
    if (!root) return { valid: true, assetIds: new Set<string>(), journals: [] };
    return readTargetReadyClaims(
      root,
      await getAssetDirectory(options, READY_DIRECTORY_NAME, false),
      assetIds
    );
  }, lifecyclePermit);
}

/** Logical source admission reads only selected aliases under the caller's lifecycle hold. */
export function readAssetReadyPublicationClaims(
  target: ReadyPublicationTarget,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  options: AssetOpfsOptions = {}
) {
  return runWithDurableAssetLifecycleLock(async () => {
    const root = await getAssetRoot(options, false);
    if (!root) return { valid: true, pending: false, journals: [] };
    return readTargetReadyMediaClaims(
      root,
      await getAssetDirectory(options, READY_DIRECTORY_NAME, false),
      target
    );
  }, lifecyclePermit);
}

async function readExistingFileIds(
  directory: FileSystemDirectoryHandle | null,
  assetIds: Iterable<string>,
  markUnavailable?: (assetId: string, error: unknown) => void
): Promise<string[]> {
  if (!directory) return [];
  const present: string[] = [];
  for (const assetId of new Set(assetIds)) {
    try {
      await directory.getFileHandle(assetId);
      present.push(assetId);
    } catch (error) {
      if (readErrorName(error) === 'NotFoundError') continue;
      if (!markUnavailable) throw error;
      markUnavailable(assetId, error);
    }
  }
  return present;
}

/** Current writing protection is a point lookup for each selected immutable object. */
export async function readWritingAssetIds(
  assetIds: Iterable<string>,
  options: AssetOpfsOptions = {}
): Promise<string[]> {
  return readExistingFileIds(
    await getAssetDirectory(options, WRITING_DIRECTORY_NAME, false),
    assetIds
  );
}

/** Confirm selected immutable objects without enumerating the rest of the store. */
export async function probeAssetObjectIds(
  assetIds: Iterable<string>,
  options: AssetOpfsOptions = {}
): Promise<{
  present: string[];
  unavailable: string[];
  refusals: Record<string, PhysicalDeleteRefusalReason>;
}> {
  const unavailable: string[] = [];
  const refusals: Record<string, PhysicalDeleteRefusalReason> = {};
  const present = await readExistingFileIds(
    await getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false),
    assetIds,
    (assetId, error) => {
      unavailable.push(assetId);
      const reason = classifyPhysicalDeleteRefusal(error);
      if (reason) refusals[assetId] = reason;
    }
  );
  return { present, unavailable, refusals };
}

export async function listReadyJournals(
  options: AssetOpfsOptions = {}
): Promise<AssetReadyJournal[]> {
  const ready = await getAssetDirectory(options, READY_DIRECTORY_NAME, false);
  return ready ? readReadyJournalDirectory(ready) : [];
}

/** An unrecognized document can own references even if the replay parser skips it. */
export function hasReadyJournalData(
  permit: DurableAssetLifecyclePermit,
  options: AssetOpfsOptions = {}
): Promise<boolean> {
  return runWithDurableAssetLifecycleLock(async () => {
    const ready = await getAssetDirectory(options, READY_DIRECTORY_NAME, false);
    if (!ready) return false;
    for await (const [, handle] of ready.entries()) {
      // An empty handle has no committed payload. Never parse (or discard) ambiguous data here.
      if (handle.kind !== 'file' || (await (handle as FileSystemFileHandle).getFile()).size > 0)
        return true;
    }
    return false;
  }, permit);
}

/** Prepare standalone replay without discarding malformed claim evidence. */
export function prepareReadyJournalReplay(
  permit: DurableAssetLifecyclePermit,
  options: AssetOpfsOptions = {}
): Promise<AssetReadyJournal[]> {
  return runWithDurableAssetLifecycleLock(async () => {
    const root = await getAssetRoot(options, false);
    if (!root) return [];
    const ready = await getChildAssetDirectory(root, READY_DIRECTORY_NAME, false);
    if (!ready) return [];
    let retired = await getChildAssetDirectory(root, RETIRED_READY_REPLAY_DIRECTORY_NAME, false);
    const retiredNames = new Set<string>();
    if (retired) {
      for await (const [name, handle] of retired.entries()) {
        if (handle.kind === 'file') retiredNames.add(name);
      }
    }
    return readReadyJournalDirectory(ready, {
      retiredNames,
      async retire(name) {
        retired ??= await root.getDirectoryHandle(RETIRED_READY_REPLAY_DIRECTORY_NAME, {
          create: true,
        });
        // The empty marker suppresses replay only. Strict readers still use the original file.
        await retired.getFileHandle(name, { create: true });
      },
    });
  }, permit);
}

async function readReadyJournalDirectory(
  ready: FileSystemDirectoryHandle,
  replay?: { retiredNames: ReadonlySet<string>; retire(name: string): Promise<void> }
): Promise<AssetReadyJournal[]> {
  if (typeof Reflect.get(ready, 'entries') !== 'function') {
    throw new Error('Asset journal enumeration is unavailable.');
  }
  const journals: AssetReadyJournal[] = [];
  for await (const [name, handle] of ready.entries()) {
    if (handle.kind !== 'file' || replay?.retiredNames.has(name)) continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    // A newly created handle remains empty until its writable stream commits on close.
    // Page termination can leave that uncommitted handle behind; it owns no ready metadata.
    if (file.size === 0) continue;
    const text = await file.text();
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      if (!replay || !(error instanceof SyntaxError)) throw error;
      await replay.retire(name);
      continue;
    }
    const parsed = parseAssetReadyJournal(value);
    if (!parsed) continue;
    if (parsed.journalId !== name) {
      if (!replay) throw new Error('Invalid ready journal binding.');
      await replay.retire(name);
      continue;
    }
    journals.push(parsed);
  }
  return journals.sort((left, right) => left.createdAt - right.createdAt);
}

export async function readAssetFile(
  ref: Pick<AssetRef, 'assetId' | 'size' | 'mimeType'> | AssetRef,
  filename: string,
  options: AssetOpfsOptions = {}
): Promise<File> {
  const objects = await getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false);
  if (!objects) throw new MissingAssetObjectError(ref.assetId);
  const handle = await objects.getFileHandle(ref.assetId);
  const source = await handle.getFile();
  if (source.size !== ref.size) throw new AssetObjectSizeMismatchError(ref.assetId, source.size);
  return new File([source], filename, { lastModified: source.lastModified, type: ref.mimeType });
}

/** Confirm an admitted target is a regular file before removal; confirmed absence returns false. */
export async function confirmAssetObjectFilePresent(
  assetId: string,
  options: AssetOpfsOptions = {}
): Promise<boolean> {
  const objects = await getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false);
  if (!objects) return false;
  try {
    await objects.getFileHandle(assetId);
    return true;
  } catch (error) {
    if (readErrorName(error) === 'NotFoundError') return false;
    throw markTargetedObjectFailure(error);
  }
}

export async function deleteAssetObject(
  assetId: string,
  options: AssetOpfsOptions = {}
): Promise<void> {
  const objects = await getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false);
  if (objects) {
    try {
      await removeIfPresent(objects, assetId);
    } catch (error) {
      throw markTargetedObjectFailure(error);
    }
  }
  readyProtectedAssetIds.delete(assetId);
}

export async function runWithAssetObjectLockIfAvailable<T>(
  assetId: string,
  operation: () => Promise<T>,
  options: AssetOpfsOptions = {}
): Promise<T | undefined> {
  let result: T | undefined;
  const requestLock = options.requestExclusiveLock ?? defaultRequestExclusiveLock;
  await requestLock(assetLockName(assetId), { ifAvailable: true }, async (locked) => {
    if (locked) result = await operation();
  });
  return result;
}

/**
 * Retires writing markers after the caller commits durable native, journal, or prepared claims.
 * Busy writers keep their markers for retry. This operation releases no leases or asset bytes.
 */
export async function settleAssetWritingMarkers(
  assetIds: readonly string[],
  options: AssetOpfsOptions = {}
): Promise<void> {
  if (assetIds.length === 0) return;
  const writing = await getAssetDirectory(options, WRITING_DIRECTORY_NAME, false);
  if (!writing) return;
  for (const assetId of assetIds) {
    await runWithAssetObjectLockIfAvailable(
      assetId,
      () => removeIfPresent(writing, assetId),
      options
    );
  }
}

export async function listAssetObjectIds(options: AssetOpfsOptions = {}): Promise<string[]> {
  const objects = await getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false);
  if (!objects) return [];
  if (typeof Reflect.get(objects, 'entries') !== 'function') {
    throw new Error('Asset object enumeration is unavailable.');
  }
  const assetIds: string[] = [];
  for await (const [assetId, handle] of objects.entries()) {
    if (handle.kind === 'file') assetIds.push(assetId);
  }
  return assetIds.sort();
}

export async function listWritingAssetIds(options: AssetOpfsOptions = {}): Promise<string[]> {
  const writing = await getAssetDirectory(options, WRITING_DIRECTORY_NAME, false);
  if (!writing) return [];
  if (typeof Reflect.get(writing, 'entries') !== 'function') {
    throw new Error('Asset writing-marker enumeration is unavailable.');
  }
  const assetIds: string[] = [];
  for await (const [assetId, handle] of writing.entries()) {
    if (handle.kind === 'file') assetIds.push(assetId);
  }
  return assetIds.sort();
}

export function isAssetReadyProtected(assetId: string): boolean {
  return readyProtectedAssetIds.has(assetId);
}

export async function releaseAssetReadyProtection(assetIds: readonly string[]): Promise<void> {
  assetIds.forEach((assetId) => readyProtectedAssetIds.delete(assetId));
  const results = await Promise.allSettled(
    assetIds.flatMap((assetId) => [
      releaseWriterLock(assetId),
      releasePublicationTransition(assetId),
    ])
  );
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : []
  );
  if (failures.length > 0) {
    throw new AggregateError(failures, 'Failed to release asset ready protection.');
  }
}

export async function discardPreparedAsset(
  assetId: string,
  options: AssetOpfsOptions = {}
): Promise<void> {
  const failures: unknown[] = [];
  let objects: FileSystemDirectoryHandle | null = null;
  let writing: FileSystemDirectoryHandle | null = null;
  const [objectsResult, writingResult] = await Promise.allSettled([
    getAssetDirectory(options, OBJECTS_DIRECTORY_NAME, false),
    getAssetDirectory(options, WRITING_DIRECTORY_NAME, false),
  ]);
  if (objectsResult.status === 'fulfilled') objects = objectsResult.value;
  else failures.push(objectsResult.reason as unknown);
  if (writingResult.status === 'fulfilled') writing = writingResult.value;
  else failures.push(writingResult.reason as unknown);
  const cleanupResults = await Promise.allSettled([
    ...(objects ? [removeIfPresent(objects, assetId)] : []),
    ...(writing ? [removeIfPresent(writing, assetId)] : []),
    releaseWriterLock(assetId),
    releasePublicationTransition(assetId),
  ]);
  for (const result of cleanupResults) {
    if (result.status === 'rejected') failures.push(result.reason as unknown);
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, `Unable to discard prepared asset: ${assetId}.`);
  }
}

interface QuiescentWritingCleanupHooks {
  beforeRetentionCheck?: (assetId: string) => Promise<'continue' | 'retire-marker' | 'keep-marker'>;
  settleUnownedObject?: (assetId: string) => Promise<'deleted' | 'retire-marker' | 'keep-marker'>;
  signal?: AbortSignal;
}

/**
 * With a lifecycle permit, reuse one ready-claim snapshot for this cleanup pass.
 * Without a permit, read current ready claims for each available writing marker.
 */
export async function collectQuiescentWritingObjects(
  options: AssetOpfsOptions = {},
  isRetained: (assetId: string) => Promise<boolean | null> = async () => false,
  lifecyclePermit?: DurableAssetLifecyclePermit,
  hooks?: QuiescentWritingCleanupHooks
): Promise<number> {
  const readReadyAssetIds = async () =>
    new Set(
      (await listReadyJournals(options)).flatMap((journal) =>
        journal.assetRefs.map((ref) => ref.assetId)
      )
    );
  if (!lifecyclePermit) return collectWritingObjects(options, isRetained, readReadyAssetIds, hooks);
  return runWithDurableAssetLifecycleLock(() => {
    let readyAssetIds: ReturnType<typeof readReadyAssetIds> | undefined;
    return collectWritingObjects(
      options,
      isRetained,
      () => {
        readyAssetIds ??= readReadyAssetIds();
        return readyAssetIds;
      },
      hooks
    );
  }, lifecyclePermit);
}

async function collectWritingObjects(
  options: AssetOpfsOptions,
  isRetained: (assetId: string) => Promise<boolean | null>,
  readReadyAssetIds: () => Promise<ReadonlySet<string>>,
  hooks?: QuiescentWritingCleanupHooks
): Promise<number> {
  const writing = await getAssetDirectory(options, WRITING_DIRECTORY_NAME, false);
  if (!writing) return 0;
  if (typeof Reflect.get(writing, 'entries') !== 'function') {
    throw new Error('Asset writing-marker enumeration is unavailable.');
  }
  const requestLock = options.requestExclusiveLock ?? defaultRequestExclusiveLock;
  let removed = 0;
  for await (const [assetId, handle] of writing.entries()) {
    if (hooks?.signal?.aborted) break;
    if (handle.kind !== 'file') continue;
    await requestLock(assetLockName(assetId), { ifAvailable: true }, async (locked) => {
      if (!locked || hooks?.signal?.aborted) return;
      // Enumeration can outlive publication. Only a current marker can authorize abandoned cleanup.
      try {
        await writing.getFileHandle(assetId);
      } catch (error) {
        if (readErrorName(error) === 'NotFoundError') return;
        throw error;
      }
      if (hooks?.signal?.aborted) return;
      if (hooks?.beforeRetentionCheck) {
        const precheck = await hooks.beforeRetentionCheck(assetId);
        if (hooks.signal?.aborted || precheck === 'keep-marker') return;
        if (precheck === 'retire-marker') {
          await removeIfPresent(writing, assetId);
          return;
        }
      }
      const readyAssetIds = await readReadyAssetIds();
      if (hooks?.signal?.aborted) return;
      if (readyAssetIds.has(assetId)) {
        await removeIfPresent(writing, assetId);
        return;
      }
      // Marker unlink can fail after a ready journal commits; native claims remain authoritative.
      const retained = await isRetained(assetId);
      if (hooks?.signal?.aborted || retained === null) return;
      if (retained) {
        await removeIfPresent(writing, assetId);
        return;
      }
      if (hooks?.settleUnownedObject) {
        const outcome = await hooks.settleUnownedObject(assetId);
        if (hooks.signal?.aborted || outcome === 'keep-marker') return;
        await removeIfPresent(writing, assetId);
        if (outcome === 'deleted') removed += 1;
        return;
      }
      if (await confirmAssetObjectFilePresent(assetId, options)) {
        await deleteAssetObject(assetId, options);
      }
      await removeIfPresent(writing, assetId);
      removed += 1;
    });
  }
  return removed;
}

export async function eraseAssetStorage(options: AssetOpfsOptions = {}): Promise<number> {
  const origin = await (options.getOriginRoot ?? defaultGetOriginRoot)();
  let removed = 0;
  for (const name of [ASSET_ROOT_DIRECTORY_NAME, LEGACY_RECORDING_STAGING_DIRECTORY_NAME]) {
    try {
      await origin.removeEntry(name, { recursive: true });
      removed += 1;
    } catch (error) {
      if (readErrorName(error) !== 'NotFoundError') throw error;
    }
  }
  readyProtectedAssetIds.clear();
  return removed;
}

export async function countAssetStorageRoots(options: AssetOpfsOptions = {}): Promise<number> {
  const origin = await (options.getOriginRoot ?? defaultGetOriginRoot)();
  let count = 0;
  for (const name of [ASSET_ROOT_DIRECTORY_NAME, LEGACY_RECORDING_STAGING_DIRECTORY_NAME]) {
    try {
      await origin.getDirectoryHandle(name);
      count += 1;
    } catch (error) {
      if (readErrorName(error) !== 'NotFoundError') throw error;
    }
  }
  return count;
}

/** Attempt every prepared-object cleanup and retain each refusal for caller-owned rollback. */
export async function collectPreparedAssetCleanupFailures(
  assetIds: readonly string[]
): Promise<unknown[]> {
  const results = await Promise.allSettled(assetIds.map((id) => discardPreparedAsset(id)));
  return results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : []
  );
}

/** Retain the preparation error first when cleanup also fails. */
export function throwAssetPreparationError(
  error: unknown,
  cleanupFailures: readonly unknown[],
  cleanupMessage: string
): never {
  if (cleanupFailures.length)
    throw new AggregateError([error, ...cleanupFailures], cleanupMessage, { cause: error });
  throw error;
}
