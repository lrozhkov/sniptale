import { withSecretProtectionWriter } from '../secret-protection/service';
import { assertSecretProtectionStableInTransaction } from '../secret-protection/transition.store';
import { s3Prefix } from '../../../contracts/sync-s3';
import type { IDBPTransaction } from 'idb';
import {
  encodeSyncWorkspaceMarker,
  parseSyncWorkspaceIdentity,
  parseSyncWorkspaceMarker,
} from '../../../contracts/sync-workspace';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { capturePreparedDatabase, initDB } from '../infrastructure/indexed-db/core';
import {
  SYNC_CAPTURE_STORE,
  SYNC_CONNECTION_STORE,
  SECRET_PROTECTION_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { withSyncConnectionAdmissionLock } from './coordination';
import {
  connectionExact as exact,
  connectionUuid,
  parseConnectionAddress,
  parseConnectionRootUrl,
  parseSyncConnectionIdentity,
  sameSyncConnectionIdentity,
  type SyncConnectionAddress,
  type SyncConnectionIdentity,
} from './model';

/** Durable allocation evidence only; an allocated root does not install a capture profile. */
type AllocationFields = SyncConnectionAddress & {
  kind: 'sync-workspace-allocation';
  key: 'workspace-allocation';
  parentUrl: string;
  spaceId: string;
  bootstrapId: string;
  createdAt: number;
  identity: SyncConnectionIdentity;
};
type InitialPhase = 'planned' | 'allocating' | 'allocated' | 'abandoned';
/** Native journal evidence; marker bytes become immutable before remote publication. */
export type SyncWorkspaceAllocation = AllocationFields & {
  version: 2;
  phase: InitialPhase | 'preparing-marker' | 'publishing-marker' | 'ready';
  marker: { text: string; fingerprint: string } | null;
};
type AllocationTransaction = IDBPTransaction<unknown, string[], 'readonly' | 'readwrite'>;
function refused(): never {
  throw new Error('Sync workspace allocation admission refused.');
}
function parseAllocation(value: unknown): SyncWorkspaceAllocation | null {
  if (
    !isRecord(value) ||
    !exact(value, [
      'version',
      'kind',
      'key',
      'provider',
      ...(value['provider'] === 's3' ? ['s3'] : []),
      'parentUrl',
      'rootUrl',
      'accountId',
      'spaceId',
      'bootstrapId',
      'createdAt',
      'identity',
      'phase',
      ...(value['version'] === 2 ? ['marker'] : []),
    ]) ||
    (value['version'] !== 1 && value['version'] !== 2) ||
    value['kind'] !== 'sync-workspace-allocation' ||
    value['key'] !== 'workspace-allocation' ||
    (value['version'] === 1 && value['provider'] !== 'webdav') ||
    !connectionUuid(value['spaceId']) ||
    !connectionUuid(value['bootstrapId']) ||
    typeof value['createdAt'] !== 'number' ||
    !Number.isSafeInteger(value['createdAt']) ||
    value['createdAt'] < 0
  )
    return null;
  const parentUrl = parseConnectionRootUrl(value['parentUrl']);
  const address = parseConnectionAddress(value);
  const identity = parseSyncConnectionIdentity(value['identity']);
  const phase = value['phase'];
  if (
    !parentUrl ||
    !address ||
    !identity ||
    (address.provider === 's3' &&
      (phase === 'allocating' || s3Prefix(address.s3, parentUrl) === null)) ||
    address.rootUrl !== `${parentUrl}Sniptale-${value['bootstrapId']}/` ||
    (phase !== 'planned' &&
      phase !== 'allocating' &&
      phase !== 'allocated' &&
      phase !== 'abandoned' &&
      !(
        value['version'] === 2 &&
        (phase === 'preparing-marker' || phase === 'publishing-marker' || phase === 'ready')
      ))
  )
    return null;
  const fields: AllocationFields = {
    kind: 'sync-workspace-allocation',
    key: 'workspace-allocation',
    ...address,
    parentUrl,
    spaceId: value['spaceId'],
    bootstrapId: value['bootstrapId'],
    createdAt: value['createdAt'],
    identity,
  };
  if (value['version'] === 1) {
    if (
      phase !== 'planned' &&
      phase !== 'allocating' &&
      phase !== 'allocated' &&
      phase !== 'abandoned'
    )
      return null;
    return { ...fields, version: 2, phase, marker: null };
  }
  const marker = value['marker'];
  if (marker === null) {
    if (
      phase !== 'planned' &&
      phase !== 'allocating' &&
      phase !== 'allocated' &&
      phase !== 'abandoned'
    )
      return null;
    return { ...fields, version: 2, phase, marker: null };
  }
  if (
    !isRecord(marker) ||
    !exact(marker, ['text', 'fingerprint']) ||
    typeof marker['text'] !== 'string'
  )
    return null;
  try {
    const parsed = parseSyncWorkspaceMarker(marker['text']);
    if (
      parsed.spaceId !== fields.spaceId ||
      parsed.bootstrapId !== fields.bootstrapId ||
      parsed.fingerprint !== marker['fingerprint'] ||
      (phase !== 'preparing-marker' &&
        phase !== 'publishing-marker' &&
        phase !== 'ready' &&
        phase !== 'abandoned')
    )
      return null;
    return {
      ...fields,
      version: 2,
      phase,
      marker: { text: marker['text'], fingerprint: parsed.fingerprint },
    };
  } catch {
    return null;
  }
}
/** Read allocation evidence without repair inside the caller transaction. */
export async function readSyncWorkspaceAllocation(
  tx: AllocationTransaction
): Promise<SyncWorkspaceAllocation | null> {
  const raw: unknown = await tx.objectStore(SYNC_CONNECTION_STORE).get('workspace-allocation');
  return raw === undefined ? null : (parseAllocation(raw) ?? refused());
}
/** Read one exact ready CREATE source inside the caller's enrollment transaction. */
export async function readReadySyncWorkspaceAllocation(
  tx: AllocationTransaction,
  expected: SyncConnectionIdentity
): Promise<SyncWorkspaceAllocation> {
  const current = await readSyncWorkspaceAllocation(tx);
  if (
    !current ||
    current.phase !== 'ready' ||
    !current.marker ||
    !sameSyncConnectionIdentity(current.identity, expected)
  )
    return refused();
  return current;
}
async function checkUnenrolled(tx: AllocationTransaction): Promise<void> {
  const profile: unknown = await tx.objectStore(SYNC_CAPTURE_STORE).get('profile');
  const connection: unknown = await tx.objectStore(SYNC_CONNECTION_STORE).get('connection');
  const join: unknown = await tx.objectStore(SYNC_CONNECTION_STORE).get('workspace-join');
  if (profile !== undefined || connection !== undefined || join !== undefined) refused();
}
async function mutate(
  operation: (
    tx: IDBPTransaction<unknown, string[], 'readwrite'>
  ) => Promise<SyncWorkspaceAllocation>
): Promise<SyncWorkspaceAllocation> {
  // Capture the prepared native handle before waiting. Erasure closes it; never reopen here.
  const db = capturePreparedDatabase();
  if (!db) return refused();
  const result = await withSecretProtectionWriter(() =>
    withSyncConnectionAdmissionLock(() =>
      runWithPersistenceMutationPermit(async () => {
        const tx = db.transaction(
          [SYNC_CAPTURE_STORE, SYNC_CONNECTION_STORE, SECRET_PROTECTION_STORE],
          'readwrite'
        );
        try {
          await assertSecretProtectionStableInTransaction(tx);
          await checkUnenrolled(tx);
          const allocation = await operation(tx);
          await tx.done;
          return allocation;
        } catch (error) {
          try {
            tx.abort();
          } catch {
            /* Transaction can already be closed. */
          }
          await tx.done.catch(() => undefined);
          throw error;
        }
      })
    )
  );
  return result;
}
/** Plan a native-generated child before remote IO. Cold admission refuses. Erasure closes the captured handle. */
export async function createSyncWorkspaceAllocation(
  input: unknown,
  expectedInput: unknown = null
): Promise<SyncWorkspaceAllocation> {
  const detached: unknown = structuredClone(input);
  const expected =
    expectedInput === null ? null : parseSyncConnectionIdentity(structuredClone(expectedInput));
  if (
    !isRecord(detached) ||
    !exact(detached, [
      'parentUrl',
      'accountId',
      ...(Object.hasOwn(detached, 's3') ? ['s3'] : []),
    ]) ||
    (expectedInput !== null && !expected)
  )
    return refused();
  const provider = Object.hasOwn(detached, 's3') ? 's3' : 'webdav';
  const address = parseConnectionAddress({ ...detached, provider, rootUrl: detached['parentUrl'] });
  if (!address) return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (
      current
        ? current.phase !== 'abandoned' ||
          !expected ||
          !sameSyncConnectionIdentity(current.identity, expected)
        : expected !== null
    )
      return refused();
    const bootstrapId = crypto.randomUUID();
    const allocation = parseAllocation({
      version: 2,
      marker: null,
      kind: 'sync-workspace-allocation',
      key: 'workspace-allocation',
      ...address,
      parentUrl: address.rootUrl,
      rootUrl: `${address.rootUrl}Sniptale-${bootstrapId}/`,
      spaceId: crypto.randomUUID(),
      bootstrapId,
      createdAt: Date.now(),
      identity: { incarnation: crypto.randomUUID(), revision: 1 },
      phase: 'planned',
    });
    if (!allocation) return refused();
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}
/** Read existing evidence without repair, initialization, credentials or remote effects. */
export async function loadSyncWorkspaceAllocation(): Promise<SyncWorkspaceAllocation | null> {
  const db = await initDB();
  const tx = db.transaction([SYNC_CAPTURE_STORE, SYNC_CONNECTION_STORE], 'readonly');
  try {
    await checkUnenrolled(tx);
    const allocation = await readSyncWorkspaceAllocation(tx);
    await tx.done;
    return allocation;
  } catch (error) {
    await tx.done.catch(() => undefined);
    throw error;
  }
}
/** Revoke one allocation lifetime after privacy or permission closure, regardless of phase advances. */
export async function revokeSyncWorkspaceAllocation(
  incarnationInput: unknown
): Promise<SyncWorkspaceAllocation> {
  const incarnation: unknown = structuredClone(incarnationInput);
  if (!connectionUuid(incarnation)) return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (!current || current.identity.incarnation !== incarnation) return refused();
    if (current.phase === 'abandoned') return current;
    const revision = current.identity.revision + 1;
    if (!Number.isSafeInteger(revision)) return refused();
    const allocation: SyncWorkspaceAllocation = {
      ...current,
      identity: { incarnation, revision },
      phase: 'abandoned',
    };
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}
/** Retain the same plan for explicit retry after a checked MKCOL 423 response. */
export async function recordSyncWorkspaceAllocationRefusal(
  expectedInput: unknown,
  statusInput: unknown
): Promise<SyncWorkspaceAllocation> {
  const identity = parseSyncConnectionIdentity(structuredClone(expectedInput));
  if (!identity || statusInput !== 423 || !Number.isSafeInteger(identity.revision + 1))
    return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (
      !current ||
      current.provider !== 'webdav' ||
      current.phase !== 'allocating' ||
      current.marker !== null ||
      !sameSyncConnectionIdentity(current.identity, identity)
    )
      return refused();
    const allocation: SyncWorkspaceAllocation = {
      ...current,
      phase: 'planned',
      identity: { incarnation: identity.incarnation, revision: identity.revision + 1 },
    };
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}
/** Apply one exact CAS transition. Retrying a successful command is a refusal. */
export async function commandSyncWorkspaceAllocation(
  identityInput: unknown,
  actionInput: unknown
): Promise<SyncWorkspaceAllocation> {
  const identity = parseSyncConnectionIdentity(structuredClone(identityInput));
  if (
    !identity ||
    (actionInput !== 'allocate' &&
      actionInput !== 'confirm' &&
      actionInput !== 'abandon' &&
      actionInput !== 'publish-marker')
  )
    return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (
      !current ||
      !sameSyncConnectionIdentity(current.identity, identity) ||
      !Number.isSafeInteger(identity.revision + 1) ||
      current.phase === 'abandoned' ||
      (actionInput === 'allocate' && current.phase !== 'planned') ||
      (actionInput === 'confirm' &&
        (current.provider !== 'webdav' || current.phase !== 'allocating')) ||
      (actionInput === 'publish-marker' &&
        current.phase !== 'preparing-marker' &&
        current.phase !== 'publishing-marker')
    )
      return refused();
    const allocation = parseAllocation({
      ...current,
      version: 2,
      marker: current.marker ?? null,
      identity: { incarnation: identity.incarnation, revision: identity.revision + 1 },
      // S3 has no collection to reserve. Check the prefix before preparing the marker.
      phase:
        actionInput === 'allocate' && current.provider === 'webdav'
          ? 'allocating'
          : actionInput === 'allocate' || actionInput === 'confirm'
            ? 'allocated'
            : actionInput === 'publish-marker'
              ? 'publishing-marker'
              : 'abandoned',
    });
    if (!allocation) return refused();
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}

/** Freeze canonical marker bytes once the provider has checked the selected root. */
export async function prepareSyncWorkspaceMarker(
  expectedInput: unknown
): Promise<SyncWorkspaceAllocation> {
  const identity = parseSyncConnectionIdentity(structuredClone(expectedInput));
  if (!identity || !Number.isSafeInteger(identity.revision + 1)) return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (
      !current ||
      current.phase !== 'allocated' ||
      !sameSyncConnectionIdentity(current.identity, identity)
    )
      return refused();
    const encoded = encodeSyncWorkspaceMarker(current.spaceId, current.bootstrapId);
    const allocation: SyncWorkspaceAllocation = {
      ...current,
      version: 2,
      identity: { incarnation: identity.incarnation, revision: identity.revision + 1 },
      phase: 'preparing-marker',
      marker: { text: encoded.text, fingerprint: encoded.identity.fingerprint },
    };
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}

/** Record checked publication evidence for this exact frozen marker and command revision. */
export async function completeSyncWorkspaceMarker(
  expectedInput: unknown,
  evidenceInput: unknown
): Promise<SyncWorkspaceAllocation> {
  const identity = parseSyncConnectionIdentity(structuredClone(expectedInput));
  let evidence;
  try {
    evidence = parseSyncWorkspaceIdentity(structuredClone(evidenceInput));
  } catch {
    return refused();
  }
  if (!identity || !evidence || !Number.isSafeInteger(identity.revision + 1)) return refused();
  return mutate(async (tx) => {
    const current = await readSyncWorkspaceAllocation(tx);
    if (
      !current ||
      current.version !== 2 ||
      current.phase !== 'publishing-marker' ||
      !current.marker ||
      !sameSyncConnectionIdentity(current.identity, identity) ||
      evidence.spaceId !== current.spaceId ||
      evidence.bootstrapId !== current.bootstrapId ||
      evidence.fingerprint !== current.marker.fingerprint
    )
      return refused();
    const allocation: SyncWorkspaceAllocation = {
      ...current,
      identity: { incarnation: identity.incarnation, revision: identity.revision + 1 },
      phase: 'ready',
    };
    await tx.objectStore(SYNC_CONNECTION_STORE).put(allocation);
    return allocation;
  });
}
