import { expandCatalogAttempt } from './catalog-archive';
import type { CatalogAttempt, CatalogOperation } from './catalog-graph';
import type { SyncDownloadAllowance } from './native-residency';
import { verifyRemoteObject } from './remote-object-integrity';
import type { SyncRemoteStore } from './remote-store';
import { isUnavailablePhysicalCopy } from './residency-copy';

/** Ordered alternatives for one object. A checked manifest alone does not attest file bytes. */
export interface PhysicalFileCopies {
  objectId: string;
  size: number;
  sha256: string;
  keys: Set<string>;
}

function changed(): never {
  throw Object.assign(new Error('Sync selection changed.'), { code: 'selection-changed' });
}

/** Re-admit an exact attempt and its bindings before exposing any candidate for a GET. */
export async function checkedPhysicalBindings(entry: CatalogOperation, attempt: CatalogAttempt) {
  if (
    entry.operationText !== attempt.operationText ||
    (entry.operation !== attempt.operation &&
      JSON.stringify(entry.operation) !== JSON.stringify(attempt.operation)) ||
    (entry.compact !== attempt.compact &&
      JSON.stringify(entry.compact) !== JSON.stringify(attempt.compact))
  )
    changed();
  const checked = await expandCatalogAttempt(attempt, entry.operation.spaceId).catch(changed);
  return checked.objects;
}

/** Collect distinct keys in catalog order. The caller verifies the stream it selects. */
export async function checkedPhysicalCopies(selected: CatalogOperation, signal: AbortSignal) {
  signal.throwIfAborted();
  const { operation } = selected;
  const digests = new Map(operation.objects.map((item) => [item.objectId, item.sha256]));
  const choices = new Map<string, PhysicalFileCopies>();
  for (const { objectId, size } of selected.compact?.objects ?? operation.envelope?.objects ?? []) {
    const sha256 = digests.get(objectId);
    if (!sha256) changed();
    choices.set(objectId, { objectId, size, sha256, keys: new Set() });
  }
  for (const attempt of selected.attempts) {
    const bindings = await checkedPhysicalBindings(selected, attempt);
    signal.throwIfAborted();
    for (const { objectId, remoteKey } of bindings) {
      const file = choices.get(objectId);
      if (!file) changed();
      file.keys.add(remoteKey);
    }
  }
  return choices;
}

/** Share streamed checks and failed-read reservations only within this selected action. */
export function createPhysicalCopyVerifier(
  remote: SyncRemoteStore,
  signal: AbortSignal,
  allowance: SyncDownloadAllowance
) {
  const verified = new Map<string, boolean>();
  return async ({ size, sha256 }: PhysicalFileCopies, key: string) => {
    signal.throwIfAborted();
    const identity = JSON.stringify([key, size, sha256]);
    const known = verified.get(identity);
    if (known !== undefined) return known;
    allowance.reserveObject(size);
    try {
      await verifyRemoteObject(remote, key, size, sha256, signal);
      signal.throwIfAborted();
      verified.set(identity, true);
      return true;
    } catch (error) {
      signal.throwIfAborted();
      if (!isUnavailablePhysicalCopy(error)) throw error;
      verified.set(identity, false);
      return false;
    }
  };
}

/** A manifest cannot reuse a key. Move earlier assignments only after finding a free
 * verified alternative for the last owner on the path. A refusal leaves all owners intact. */
export async function assignPhysicalCopy(
  requested: PhysicalFileCopies,
  owners: Map<string, PhysicalFileCopies>,
  available: (file: PhysicalFileCopies, key: string) => Promise<boolean>,
  signal: AbortSignal
): Promise<boolean> {
  signal.throwIfAborted();
  const pending = new Map<PhysicalFileCopies, { from: PhysicalFileCopies; key: string } | null>([
    [requested, null],
  ]);
  for (const file of pending.keys()) {
    for (const key of file.keys) {
      const owner = owners.get(key);
      if (owner) {
        if (owner.size === file.size && owner.sha256 === file.sha256 && !pending.has(owner))
          pending.set(owner, { from: file, key });
        continue;
      }
      const intact = await available(file, key);
      signal.throwIfAborted();
      if (!intact) continue;
      owners.set(key, file);
      for (let link = pending.get(file); link; link = pending.get(link.from))
        owners.set(link.key, link.from);
      return true;
    }
  }
  return false;
}
